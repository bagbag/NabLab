import { Device } from 'vgpu/core';

import { WebGpuProfiler } from './webgpu-profiler';

export class WebGpuUnavailableError extends Error {
  constructor() {
    super('WebGPU is required, but this browser or device could not provide it.');
    this.name = 'WebGpuUnavailableError';
  }
}

export type WebGpuContextCapabilities = Readonly<{
  backend: 'webgpu';
  limits: GPUSupportedLimits;
  canvasFormat: GPUTextureFormat;
}>;

/** Owns the supplied Device. Family adapters borrow it and retire only their resources. */
export class WebGpuContext {
  readonly capabilities: WebGpuContextCapabilities;
  readonly profiling: WebGpuProfiler;
  private disposed = false;
  private destroyed = false;
  private busy = false;
  private flushing = false;
  private error: Error | undefined;
  private readonly disposers = new Set<() => void>();
  private readonly retired: (() => void)[] = [];
  private readonly uncapturedListeners = new Set<(error: Error) => void>();
  private readonly uncaptured = (event: GPUUncapturedErrorEvent) => {
    if (this.error) {
      return;
    }
    this.error = Error(`WebGPU uncaptured error: ${event.error.message}`);
    for (const listener of this.uncapturedListeners) {
      listener(this.error);
    }
  };

  constructor(
    readonly device: Device,
    canvasFormat: GPUTextureFormat,
  ) {
    this.capabilities = Object.freeze({ backend: 'webgpu', limits: device.limits, canvasFormat });
    this.profiling = new WebGpuProfiler(device.gpu, () => {
      if (!this.busy) {
        this.flushRetired();
      }
    });
    device.gpu.addEventListener('uncapturederror', this.uncaptured);
    void device.gpu.lost.then(
      (info) => {
        if (!this.disposed) {
          this.error ??= Error(`WebGPU device lost: ${info.message}; evolved state is not recovered`);
        }
      },
      (cause) => {
        if (!this.disposed) {
          this.error ??= Error('WebGPU device loss observation failed', { cause });
        }
      },
    );
  }

  /** Reports a GPU validation error when it arrives, even between commands; the context is failed from then on. */
  onUncapturedError(listener: (error: Error) => void): void {
    this.uncapturedListeners.add(listener);
  }

  get status(): 'alive' | 'failed' | 'disposed' {
    return this.disposed ? 'disposed' : this.error ? 'failed' : 'alive';
  }
  get failure(): Error | undefined {
    return this.error;
  }
  assertAlive(): void {
    if (this.disposed) {
      throw Error('GPU context disposed');
    }
    if (this.error) {
      throw this.error;
    }
  }
  assertIdle(): void {
    this.assertAlive();
    if (this.busy) {
      throw Error('GPU context busy: concurrent calls are not supported');
    }
  }

  /** Submits one encoder and schedules any enabled timestamp readback without waiting for it. */
  submit(encoder: GPUCommandEncoder): void {
    this.assertAlive();
    this.profiling.submit(encoder);
  }

  /**
   * One GPU operation at a time, with retirement deferred until it ends. Validation errors and device
   * loss reach the context through the global handler and gpu.lost: error scopes would cost three
   * round trips per update, about 10 ms in Firefox (fx-3ol).
   */
  async run<T>(body: () => Promise<T>): Promise<T> {
    this.assertIdle();
    this.busy = true;
    try {
      const result = await body();
      this.assertAlive();
      return result;
    } finally {
      this.busy = false;
      this.flushRetired();
    }
  }

  onDispose(cleanup: () => void): () => void {
    if (this.disposed) {
      this.deferCleanup(cleanup);
      return () => undefined;
    }
    this.disposers.add(cleanup);
    return () => {
      this.disposers.delete(cleanup);
    };
  }

  /** Never retire borrowed resources while a family or parent consumer is using the Device. */
  deferCleanup(cleanup: () => void): void {
    this.retired.push(cleanup);
    if (!this.busy) {
      this.flushRetired();
    }
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    for (const cleanup of this.disposers) {
      this.retired.push(cleanup);
    }
    this.disposers.clear();
    this.profiling.dispose();
    if (!this.busy) {
      this.flushRetired();
    }
  }

  private flushRetired(): void {
    if (this.flushing) {
      return;
    }
    this.flushing = true;
    try {
      while (this.retired.length) {
        try {
          this.retired.shift()!();
        } catch (cause) {
          this.error ??= Error('WebGPU resource cleanup failed', { cause });
        }
      }
      if (this.disposed && !this.destroyed && this.profiling.drained) {
        this.destroyed = true;
        this.device.gpu.removeEventListener('uncapturederror', this.uncaptured);
        this.device.destroy();
      }
    } finally {
      this.flushing = false;
    }
  }
}

export async function createWebGpuContext(): Promise<WebGpuContext> {
  if (!navigator.gpu) {
    throw new WebGpuUnavailableError();
  }
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) {
    throw new WebGpuUnavailableError();
  }
  // Firefox pass timestamps are unreliable: small passes read zero, values arrive a submission late and land on
  // a neighbouring pass, render spans don't follow the work (fx-4sy, fx-6i5.13). It gets no timing rather than
  // wrong per-pass numbers. Frame intervals are unaffected.
  const gpu =
    adapter.features.has('timestamp-query') && !/Firefox\//.test(navigator.userAgent)
      ? await adapter.requestDevice({ requiredFeatures: ['timestamp-query'] })
      : await adapter.requestDevice();
  const device = new Device(gpu, adapter.info);
  try {
    return new WebGpuContext(device, navigator.gpu.getPreferredCanvasFormat());
  } catch (error) {
    device.destroy();
    throw error;
  }
}
