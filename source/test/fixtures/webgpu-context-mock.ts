import type { Device } from 'vgpu/core';
import { vi } from 'vite-plus/test';

import type { WebGpuContext } from '../../runtime/webgpu-context';
import type { WebGpuProfiler } from '../../runtime/webgpu-profiler';

// Pick over keyof keeps the public surface only, so a new context or profiler member fails typecheck here
// instead of surfacing as a confusing runtime failure.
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
      float16Canvas: false,
      timestampsWithheld: false,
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
    run: (body) => body(),
    onDispose: () => () => {},
    onUncapturedError() {},
    deferCleanup: (cleanup) => cleanup(),
    dispose() {},
    ...overrides,
  };
}

/** Module factory for `vi.mock('../runtime/webgpu-context', ...)`. */
export async function mockWebGpuContextModule(overrides: Partial<ContextSurface> = {}) {
  // The output helpers are pure, so the real ones run.
  const { configureOutput, readDisplay, resolveOutput, watchDisplay } = await vi.importActual<
    typeof import('../../runtime/webgpu-context')
  >('../../runtime/webgpu-context');
  return {
    configureOutput,
    readDisplay,
    resolveOutput,
    watchDisplay,
    WebGpuUnavailableError: class WebGpuUnavailableError extends Error {},
    createWebGpuContext: async () => mockWebGpuContext(overrides),
  };
}
