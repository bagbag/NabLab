import { bind, createBindGroupLayout, type Buffer } from 'vgpu/core';

import { FIELD_GPU_SAMPLE_ABI, fieldGpuKindCode, type FieldGpuRootSpan } from './field-gpu-layout';
import { fieldDispatchWorkgroups, type FieldWgslPreparation } from './field-wgsl';
import type { WebGpuContext } from './webgpu-context';

declare const fieldCandidateBrand: unique symbol;
export type FieldWebGpuCandidate = Readonly<{ [fieldCandidateBrand]: true }>;
export type FieldWebGpuMetadata = Readonly<{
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
  stageCount: number;
  acceptCount: number;
  compileCount: number;
  parameterUploadBytes: number;
  inputUploadBytes: 0;
  readbackBytes: number;
  nativeCpuSamples: 0;
  liveBuffers: number;
  liveBufferBytes: number;
  peakBufferBytes: number;
  livePipelines: number;
}>;
export interface FieldWebGpu {
  /** Caller retains an immutable resident buffer from entry until this promise settles. */
  stage(
    preparation: FieldWgslPreparation,
    residentInput?: GPUBuffer,
    options?: { readStatus?: boolean },
  ): Promise<FieldWebGpuCandidate>;
  /** Native frames retain GPU sample flags and skip CPU numeric-status acceptance. */
  stageNativeFrame(
    preparation: FieldWgslPreparation,
    residentInput?: GPUBuffer,
  ): Promise<FieldWebGpuCandidate>;
  candidateMetadata(candidate: FieldWebGpuCandidate): FieldWebGpuMetadata;
  candidateOutputSpan(candidate: FieldWebGpuCandidate, rootIndex: number): FieldGpuRootSpan;
  candidateParameters(candidate: FieldWebGpuCandidate): GPUBuffer;
  accept(candidate: FieldWebGpuCandidate): FieldWebGpuMetadata;
  abort(candidate: FieldWebGpuCandidate): void;
  committedMetadata(): FieldWebGpuMetadata;
  committedOutput(rootIndex: number): FieldGpuRootSpan;
  /** Read-only until the next successful accept or disposal; staging/rejection preserves it. */
  committedParameters(): GPUBuffer;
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

type Output = {
  buffer: Buffer;
  parameters: Buffer;
  metadata: FieldWebGpuMetadata;
  spans: readonly FieldGpuRootSpan[];
};
type Pending = Output & { token: FieldWebGpuCandidate; acceptedMetadata: FieldWebGpuMetadata };
const copyMetadata = (value: FieldWebGpuMetadata): FieldWebGpuMetadata => ({
  ...structuredClone(value),
  sampleAbi: FIELD_GPU_SAMPLE_ABI,
});
const integer = (value: number) => Number.isSafeInteger(value) && value >= 0;

/** One program/resource owner, borrowing context failure, scope and native lifetime boundaries. */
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
    stageCount: 0,
    acceptCount: 0,
    compileCount: 0,
    parameterUploadBytes: 0,
    inputUploadBytes: 0 as const,
    readbackBytes: 0,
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
  let params: Buffer | undefined,
    status: Buffer | undefined,
    dummy: Buffer | undefined,
    scratch: Buffer | undefined;
  let committed: Output | undefined, pending: Pending | undefined;
  let layout: GPUBindGroupLayout | undefined, pipelineLayout: GPUPipelineLayout | undefined;
  let pipeline: GPUComputePipeline | undefined,
    pipelineCode = '',
    pipelineKey = '';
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
    committed = pending = undefined;
    params = status = dummy = scratch = undefined;
    layout = pipelineLayout = undefined;
    pipeline = undefined;
    pipelineCode = pipelineKey = '';
    stats.livePipelines = 0;
    detach();
  }
  detach = context.onDispose(() => {
    disposed = true;
    cleanup();
  });
  function requireCandidate(token: FieldWebGpuCandidate): Pending {
    alive();
    if (!pending || pending.token !== token) {
      throw Error('Stale or wrong-owner field GPU candidate');
    }
    return pending;
  }
  function requireCommitted(): Output {
    alive();
    if (!committed) {
      throw Error('No accepted field GPU output');
    }
    return committed;
  }
  function span(output: Output, index: number): FieldGpuRootSpan {
    if (!Number.isInteger(index) || index < 0 || index >= output.metadata.roots.length) {
      throw Error(
        'Native root index outside field GPU output; validation-only programs have no output spans',
      );
    }
    return output.spans[index];
  }
  function snapshot(preparation: FieldWgslPreparation, residentInput?: GPUBuffer) {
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
      preparation.numericStatusByteLength !== 4 ||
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
        !integer(root.samples) ||
        root.samples < 2 ||
        root.sampleCount !== root.samples ** 2 ||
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
    if (metadata.residentInputs.length) {
      if (
        !residentInput ||
        residentInput.size < preparation.inputBufferByteLength ||
        (residentInput.usage & 0x80) === 0
      ) {
        throw Error(
          'Field resident input requires a live STORAGE GPUBuffer covering the complete declared input span',
        );
      }
    } else if (preparation.inputBufferByteLength !== 4) {
      throw Error('Native-only field preparation must require only the minimal 4-byte dummy input');
    }
    return {
      code: preparation.code,
      key: preparation.topologyKey,
      words,
      metadata,
      inputBytes: preparation.inputBufferByteLength,
      input: metadata.residentInputs.length ? residentInput : undefined,
      workgroups: preparation.workgroupCount,
      dispatchWorkgroups,
    };
  }
  async function stageCandidate(
    preparation: FieldWgslPreparation,
    residentInput: GPUBuffer | undefined,
    readStatus: boolean,
  ): Promise<FieldWebGpuCandidate> {
    alive();
    context.assertIdle();
    if (pending) {
      throw Error('Field GPU candidate pending: accept or abort it before staging another');
    }
    const prepared = snapshot(preparation, residentInput);
    let output: Buffer | undefined,
      nextPipeline = pipeline,
      newPipeline = false;
    return context.run(async (scope) => {
      try {
        await scope(async () => {
          if (!layout) {
            layout = createBindGroupLayout(device, {
              entries: [
                bind.readonlyStorage(0, 'compute', { minBindingSize: 4 }),
                bind.readonlyStorage(1, 'compute', { minBindingSize: 4 }),
                bind.storage(2, 'compute', { minBindingSize: 16 }),
                bind.storage(3, 'compute', { minBindingSize: 4 }),
              ],
            });
            pipelineLayout = gpu.createPipelineLayout({ bindGroupLayouts: [layout] });
          }
          if (!nextPipeline || prepared.code !== pipelineCode || prepared.key !== pipelineKey) {
            const shader = device.createShader(prepared.code);
            nextPipeline = await gpu.createComputePipelineAsync({
              layout: pipelineLayout!,
              compute: { module: shader.gpu, entryPoint: 'main' },
            });
            newPipeline = true;
            stats.livePipelines++;
            stats.compileCount++;
          }
          if (scratch && scratch.options.size !== prepared.metadata.physicalOutputBufferByteLength) {
            drop(scratch);
            scratch = undefined;
          }
          output = scratch ?? allocate(prepared.metadata.physicalOutputBufferByteLength);
          scratch = undefined;
          if (!params || params.options.size < prepared.words.byteLength) {
            const next = allocate(prepared.words.byteLength);
            drop(params);
            params = next;
          }
          status ??= allocate(4);
          if (!prepared.input) {
            dummy ??= allocate(4);
          }
          params.write(prepared.words);
          stats.parameterUploadBytes += prepared.words.byteLength;
          const group = gpu.createBindGroup({
            layout: layout!,
            entries: [
              { binding: 0, resource: { buffer: params.gpu } },
              { binding: 1, resource: { buffer: prepared.input ?? dummy!.gpu, size: prepared.inputBytes } },
              { binding: 2, resource: { buffer: output.gpu } },
              { binding: 3, resource: { buffer: status.gpu } },
            ],
          });
          const encoder = gpu.createCommandEncoder();
          encoder.clearBuffer(status.gpu);
          if (prepared.workgroups) {
            const pass = encoder.beginComputePass({
              timestampWrites: context.profiling.timestampWrites(encoder, 'field.evaluate'),
            });
            pass.setPipeline(nextPipeline!);
            pass.setBindGroup(0, group);
            pass.dispatchWorkgroups(prepared.dispatchWorkgroups[0], prepared.dispatchWorkgroups[1]);
            pass.end();
          }
          context.submit(encoder);
          if (readStatus) {
            stats.liveBuffers++;
            stats.liveBufferBytes += 4;
            stats.peakBufferBytes = Math.max(stats.peakBufferBytes, stats.liveBufferBytes);
            try {
              const result = await status.read(4);
              stats.readbackBytes += 4;
              if (new DataView(result).getUint32(0, true) !== 0) {
                throw Error('Field candidate rejected by GPU numeric status');
              }
            } finally {
              stats.liveBuffers--;
              stats.liveBufferBytes -= 4;
            }
          }
        });
        alive();
        const token = Object.freeze({}) as FieldWebGpuCandidate,
          acceptedMetadata = copyMetadata(prepared.metadata);
        const spans: readonly FieldGpuRootSpan[] = Object.freeze(
          prepared.metadata.roots.map((root) =>
            Object.freeze({
              buffer: output!.gpu,
              sampleOffset: root.sampleOffset,
              n: root.samples,
              kind: fieldGpuKindCode(root.nativeOutput.nativeKind),
              frame: Object.freeze({ ...root.frame }),
            }),
          ),
        );
        pending = {
          token,
          buffer: output!,
          parameters: params!,
          metadata: prepared.metadata,
          spans,
          acceptedMetadata,
        };
        output = undefined;
        params = undefined;
        if (newPipeline) {
          if (pipeline) {
            stats.livePipelines--;
          }
          pipeline = nextPipeline;
          pipelineCode = prepared.code;
          pipelineKey = prepared.key;
        }
        stats.stageCount++;
        return token;
      } catch (error) {
        drop(output);
        output = undefined;
        drop(params);
        params = undefined;
        drop(status);
        status = undefined;
        drop(dummy);
        dummy = undefined;
        // An allocation/layout error can yield invalid handles without throwing synchronously.
        // Retire candidate-only handles; never disturb the accepted root buffer.
        if (newPipeline) {
          stats.livePipelines--;
        }
        if (!pipeline) {
          layout = pipelineLayout = undefined;
        }
        throw error;
      }
    });
  }
  return {
    get stats() {
      return { ...stats };
    },
    get capabilities() {
      return capabilities;
    },
    stage: (preparation, residentInput, options) =>
      stageCandidate(preparation, residentInput, options?.readStatus ?? true),
    stageNativeFrame: (preparation, residentInput) => stageCandidate(preparation, residentInput, false),
    candidateMetadata(token) {
      return copyMetadata(requireCandidate(token).metadata);
    },
    candidateOutputSpan(token, rootIndex) {
      return span(requireCandidate(token), rootIndex);
    },
    candidateParameters(token) {
      return requireCandidate(token).parameters.gpu;
    },
    accept(token) {
      context.assertIdle();
      const value = requireCandidate(token);
      scratch = committed?.buffer;
      params = committed?.parameters;
      committed = value;
      pending = undefined;
      stats.acceptCount++;
      return value.acceptedMetadata;
    },
    abort(token) {
      context.assertIdle();
      const value = requireCandidate(token);
      if (scratch) {
        drop(scratch);
      }
      scratch = value.buffer;
      params = value.parameters;
      pending = undefined;
    },
    committedMetadata() {
      return copyMetadata(requireCommitted().metadata);
    },
    committedOutput(rootIndex) {
      return span(requireCommitted(), rootIndex);
    },
    committedParameters() {
      return requireCommitted().parameters.gpu;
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
