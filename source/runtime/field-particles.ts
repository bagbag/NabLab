import { bind, createBindGroupLayout, type Buffer as VgpuBuffer } from 'vgpu/core';

import gradientWgsl from '../fields/field-particles-gradient.wgsl?raw';
import ribbonWgsl from '../fields/field-particles-ribbon.wgsl?raw';
import smokeStepWgsl from '../fields/field-particles-smoke-step.wgsl?raw';
import smokeWgsl from '../fields/field-particles-smoke.wgsl?raw';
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
import { createPipelineCache, programCacheLimit } from './pipeline-cache';
import type { WebGpuContext } from './webgpu-context';

// World length of a step and of the gradient probe at zoom 1; both shrink with zoom to stay the same on screen,
// except under fall, whose force is the field's own slope and whose step is a slice of scene time.
const stepWorld = 0.0065,
  probeWorld = 0.002,
  // The prototype's tail of 40 points faded by this per point; other tails fade as far over their length.
  fadePerPoint40 = 0.915,
  // Seeds the buffer holds at first; it grows to a scene's source count.
  initialSeeds = 64,
  // Smoke lines: puffs a second at a hole, the most puffs one line holds, and the longest time a puff rides one velocity.
  smokeRate = 120,
  smokePuffs = 1200,
  smokeStride = 1 / 30;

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
  /** Takes the step for this art program and field, compiling it if no one has; a new one starts the particles over. */
  prepare(artCode: string, artLayout: GPUBindGroupLayout, field: ParticleField): Promise<void>;
  /** Whether `prepare` and the first draw start without waiting on a compile. */
  ready(artCode: string, field: ParticleField): boolean;
  /** Compiles the ribbon and the step ahead of the frame that first draws them; the running particles are left be. */
  compile(artCode: string, artLayout: GPUBindGroupLayout, field: ParticleField): Promise<void>;
  /**
   * Steps a fixed rate of simulation time, so trail length follows neither frame rate nor load.
   * `zoom` is the camera zoom, which scales a gradient or even step and the probe distance; true velocity and
   * fall steps ignore it. A new count or tail starts the particles over. `sources` are world positions with optional
   * world velocities for the Sources start; `ribbons.start` is already random when there are none.
   */
  advance(
    encoder: GPUCommandEncoder,
    artGroup: GPUBindGroup,
    time: number,
    epoch: number,
    zoom: number,
    ribbons: RibbonLook,
    sources: readonly (readonly [number, number, number?, number?])[],
    timestamps: () => GPUComputePassTimestampWrites | undefined,
  ): void;
  draw(pass: GPURenderPassEncoder): void;
  inspect(): FieldParticleInspection;
  readonly stats: Readonly<{ steps: number; compiles: number }>;
  dispose(): void;
}>;

/** Sources carry position and velocity; the point and line use zw for the second endpoint. */
function seedWords(
  ribbons: RibbonLook,
  sources: readonly (readonly [number, number, number?, number?])[],
): Float32Array {
  if (ribbons.start === 'line') {
    return Float32Array.from([...ribbons.line[0], ...ribbons.line[1]]);
  }
  const positions = ribbons.start === 'point' ? [ribbons.point] : ribbons.start === 'sources' ? sources : [];
  return Float32Array.from(positions.flatMap(([x, y, vx = 0, vy = 0]) => [x, y, vx, vy]));
}

export function createFieldParticles(
  shared: WebGpuContext,
  viewWgsl: string,
  viewLayouts: readonly [GPUBindGroupLayout, GPUBindGroupLayout, GPUBindGroupLayout],
): FieldParticles {
  const gpu = shared.device.gpu;
  const seedsOf = (capacity: number) =>
    shared.device.createBuffer({ size: capacity * 16, usage: ['storage', 'copy_dst'] });
  let seedCapacity = initialSeeds,
    seedBuffer = seedsOf(seedCapacity);
  const stepUniform = shared.device.createBuffer({ size: 80, usage: ['uniform', 'copy_dst'] }),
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
  const ribbons = createPipelineCache(
    async (kind) =>
      gpu.createRenderPipelineAsync({
        layout: gpu.createPipelineLayout({ bindGroupLayouts: [...viewLayouts, ribbonLayout] }),
        vertex: {
          module: kind === 'smoke' ? smokeModule : ribbonModule,
          entryPoint: `field_particle_${kind}_vertex`,
        },
        fragment: {
          module: kind === 'smoke' ? smokeModule : ribbonModule,
          entryPoint: `field_particle_${kind}_fragment`,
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
      }),
    2,
  );
  const smokeModule = shared.device.createShader(`${viewWgsl}\n${smokeWgsl}`).gpu;
  // The step by its whole code: the art program it reads and the field it follows. A Flow can also carry smoke.
  const stepCode = (artCode: string, field: ParticleField) =>
    `${artCode}\n${stepWgsl}\n${fieldWgsl[field]}${field === 'velocity' ? `\n${smokeStepWgsl}` : ''}`;
  let artLayoutOf: GPUBindGroupLayout | undefined;
  const steps = createPipelineCache(async (code) => {
    const empty = gpu.createBindGroupLayout({ entries: [] });
    const layout = gpu.createPipelineLayout({ bindGroupLayouts: [artLayoutOf!, empty, empty, stepLayout] });
    const compiled = (entryPoint: string) =>
      gpu.createComputePipelineAsync({
        layout,
        compute: { module: shared.device.createShader(pruneWgsl(code, [entryPoint])).gpu, entryPoint },
      });
    const [step, smoke] = await Promise.all([
      compiled('field_particles_step'),
      code.includes(smokeStepWgsl) ? compiled('field_particles_smoke') : undefined,
    ]);
    stats.compiles++;
    return { step, smoke };
  }, programCacheLimit);
  let program: string | undefined,
    following: ParticleField = 'gradient',
    pipelines: Readonly<{ step: GPUComputePipeline; smoke?: GPUComputePipeline }> | undefined,
    smoking = false,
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
  const bindStep = () => {
    stepGroup = gpu.createBindGroup({
      layout: stepLayout,
      entries: [
        { binding: 2, resource: { buffer: stepUniform.gpu } },
        { binding: 3, resource: { buffer: ring!.gpu } },
        { binding: 4, resource: { buffer: life!.gpu } },
        { binding: 5, resource: { buffer: seedBuffer.gpu } },
      ],
    });
  };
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
    bindStep();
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
  const drawings = (field: ParticleField) =>
    field === 'velocity' ? (['ribbon', 'smoke'] as const) : (['ribbon'] as const);
  /** One frame of smoke lines: every puff rides the flow for the frame's scene time and the holes let new ones go. */
  const smoke = (
    encoder: GPUCommandEncoder,
    artGroup: GPUBindGroup,
    time: number,
    ribbons: RibbonLook,
    timestamps: () => GPUComputePassTimestampWrites | undefined,
  ) => {
    const wanted = Math.min(smokePuffs, Math.max(8, Math.round(ribbons.lifetime * smokeRate)));
    if (!smoking || ribbons.count !== count || wanted !== points) {
      smoking = true;
      resize(ribbons.count, wanted);
    }
    const interval = ribbons.lifetime / points;
    if (restart || last === undefined || time < last) {
      encoder.clearBuffer(ring!.gpu);
      head = 0;
      owed = 0;
      restart = false;
      last = time;
    }
    const elapsed = Math.min(time - last, ribbons.lifetime);
    last = time;
    if (elapsed > 0) {
      owed += elapsed;
      const births = Math.min(points, Math.floor(owed / interval));
      owed = Math.min(owed - births * interval, interval);
      head = (head + births) % points;
      stepWords.set([count, points, head, births, 0]);
      stepFloats.set([elapsed * ribbons.speed, owed * ribbons.speed, interval * ribbons.speed, 0], 5);
      stepWords[9] = ribbonFollows.findIndex((follow) => follow.id === 'true');
      stepWords[14] = Math.ceil(elapsed / smokeStride);
      shared.device.gpu.queue.writeBuffer(seedBuffer.gpu, 0, seedWords({ ...ribbons, start: 'line' }, []));
      shared.device.gpu.queue.writeBuffer(stepUniform.gpu, 0, stepData);
      const writes = timestamps();
      const pass = encoder.beginComputePass(writes ? { timestampWrites: writes } : {});
      pass.setPipeline(pipelines!.smoke!);
      pass.setBindGroup(0, artGroup);
      pass.setBindGroup(3, stepGroup!);
      const groups = Math.ceil((count * points) / 64);
      pass.dispatchWorkgroups(Math.min(groups, 1023), Math.ceil(groups / 1023));
      pass.end();
      stats.steps++;
    }
    ribbonWords.set([count, points, head]);
    ribbonFloats.set([interval * ribbons.speed, ribbons.opacity, ribbons.width], 3);
  };
  const stepData = new ArrayBuffer(80),
    stepWords = new Uint32Array(stepData),
    stepFloats = new Float32Array(stepData),
    ribbonData = new ArrayBuffer(48),
    ribbonWords = new Uint32Array(ribbonData),
    ribbonFloats = new Float32Array(ribbonData);
  return {
    stats,
    ready: (artCode, field) =>
      drawings(field).every((kind) => ribbons.ready(kind)) && steps.ready(stepCode(artCode, field)),
    async compile(artCode, artLayout, field) {
      artLayoutOf = artLayout;
      await Promise.all([
        steps.get(stepCode(artCode, field)),
        ...drawings(field).map((kind) => ribbons.get(kind)),
      ]);
    },
    async prepare(artCode, artLayout, field) {
      const code = stepCode(artCode, field);
      if (code === program) {
        return;
      }
      artLayoutOf = artLayout;
      [pipelines] = await Promise.all([steps.get(code), ...drawings(field).map((kind) => ribbons.get(kind))]);
      program = code;
      following = field;
      restart = true;
    },
    advance(encoder, artGroup, time, epoch, zoom, ribbons, sources, timestamps) {
      restart ||= epoch !== lastEpoch;
      lastEpoch = epoch;
      glow = ribbons.glow;
      ribbonWords[7] = ribbonColorings.findIndex((coloring) => coloring.id === ribbons.coloring);
      ribbonFloats.set(
        [1, 3, 5].map((at) => parseInt(ribbons.color.slice(at, at + 2), 16) / 255),
        8,
      );
      if (ribbons.follow === 'smoke' && pipelines?.smoke) {
        smoke(encoder, artGroup, time, ribbons, timestamps);
        shared.device.gpu.queue.writeBuffer(ribbonUniform.gpu, 0, ribbonData);
        return;
      }
      if (smoking || ribbons.count !== count || ribbons.tail + 1 !== points) {
        smoking = false;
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
        stepFloats[18] =
          ribbons.start === 'sources' && ribbons.follow === 'fall' && ribbons.sourceRing
            ? ribbons.sourceRing.inner
            : 0;
        stepFloats[19] =
          ribbons.start === 'sources' && ribbons.follow === 'fall' && ribbons.sourceRing
            ? ribbons.sourceRing.outer
            : 0;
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
        if (seeds.length / 4 > seedCapacity) {
          // A submitted frame may still read the old buffer.
          const old = seedBuffer;
          shared.deferCleanup(() => old.destroy());
          seedCapacity = seeds.length / 4;
          seedBuffer = seedsOf(seedCapacity);
          bindStep();
        }
        shared.device.gpu.queue.writeBuffer(seedBuffer.gpu, 0, seeds);
        shared.device.gpu.queue.writeBuffer(stepUniform.gpu, 0, stepData);
        serial = (serial + steps) >>> 0;
        const writes = timestamps();
        const pass = encoder.beginComputePass(writes ? { timestampWrites: writes } : {});
        pass.setPipeline(pipelines!.step);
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
      ribbonFloats[11] = stepFraction(owed);
      shared.device.gpu.queue.writeBuffer(ribbonUniform.gpu, 0, ribbonData);
    },
    draw(pass) {
      pass.setPipeline(ribbons.peek(smoking ? 'smoke' : 'ribbon')!);
      pass.setBindGroup(3, ribbonGroup!);
      pass.setBlendConstant([0, 0, 0, glow]);
      pass.draw(smoking ? 18 : 6, count * (points - 1));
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
