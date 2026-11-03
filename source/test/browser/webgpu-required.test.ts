import { h, render } from 'preact';
import { afterEach, expect, test } from 'vite-plus/test';

import { WebGpuRequired } from '../../app/webgpu-required';
import { createWebGpuContext, WebGpuUnavailableError } from '../../runtime/webgpu-context';

let host: HTMLDivElement | undefined;

afterEach(() => {
  if (host) {
    render(null, host);
    host.remove();
    host = undefined;
  }
});

async function withNavigatorGpu(value: unknown, run: () => Promise<void>) {
  const original = Object.getOwnPropertyDescriptor(navigator, 'gpu');
  try {
    Object.defineProperty(navigator, 'gpu', { configurable: true, value });
    await run();
  } finally {
    if (original) {
      Object.defineProperty(navigator, 'gpu', original);
    } else {
      Reflect.deleteProperty(navigator, 'gpu');
    }
  }
}

test('clearly states the WebGPU requirement without offering a legacy path', () => {
  host = document.createElement('div');
  document.body.append(host);
  render(h(WebGpuRequired, {}), host);

  expect(host.querySelector('main[aria-labelledby="webgpu-required-title"] h1')?.textContent).toBe(
    'WebGPU is required',
  );
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    'This browser or device could not provide WebGPU.',
  );
  expect(host.textContent).toContain('uses WebGPU to calculate and render fields');
  expect(host.querySelector('a, button')).toBeNull();
});

test('marks only a missing API or null adapter as WebGPU unavailable', async () => {
  await withNavigatorGpu(undefined, async () => {
    await expect(createWebGpuContext()).rejects.toBeInstanceOf(WebGpuUnavailableError);
  });
  await withNavigatorGpu({ requestAdapter: async () => null }, async () => {
    await expect(createWebGpuContext()).rejects.toBeInstanceOf(WebGpuUnavailableError);
  });

  const adapterFailure = new Error('Adapter initialization failed');
  await withNavigatorGpu({ requestAdapter: async () => Promise.reject(adapterFailure) }, async () => {
    await expect(createWebGpuContext()).rejects.toBe(adapterFailure);
  });
});
