import { bind, createBindGroupLayout, type Buffer } from 'vgpu/core';

import { FIELD_GPU_SAMPLE_ABI, fieldGpuKindCode, type FieldGpuRootSpan } from './field-gpu-layout';
import { fieldDispatchWorkgroups, pruneWgsl, type FieldWgslPreparation } from './field-wgsl';
import { createPipelineCache, programCacheLimit } from './pipeline-cache';
import type { WebGpuContext } from './webgpu-context';

type FieldWebGpuMetadata = Readonly<{
  sampleCount: number;
  invocationCount: number;
  outputBufferByteLength: number;
  physicalOutputBufferByteLength: number;
  roots: FieldWgslPreparation['roots'];
  requests: FieldWgslPreparation['requests'];
  residentInputs: FieldWgslPreparation['residentInputs'];
  sampleAbi: typeof FIELD_GPU_SAMPLE_ABI;
}>;
export type FieldWebGpuStats = Readonly<{
  backend: 'webgpu';
  compileCount: number;
  parameterUploadBytes: number;
  inputUploadBytes: 0;
  nativeCpuSamples: 0;
  liveBuffers: number;
  liveBufferBytes: number;
  peakBufferBytes: number;
  livePipelines: number;
}>;
export interface FieldWebGpu {
  /** Reserves all bindings and validates the evaluation before an accepted field is overwritten. */
  admitEvaluation(
    preparation: FieldWgslPreparation,
    residentInput?: GPUBuffer,
    gridOutputs?: GPUBuffer,
  ): Promise<Readonly<{ output(index: number): FieldGpuRootSpan; submit(): void; release(): void }>>;
  /** Checks and snapshots the program before live input and grid writes supply its bindings. */
  prepareEvaluation(
    preparation: FieldWgslPreparation,
  ): (residentInput?: GPUBuffer, gridOutputs?: GPUBuffer) => Promise<void>;
  /**
   * Evaluates in place: spans and parameters from an earlier call read the new values, or are retired
   * when the size changes. Caller retains an immutable resident buffer until this promise settles.
   */
  evaluate(
    preparation: FieldWgslPreparation,
    residentInput?: GPUBuffer,
    gridOutputs?: GPUBuffer,
  ): Promise<void>;
  /** Whether `evaluate` of a program with this code starts without waiting on a compile. */
  ready(code: string): boolean;
  /**
   * Compiles a program's pipeline while the drawn one keeps evaluating. Resolves when it is ready and rejects if the
   * driver refuses it; the next ask retries.
   */
  compile(code: string): Promise<void>;
  /** A fresh span per evaluation: view geometry treats a new span as new field values. */
  output(rootIndex: number): FieldGpuRootSpan;
  parameters(): GPUBuffer;
  dispose(): void;
  readonly stats: FieldWebGpuStats;
  readonly capabilities: Readonly<{
    backend: 'webgpu';
    maxBufferBytes: number;
    maxStorageBindingBytes: number;
    maxWorkgroupsPerDimension: number;
    workgroupSize: 64;
  }>;
}

const integer = (value: number) => Number.isSafeInteger(value) && value >= 0;

/** One program/resource owner, borrowing context failure and native lifetime boundaries. */
export function createFieldWebGpu(context: WebGpuContext): FieldWebGpu {
  context.assertAlive();
  const device = context.device,
    gpu = device.gpu,
    limits = context.capabilities.limits;
  const capabilities = Object.freeze({
    backend: 'webgpu' as const,
    maxBufferBytes: limits.maxBufferSize,
    maxStorageBindingBytes: limits.maxStorageBufferBindingSize,
    maxWorkgroupsPerDimension: limits.maxComputeWorkgroupsPerDimension,
    workgroupSize: 64 as const,
  });
  if (
    limits.maxStorageBuffersPerShaderStage < 4 ||
    limits.maxComputeInvocationsPerWorkgroup < 64 ||
    limits.maxComputeWorkgroupSizeX < 64
  ) {
    throw Error('WebGPU limits cannot support the four-binding field program');
  }
  const stats = {
    backend: 'webgpu' as const,
    compileCount: 0,
    parameterUploadBytes: 0,
    inputUploadBytes: 0 as const,
    nativeCpuSamples: 0 as const,
    liveBuffers: 0,
    liveBufferBytes: 0,
    peakBufferBytes: 0,
    livePipelines: 0,
  };
  const buffers = new Set<Buffer>();
  let disposed = false,
    cleaned = false,
    detach = () => {};
  let params: Buffer | undefined, dummy: Buffer | undefined;
  let output: Buffer | undefined;
  let spans: readonly FieldGpuRootSpan[] = [];
  let layout: GPUBindGroupLayout | undefined, pipelineLayout: GPUPipelineLayout | undefined;
  /** Newest programs: the drawn one, the edit compiling ahead of it, and the ones a held Undo replays. */
  const pipelines = createPipelineCache(async (code) => {
    layout ??= createBindGroupLayout(device, {
      entries: [
        bind.readonlyStorage(0, 'compute', { minBindingSize: 4 }),
        bind.readonlyStorage(1, 'compute', { minBindingSize: 4 }),
        bind.storage(2, 'compute', { minBindingSize: 16 }),
        bind.readonlyStorage(3, 'compute', { minBindingSize: 4 }),
      ],
    });
    pipelineLayout ??= gpu.createPipelineLayout({ bindGroupLayouts: [layout] });
    const pipeline = await gpu.createComputePipelineAsync({
      layout: pipelineLayout,
      compute: { module: device.createShader(pruneWgsl(code, ['main'])).gpu, entryPoint: 'main' },
    });
    stats.compileCount++;
    return pipeline;
  }, programCacheLimit);
  function alive() {
    if (disposed) {
      throw Error('Field GPU evaluator disposed');
    }
    context.assertAlive();
  }
  function allocate(size: number): Buffer {
    const buffer = device.createBuffer({ size, usage: ['storage', 'copy_dst', 'copy_src'] });
    buffers.add(buffer);
    stats.liveBuffers++;
    stats.liveBufferBytes += size;
    stats.peakBufferBytes = Math.max(stats.peakBufferBytes, stats.liveBufferBytes);
    return buffer;
  }
  function drop(buffer: Buffer | undefined) {
    if (buffer && buffers.delete(buffer)) {
      buffer.destroy();
      stats.liveBuffers--;
      stats.liveBufferBytes -= buffer.options.size;
    }
  }
  function cleanup() {
    if (cleaned) {
      return;
    }
    cleaned = true;
    for (const buffer of buffers) {
      drop(buffer);
    }
    spans = [];
    params = dummy = output = undefined;
    layout = pipelineLayout = undefined;
    pipelines.clear();
    detach();
  }
  detach = context.onDispose(() => {
    disposed = true;
    cleanup();
  });
  function snapshot(preparation: FieldWgslPreparation) {
    if (
      !(preparation.params instanceof Uint32Array) ||
      !(preparation.params.buffer instanceof ArrayBuffer) ||
      !preparation.params.length ||
      typeof preparation.code !== 'string' ||
      !preparation.code ||
      typeof preparation.topologyKey !== 'string'
    ) {
      throw Error('Expected actual field WGSL preparation with ArrayBuffer-backed Uint32 parameters');
    }
    const words = new Uint32Array(preparation.params);
    const metadata: FieldWebGpuMetadata = {
      ...structuredClone({
        roots: preparation.roots,
        requests: preparation.requests,
        residentInputs: preparation.residentInputs,
      }),
      sampleCount: preparation.sampleCount,
      invocationCount: preparation.invocationCount,
      outputBufferByteLength: preparation.outputBufferByteLength,
      physicalOutputBufferByteLength: Math.max(
        FIELD_GPU_SAMPLE_ABI.sampleStrideBytes,
        preparation.outputBufferByteLength,
      ),
      sampleAbi: FIELD_GPU_SAMPLE_ABI,
    };
    if (
      !integer(metadata.sampleCount) ||
      !integer(metadata.invocationCount) ||
      metadata.invocationCount > 0xffffffff ||
      words[0] !== metadata.invocationCount ||
      metadata.outputBufferByteLength !== metadata.sampleCount * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes ||
      !integer(preparation.inputBufferByteLength) ||
      preparation.inputBufferByteLength < 4 ||
      preparation.inputBufferByteLength % 4 ||
      preparation.workgroupCount !== Math.ceil(metadata.invocationCount / 64)
    ) {
      throw Error('Inconsistent field preparation counts/byte requirements');
    }
    const defaultDispatch = fieldDispatchWorkgroups(metadata.invocationCount);
    if (
      !Array.isArray(preparation.dispatchWorkgroups) ||
      preparation.dispatchWorkgroups.length !== 2 ||
      preparation.dispatchWorkgroups[0] !== defaultDispatch[0] ||
      preparation.dispatchWorkgroups[1] !== defaultDispatch[1]
    ) {
      throw Error('Inconsistent field 2D dispatch dimensions');
    }
    const dispatchWorkgroups = fieldDispatchWorkgroups(
      metadata.invocationCount,
      capabilities.maxWorkgroupsPerDimension,
    );
    const maxBinding = Math.min(capabilities.maxBufferBytes, capabilities.maxStorageBindingBytes);
    for (const [label, bytes] of [
      ['parameters', words.byteLength],
      ['outputs', metadata.physicalOutputBufferByteLength],
      ['resident inputs', preparation.inputBufferByteLength],
    ] as const) {
      if (!integer(bytes) || bytes > maxBinding) {
        throw Error(
          `Field ${label} require ${bytes} bytes; actual buffer/storage-binding cap is ${maxBinding}`,
        );
      }
    }
    if (
      !Array.isArray(metadata.roots) ||
      !Array.isArray(metadata.requests) ||
      !Array.isArray(metadata.residentInputs)
    ) {
      throw Error('Field preparation root/request/resident metadata must be arrays');
    }
    let offset = 0;
    for (const root of metadata.roots as FieldWgslPreparation['roots']) {
      if (
        !integer(root.lattice.nx) ||
        !integer(root.lattice.ny) ||
        root.lattice.nx < 2 ||
        root.lattice.ny < 2 ||
        root.sampleCount !== root.lattice.nx * root.lattice.ny ||
        root.sampleOffset !== offset
      ) {
        throw Error('Inconsistent field native root spans');
      }
      fieldGpuKindCode(root.nativeOutput.nativeKind);
      offset += root.sampleCount;
    }
    if (offset !== metadata.sampleCount) {
      throw Error('Field native root spans do not match the output sample count');
    }
    for (const request of metadata.requests) {
      if (!integer(request.nativeRoot) || request.nativeRoot >= metadata.roots.length) {
        throw Error('Field request points outside the native roots');
      }
    }
    if (!metadata.residentInputs.length && preparation.inputBufferByteLength !== 4) {
      throw Error('Native-only field preparation must require only the minimal 4-byte dummy input');
    }
    return {
      code: preparation.code,
      words,
      metadata,
      inputBytes: preparation.inputBufferByteLength,
      gridOutputBytes: preparation.gridOutputBufferByteLength,
      workgroups: preparation.workgroupCount,
      dispatchWorkgroups,
    };
  }
  type EvaluationSnapshot = ReturnType<typeof snapshot>;
  async function admit(
    prepared: EvaluationSnapshot,
    residentInput: GPUBuffer | undefined,
    gridOutputs: GPUBuffer | undefined,
  ) {
    alive();
    const needsInput = prepared.metadata.residentInputs.length > 0;
    const needsGrids = prepared.gridOutputBytes > 4;
    if (
      needsInput &&
      (!residentInput || residentInput.size < prepared.inputBytes || (residentInput.usage & 0x80) === 0)
    ) {
      throw Error(
        'Field resident input requires a live STORAGE GPUBuffer covering the complete declared input span',
      );
    }
    if (
      needsGrids &&
      (!gridOutputs || gridOutputs.size < prepared.gridOutputBytes || (gridOutputs.usage & 0x80) === 0)
    ) {
      throw Error('Field grid samples require a live STORAGE GPUBuffer covering every published grid value');
    }
    const input = needsInput ? residentInput : undefined;
    const grids = needsGrids ? gridOutputs : undefined;
    const pipeline = await pipelines.get(prepared.code);
    const made: Buffer[] = [];
    const reserve = (bytes: number) => {
      const buffer = allocate(bytes);
      made.push(buffer);
      return buffer;
    };
    const release = () => made.splice(0).forEach(drop);
    const growsOutput = output?.options.size !== prepared.metadata.physicalOutputBufferByteLength;
    const growsParams = !params || params.options.size < prepared.words.byteLength;
    const growsDummy = (!input || !grids) && !dummy;
    try {
      const grows = growsOutput || growsParams || growsDummy;
      if (grows) {
        gpu.pushErrorScope('out-of-memory');
      }
      let nextOutput: Buffer, nextParams: Buffer, nextDummy: Buffer | undefined;
      let failed: GPUError | null = null;
      try {
        nextOutput = growsOutput ? reserve(prepared.metadata.physicalOutputBufferByteLength) : output!;
        nextParams = growsParams ? reserve(prepared.words.byteLength) : params!;
        nextDummy = growsDummy ? reserve(4) : dummy;
      } finally {
        if (grows) {
          failed = await gpu.popErrorScope();
        }
      }
      if (failed) {
        throw Error(`Field buffers could not be reserved: ${failed.message}`);
      }
      const group = gpu.createBindGroup({
        layout: layout!,
        entries: [
          { binding: 0, resource: { buffer: nextParams.gpu } },
          { binding: 1, resource: { buffer: input ?? nextDummy!.gpu, size: prepared.inputBytes } },
          { binding: 2, resource: { buffer: nextOutput.gpu } },
          { binding: 3, resource: { buffer: grids ?? nextDummy!.gpu } },
        ],
      });
      const nextSpans = Object.freeze(
        prepared.metadata.roots.map((root) =>
          Object.freeze({
            buffer: nextOutput.gpu,
            sampleOffset: root.sampleOffset,
            lattice: Object.freeze({ ...root.lattice }),
            kind: fieldGpuKindCode(root.nativeOutput.nativeKind),
          }),
        ),
      );
      return {
        output(index: number) {
          const span = nextSpans[index];
          if (!span) {
            throw Error('Field source root was not prepared');
          }
          return span;
        },
        submit() {
          alive();
          nextParams.write(prepared.words);
          stats.parameterUploadBytes += prepared.words.byteLength;
          const encoder = gpu.createCommandEncoder();
          if (prepared.workgroups) {
            const pass = encoder.beginComputePass({
              timestampWrites: context.profiling.timestampWrites(encoder, 'field.evaluate'),
            });
            pass.setPipeline(pipeline);
            pass.setBindGroup(0, group);
            pass.dispatchWorkgroups(prepared.dispatchWorkgroups[0], prepared.dispatchWorkgroups[1]);
            pass.end();
          }
          context.submit(encoder);
          if (growsOutput) {
            drop(output);
          }
          if (growsParams) {
            drop(params);
          }
          output = nextOutput;
          params = nextParams;
          dummy = nextDummy;
          spans = nextSpans;
          made.length = 0;
        },
        release,
      };
    } catch (error) {
      release();
      throw error;
    }
  }
  const prepareEvaluation: FieldWebGpu['prepareEvaluation'] = (preparation) => {
    alive();
    const prepared = snapshot(preparation);
    return (residentInput, gridOutputs) =>
      context.run(async () => {
        const evaluation = await admit(prepared, residentInput, gridOutputs);
        try {
          evaluation.submit();
        } finally {
          evaluation.release();
        }
      });
  };
  return {
    get stats() {
      return { ...stats, livePipelines: pipelines.size };
    },
    get capabilities() {
      return capabilities;
    },
    ready(code) {
      return !disposed && pipelines.ready(code);
    },
    async compile(code) {
      alive();
      await pipelines.get(code);
    },
    prepareEvaluation,
    admitEvaluation(preparation, residentInput, gridOutputs) {
      context.assertIdle();
      return admit(snapshot(preparation), residentInput, gridOutputs);
    },
    async evaluate(preparation, residentInput, gridOutputs) {
      await prepareEvaluation(preparation)(residentInput, gridOutputs);
    },
    output(rootIndex) {
      alive();
      const span = spans[rootIndex];
      if (!span) {
        throw Error('Native root index outside field GPU output');
      }
      return span;
    },
    parameters() {
      alive();
      if (!params) {
        throw Error('No field GPU output yet');
      }
      return params.gpu;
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
