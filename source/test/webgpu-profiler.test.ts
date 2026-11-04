import { Device, createMockGPUDevice, getMockGPUDeviceInstrumentation } from 'vgpu/core';
import { afterEach, expect, test, vi } from 'vite-plus/test';

import type { FieldGeneration } from '../model/field-generation';
import { WebGpuContext } from '../runtime/webgpu-context';
import { STAGING_DEPTH } from '../runtime/webgpu-profiler';

type Fixture = Readonly<{ context: WebGpuContext; gpu: GPUDevice }>;
const contexts: WebGpuContext[] = [];
const NEVER_LOST = new Promise<GPUDeviceLostInfo>(() => undefined);
const generation: FieldGeneration = { session: 4, document: 2, tick: 7 };

function setup(features: readonly GPUFeatureName[] = ['timestamp-query']): Fixture {
  const gpu = createMockGPUDevice({ features });
  Object.assign(gpu, {
    addEventListener() {},
    removeEventListener() {},
    lost: NEVER_LOST,
  });
  const context = new WebGpuContext(new Device(gpu), 'rgba8unorm');
  contexts.push(context);
  return { context, gpu };
}

function encoder(gpu: GPUDevice): GPUCommandEncoder {
  return gpu.createCommandEncoder();
}

function sampleCollector(context: WebGpuContext) {
  const samples: unknown[] = [];
  context.profiling.onSample((sample) => samples.push(sample));
  return samples;
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void, reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

afterEach(() => {
  for (const context of contexts.splice(0)) {
    context.dispose();
  }
});

test('unsupported and disabled profiling allocate no query resources', () => {
  const { context, gpu } = setup([]),
    instrumentation = getMockGPUDeviceInstrumentation(gpu);
  expect(context.profiling.status).toBe('unsupported');
  context.profiling.setEnabled(true);
  context.profiling.setStamp({ generation, time: 0.25 });
  expect(context.profiling.timestampWrites(encoder(gpu), 'field.evaluate')).toBeUndefined();
  expect(instrumentation.calls.createQuerySet).toBe(0);
  expect(instrumentation.calls.createBuffer).toBe(0);

  const enabled = setup(),
    enabledInstrumentation = getMockGPUDeviceInstrumentation(enabled.gpu);
  expect(enabled.context.profiling.status).toBe('disabled');
  enabled.context.profiling.setStamp({ generation, time: 0.25 });
  expect(enabled.context.profiling.timestampWrites(encoder(enabled.gpu), 'field.evaluate')).toBeUndefined();
  expect(enabledInstrumentation.calls.createQuerySet).toBe(0);
  expect(enabledInstrumentation.calls.createBuffer).toBe(0);
});

test('submitted pass stamps resolve asynchronously and disabling preserves an encoded capture', async () => {
  const { context, gpu } = setup(),
    samples = sampleCollector(context),
    submitted = vi.spyOn(gpu.queue, 'submit');
  context.profiling.setEnabled(true);
  const stamp = { generation: { ...generation }, time: 0.25, commandId: 19 };
  context.profiling.setStamp(stamp);
  const command = encoder(gpu),
    fieldWrites = context.profiling.timestampWrites(command, 'field.evaluate'),
    viewWrites = context.profiling.timestampWrites(command, 'view.render');
  expect(fieldWrites?.querySet).toBe(viewWrites?.querySet);
  expect(fieldWrites?.beginningOfPassWriteIndex).toBe(0);
  expect(fieldWrites?.endOfPassWriteIndex).toBe(1);
  expect(viewWrites?.beginningOfPassWriteIndex).toBe(2);
  expect(viewWrites?.endOfPassWriteIndex).toBe(3);

  context.profiling.setEnabled(false);
  stamp.generation.tick = 99;
  context.submit(command);
  expect(submitted).toHaveBeenCalledTimes(1);
  await vi.waitFor(() => expect(samples).toHaveLength(1));
  expect(samples[0]).toMatchObject({
    sequence: 1,
    stamp: { generation, time: 0.25, commandId: 19 },
    spans: [
      { label: 'field.evaluate', milliseconds: 1 },
      { label: 'view.render', milliseconds: 5 },
    ],
    droppedPasses: 0,
    droppedSamples: 0,
    status: 'complete',
  });
});

test('bounded ring drops busy samples and explicit capacity truncation while context keeps submitting', async () => {
  const { context, gpu } = setup(),
    samples: Array<{ status: string; droppedPasses: number; spans: readonly unknown[] }> = [],
    gates: ReturnType<typeof deferred<void>>[] = [];
  context.profiling.onSample((sample) => samples.push(sample));
  const originalCreateBuffer = gpu.createBuffer.bind(gpu);
  gpu.createBuffer = ((descriptor: GPUBufferDescriptor) => {
    const buffer = originalCreateBuffer(descriptor),
      mapRead = (descriptor.usage & 0x01) !== 0;
    if (mapRead) {
      const gate = deferred<void>();
      gates.push(gate);
      buffer.mapAsync = () => gate.promise;
    }
    return buffer;
  }) as GPUDevice['createBuffer'];
  context.profiling.setEnabled(true);
  for (let index = 0; index < STAGING_DEPTH; index++) {
    context.profiling.setStamp({ generation: { ...generation, tick: index }, time: index });
    const command = encoder(gpu);
    expect(context.profiling.timestampWrites(command, 'field.evaluate')).toBeDefined();
    context.submit(command);
  }
  expect(gates).toHaveLength(STAGING_DEPTH);

  context.profiling.setStamp({ generation: { ...generation, tick: STAGING_DEPTH }, time: STAGING_DEPTH });
  const busyCommand = encoder(gpu);
  expect(context.profiling.timestampWrites(busyCommand, 'field.evaluate')).toBeUndefined();
  context.submit(busyCommand);
  expect(samples.at(-1)).toMatchObject({ status: 'dropped', spans: [], droppedPasses: 1 });

  await expect(context.run(async (scope) => await scope(async () => 'still alive'))).resolves.toBe(
    'still alive',
  );
  for (const gate of gates) {
    gate.resolve();
  }
  await vi.waitFor(() =>
    expect(samples.filter((sample) => sample.status === 'complete')).toHaveLength(STAGING_DEPTH),
  );

  const encoderForTruncation = encoder(gpu);
  context.profiling.setStamp({ generation: { ...generation, tick: 4 }, time: 4 });
  for (let index = 0; index < 33; index++) {
    context.profiling.timestampWrites(encoderForTruncation, `pass-${index}`);
  }
  context.submit(encoderForTruncation);
  await vi.waitFor(() => expect(samples.at(-1)?.status).toBe('partial'));
  expect(samples.at(-1)).toMatchObject({ status: 'partial', droppedPasses: 1 });
  expect(samples.at(-1)?.spans ?? []).toHaveLength(32);
});

test('dispose preserves in-flight sample delivery, defers device destruction, and reports map failure', async () => {
  const { context, gpu } = setup(),
    samples: Array<{ status: string; error?: string }> = [],
    gate = deferred<void>(),
    destroyOrder: string[] = [];
  context.profiling.onSample((sample) => samples.push(sample));
  const originalCreateBuffer = gpu.createBuffer.bind(gpu),
    originalDestroy = gpu.destroy.bind(gpu);
  gpu.createBuffer = ((descriptor: GPUBufferDescriptor) => {
    const buffer = originalCreateBuffer(descriptor);
    if ((descriptor.usage & 0x01) !== 0) {
      buffer.mapAsync = () => gate.promise;
      const destroyBuffer = buffer.destroy.bind(buffer);
      buffer.destroy = () => {
        destroyOrder.push('buffer');
        destroyBuffer();
      };
    }
    return buffer;
  }) as GPUDevice['createBuffer'];
  gpu.destroy = () => {
    destroyOrder.push('device');
    originalDestroy();
  };
  context.profiling.setEnabled(true);
  context.profiling.setStamp({ generation, time: 0.5 });
  const command = encoder(gpu);
  context.profiling.timestampWrites(command, 'field.evaluate');
  context.submit(command);
  context.dispose();
  expect(destroyOrder).toEqual([]);
  gate.reject(Error('map failed'));
  await vi.waitFor(() => expect(samples).toHaveLength(1));
  expect(samples[0]).toMatchObject({ status: 'error', error: 'map failed' });
  await vi.waitFor(() => expect(destroyOrder.at(-1)).toBe('device'));
  expect(destroyOrder.slice(0, -1)).toHaveLength(STAGING_DEPTH);
});
