import { Device, createMockGPUDevice } from 'vgpu/core';
import { expect, test } from 'vite-plus/test';

import { WebGpuContext } from '../runtime/webgpu-context';

function setup() {
  const gpu = createMockGPUDevice(),
    events = new EventTarget();
  let lose!: (info: GPUDeviceLostInfo) => void;
  Object.assign(gpu, {
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    lost: new Promise<GPUDeviceLostInfo>((resolve) => {
      lose = resolve;
    }),
  });
  const context = new WebGpuContext(new Device(gpu), 'rgba8unorm');
  return { context, events, lose };
}

// Runs take no per-call error scopes; the uncaptured-error handler and device loss are the failure boundary.
test('a GPU validation error reaches the context through the uncaptured-error event', async () => {
  const { context, events } = setup(),
    reported: Error[] = [];
  context.onUncapturedError((error) => reported.push(error));
  await context.run((scope) => scope(async () => undefined));
  const event = Object.assign(new Event('uncapturederror'), { error: { message: 'bad bind group' } });
  events.dispatchEvent(event);
  events.dispatchEvent(event);
  expect(reported).toHaveLength(1);
  expect(context.status).toBe('failed');
  expect(context.failure?.message).toMatch(/bad bind group/);
  await expect(context.run((scope) => scope(async () => undefined))).rejects.toThrow(/bad bind group/);
  context.dispose();
});

test('device loss fails the context', async () => {
  const { context, lose } = setup();
  lose({ reason: 'unknown', message: 'gpu reset' } as GPUDeviceLostInfo);
  await expect.poll(() => context.status).toBe('failed');
  expect(context.failure?.message).toMatch(/gpu reset/);
  context.dispose();
});

test('runs never push or pop error scopes', async () => {
  const { context } = setup();
  const calls: string[] = [];
  Object.assign(context.device, {
    pushErrorScope: () => calls.push('push'),
    popErrorScope: async () => calls.push('pop'),
  });
  await context.run((scope) => scope(async () => undefined));
  expect(calls).toEqual([]);
  context.dispose();
});
