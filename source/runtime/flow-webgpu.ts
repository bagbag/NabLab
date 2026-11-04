import { bind, createBindGroupLayout, type Buffer } from 'vgpu/core';

import type { CompositionFrame } from '../composition';
import { copyFlowDefinition, type FlowDefinition } from '../model/flow-field';
import { flowComputeWgsl } from './flow-compute';
import { lowerFlowAdvance, lowerFlowEdit, lowerFlowReset } from './flow-plan';
import type { WebGpuContext } from './webgpu-context';

export type FlowWebGpuSetup = Readonly<{
  definition: FlowDefinition;
  frame: CompositionFrame;
  samples: number;
  enabled: boolean;
  /** Parent scene time, including for a local reset. Reset never resets the scene clock. */
  time: number;
}>;
export type FlowWebGpuAdvance = Readonly<{
  /** One immutable resolved world frame and scene time BEFORE each fixed tick. */
  ticks: readonly Readonly<{ frame: CompositionFrame; time: number }>[];
  /** Parent's intended publication time after these ticks. */
  time: number;
}>;
export type FlowWebGpuMetadata = Readonly<
  FlowWebGpuSetup & {
    serial: number;
    initialized: boolean;
    particleEffect: 'absent' | 'reset' | 'deferred-reset' | 'preserve' | 'advance';
  }
>;
/** Borrowed until the next reset, advance or disposal; never write through this span. */
export type FlowWebGpuParticleSpan = Readonly<{
  buffer: GPUBuffer;
  byteOffset: 0;
  byteLength: number;
  count: number;
  strideBytes: 16;
  coordinates: 'world-x-right-y-down';
  bounds: 'unit-square';
  /** vec4(x,y,age,flags): stopped=1, discontinuity during latest active tick=2. */
  layout: 'xy-age-flags';
}>;
export type FlowWebGpuStats = Readonly<{
  resetPasses: number;
  integrationPasses: number;
  compileCount: number;
  parameterUploadBytes: number;
  readbackBytes: number;
  liveBuffers: number;
  liveBufferBytes: number;
  peakBufferBytes: number;
  livePipelines: number;
  nativeCpuSamples: 0;
  particleReadbackBytes: 0;
  trailBytes: 0;
}>;
export interface FlowWebGpu {
  reset(setup: FlowWebGpuSetup): Promise<void>;
  /** Producer/frame/analysis/enabled edits preserve state; tracer settings require reset. */
  edit(setup: FlowWebGpuSetup): Promise<void>;
  advance(advance: FlowWebGpuAdvance): Promise<void>;
  metadata(): FlowWebGpuMetadata;
  output(): FlowWebGpuParticleSpan | undefined;
  readonly stats: FlowWebGpuStats;
  dispose(): void;
}

type State = { metadata: FlowWebGpuMetadata; particles?: Buffer; span?: FlowWebGpuParticleSpan };
type Pass = { parameters: ArrayBuffer; reset: boolean };
const finiteTime = (time: number) => {
  if (!Number.isFinite(time) || time < 0) {
    throw Error('Flow requires finite nonnegative parent scene time');
  }
};
const sameTime = (a: number, b: number) => Math.abs(a - b) <= 8 * Number.EPSILON * Math.max(1, a, b);
function keys(value: object, allowed: readonly string[]) {
  if (!value || Object.keys(value).some((key) => !allowed.includes(key))) {
    throw Error(
      'Unsupported Flow request: domain resize, evolved-state Undo and trail policy are not implemented',
    );
  }
}
function snapshot(setup: FlowWebGpuSetup): FlowWebGpuSetup {
  keys(setup, ['definition', 'frame', 'samples', 'enabled', 'time']);
  finiteTime(setup.time);
  if (typeof setup.enabled !== 'boolean') {
    throw Error('Flow enabled must be explicit');
  }
  const definition = copyFlowDefinition(setup.definition);
  Object.freeze(definition.producer);
  if (definition.tracers) {
    Object.freeze(definition.tracers);
  }
  Object.freeze(definition);
  const frame = Object.freeze({ ...setup.frame });
  // Retain the accepted plan owner's definition/frame/Float32/sample validation.
  lowerFlowReset(definition, frame, setup.samples);
  return Object.freeze({
    definition,
    frame,
    samples: setup.samples,
    enabled: setup.enabled,
    time: setup.time,
  });
}

/** Tracer resource binder only. Analytic velocity outputs belong to the shared field program. */
export function createFlowWebGpu(context: WebGpuContext): FlowWebGpu {
  context.assertAlive();
  const device = context.device,
    gpu = device.gpu,
    limits = context.capabilities.limits;
  if (
    limits.maxStorageBuffersPerShaderStage < 3 ||
    limits.maxComputeInvocationsPerWorkgroup < 64 ||
    limits.maxComputeWorkgroupSizeX < 64 ||
    limits.maxUniformBufferBindingSize < 64
  ) {
    throw Error('WebGPU limits cannot support the accepted Flow kernel');
  }
  const stats = {
    resetPasses: 0,
    integrationPasses: 0,
    compileCount: 0,
    parameterUploadBytes: 0,
    readbackBytes: 0,
    liveBuffers: 0,
    liveBufferBytes: 0,
    peakBufferBytes: 0,
    livePipelines: 0,
    nativeCpuSamples: 0 as const,
    particleReadbackBytes: 0 as const,
    trailBytes: 0 as const,
  };
  const buffers = new Set<Buffer>(),
    pool = new Set<Buffer>();
  let disposed = false,
    cleaned = false,
    detach = () => {};
  let state: State | undefined;
  let kernelLayout: GPUBindGroupLayout | undefined;
  let resetPipeline: GPUComputePipeline | undefined, integratePipeline: GPUComputePipeline | undefined;
  function alive() {
    if (disposed) {
      throw Error('Flow GPU adapter disposed');
    }
    context.assertAlive();
  }
  function allocate(size: number, uniform = false) {
    const value = device.createBuffer({
      size,
      usage: uniform ? ['uniform', 'copy_dst'] : ['storage', 'copy_src', 'copy_dst'],
    });
    buffers.add(value);
    stats.liveBuffers++;
    stats.liveBufferBytes += size;
    stats.peakBufferBytes = Math.max(stats.peakBufferBytes, stats.liveBufferBytes);
    return value;
  }
  function drop(value: Buffer) {
    if (buffers.delete(value)) {
      pool.delete(value);
      value.destroy();
      stats.liveBuffers--;
      stats.liveBufferBytes -= value.options.size;
    }
  }
  function cleanup() {
    if (cleaned) {
      return;
    }
    cleaned = true;
    for (const value of Array.from(buffers)) {
      drop(value);
    }
    state = undefined;
    kernelLayout = undefined;
    resetPipeline = integratePipeline = undefined;
    stats.livePipelines = 0;
    detach();
  }
  detach = context.onDispose(() => {
    disposed = true;
    cleanup();
  });
  function current(): State {
    alive();
    if (!state) {
      throw Error('Flow requires a reset');
    }
    return state;
  }
  function ready() {
    alive();
    context.assertIdle();
  }
  function checkSize(count: number) {
    if (
      count * 16 > Math.min(limits.maxBufferSize, limits.maxStorageBufferBindingSize) ||
      Math.ceil(count / 64) > limits.maxComputeWorkgroupsPerDimension
    ) {
      throw Error('Flow particles exceed actual WebGPU buffer/binding/dispatch limits');
    }
  }
  async function pipelines() {
    if (resetPipeline && integratePipeline) {
      return;
    }
    const kLayout = createBindGroupLayout(device, {
      entries: [
        bind.uniform(0, 'compute', { minBindingSize: 64 }),
        bind.readonlyStorage(1, 'compute', { minBindingSize: 16 }),
        bind.storage(2, 'compute', { minBindingSize: 16 }),
        bind.storage(3, 'compute', { minBindingSize: 8 }),
      ],
    });
    const shader = device.createShader(flowComputeWgsl),
      layout = gpu.createPipelineLayout({ bindGroupLayouts: [kLayout] });
    const reset = await gpu.createComputePipelineAsync({
      layout,
      compute: { module: shader.gpu, entryPoint: 'flow_reset' },
    });
    const integrate = await gpu.createComputePipelineAsync({
      layout,
      compute: { module: shader.gpu, entryPoint: 'flow_integrate' },
    });
    kernelLayout = kLayout;
    resetPipeline = reset;
    integratePipeline = integrate;
    stats.compileCount += 2;
    stats.livePipelines = 2;
  }
  function dispatch(
    encoder: GPUCommandEncoder,
    pipeline: GPUComputePipeline,
    layout: GPUBindGroupLayout,
    resources: readonly Buffer[],
    workgroups: number,
    label: string,
  ) {
    const group = gpu.createBindGroup({
      layout,
      entries: resources.map((value, binding) => ({ binding, resource: { buffer: value.gpu } })),
    });
    const pass = encoder.beginComputePass({
      timestampWrites: context.profiling.timestampWrites(encoder, label),
    });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(workgroups);
    pass.end();
  }
  async function apply(
    setup: FlowWebGpuSetup,
    serial: number,
    effect: FlowWebGpuMetadata['particleEffect'],
    passes: readonly Pass[],
    base?: State,
  ) {
    const count = setup.definition.tracers?.tracerCount ?? 0;
    checkSize(count);
    let particles = base?.particles;
    if (passes.length) {
      const temporary: Buffer[] = [];
      const transient = (size: number, uniform = false) => {
        const value = allocate(size, uniform);
        temporary.push(value);
        return value;
      };
      try {
        await context.run(async () => {
          await pipelines();
          alive();
          for (const value of Array.from(pool)) {
            if (value.options.size !== count * 16) {
              drop(value);
            }
          }
          const dummy = transient(16),
            velocity = transient(8);
          const encoder = gpu.createCommandEncoder();
          for (const plan of passes) {
            const uniform = transient(64, true);
            uniform.write(new Uint8Array(plan.parameters));
            stats.parameterUploadBytes += 64;
            // A kernel cannot read and write one buffer, so substeps alternate between two.
            let output = [...pool].find((value) => value !== particles);
            if (!output) {
              output = allocate(count * 16);
              pool.add(output);
            }
            dispatch(
              encoder,
              plan.reset ? resetPipeline! : integratePipeline!,
              kernelLayout!,
              [uniform, particles ?? dummy, output, velocity],
              Math.ceil(count / 64),
              plan.reset ? 'flow.reset' : 'flow.advance',
            );
            if (plan.reset) {
              stats.resetPasses++;
            } else {
              stats.integrationPasses++;
            }
            particles = output;
          }
          context.submit(encoder);
        });
      } finally {
        for (const value of temporary) {
          drop(value);
        }
      }
    }
    alive();
    state = {
      metadata: Object.freeze({
        ...setup,
        serial,
        initialized: particles !== undefined,
        particleEffect: effect,
      }),
      particles,
      span:
        particles &&
        Object.freeze({
          buffer: particles.gpu,
          byteOffset: 0,
          byteLength: count * 16,
          count,
          strideBytes: 16,
          coordinates: 'world-x-right-y-down',
          bounds: 'unit-square',
          layout: 'xy-age-flags',
        }),
    };
  }
  return {
    get stats() {
      return { ...stats };
    },
    reset(input) {
      ready();
      const setup = snapshot(input),
        plan = lowerFlowReset(setup.definition, setup.frame, setup.samples);
      const active = setup.enabled && plan.allocateTracerState;
      return apply(
        setup,
        0,
        !plan.allocateTracerState ? 'absent' : active ? 'reset' : 'deferred-reset',
        active ? [{ parameters: plan.parameters, reset: true }] : [],
      );
    },
    edit(input) {
      ready();
      const base = current(),
        setup = snapshot(input),
        a = base.metadata;
      if (setup.time !== a.time) {
        throw Error('Flow edit must retain parent scene time');
      }
      lowerFlowEdit(a.definition, setup.definition, a.frame, setup.frame, a.samples, setup.samples);
      const initialize = setup.enabled && setup.definition.tracers !== undefined && !base.particles;
      return apply(
        setup,
        a.serial,
        !setup.definition.tracers
          ? 'absent'
          : initialize
            ? 'reset'
            : base.particles
              ? 'preserve'
              : 'deferred-reset',
        initialize
          ? [
              {
                parameters: lowerFlowReset(setup.definition, setup.frame, setup.samples).parameters,
                reset: true,
              },
            ]
          : [],
        base,
      );
    },
    advance(input) {
      ready();
      const base = current(),
        a = base.metadata;
      keys(input, ['ticks', 'time']);
      finiteTime(input.time);
      if (!Array.isArray(input.ticks) || input.ticks.length < 1 || input.ticks.length > 6) {
        throw Error('Flow advance requires 1–6 explicit pre-tick frames/times');
      }
      const ticks = input.ticks.map((tick, index) => {
        keys(tick, ['frame', 'time']);
        finiteTime(tick.time);
        if (!sameTime(tick.time, a.time + index / 60)) {
          throw Error('Flow pre-tick time does not match parent fixed ticks');
        }
        return snapshot({
          definition: a.definition,
          frame: tick.frame,
          time: tick.time,
          samples: a.samples,
          enabled: a.enabled,
        });
      });
      if (!sameTime(input.time, a.time + ticks.length / 60)) {
        throw Error('Flow publication time does not match parent fixed ticks');
      }
      const last = ticks[ticks.length - 1],
        setup = snapshot({
          definition: a.definition,
          frame: last.frame,
          time: input.time,
          samples: a.samples,
          enabled: a.enabled,
        });
      let serial = a.serial;
      const passes: Pass[] = [];
      if (a.enabled && a.definition.tracers) {
        for (const tick of ticks) {
          const plan = lowerFlowAdvance(a.definition, serial, tick.frame, a.samples);
          serial = plan.committedSerial;
          passes.push(...plan.passes.map((parameters) => ({ parameters, reset: false })));
        }
      }
      return apply(
        setup,
        serial,
        !a.definition.tracers
          ? 'absent'
          : passes.length
            ? 'advance'
            : base.particles
              ? 'preserve'
              : 'deferred-reset',
        passes,
        base,
      );
    },
    metadata() {
      return current().metadata;
    },
    output() {
      return current().span;
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      context.deferCleanup(cleanup);
    },
  };
}
