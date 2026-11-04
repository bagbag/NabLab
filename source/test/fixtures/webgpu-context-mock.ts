import type { Device } from 'vgpu/core';

import type { WebGpuContext } from '../../runtime/webgpu-context';
import type { WebGpuProfiler } from '../../runtime/webgpu-profiler';

// Pick over keyof keeps the public surface only, so a new context or profiler member fails typecheck here
// instead of surfacing as a confusing worker failure.
type ContextSurface = Pick<WebGpuContext, keyof WebGpuContext>;
type ProfilerSurface = Pick<WebGpuProfiler, keyof WebGpuProfiler>;

function mockProfiling(): ProfilerSurface {
  return {
    status: 'unsupported',
    drained: true,
    setEnabled() {},
    setStamp() {},
    onSample: () => () => {},
    timestampWrites: () => undefined,
    submit() {},
    dispose() {},
  };
}

export function mockWebGpuContext(overrides: Partial<ContextSurface> = {}): ContextSurface {
  return {
    device: { gpu: { lost: new Promise(() => {}) } } as unknown as Device,
    capabilities: {
      backend: 'webgpu',
      canvasFormat: 'rgba8unorm',
      limits: {
        maxBufferSize: 1e8,
        maxStorageBufferBindingSize: 1e8,
        maxTextureDimension2D: 8192,
      } as GPUSupportedLimits,
    },
    profiling: mockProfiling() as WebGpuProfiler,
    status: 'alive',
    failure: undefined,
    assertAlive() {},
    assertIdle() {},
    submit() {},
    run: (body) => body((work) => work()),
    onDispose: () => () => {},
    onUncapturedError() {},
    deferCleanup: (cleanup) => cleanup(),
    dispose() {},
    ...overrides,
  };
}

/** Module factory for `vi.mock('../runtime/webgpu-context', ...)`. */
export function mockWebGpuContextModule(overrides: Partial<ContextSurface> = {}) {
  return {
    WebGpuUnavailableError: class WebGpuUnavailableError extends Error {},
    createWebGpuContext: async () => mockWebGpuContext(overrides),
  };
}
