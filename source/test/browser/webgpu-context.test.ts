import { expect, test } from 'vite-plus/test';

import { createWebGpuContext } from '../../runtime/webgpu-context';

// Runs push no error scopes, so a real validation error must still reach the context through the
// browser's uncaptured-error event (fx-3ol).
test('a real GPU validation error inside a run fails the context and is reported', async () => {
  const context = await createWebGpuContext(),
    reported: Error[] = [];
  context.onUncapturedError((error) => reported.push(error));
  try {
    await context.run((scope) =>
      scope(async () => {
        const gpu = context.device.gpu,
          layout = gpu.createBindGroupLayout({
            entries: [{ binding: 0, visibility: 0x4 /* COMPUTE */, buffer: { type: 'storage' } }],
          }),
          // No STORAGE (0x80) usage: binding it as storage is a validation error.
          buffer = gpu.createBuffer({ size: 16, usage: 0x8 /* COPY_DST */ });
        gpu.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer } }] });
      }),
    );
    // Chromium delivers the event lazily, on later queue activity; the app submits every frame.
    await context.device.gpu.queue.onSubmittedWorkDone();
    await expect.poll(() => context.status).toBe('failed');
    expect(context.failure?.message).toMatch(/uncaptured error/i);
    expect(reported).toHaveLength(1);
    await expect(context.run((scope) => scope(async () => undefined))).rejects.toThrow(/uncaptured error/i);
  } finally {
    context.dispose();
  }
});
