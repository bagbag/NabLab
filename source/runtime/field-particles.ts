import { bind, createBindGroupLayout, type Buffer as VgpuBuffer } from 'vgpu/core';

import gradientWgsl from '../fields/field-particles-gradient.wgsl?raw';
import ribbonWgsl from '../fields/field-particles-ribbon.wgsl?raw';
import stepWgsl from '../fields/field-particles-step.wgsl?raw';
import velocityWgsl from '../fields/field-particles-velocity.wgsl?raw';
import {
  ribbonBirths,
  ribbonColorings,
  ribbonFollows,
  type RibbonLook,
  ribbonSettings,
  ribbonStarts,
} from '../looks';
import { composeSceneFormat } from './field-compose';
import { pruneWgsl } from './field-wgsl';
import { fixedStepsPerSecond, stepFraction, takeFixedSteps } from './fixed-steps';
import type { WebGpuContext } from './webgpu-context';

// World length of a step and of the gradient probe at zoom 1; both shrink with zoom to stay the same on screen,
// except under fall, whose force is the field's own slope and whose step is a slice of scene time.
const stepWorld = 0.0065,
  probeWorld = 0.002,
  // The prototype's tail of 40 points faded by this per point; other tails fade as far over their length.
  fadePerPoint40 = 0.915,
  // Seeds the start can use: sources past this many start nothing.
  maxSeeds = 64;

/** What particles move along: up a scalar's slope, or with a Flow's velocity. */
export type ParticleField = 'gradient' | 'velocity';
const fieldWgsl = { gradient: gradientWgsl, velocity: velocityWgsl } as const;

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
  /** Compiles the step for this art program and field; a new one starts the particles over. */
  prepare(artCode: string, artLayout: GPUBindGroupLayout, field: ParticleField): Promise<void>;
  /**
   * Steps a fixed rate of simulation time, so trail length follows neither frame rate nor load.
   * `zoom` is the camera zoom, which scales a gradient or even step and the probe distance; true velocity and
   * fall steps ignore it. A new count or tail starts the particles over. `sources` are the world positions the
   * Sources start uses; `ribbons.start` is already random when there are none.
   */
  advance(
    encoder: GPUCommandEncoder,
    artGroup: GPUBindGroup,
    time: number,
    epoch: number,
    zoom: number,
    ribbons: RibbonLook,
    sources: readonly (readonly [number, number])[],
    timestamps: () => GPUComputePassTimestampWrites | undefined,
  ): void;
  draw(pass: GPURenderPassEncoder): void;
  inspect(): FieldParticleInspection;
  readonly stats: Readonly<{ steps: number; compiles: number }>;
  dispose(): void;
}>;

/** The start's positions as vec4s: a position each for sources and the point, both line ends in one. */
function seedWords(ribbons: RibbonLook, sources: readonly (readonly [number, number])[]): Float32Array {
  if (ribbons.start === 'line') {
    return Float32Array.from([...ribbons.line[0], ...ribbons.line[1]]);
  }
  const positions = ribbons.start === 'point' ? [ribbons.point] : ribbons.start === 'sources' ? sources : [];
  return Float32Array.from(positions.slice(0, maxSeeds).flatMap(([x, y]) => [x, y, 0, 0]));
}

export async function createFieldParticles(
  shared: WebGpuContext,
  viewWgsl: string,
  viewLayouts: readonly [GPUBindGroupLayout, GPUBindGroupLayout, GPUBindGroupLayout],
): Promise<FieldParticles> {
  const gpu = shared.device.gpu;
  const stepUniform = shared.device.createBuffer({ size: 80, usage: ['uniform', 'copy_dst'] }),
    seedBuffer = shared.device.createBuffer({ size: maxSeeds * 16, usage: ['storage', 'copy_dst'] }),
    ribbonUniform = shared.device.createBuffer({ size: 48, usage: ['uniform', 'copy_dst'] });
  const stepLayout = createBindGroupLayout(shared.device, {
    entries: [
      bind.uniform(2, 'compute', { minBindingSize: 80 }),
      bind.storage(3, 'compute', { minBindingSize: 16 }),
      bind.storage(4, 'compute', { minBindingSize: 16 }),
      bind.readonlyStorage(5, 'compute', { minBindingSize: 16 }),
    ],
  });
  const ribbonLayout = createBindGroupLayout(shared.device, {
    entries: [
      bind.uniform(2, 'vertex|fragment', { minBindingSize: 48 }),
      bind.readonlyStorage(3, 'vertex', { minBindingSize: 16 }),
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
            // Scene alpha is line emission: a ribbon adds its glow, the blend constant, and covers what it crosses,
            // so white trails without glow do not bloom into beads on level lines.
            alpha: { srcFactor: 'constant', dstFactor: 'one-minus-src-alpha', operation: 'add' },
          },
        },
      ],
    },
    primitive: { topology: 'triangle-list', cullMode: 'none' },
  });
  let program: string | undefined,
    following: ParticleField = 'gradient',
    step: GPUComputePipeline | undefined,
    head = 0,
    serial = 0,
    last: number | undefined,
    owed = 0,
    restart = false,
    lastEpoch = 0,
    glow = 0;
  // The ring and lives are sized by the count and tail settings, so they are replaced when those change.
  let count = 0,
    points = 0,
    ring: VgpuBuffer | undefined,
    life: VgpuBuffer | undefined,
    stepGroup: GPUBindGroup | undefined,
    ribbonGroup: GPUBindGroup | undefined;
  const resize = (nextCount: number, nextPoints: number) => {
    const old = [ring, life];
    // A submitted frame may still read the old ones.
    shared.deferCleanup(() => old.forEach((value) => value?.destroy()));
    count = nextCount;
    points = nextPoints;
    const ringBuffer = shared.device.createBuffer({
        size: count * points * 16,
        usage: ['storage', 'copy_dst', 'copy_src'],
      }),
      // Age and limit, then a falling particle's velocity.
      lifeBuffer = shared.device.createBuffer({ size: count * 16, usage: ['storage', 'copy_dst'] });
    ring = ringBuffer;
    life = lifeBuffer;
    stepGroup = gpu.createBindGroup({
      layout: stepLayout,
      entries: [
        { binding: 2, resource: { buffer: stepUniform.gpu } },
        { binding: 3, resource: { buffer: ringBuffer.gpu } },
        { binding: 4, resource: { buffer: lifeBuffer.gpu } },
        { binding: 5, resource: { buffer: seedBuffer.gpu } },
      ],
    });
    ribbonGroup = gpu.createBindGroup({
      layout: ribbonLayout,
      entries: [
        { binding: 2, resource: { buffer: ribbonUniform.gpu } },
        { binding: 3, resource: { buffer: ringBuffer.gpu } },
      ],
    });
    restart = true;
  };
  const stats = { steps: 0, compiles: 0 };
  const stepData = new ArrayBuffer(80),
    stepWords = new Uint32Array(stepData),
    stepFloats = new Float32Array(stepData),
    ribbonData = new ArrayBuffer(48),
    ribbonWords = new Uint32Array(ribbonData),
    ribbonFloats = new Float32Array(ribbonData);
  return {
    stats,
    async prepare(artCode, artLayout, field) {
      const code = `${artCode}\n${stepWgsl}\n${fieldWgsl[field]}`;
      if (code === program) {
        return;
      }
      const module = shared.device.createShader(pruneWgsl(code, ['field_particles_step'])).gpu;
      const empty = gpu.createBindGroupLayout({ entries: [] });
      step = await gpu.createComputePipelineAsync({
        layout: gpu.createPipelineLayout({ bindGroupLayouts: [artLayout, empty, empty, stepLayout] }),
        compute: { module, entryPoint: 'field_particles_step' },
      });
      stats.compiles++;
      program = code;
      following = field;
      restart = true;
    },
    advance(encoder, artGroup, time, epoch, zoom, ribbons, sources, timestamps) {
      restart ||= epoch !== lastEpoch;
      lastEpoch = epoch;
      if (ribbons.count !== count || ribbons.tail + 1 !== points) {
        // One point more than the tail setting: the drawn window slides along it by the step fraction.
        resize(ribbons.count, ribbons.tail + 1);
      }
      const lifeSteps = Math.max(1, Math.round(ribbons.lifetime * fixedStepsPerSecond));
      // Time runs backwards only on a reset, whose field has nothing to do with the old trails.
      if (restart || last === undefined || time < last) {
        encoder.clearBuffer(ring!.gpu);
        encoder.clearBuffer(life!.gpu);
        head = 0;
        owed = 1;
        restart = false;
      } else {
        owed += (time - last) * fixedStepsPerSecond;
        // Particles live at most lifeSteps, so a longer backlog (surface hidden, Look without particles) changes
        // nothing visible; it is dropped rather than run in one dispatch.
        owed = Math.min(owed, lifeSteps);
      }
      last = time;
      const steps = takeFixedSteps(owed);
      owed -= steps;
      // A true velocity step is one fixed slice of scene time, so its world length is the Flow's speed times that.
      // A fall step is that slice too, at speed 1 (`ribbonLook`), so falling ribbons keep the scene's time.
      const fall = ribbons.follow === 'fall',
        sliced = fall || (following === 'velocity' && ribbons.follow === 'true');
      if (steps > 0) {
        stepWords.set([count, points, head, steps, serial]);
        stepFloats.set(
          [
            (sliced ? 1 / fixedStepsPerSecond : stepWorld / zoom) * ribbons.speed,
            // Fall's force is the field's own slope, so zoom leaves its probe alone.
            fall ? probeWorld : probeWorld / zoom,
            lifeSteps,
            (ribbons.swirl * Math.PI) / 180,
          ],
          5,
        );
        stepWords[9] = ribbonFollows.findIndex((follow) => follow.id === ribbons.follow);
        stepFloats[10] = ribbons.strength;
        const seeds = seedWords(ribbons, sources);
        stepWords[11] = ribbonStarts.findIndex((start) => start.id === ribbons.start);
        stepWords[12] = seeds.length / 4;
        stepFloats[13] = ribbonSettings.spread / zoom;
        // Beam: the velocity itself; orbit: the sense in x. Only fall is born moving.
        const birth = ribbons.birth;
        stepWords[14] = ribbonBirths.findIndex((entry) => entry.id === birth.kind);
        const beam = birth.kind === 'beam';
        stepFloats[16] = beam
          ? birth.speed * Math.cos(birth.direction)
          : birth.kind === 'orbit'
            ? birth.sense
            : 0;
        // The angle runs counter-clockwise on screen, so 90 degrees points up, against the y-down world.
        stepFloats[17] = beam ? -birth.speed * Math.sin(birth.direction) : 0;
        shared.device.gpu.queue.writeBuffer(seedBuffer.gpu, 0, seeds);
        shared.device.gpu.queue.writeBuffer(stepUniform.gpu, 0, stepData);
        serial = (serial + steps) >>> 0;
        const writes = timestamps();
        const pass = encoder.beginComputePass(writes ? { timestampWrites: writes } : {});
        pass.setPipeline(step!);
        pass.setBindGroup(0, artGroup);
        pass.setBindGroup(3, stepGroup!);
        pass.dispatchWorkgroups(Math.ceil(count / 64));
        pass.end();
        head = (head + steps) % points;
        stats.steps += steps;
      }
      ribbonWords.set([count, points, head]);
      // True velocity ribbons fade below a world speed of one zoom-1 gradient step per slice, so zoom leaves their
      // fade alone. Speed scales this full step too, so it changes how fast ribbons go, not how bright.
      ribbonFloats[3] = (sliced ? stepWorld : stepWorld / zoom) * ribbons.speed;
      ribbonFloats[4] = ribbons.opacity;
      ribbonFloats[5] = ribbons.width;
      ribbonFloats[6] = fadePerPoint40 ** (39 / (points - 2));
      ribbonWords[7] = ribbonColorings.findIndex((coloring) => coloring.id === ribbons.coloring);
      ribbonFloats.set(
        [1, 3, 5].map((at) => parseInt(ribbons.color.slice(at, at + 2), 16) / 255),
        8,
      );
      ribbonFloats[11] = stepFraction(owed);
      shared.device.gpu.queue.writeBuffer(ribbonUniform.gpu, 0, ribbonData);
      glow = ribbons.glow;
    },
    draw(pass) {
      pass.setPipeline(ribbon);
      pass.setBindGroup(3, ribbonGroup!);
      pass.setBlendConstant([0, 0, 0, glow]);
      pass.draw(6, count * (points - 1));
    },
    inspect() {
      return { ring: ring!.gpu, count, points, head };
    },
    dispose() {
      const buffers = [stepUniform, seedBuffer, ribbonUniform, ring, life];
      shared.deferCleanup(() => buffers.forEach((value) => value?.destroy()));
    },
  };
}
