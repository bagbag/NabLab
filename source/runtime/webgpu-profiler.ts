import type { FieldGeneration } from '../model/field-generation';

// Readbacks in flight. Every scalar channel's query encoders and every view's encoder take one per frame, and a map
// returns a frame or two later: four views drawing two quantities each starved 16, dropping every view capture.
export const STAGING_DEPTH = 64;
const MAX_PASSES_PER_ENCODER = 32;
const BYTES_PER_QUERY = 8;
const MAP_READ = 0x01;
const QUERY_RESOLVE = 0x200;
const COPY_SRC = 0x04;
const COPY_DST = 0x08;

export type WebGpuProfilerStamp = Readonly<{
  generation: FieldGeneration;
  time: number;
  commandId?: number;
}>;
export type WebGpuProfilerStatus = 'unsupported' | 'disabled' | 'enabled' | 'error' | 'disposed';
export type WebGpuProfilerSample = Readonly<{
  sequence: number;
  stamp?: WebGpuProfilerStamp;
  spans: readonly Readonly<{ label: string; milliseconds: number }>[];
  droppedPasses: number;
  /** Cumulative whole-sample drops since this profiler was created. */
  droppedSamples: number;
  status: 'complete' | 'partial' | 'dropped' | 'error';
  error?: string;
}>;

type StagingSlot = {
  buffer: GPUBuffer;
  state: 'free' | 'reserved' | 'mapping';
};
type Span = Readonly<{ label: string; beginning: number }>;
type Batch = {
  sequence: number;
  stamp?: WebGpuProfilerStamp;
  slot?: StagingSlot;
  spans: Span[];
  droppedPasses: number;
  error?: string;
};
type Resources = Readonly<{
  querySet: GPUQuerySet;
  resolve: GPUBuffer;
  slots: readonly StagingSlot[];
}>;

/** Optional async timestamp collection for native command encoders owned by WebGpuContext. */
export class WebGpuProfiler {
  private readonly supported: boolean;
  private readonly listeners = new Set<(sample: WebGpuProfilerSample) => void>();
  private readonly batches = new Map<GPUCommandEncoder, Batch>();
  private enabled = false;
  private disposed = false;
  private destroyed = false;
  private sequence = 0;
  private droppedSamples = 0;
  private pendingMaps = 0;
  private lastFailure: string | undefined;
  private resources: Resources | undefined;

  constructor(
    private readonly device: GPUDevice,
    private readonly onDrained: () => void,
  ) {
    this.supported = device.features.has('timestamp-query');
  }

  get status(): WebGpuProfilerStatus {
    if (this.disposed) {
      return 'disposed';
    }
    if (!this.supported) {
      return 'unsupported';
    }
    if (this.lastFailure) {
      return 'error';
    }
    return this.enabled ? 'enabled' : 'disabled';
  }

  /** Whether already-submitted samples have settled and retired profiler resources are safe to destroy. */
  get drained(): boolean {
    return this.disposed && this.pendingMaps === 0 && this.batches.size === 0 && this.resources === undefined;
  }

  setEnabled(enabled: boolean): void {
    if (this.disposed || !this.supported) {
      return;
    }
    this.enabled = enabled;
    if (enabled) {
      this.lastFailure = undefined;
    } else {
      this.retireIfIdle();
    }
  }

  setStamp(stamp: WebGpuProfilerStamp): void {
    if (this.disposed) {
      return;
    }
    if (!Number.isFinite(stamp.time)) {
      throw new Error('GPU profiling stamp time must be finite');
    }
    this.stamp = Object.freeze({
      generation: Object.freeze({ ...stamp.generation }),
      time: stamp.time,
      ...(stamp.commandId === undefined ? {} : { commandId: stamp.commandId }),
    });
  }
  private stamp: WebGpuProfilerStamp | undefined;

  onSample(listener: (sample: WebGpuProfilerSample) => void): () => void {
    if (this.disposed) {
      return () => undefined;
    }
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Returns pass timestamp writes for either a compute or render pass descriptor. */
  timestampWrites(encoder: GPUCommandEncoder, label: string): GPUComputePassTimestampWrites | undefined {
    if (!this.enabled || this.disposed || !this.supported) {
      return undefined;
    }
    let batch = this.batches.get(encoder);
    if (!batch) {
      batch = this.createBatch();
      this.batches.set(encoder, batch);
    }
    if (batch.error || !batch.slot) {
      batch.droppedPasses++;
      return undefined;
    }
    if (batch.spans.length >= MAX_PASSES_PER_ENCODER) {
      batch.droppedPasses++;
      return undefined;
    }
    const beginning = batch.spans.length * 2;
    batch.spans.push({ label, beginning });
    const resources = this.resources!;
    return {
      querySet: resources.querySet,
      beginningOfPassWriteIndex: beginning,
      endOfPassWriteIndex: beginning + 1,
    };
  }

  /** Finishes and submits one encoder, adding a separate ordered resolve/copy command buffer when timed. */
  submit(encoder: GPUCommandEncoder): void {
    const batch = this.batches.get(encoder);
    if (batch) {
      this.batches.delete(encoder);
    }
    let commandBuffer: GPUCommandBuffer;
    try {
      commandBuffer = encoder.finish();
    } catch (error) {
      if (batch) {
        this.failBatch(batch, error);
      }
      throw error;
    }
    let resolveCommandBuffer: GPUCommandBuffer | undefined;
    if (batch?.slot && batch.spans.length > 0 && !batch.error) {
      try {
        const resources = this.resources!,
          resolveEncoder = this.device.createCommandEncoder({ label: 'field.profile.resolve' });
        resolveEncoder.resolveQuerySet(resources.querySet, 0, batch.spans.length * 2, resources.resolve, 0);
        resolveEncoder.copyBufferToBuffer(
          resources.resolve,
          0,
          batch.slot.buffer,
          0,
          batch.spans.length * 2 * BYTES_PER_QUERY,
        );
        resolveCommandBuffer = resolveEncoder.finish();
      } catch (error) {
        batch.error = errorMessage(error);
      }
    }

    try {
      this.device.queue.submit(
        resolveCommandBuffer ? [commandBuffer, resolveCommandBuffer] : [commandBuffer],
      );
    } catch (error) {
      if (batch) {
        this.failBatch(batch, error);
      }
      throw error;
    }

    if (!batch) {
      return;
    }
    if (batch.slot && batch.spans.length > 0 && !batch.error && resolveCommandBuffer) {
      batch.slot.state = 'mapping';
      this.pendingMaps++;
      this.startMap(batch);
      return;
    }
    if (batch.slot) {
      batch.slot.state = 'free';
    }
    this.publish({
      sequence: batch.sequence,
      stamp: batch.stamp,
      spans: [],
      droppedPasses: batch.droppedPasses || batch.spans.length,
      droppedSamples: this.droppedSamples + 1,
      status: batch.error ? 'error' : 'dropped',
      ...(batch.error ? { error: batch.error } : {}),
    });
    this.droppedSamples++;
    if (batch.error) {
      this.lastFailure = batch.error;
    }
    this.retireIfIdle();
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.enabled = false;
    for (const batch of this.batches.values()) {
      if (batch.slot) {
        batch.slot.state = 'free';
      }
      this.droppedSamples++;
      this.publish({
        sequence: batch.sequence,
        stamp: batch.stamp,
        spans: [],
        droppedPasses: Math.max(batch.droppedPasses, batch.spans.length),
        droppedSamples: this.droppedSamples,
        status: 'dropped',
        error: 'Profiler disposed before the encoded capture was submitted',
      });
    }
    this.batches.clear();
    this.retireIfIdle();
  }

  private createBatch(): Batch {
    const batch: Batch = {
      sequence: ++this.sequence,
      stamp: this.stamp,
      spans: [],
      droppedPasses: 0,
    };
    if (!batch.stamp) {
      batch.error = 'A profiling stamp must be set before requesting pass timestamps';
      return batch;
    }
    try {
      const resources = this.ensureResources(),
        slot = resources.slots.find((candidate) => candidate.state === 'free');
      if (!slot) {
        return batch;
      }
      slot.state = 'reserved';
      batch.slot = slot;
    } catch (error) {
      batch.error = errorMessage(error);
      this.lastFailure = batch.error;
    }
    return batch;
  }

  private ensureResources(): Resources {
    if (this.resources) {
      return this.resources;
    }
    let querySet: GPUQuerySet | undefined, resolve: GPUBuffer | undefined;
    const slots: StagingSlot[] = [],
      queryCount = MAX_PASSES_PER_ENCODER * 2,
      byteSize = queryCount * BYTES_PER_QUERY;
    try {
      querySet = this.device.createQuerySet({
        type: 'timestamp',
        count: queryCount,
        label: 'field.profile.timestamps',
      });
      resolve = this.device.createBuffer({
        size: byteSize,
        usage: QUERY_RESOLVE | COPY_SRC,
        label: 'field.profile.resolve',
      });
      for (let index = 0; index < STAGING_DEPTH; index++) {
        slots.push({
          buffer: this.device.createBuffer({
            size: byteSize,
            usage: MAP_READ | COPY_DST,
            label: `field.profile.staging-${index}`,
          }),
          state: 'free',
        });
      }
    } catch (error) {
      for (const slot of slots) {
        slot.buffer.destroy();
      }
      resolve?.destroy();
      querySet?.destroy();
      throw error;
    }
    this.resources = { querySet, resolve, slots };
    return this.resources;
  }

  private startMap(batch: Batch): void {
    const slot = batch.slot!;
    let mapped = false;
    let mapping: Promise<unknown>;
    try {
      mapping = slot.buffer.mapAsync(MAP_READ);
    } catch (error) {
      this.finishMap(batch, undefined, error, mapped);
      return;
    }
    void Promise.resolve(mapping)
      .then(() => {
        mapped = true;
        const bytes = slot.buffer.getMappedRange().slice(0, batch.spans.length * 2 * BYTES_PER_QUERY),
          values = new BigUint64Array(bytes),
          spans: { label: string; milliseconds: number }[] = [];
        let droppedPasses = batch.droppedPasses;
        for (let index = 0; index < batch.spans.length; index++) {
          const start = values[index * 2],
            end = values[index * 2 + 1];
          if (end < start) {
            droppedPasses++;
            continue;
          }
          spans.push({ label: batch.spans[index].label, milliseconds: Number(end - start) / 1_000_000 });
        }
        this.finishMap(batch, { spans, droppedPasses }, undefined, mapped);
      })
      .catch((error: unknown) => {
        this.finishMap(batch, undefined, error, mapped);
      });
  }

  private finishMap(
    batch: Batch,
    result:
      | Readonly<{
          spans: readonly Readonly<{ label: string; milliseconds: number }>[];
          droppedPasses: number;
        }>
      | undefined,
    failure: unknown,
    mapped: boolean,
  ): void {
    const slot = batch.slot!;
    if (mapped) {
      try {
        slot.buffer.unmap();
      } catch (error) {
        failure ??= error;
      }
    }
    slot.state = 'free';
    this.pendingMaps--;
    if (failure !== undefined) {
      const message = errorMessage(failure);
      this.lastFailure = message;
      this.droppedSamples++;
      this.publish({
        sequence: batch.sequence,
        stamp: batch.stamp,
        spans: [],
        droppedPasses: Math.max(batch.droppedPasses, batch.spans.length),
        droppedSamples: this.droppedSamples,
        status: 'error',
        error: message,
      });
    } else {
      const spans = result?.spans ?? [],
        droppedPasses = result?.droppedPasses ?? batch.droppedPasses;
      this.lastFailure = undefined;
      this.publish({
        sequence: batch.sequence,
        stamp: batch.stamp,
        spans,
        droppedPasses,
        droppedSamples: this.droppedSamples,
        status: droppedPasses > 0 ? 'partial' : 'complete',
      });
    }
    this.retireIfIdle();
  }

  private failBatch(batch: Batch, error: unknown): void {
    if (batch.slot) {
      batch.slot.state = 'free';
    }
    this.droppedSamples++;
    const message = errorMessage(error);
    this.lastFailure = message;
    this.publish({
      sequence: batch.sequence,
      stamp: batch.stamp,
      spans: [],
      droppedPasses: Math.max(batch.droppedPasses, batch.spans.length),
      droppedSamples: this.droppedSamples,
      status: 'error',
      error: message,
    });
    this.retireIfIdle();
  }

  private publish(sample: WebGpuProfilerSample): void {
    for (const listener of Array.from(this.listeners)) {
      try {
        listener(sample);
      } catch (error) {
        console.error('GPU profiler observer failed', error);
      }
    }
  }

  private retireIfIdle(): void {
    if (this.pendingMaps > 0 || this.batches.size > 0) {
      return;
    }
    if (this.disposed || !this.enabled) {
      this.destroyResources();
    }
    if (this.disposed && this.resources === undefined && !this.destroyed) {
      this.destroyed = true;
      this.listeners.clear();
      this.onDrained();
    }
  }

  private destroyResources(): void {
    const resources = this.resources;
    if (!resources) {
      return;
    }
    this.resources = undefined;
    for (const slot of resources.slots) {
      slot.buffer.destroy();
    }
    resources.resolve.destroy();
    resources.querySet.destroy();
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
