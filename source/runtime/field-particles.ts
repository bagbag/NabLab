import { bind, createBindGroupLayout, type Buffer as VgpuBuffer } from 'vgpu/core';

import gradientWgsl from '../fields/field-particles-gradient.wgsl?raw';
import ribbonWgsl from '../fields/field-particles-ribbon.wgsl?raw';
import stepWgsl from '../fields/field-particles-step.wgsl?raw';
import velocityWgsl from '../fields/field-particles-velocity.wgsl?raw';
import { composeSceneFormat } from './field-compose';
import { fixedStepsPerSecond, takeFixedSteps } from './fixed-steps';
import type { WebGpuContext } from './webgpu-context';

// 1400 is 900 times the 1.54 area the particles now spread over, which keeps the density inside the view.
const particleCount = 1400,
  particlePoints = 40,
  // The longest life the step shader draws: 50 + 110 steps.
  maxLifeSteps = 160,
  // World length of a step and of the gradient probe at zoom 1; both shrink with zoom to stay the same on screen.
  stepWorld = 0.0065,
  probeWorld = 0.002;

/** What particles move along: up a scalar's slope at an even speed, or with a Flow's velocity at its true speed. */
export type ParticleFollow = 'gradient' | 'velocity';
const followWgsl = { gradient: gradientWgsl, velocity: velocityWgsl } as const;

export type FieldParticleInspection = Readonly<{
  ring: GPUBuffer;
  count: number;
  points: number;
  head: number;
}>;

/**
 * Particles of one renderer, as view state. They read no GPU results back, so frames never wait on them.
 */
export type FieldParticles = Readonly<{
  /** Compiles the step for this art program and follow; a new one starts the particles over. */
  prepare(artCode: string, artLayout: GPUBindGroupLayout, follow: ParticleFollow): Promise<void>;
  /**
   * Steps a fixed rate of simulation time, so trail length follows neither frame rate nor load.
   * `zoom` is the camera zoom, which scales a gradient step and probe distance; velocity steps ignore it.
   */
  advance(
    encoder: GPUCommandEncoder,
    artGroup: GPUBindGroup,
    time: number,
    zoom: number,
    timestamps: () => GPUComputePassTimestampWrites | undefined,
  ): void;
  draw(pass: GPURenderPassEncoder): void;
  inspect(): FieldParticleInspection;
  readonly stats: Readonly<{ steps: number; compiles: number }>;
  dispose(): void;
}>;

export async function createFieldParticles(
  shared: WebGpuContext,
  viewWgsl: string,
  viewLayouts: readonly [GPUBindGroupLayout, GPUBindGroupLayout, GPUBindGroupLayout],
): Promise<FieldParticles> {
  const gpu = shared.device.gpu;
  const owned: VgpuBuffer[] = [];
  const allocate = (size: number, usage: Parameters<typeof shared.device.createBuffer>[0]['usage']) => {
    const value = shared.device.createBuffer({ size, usage });
    owned.push(value);
    return value;
  };
  const ring = allocate(particleCount * particlePoints * 16, ['storage', 'copy_dst', 'copy_src']),
    life = allocate(particleCount * 8, ['storage', 'copy_dst']),
    stepUniform = allocate(32, ['uniform', 'copy_dst']),
    ribbonUniform = allocate(16, ['uniform', 'copy_dst']);
  const stepLayout = createBindGroupLayout(shared.device, {
    entries: [
      bind.uniform(2, 'compute', { minBindingSize: 32 }),
      bind.storage(3, 'compute', { minBindingSize: 16 }),
      bind.storage(4, 'compute', { minBindingSize: 8 }),
    ],
  });
  const stepGroup = gpu.createBindGroup({
    layout: stepLayout,
    entries: [
      { binding: 2, resource: { buffer: stepUniform.gpu } },
      { binding: 3, resource: { buffer: ring.gpu } },
      { binding: 4, resource: { buffer: life.gpu } },
    ],
  });
  const ribbonLayout = createBindGroupLayout(shared.device, {
    entries: [
      bind.uniform(2, 'vertex', { minBindingSize: 16 }),
      bind.readonlyStorage(3, 'vertex', { minBindingSize: 16 }),
    ],
  });
  const ribbonGroup = gpu.createBindGroup({
    layout: ribbonLayout,
    entries: [
      { binding: 2, resource: { buffer: ribbonUniform.gpu } },
      { binding: 3, resource: { buffer: ring.gpu } },
    ],
  });
  const ribbonModule = shared.device.createShader(`${viewWgsl}\n${ribbonWgsl}`).gpu;
  const ribbon = await gpu.createRenderPipelineAsync({
    layout: gpu.createPipelineLayout({ bindGroupLayouts: [...viewLayouts, ribbonLayout] }),
    vertex: { module: ribbonModule, entryPoint: 'field_particle_ribbon_vertex' },
    fragment: {
      module: ribbonModule,
      entryPoint: 'field_particle_ribbon_fragment',
      targets: [
        {
          format: composeSceneFormat,
          blend: {
            color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
            // Scene alpha is line emission: a ribbon adds none, and covers what it crosses so white trails do not
            // bloom into beads on level lines.
            alpha: { srcFactor: 'zero', dstFactor: 'one-minus-src-alpha', operation: 'add' },
          },
        },
      ],
    },
    primitive: { topology: 'triangle-list', cullMode: 'none' },
  });
  let program: string | undefined,
    following: ParticleFollow = 'gradient',
    step: GPUComputePipeline | undefined,
    head = 0,
    serial = 0,
    last: number | undefined,
    owed = 0,
    restart = false;
  const stats = { steps: 0, compiles: 0 };
  const stepData = new ArrayBuffer(32),
    stepWords = new Uint32Array(stepData),
    stepFloats = new Float32Array(stepData),
    ribbonData = new ArrayBuffer(16),
    ribbonWords = new Uint32Array(ribbonData),
    ribbonFloats = new Float32Array(ribbonData);
  return {
    stats,
    async prepare(artCode, artLayout, follow) {
      const code = `${artCode}\n${stepWgsl}\n${followWgsl[follow]}`;
      if (code === program) {
        return;
      }
      const module = shared.device.createShader(code).gpu;
      const empty = gpu.createBindGroupLayout({ entries: [] });
      step = await gpu.createComputePipelineAsync({
        layout: gpu.createPipelineLayout({ bindGroupLayouts: [artLayout, empty, empty, stepLayout] }),
        compute: { module, entryPoint: 'field_particles_step' },
      });
      stats.compiles++;
      program = code;
      following = follow;
      restart = true;
    },
    advance(encoder, artGroup, time, zoom, timestamps) {
      // Time runs backwards only on a reset, whose field has nothing to do with the old trails.
      if (restart || last === undefined || time < last) {
        encoder.clearBuffer(ring.gpu);
        encoder.clearBuffer(life.gpu);
        head = 0;
        owed = 1;
        restart = false;
      } else {
        owed += (time - last) * fixedStepsPerSecond;
        // Particles live at most maxLifeSteps, so a longer backlog (surface hidden, Look without particles) changes
        // nothing visible; it is dropped rather than run in one dispatch.
        owed = Math.min(owed, maxLifeSteps);
      }
      last = time;
      const steps = takeFixedSteps(owed);
      owed -= steps;
      if (steps > 0) {
        stepWords.set([particleCount, particlePoints, head, steps, serial]);
        // A velocity step is one fixed slice of scene time, so its world length is the Flow's speed times that.
        stepFloats.set(
          [following === 'velocity' ? 1 / fixedStepsPerSecond : stepWorld / zoom, probeWorld / zoom],
          5,
        );
        shared.device.gpu.queue.writeBuffer(stepUniform.gpu, 0, stepData);
        serial = (serial + steps) >>> 0;
        const writes = timestamps();
        const pass = encoder.beginComputePass(writes ? { timestampWrites: writes } : {});
        pass.setPipeline(step!);
        pass.setBindGroup(0, artGroup);
        pass.setBindGroup(3, stepGroup);
        pass.dispatchWorkgroups(Math.ceil(particleCount / 64));
        pass.end();
        head = (head + steps) % particlePoints;
        stats.steps += steps;
      }
      ribbonWords.set([particleCount, particlePoints, head]);
      // Velocity ribbons fade below a world speed of one zoom-1 gradient step per slice, so zoom leaves their fade alone.
      ribbonFloats[3] = following === 'velocity' ? stepWorld : stepWorld / zoom;
      shared.device.gpu.queue.writeBuffer(ribbonUniform.gpu, 0, ribbonData);
    },
    draw(pass) {
      pass.setPipeline(ribbon);
      pass.setBindGroup(3, ribbonGroup);
      pass.draw(6, particleCount * (particlePoints - 1));
    },
    inspect() {
      return { ring: ring.gpu, count: particleCount, points: particlePoints, head };
    },
    dispose() {
      shared.deferCleanup(() => owned.forEach((value) => value.destroy()));
    },
  };
}
