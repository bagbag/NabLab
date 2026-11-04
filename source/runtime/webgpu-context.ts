import { Device } from 'vgpu/core';

import { WebGpuProfiler } from './webgpu-profiler';

export class WebGpuUnavailableError extends Error {
  constructor() {
    super('WebGPU is required, but this browser or device could not provide it.');
    this.name = 'WebGpuUnavailableError';
  }
}

export type WebGpuScope = <T>(body: () => Promise<T>) => Promise<T>;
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

  /** Includes parent GPU consumers in the same scope-overlap and retirement boundary. */
  async run<T>(body: (scope: WebGpuScope) => Promise<T>): Promise<T> {
    this.assertIdle();
    this.busy = true;
    let active = true,
      scopeActive = false,
      outstanding: Promise<unknown> | undefined;
    const scope: WebGpuScope = <U>(work: () => Promise<U>): Promise<U> => {
      if (!active) {
        return Promise.reject(Error('GPU operation scope expired'));
      }
      if (scopeActive) {
        return Promise.reject(Error('GPU operation scopes cannot overlap'));
      }
      this.assertAlive();
      scopeActive = true;
      const execution = (async () => {
        // Validation errors and device loss reach the context through the global
        // 'uncapturederror' handler and gpu.lost; per-run error scopes cost three round trips
        // per update, about 10 ms in Firefox (fx-3ol).
        const result = await work();
        this.assertAlive();
        return result;
      })();
      const tracked = execution.finally(() => {
        scopeActive = false;
      });
      outstanding = tracked;
      // A caller returning early must not release the shared boundary or create an
      // unhandled rejection while run() waits for the operation it failed to await.
      void tracked.catch(() => undefined);
      return tracked;
    };
    try {
      const result = await body(scope);
      if (scopeActive) {
        await outstanding;
        throw Error('GPU scope must be awaited before operation returns');
      }
      this.assertAlive();
      return result;
    } finally {
      if (scopeActive) {
        try {
          await outstanding;
        } catch {
          /* preserve the operation failure */
        }
      }
      active = false;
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
  const gpu = adapter.features.has('timestamp-query')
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
