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
  /** The 8-bit canvas format, which SDR output uses. */
  canvasFormat: GPUTextureFormat;
  /** Whether this browser takes a float16 canvas, which HDR output needs. Firefox rejects it (bug 1834395). */
  float16Canvas: boolean;
  /** Whether the adapter has timestamp-query but this context did not request it: Firefox's timestamps are unreliable (fx-4sy). */
  timestampsWithheld: boolean;
}>;

/** How a canvas is configured. SDR is the 8-bit sRGB canvas; HDR is float16, with what the display reports. */
export type OutputConfig = Readonly<{
  format: GPUTextureFormat;
  colorSpace: 'srgb' | 'display-p3';
  toneMapping: 'standard' | 'extended';
}>;
/** What the display reports through media queries. A configured HDR canvas does not prove the display shows HDR. */
export type DisplayCapabilities = Readonly<{ wideGamut: boolean; highDynamicRange: boolean }>;
/** The effective output: the configuration, whether HDR was asked for, and why it is not delivered. */
export type OutputReport = OutputConfig &
  Readonly<{ requested: 'sdr' | 'hdr'; unavailable?: 'float16-canvas' }>;

/** The configuration for a request, given whether this browser accepts a float16 canvas. */
export function resolveOutput(
  hdr: boolean,
  sdrFormat: GPUTextureFormat,
  float16Canvas: boolean,
  display: DisplayCapabilities,
): OutputReport {
  if (!hdr) {
    return { requested: 'sdr', format: sdrFormat, colorSpace: 'srgb', toneMapping: 'standard' };
  }
  if (!float16Canvas) {
    return {
      requested: 'hdr',
      unavailable: 'float16-canvas',
      format: sdrFormat,
      colorSpace: 'srgb',
      toneMapping: 'standard',
    };
  }
  return {
    requested: 'hdr',
    format: 'rgba16float',
    colorSpace: display.wideGamut ? 'display-p3' : 'srgb',
    toneMapping: display.highDynamicRange ? 'extended' : 'standard',
  };
}

function acceptsFloat16Canvas(device: GPUDevice): boolean {
  const probe = new OffscreenCanvas(1, 1).getContext('webgpu') as GPUCanvasContext;
  try {
    probe.configure({ device, format: 'rgba16float' });
    return true;
  } catch {
    return false;
  } finally {
    // A configured context left for the garbage collector holds a swap chain on the device.
    probe.unconfigure();
  }
}

const displayQueries = ['(color-gamut: p3)', '(dynamic-range: high)'] as const;

export function readDisplay(): DisplayCapabilities {
  const reports = (query: string) => typeof matchMedia === 'function' && matchMedia(query).matches;
  return { wideGamut: reports(displayQueries[0]), highDynamicRange: reports(displayQueries[1]) };
}

/** Calls back when the browser says the display's gamut or dynamic range changed (a window moved screens). */
export function watchDisplay(changed: () => void): () => void {
  if (typeof matchMedia !== 'function') {
    return () => undefined;
  }
  const lists = displayQueries.map((query) => matchMedia(query));
  lists.forEach((list) => list.addEventListener('change', changed));
  return () => lists.forEach((list) => list.removeEventListener('change', changed));
}

/** SDR configures exactly as the 8-bit canvas always has; colour space and tone mapping apply to float16 only. */
export function configureOutput(canvas: GPUCanvasContext, device: GPUDevice, output: OutputConfig): void {
  canvas.configure({
    device,
    format: output.format,
    alphaMode: 'opaque',
    usage: 0x10,
    ...(output.format === 'rgba16float'
      ? { colorSpace: output.colorSpace, toneMapping: { mode: output.toneMapping } }
      : {}),
  });
}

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
    float16Canvas = false,
    timestampsWithheld = false,
  ) {
    this.capabilities = Object.freeze({
      backend: 'webgpu',
      limits: device.limits,
      canvasFormat,
      float16Canvas,
      timestampsWithheld,
    });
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
  const withheld = adapter.features.has('timestamp-query') && /Firefox\//.test(navigator.userAgent);
  // Defaults (128 MiB binding, 256 MiB buffer) are below what most GPUs allow; the analysis cap and grid sizes
  // follow these limits (goals.md: the maximum each browser allows).
  // The art fragment stage binds all 8 default storage buffers, so the adapter's maximum is the headroom (fx-7jlla).
  const {
      maxBufferSize,
      maxStorageBufferBindingSize,
      maxStorageBuffersPerShaderStage,
      maxSampledTexturesPerShaderStage,
    } = adapter.limits,
    requiredLimits = {
      maxBufferSize,
      maxStorageBufferBindingSize,
      maxStorageBuffersPerShaderStage,
      maxSampledTexturesPerShaderStage,
    },
    gpu =
      adapter.features.has('timestamp-query') && !withheld
        ? await adapter.requestDevice({ requiredFeatures: ['timestamp-query'], requiredLimits })
        : await adapter.requestDevice({ requiredLimits });
  const device = new Device(gpu, adapter.info);
  try {
    return new WebGpuContext(
      device,
      navigator.gpu.getPreferredCanvasFormat(),
      acceptsFloat16Canvas(gpu),
      withheld,
    );
  } catch (error) {
    device.destroy();
    throw error;
  }
}
