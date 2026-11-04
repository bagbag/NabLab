import { bind, createBindGroupLayout, type Buffer } from 'vgpu/core';

import type { CompositionFrame } from '../composition';
import { copyFlowDefinition, type FlowDefinition } from '../model/flow-field';
import { flowComputeWgsl } from './flow-compute';
import { lowerFlowAdvance, lowerFlowEdit, lowerFlowReset } from './flow-plan';
import type { WebGpuContext } from './webgpu-context';

declare const flowCandidateBrand: unique symbol;
export type FlowWebGpuCandidate = Readonly<{ [flowCandidateBrand]: true }>;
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
  /** Default true: wait for the GPU particle status. Playing frames pass false and never wait. */
  readStatus?: boolean;
}>;
export type FlowWebGpuMetadata = Readonly<
  FlowWebGpuSetup & {
    serial: number;
    initialized: boolean;
    particleEffect: 'absent' | 'reset' | 'deferred-reset' | 'preserve' | 'advance';
  }
>;
/** Borrowed until the next accepted stage or disposal; never write through this span. */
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
  stageCount: number;
  acceptCount: number;
  resetPasses: number;
  integrationPasses: number;
  validationPasses: number;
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
  stageReset(setup: FlowWebGpuSetup): Promise<FlowWebGpuCandidate>;
  /** Producer/frame/analysis/enabled edits preserve state; tracer settings require stageReset. */
  stageEdit(setup: FlowWebGpuSetup): Promise<FlowWebGpuCandidate>;
  stageAdvance(advance: FlowWebGpuAdvance): Promise<FlowWebGpuCandidate>;
  candidateMetadata(candidate: FlowWebGpuCandidate): FlowWebGpuMetadata;
  candidateOutput(candidate: FlowWebGpuCandidate): FlowWebGpuParticleSpan | undefined;
  /** No GPU calls, allocation, or failure checks after token validation: parent owns publication. */
  accept(candidate: FlowWebGpuCandidate): FlowWebGpuMetadata;
  abort(candidate: FlowWebGpuCandidate): void;
  committedMetadata(): FlowWebGpuMetadata;
  committedOutput(): FlowWebGpuParticleSpan | undefined;
  readonly stats: FlowWebGpuStats;
  dispose(): void;
}

// A bounded observation of stored state, not a replacement integrator. The accepted
// kernel deliberately respawns nonfinite trajectories; only invalid OUTPUT rejects.
const particleStatusWgsl = /* wgsl */ `
@group(0) @binding(0) var<storage, read> particles: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read_write> status: atomic<u32>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) invocation: vec3<u32>) {
  let id = invocation.x;
  if (id >= arrayLength(&particles)) { return; }
  let p = particles[id];
  if (!all(p.xy >= vec2<f32>(0.0)) || !all(p.xy <= vec2<f32>(1.0))
      || !(p.z >= 0.0 && p.z <= 30.0)
      || !(p.w == 0.0 || p.w == 1.0 || p.w == 2.0 || p.w == 3.0)) {
    atomicOr(&status, 1u);
  }
}`;
type State = { metadata: FlowWebGpuMetadata; particles?: Buffer; span?: FlowWebGpuParticleSpan };
type Pending = State & { token: FlowWebGpuCandidate };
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
    stageCount: 0,
    acceptCount: 0,
    resetPasses: 0,
    integrationPasses: 0,
    validationPasses: 0,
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
    staging = false,
    detach = () => {};
  let committed: State | undefined, pending: Pending | undefined;
  let kernelLayout: GPUBindGroupLayout | undefined, statusLayout: GPUBindGroupLayout | undefined;
  let resetPipeline: GPUComputePipeline | undefined,
    integratePipeline: GPUComputePipeline | undefined,
    statusPipeline: GPUComputePipeline | undefined;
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
    committed = pending = undefined;
    kernelLayout = statusLayout = undefined;
    resetPipeline = integratePipeline = statusPipeline = undefined;
    stats.livePipelines = 0;
    detach();
  }
  detach = context.onDispose(() => {
    disposed = true;
    cleanup();
  });
  function current(): State {
    alive();
    if (!committed) {
      throw Error('Flow requires an accepted reset');
    }
    return committed;
  }
  function candidate(token: FlowWebGpuCandidate): Pending {
    if (!pending || pending.token !== token) {
      throw Error('Stale or wrong-owner Flow candidate');
    }
    return pending;
  }
  function ready() {
    alive();
    context.assertIdle();
    if (pending || staging) {
      throw Error('Flow candidate pending: accept or abort before staging another');
    }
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
    if (resetPipeline && integratePipeline && statusPipeline) {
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
    const sLayout = createBindGroupLayout(device, {
      entries: [
        bind.readonlyStorage(0, 'compute', { minBindingSize: 16 }),
        bind.storage(1, 'compute', { minBindingSize: 4 }),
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
    const status = await gpu.createComputePipelineAsync({
      layout: gpu.createPipelineLayout({ bindGroupLayouts: [sLayout] }),
      compute: { module: device.createShader(particleStatusWgsl).gpu, entryPoint: 'main' },
    });
    kernelLayout = kLayout;
    statusLayout = sLayout;
    resetPipeline = reset;
    integratePipeline = integrate;
    statusPipeline = status;
    stats.compileCount += 3;
    stats.livePipelines = 3;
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
  async function stage(
    setup: FlowWebGpuSetup,
    serial: number,
    effect: FlowWebGpuMetadata['particleEffect'],
    passes: readonly Pass[],
    base?: State,
    readStatus = true,
  ) {
    const count = setup.definition.tracers?.tracerCount ?? 0;
    checkSize(count);
    staging = true;
    let particles = base?.particles;
    const temporary: Buffer[] = [],
      touched = new Set<Buffer>();
    try {
      if (passes.length) {
        await context.run((scope) =>
          scope(async () => {
            await pipelines();
            alive();
            // Only the accepted particle buffer is protected. Aborted candidates are
            // scratch; at most two scratch buffers plus the accepted state are resident.
            for (const value of Array.from(pool)) {
              if (value !== committed?.particles && value.options.size !== count * 16) {
                drop(value);
              }
            }
            const scratch = [...pool].filter((value) => value !== committed?.particles);
            const needed = passes.length > 1 ? 2 : 1;
            while (scratch.length < needed) {
              const value = allocate(count * 16);
              pool.add(value);
              scratch.push(value);
              touched.add(value);
            }
            function transient(size: number, uniform = false) {
              const value = allocate(size, uniform);
              temporary.push(value);
              return value;
            }
            const dummy = transient(16),
              velocity = transient(8),
              status = transient(4);
            const encoder = gpu.createCommandEncoder();
            encoder.clearBuffer(status.gpu);
            for (let index = 0; index < passes.length; index++) {
              const plan = passes[index],
                uniform = transient(64, true);
              uniform.write(new Uint8Array(plan.parameters));
              stats.parameterUploadBytes += 64;
              const output = scratch[index % needed];
              touched.add(output);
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
            if (readStatus) {
              dispatch(
                encoder,
                statusPipeline!,
                statusLayout!,
                [particles!, status],
                Math.ceil(count / 64),
                'flow.validate',
              );
              stats.validationPasses++;
            }
            context.submit(encoder);
            if (readStatus) {
              // Buffer.read owns one transient four-byte staging allocation.
              stats.liveBuffers++;
              stats.liveBufferBytes += 4;
              stats.peakBufferBytes = Math.max(stats.peakBufferBytes, stats.liveBufferBytes);
              try {
                const result = await status.read(4);
                stats.readbackBytes += 4;
                if (new DataView(result).getUint32(0, true) !== 0) {
                  throw Error('Flow candidate rejected: invalid GPU particle status');
                }
              } finally {
                stats.liveBuffers--;
                stats.liveBufferBytes -= 4;
              }
            }
          }),
        );
      }
      alive();
      const metadata: FlowWebGpuMetadata = Object.freeze({
        ...setup,
        serial,
        initialized: particles !== undefined,
        particleEffect: effect,
      });
      const span: FlowWebGpuParticleSpan | undefined =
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
        });
      const token = Object.freeze({}) as FlowWebGpuCandidate;
      pending = { token, metadata, particles, span };
      stats.stageCount++;
      return token;
    } catch (error) {
      // Invalid resource handles must not enter the reusable pool. Accepted state
      // has never been an output and survives any failure of this candidate.
      for (const value of touched) {
        drop(value);
      }
      throw error;
    } finally {
      for (const value of temporary) {
        drop(value);
      }
      staging = false;
    }
  }
  return {
    get stats() {
      return { ...stats };
    },
    stageReset(input) {
      ready();
      const setup = snapshot(input),
        plan = lowerFlowReset(setup.definition, setup.frame, setup.samples);
      const active = setup.enabled && plan.allocateTracerState;
      return stage(
        setup,
        0,
        !plan.allocateTracerState ? 'absent' : active ? 'reset' : 'deferred-reset',
        active ? [{ parameters: plan.parameters, reset: true }] : [],
      );
    },
    stageEdit(input) {
      ready();
      const base = current(),
        setup = snapshot(input),
        a = base.metadata;
      if (setup.time !== a.time) {
        throw Error('Flow edit must retain parent scene time');
      }
      lowerFlowEdit(a.definition, setup.definition, a.frame, setup.frame, a.samples, setup.samples);
      const initialize = setup.enabled && setup.definition.tracers !== undefined && !base.particles;
      return stage(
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
    stageAdvance(input) {
      ready();
      const base = current(),
        a = base.metadata;
      keys(input, ['ticks', 'time', 'readStatus']);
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
      return stage(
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
        input.readStatus,
      );
    },
    candidateMetadata(token) {
      return candidate(token).metadata;
    },
    candidateOutput(token) {
      return candidate(token).span;
    },
    accept(token) {
      const value = candidate(token);
      committed = value;
      pending = undefined;
      stats.acceptCount++;
      return value.metadata;
    },
    abort(token) {
      candidate(token);
      pending = undefined;
    },
    committedMetadata() {
      return current().metadata;
    },
    committedOutput() {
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
