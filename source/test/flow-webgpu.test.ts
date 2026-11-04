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

test('reset stays unpublished; opaque candidates are owner-specific, single-use, and explicitly aborted', async () => {
  const { adapter } = setup(),
    other = setup().adapter;
  const token = await adapter.stageReset(fixture());
  expect(() => adapter.committedMetadata()).toThrow(/accepted reset/);
  expect(adapter.candidateMetadata(token)).toMatchObject({
    serial: 0,
    particleEffect: 'reset',
    initialized: true,
    time: 3,
  });
  expect(adapter.candidateOutput(token)).toMatchObject({
    count: 129,
    byteLength: 2064,
    strideBytes: 16,
    bounds: 'unit-square',
  });
  expect(() => adapter.stageReset(fixture())).toThrow(/pending/);
  expect(() => other.accept(token)).toThrow(/wrong-owner/);
  adapter.abort(token);
  expect(() => adapter.accept(token)).toThrow(/Stale/);
  const accepted = await adapter.stageReset(fixture());
  adapter.accept(accepted);
  expect(adapter.committedMetadata().time).toBe(3);
  expect(() => adapter.abort(accepted)).toThrow(/Stale/);
});

test('absent tracers allocate, compile, dispatch and read nothing, including all six ticks', async () => {
  const { adapter, gpu, read } = setup(),
    source = fixture();
  const token = await adapter.stageReset(fixture({ definition: { producer: source.definition.producer } }));
  adapter.accept(token);
  const next = await adapter.stageAdvance(
    advance(
      3,
      Array.from({ length: 6 }, () => ({ ...identityCompositionFrame })),
    ),
  );
  expect(adapter.candidateMetadata(next)).toMatchObject({
    serial: 0,
    particleEffect: 'absent',
    initialized: false,
    time: 3.1,
  });
  adapter.accept(next);
  expect(adapter.committedOutput()).toBeUndefined();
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
  adapter.accept(await adapter.stageReset(fixture()));
  const particles = adapter.committedOutput()!.buffer,
    before = adapter.stats;
  adapter.accept(await adapter.stageEdit(fixture({ enabled: false })));
  adapter.accept(await adapter.stageAdvance(advance()));
  expect(adapter.committedOutput()!.buffer).toBe(particles);
  expect(adapter.committedMetadata()).toMatchObject({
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
  expect(read).toHaveBeenCalledTimes(1);
  adapter.accept(await adapter.stageEdit(fixture({ time: 3 + 1 / 60 })));
  adapter.accept(await adapter.stageAdvance(advance(3 + 1 / 60)));
  expect(adapter.committedMetadata().serial).toBe(2);
});

test('disabled initial reset defers allocation until enabled, using seed serial zero', async () => {
  const { adapter } = setup();
  const writes = vi.spyOn(Buffer.prototype, 'write');
  adapter.accept(await adapter.stageReset(fixture({ enabled: false })));
  expect(adapter.stats.liveBuffers).toBe(0);
  expect(adapter.committedMetadata().particleEffect).toBe('deferred-reset');
  const next = await adapter.stageEdit(fixture());
  expect(adapter.candidateMetadata(next)).toMatchObject({
    serial: 0,
    particleEffect: 'reset',
    initialized: true,
  });
  const bytes = writes.mock.calls[0][0] as Uint8Array,
    parameters = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(parameters.getUint32(20, true)).toBe(17);
  expect(parameters.getUint32(36, true)).toBe(0);
});

test('every RK4 substep binds immutable uniforms and caller pre-tick frame; committed buffer is never written', async () => {
  const { adapter, gpu } = setup();
  adapter.accept(await adapter.stageReset(fixture()));
  const previous = adapter.committedOutput()!.buffer;
  const writes = vi.spyOn(Buffer.prototype, 'write'),
    groups = vi.spyOn(gpu, 'createBindGroup');
  const frames = [
    { ...identityCompositionFrame, x: 0.2, rotation: 0.1 },
    { ...identityCompositionFrame, x: 0.7, size: 0.5 },
  ];
  const request = advance(3, frames),
    tokenPromise = adapter.stageAdvance(request);
  frames[0].x = 0.99; // Parameters must have been copied before the first await.
  const token = await tokenPromise;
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
  expect(bindings.every((binding) => binding[2].buffer !== previous)).toBe(true);
  expect(new Set(bindings.map((binding) => binding[2].buffer)).size).toBe(2);
  expect(bindings[0][1].buffer).toBe(previous);
  expect(bindings[1][1].buffer).toBe(bindings[0][2].buffer);
  expect(adapter.committedOutput()!.buffer).toBe(previous);
  expect(adapter.candidateMetadata(token).serial).toBe(4);
  adapter.accept(token);
  expect(adapter.stats).toMatchObject({
    liveBuffers: 3,
    liveBufferBytes: 3 * 2064,
    readbackBytes: 8,
    particleReadbackBytes: 0,
    trailBytes: 0,
  });
});

test('a later-family failure can abort successful Flow stage without changing committed state or serial', async () => {
  const { adapter } = setup();
  adapter.accept(await adapter.stageReset(fixture()));
  const state = adapter.committedMetadata(),
    buffer = adapter.committedOutput()!.buffer;
  const candidate = await adapter.stageAdvance(advance());
  adapter.abort(candidate);
  expect(adapter.committedMetadata()).toBe(state);
  expect(adapter.committedOutput()!.buffer).toBe(buffer);
  const retry = await adapter.stageAdvance(advance());
  expect(adapter.candidateMetadata(retry).serial).toBe(2);
  adapter.accept(retry);
  expect(adapter.stats.liveBuffers).toBe(3);
});

test('invalid GPU status rejects candidate, retains accepted buffer and metadata, and releases candidate scratch', async () => {
  const { adapter, read } = setup();
  adapter.accept(await adapter.stageReset(fixture()));
  const state = adapter.committedMetadata(),
    buffer = adapter.committedOutput()!.buffer;
  read.mockResolvedValueOnce(new Uint32Array([1]).buffer);
  await expect(adapter.stageAdvance(advance())).rejects.toThrow(/invalid GPU particle status/);
  expect(adapter.committedMetadata()).toBe(state);
  expect(adapter.committedOutput()!.buffer).toBe(buffer);
  expect(adapter.stats).toMatchObject({ liveBuffers: 1, liveBufferBytes: 2064, acceptCount: 1 });
  adapter.accept(await adapter.stageAdvance(advance()));
  expect(adapter.committedMetadata().serial).toBe(2);
});

test('advance with readStatus false waits on nothing, adds no validation pass and keeps the state accepted', async () => {
  const { adapter, read } = setup();
  adapter.accept(await adapter.stageReset(fixture()));
  const before = adapter.stats;
  read.mockClear();
  const token = await adapter.stageAdvance({ ...advance(), readStatus: false });
  expect(read).not.toHaveBeenCalled();
  expect(adapter.stats).toMatchObject({
    readbackBytes: before.readbackBytes,
    validationPasses: before.validationPasses,
  });
  adapter.accept(token);
  expect(adapter.committedMetadata().serial).toBe(2);
  // The default still reads, so edits and custom-source frames keep their refusal.
  await adapter.stageAdvance(advance(3 + 1 / 60));
  expect(read).toHaveBeenCalledTimes(1);
});

test('map failure and GPU validation error both retain accepted state', async () => {
  const { adapter, read, context } = setup();
  adapter.accept(await adapter.stageReset(fixture()));
  const state = adapter.committedMetadata();
  read.mockRejectedValueOnce(Error('map failed'));
  await expect(adapter.stageAdvance(advance())).rejects.toThrow(/map failed/);
  expect(adapter.committedMetadata()).toBe(state);
  vi.spyOn(context.device, 'popErrorScope').mockRejectedValueOnce(Error('validation failed'));
  await expect(adapter.stageAdvance(advance())).rejects.toMatchObject({ message: 'validation failed' });
  expect(adapter.committedMetadata()).toBe(state);
  expect(adapter.stats.liveBuffers).toBe(1);
});

test('ordinary producer/frame/analysis edits preserve particles; every tracer setting edit requires explicit reset', async () => {
  const { adapter } = setup(),
    source = fixture();
  adapter.accept(await adapter.stageReset(source));
  const buffer = adapter.committedOutput()!.buffer;
  adapter.accept(
    await adapter.stageEdit(
      fixture({
        samples: 1024,
        frame: { ...source.frame, size: 0.5 },
        definition: { ...source.definition, producer: { ...source.definition.producer, strength: 2 } },
      }),
    ),
  );
  expect(adapter.committedOutput()!.buffer).toBe(buffer);
  expect(adapter.stats.resetPasses).toBe(1);
  for (const patch of [
    { seed: 18 },
    { tracerCount: 128 },
    { lifetime: 5 },
    { boundary: 'stop' as const },
    { substeps: 3 },
  ]) {
    expect(() =>
      adapter.stageEdit(
        fixture({
          definition: { ...source.definition, tracers: { ...source.definition.tracers!, ...patch } },
        }),
      ),
    ).toThrow(/explicit Reset/);
  }
  expect(() => adapter.stageEdit(fixture({ definition: { producer: source.definition.producer } }))).toThrow(
    /explicit Reset/,
  );
  const token = await adapter.stageReset(source);
  expect(adapter.candidateMetadata(token)).toMatchObject({ serial: 0, particleEffect: 'reset' });
  expect(adapter.candidateOutput(token)!.buffer).not.toBe(buffer);
  adapter.abort(token);
  expect(adapter.committedOutput()!.buffer).toBe(buffer);
});

test('invalid frames, times, unsupported options and actual limits reject before allocation', () => {
  const { adapter, gpu } = setup({ maxStorageBufferBindingSize: 1024 });
  expect(() => adapter.stageReset(fixture({ frame: { ...identityCompositionFrame, size: 0 } }))).toThrow();
  expect(() => adapter.stageReset(fixture({ time: NaN }))).toThrow(/time/);
  expect(() => adapter.stageReset({ ...fixture(), domainResize: true } as FlowWebGpuSetup)).toThrow(
    /Unsupported/,
  );
  // stage size checks run before its first await, and return a rejected promise.
  expect(getMockGPUDeviceInstrumentation(gpu).calls.createBuffer).toBe(0);
});

test('actual storage and dispatch caps reject before any buffer creation', async () => {
  const { adapter, gpu } = setup({ maxStorageBufferBindingSize: 1024 });
  await expect(adapter.stageReset(fixture())).rejects.toThrow(/actual WebGPU/);
  expect(getMockGPUDeviceInstrumentation(gpu).calls.createBuffer).toBe(0);
  const limited = setup({ maxComputeWorkgroupsPerDimension: 2 });
  await expect(limited.adapter.stageReset(fixture())).rejects.toThrow(/actual WebGPU/);
});

test('bad tick times/counts reject, while overlapping work is rejected without nested context.run', async () => {
  const { adapter, context } = setup();
  adapter.accept(await adapter.stageReset(fixture()));
  expect(() => adapter.stageAdvance({ ticks: [], time: 3 })).toThrow(/1–6/);
  expect(() => adapter.stageAdvance({ ...advance(), time: 4 })).toThrow(/publication time/);
  expect(() =>
    adapter.stageAdvance({ ticks: [{ frame: identityCompositionFrame, time: 4 }], time: 4 + 1 / 60 }),
  ).toThrow(/pre-tick/);
  let release!: () => void;
  const barrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  const busy = context.run(async () => {
    await barrier;
  });
  expect(() => adapter.stageAdvance(advance())).toThrow(/busy/);
  release();
  await busy;
  const token = await adapter.stageAdvance(advance());
  adapter.abort(token);
});

test('accept and abort valid tokens do no GPU work or context checks; metadata cannot be mutated', async () => {
  const { adapter, context } = setup();
  const token = await adapter.stageReset(fixture());
  const metadata = adapter.candidateMetadata(token);
  expect(Object.isFrozen(metadata)).toBe(true);
  expect(Object.isFrozen(metadata.definition.tracers)).toBe(true);
  const alive = vi.spyOn(context, 'assertAlive').mockImplementation(() => {
    throw Error('later family failed');
  });
  expect(adapter.accept(token)).toBe(metadata);
  alive.mockRestore();
  const next = await adapter.stageAdvance(advance());
  vi.spyOn(context, 'assertAlive').mockImplementation(() => {
    throw Error('later family failed');
  });
  expect(() => adapter.abort(next)).not.toThrow();
});

test('repeated advances stay at three resident buffers; disposal leaves borrowed Device alive', async () => {
  const { adapter, context } = setup();
  const destroy = vi.spyOn(context.device, 'destroy');
  adapter.accept(await adapter.stageReset(fixture()));
  for (let i = 0; i < 10; i++) {
    adapter.accept(await adapter.stageAdvance(advance(adapter.committedMetadata().time)));
  }
  expect(adapter.stats).toMatchObject({
    liveBuffers: 3,
    livePipelines: 3,
    compileCount: 3,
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
