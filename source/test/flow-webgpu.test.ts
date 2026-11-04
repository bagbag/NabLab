import { Buffer, Device, createMockGPUDevice, getMockGPUDeviceInstrumentation } from 'vgpu/core';
import { afterEach, expect, test, vi } from 'vite-plus/test';

import { identityCompositionFrame } from '../composition';
import { createFlowWebGpu, type FlowWebGpuSetup } from '../runtime/flow-webgpu';
import { WebGpuContext } from '../runtime/webgpu-context';

// Host orchestration tests: mock GPU never executes WGSL. A four-byte status
// result is injected explicitly; numerical acceptance remains an actual GPU gate.
const contexts: WebGpuContext[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const context of contexts.splice(0)) {
    context.dispose();
  }
});
function setup(limits: Partial<GPUSupportedLimits> = {}) {
  const gpu = createMockGPUDevice(),
    events = new EventTarget();
  Object.assign(gpu, {
    limits: { ...gpu.limits, ...limits },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    lost: new Promise<GPUDeviceLostInfo>(() => {}),
  });
  const context = new WebGpuContext(new Device(gpu), 'rgba8unorm');
  contexts.push(context);
  const createEncoder = gpu.createCommandEncoder.bind(gpu);
  vi.spyOn(gpu, 'createCommandEncoder').mockImplementation((descriptor) =>
    Object.assign(createEncoder(descriptor), { clearBuffer: vi.fn() }),
  );
  const read = vi.spyOn(Buffer.prototype, 'read').mockResolvedValue(new ArrayBuffer(4));
  return { context, gpu, read, adapter: createFlowWebGpu(context) };
}
function fixture(patch: Partial<FlowWebGpuSetup> = {}): FlowWebGpuSetup {
  return {
    definition: {
      producer: { kind: 'velocity', kernel: 'curl', strength: 1, scale: 1, seed: 42 },
      tracers: { tracerCount: 129, seed: 17, lifetime: 4, boundary: 'wrap', substeps: 2 },
    },
    frame: { ...identityCompositionFrame },
    samples: 32,
    enabled: true,
    time: 3,
    ...patch,
  };
}
function advance(time = 3, frames = [{ ...identityCompositionFrame }]) {
  return {
    ticks: frames.map((frame, index) => ({ frame, time: time + index / 60 })),
    time: time + frames.length / 60,
  };
}

test('reset publishes the initialized particles with an explicit layout', async () => {
  const { adapter } = setup();
  await adapter.reset(fixture());
  expect(adapter.metadata()).toMatchObject({
    serial: 0,
    particleEffect: 'reset',
    initialized: true,
    time: 3,
  });
  expect(adapter.output()).toMatchObject({
    count: 129,
    byteLength: 2064,
    strideBytes: 16,
    bounds: 'unit-square',
  });
});

test('absent tracers allocate, compile, dispatch and read nothing, including all six ticks', async () => {
  const { adapter, gpu, read } = setup(),
    source = fixture();
  await adapter.reset(fixture({ definition: { producer: source.definition.producer } }));
  await adapter.advance(
    advance(
      3,
      Array.from({ length: 6 }, () => ({ ...identityCompositionFrame })),
    ),
  );
  expect(adapter.metadata()).toMatchObject({
    serial: 0,
    particleEffect: 'absent',
    initialized: false,
    time: 3.1,
  });
  expect(adapter.output()).toBeUndefined();
  expect(adapter.stats).toMatchObject({
    liveBuffers: 0,
    compileCount: 0,
    integrationPasses: 0,
    parameterUploadBytes: 0,
    readbackBytes: 0,
  });
  expect(getMockGPUDeviceInstrumentation(gpu).calls.createBuffer).toBe(0);
  expect(read).not.toHaveBeenCalled();
});

test('disabled state freezes buffer and active serial while parent scene time continues', async () => {
  const { adapter, read } = setup();
  await adapter.reset(fixture());
  const particles = adapter.output()!.buffer,
    before = adapter.stats;
  await adapter.edit(fixture({ enabled: false }));
  await adapter.advance(advance());
  expect(adapter.output()!.buffer).toBe(particles);
  expect(adapter.metadata()).toMatchObject({
    serial: 0,
    enabled: false,
    particleEffect: 'preserve',
    time: 3 + 1 / 60,
  });
  expect(adapter.stats).toMatchObject({
    resetPasses: before.resetPasses,
    integrationPasses: 0,
    readbackBytes: before.readbackBytes,
    parameterUploadBytes: before.parameterUploadBytes,
  });
  expect(read).not.toHaveBeenCalled();
  await adapter.edit(fixture({ time: 3 + 1 / 60 }));
  await adapter.advance(advance(3 + 1 / 60));
  expect(adapter.metadata().serial).toBe(2);
});

test('disabled initial reset defers allocation until enabled, using seed serial zero', async () => {
  const { adapter } = setup();
  const writes = vi.spyOn(Buffer.prototype, 'write');
  await adapter.reset(fixture({ enabled: false }));
  expect(adapter.stats.liveBuffers).toBe(0);
  expect(adapter.metadata().particleEffect).toBe('deferred-reset');
  await adapter.edit(fixture());
  expect(adapter.metadata()).toMatchObject({
    serial: 0,
    particleEffect: 'reset',
    initialized: true,
  });
  const bytes = writes.mock.calls[0][0] as Uint8Array,
    parameters = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(parameters.getUint32(20, true)).toBe(17);
  expect(parameters.getUint32(36, true)).toBe(0);
});

test('every RK4 substep binds immutable uniforms and caller pre-tick frame, alternating two particle buffers', async () => {
  const { adapter, gpu } = setup();
  await adapter.reset(fixture());
  const previous = adapter.output()!.buffer;
  const writes = vi.spyOn(Buffer.prototype, 'write'),
    groups = vi.spyOn(gpu, 'createBindGroup');
  const frames = [
    { ...identityCompositionFrame, x: 0.2, rotation: 0.1 },
    { ...identityCompositionFrame, x: 0.7, size: 0.5 },
  ];
  const request = advance(3, frames),
    advancing = adapter.advance(request);
  frames[0].x = 0.99; // Parameters must have been copied before the first await.
  await advancing;
  const packed = writes.mock.calls.map(([bytes]) => {
    const b = bytes as Uint8Array;
    return new DataView(b.buffer, b.byteOffset, b.byteLength);
  });
  expect(packed.map((v) => v.getUint32(36, true))).toEqual([1, 2, 3, 4]);
  expect(packed.map((v) => v.getUint32(44, true))).toEqual([1, 0, 1, 0]);
  expect(packed.map((v) => v.getFloat32(48, true))).toEqual([0.2, 0.2, 0.7, 0.7].map(Math.fround));
  const bindings = groups.mock.calls
    .slice(0, 4)
    .map(([descriptor]) => Array.from(descriptor.entries).map((entry) => entry.resource as GPUBufferBinding));
  expect(new Set(bindings.map((binding) => binding[0].buffer)).size).toBe(4);
  expect(bindings.every((binding) => binding[1].buffer !== binding[2].buffer)).toBe(true);
  expect(new Set(bindings.map((binding) => binding[2].buffer)).size).toBe(2);
  expect(bindings[0][1].buffer).toBe(previous);
  expect(bindings[1][1].buffer).toBe(bindings[0][2].buffer);
  expect(adapter.metadata().serial).toBe(4);
  expect(adapter.stats).toMatchObject({
    liveBuffers: 2,
    liveBufferBytes: 2 * 2064,
    readbackBytes: 0,
    particleReadbackBytes: 0,
    trailBytes: 0,
  });
});

test('reset, edit and advance read nothing from the GPU and add no validation pass', async () => {
  const { adapter, read } = setup();
  await adapter.reset(fixture());
  await adapter.edit(fixture({ samples: 64 }));
  await adapter.advance(advance());
  expect(read).not.toHaveBeenCalled();
  expect(adapter.stats).toMatchObject({ readbackBytes: 0 });
  expect(adapter.metadata().serial).toBe(2);
});

test('ordinary producer/frame/analysis edits preserve particles; every tracer setting edit requires explicit reset', async () => {
  const { adapter } = setup(),
    source = fixture();
  await adapter.reset(source);
  const buffer = adapter.output()!.buffer;
  await adapter.edit(
    fixture({
      samples: 1024,
      frame: { ...source.frame, size: 0.5 },
      definition: { ...source.definition, producer: { ...source.definition.producer, strength: 2 } },
    }),
  );
  expect(adapter.output()!.buffer).toBe(buffer);
  expect(adapter.stats.resetPasses).toBe(1);
  for (const patch of [
    { seed: 18 },
    { tracerCount: 128 },
    { lifetime: 5 },
    { boundary: 'stop' as const },
    { substeps: 3 },
  ]) {
    expect(() =>
      adapter.edit(
        fixture({
          definition: { ...source.definition, tracers: { ...source.definition.tracers!, ...patch } },
        }),
      ),
    ).toThrow(/explicit Reset/);
  }
  expect(() => adapter.edit(fixture({ definition: { producer: source.definition.producer } }))).toThrow(
    /explicit Reset/,
  );
  await adapter.reset(source);
  expect(adapter.metadata()).toMatchObject({ serial: 0, particleEffect: 'reset' });
  expect(adapter.stats.resetPasses).toBe(2);
});

test('invalid frames, times, unsupported options and actual limits reject before allocation', () => {
  const { adapter, gpu } = setup({ maxStorageBufferBindingSize: 1024 });
  expect(() => adapter.reset(fixture({ frame: { ...identityCompositionFrame, size: 0 } }))).toThrow();
  expect(() => adapter.reset(fixture({ time: NaN }))).toThrow(/time/);
  expect(() => adapter.reset({ ...fixture(), domainResize: true } as FlowWebGpuSetup)).toThrow(/Unsupported/);
  expect(getMockGPUDeviceInstrumentation(gpu).calls.createBuffer).toBe(0);
});

test('actual storage and dispatch caps reject before any buffer creation', async () => {
  const { adapter, gpu } = setup({ maxStorageBufferBindingSize: 1024 });
  await expect(adapter.reset(fixture())).rejects.toThrow(/actual WebGPU/);
  expect(getMockGPUDeviceInstrumentation(gpu).calls.createBuffer).toBe(0);
  const limited = setup({ maxComputeWorkgroupsPerDimension: 2 });
  await expect(limited.adapter.reset(fixture())).rejects.toThrow(/actual WebGPU/);
});

test('bad tick times/counts reject, while overlapping work is rejected without nested context.run', async () => {
  const { adapter, context } = setup();
  await adapter.reset(fixture());
  expect(() => adapter.advance({ ticks: [], time: 3 })).toThrow(/1–6/);
  expect(() => adapter.advance({ ...advance(), time: 4 })).toThrow(/publication time/);
  expect(() =>
    adapter.advance({ ticks: [{ frame: identityCompositionFrame, time: 4 }], time: 4 + 1 / 60 }),
  ).toThrow(/pre-tick/);
  let release!: () => void;
  const barrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  const busy = context.run(async () => {
    await barrier;
  });
  expect(() => adapter.advance(advance())).toThrow(/busy/);
  release();
  await busy;
  await adapter.advance(advance());
});

test('repeated advances stay at two resident buffers; disposal leaves borrowed Device alive', async () => {
  const { adapter, context } = setup();
  const destroy = vi.spyOn(context.device, 'destroy');
  await adapter.reset(fixture());
  for (let i = 0; i < 10; i++) {
    await adapter.advance(advance(adapter.metadata().time));
  }
  expect(adapter.stats).toMatchObject({
    liveBuffers: 2,
    livePipelines: 2,
    compileCount: 2,
    integrationPasses: 20,
  });
  adapter.dispose();
  adapter.dispose();
  expect(adapter.stats).toMatchObject({ liveBuffers: 0, liveBufferBytes: 0, livePipelines: 0 });
  expect(context.status).toBe('alive');
  expect(destroy).not.toHaveBeenCalled();
  context.dispose();
  expect(destroy).toHaveBeenCalledTimes(1);
});
