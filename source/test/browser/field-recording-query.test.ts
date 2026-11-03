import type { Buffer } from 'vgpu/core';
import { afterEach, expect, test, vi } from 'vite-plus/test';

import { identityCompositionFrame } from '../../composition';
import { FIELD_GPU_SAMPLE_ABI, type FieldGpuRootSpan } from '../../runtime/field-gpu-layout';
import type { FieldWebGpuQueries } from '../../runtime/field-webgpu-queries';
import { createFieldWebGpuQueries } from '../../runtime/field-webgpu-queries';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

const contexts: WebGpuContext[] = [],
  queries: FieldWebGpuQueries[] = [],
  buffers: Buffer[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  for (const query of queries.splice(0)) query.dispose();
  for (const buffer of buffers.splice(0)) buffer.destroy();
  for (const context of contexts.splice(0)) context.dispose();
});

async function setup() {
  const context = await createWebGpuContext();
  contexts.push(context);
  const query = await createFieldWebGpuQueries(context);
  queries.push(query);
  return { context, query };
}

function scalarRoot(context: WebGpuContext): FieldGpuRootSpan {
  const prefix = 9,
    count = 9,
    data = new ArrayBuffer((prefix + count) * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes),
    view = new DataView(data);
  for (let index = 0; index < count; index++) {
    const offset = (prefix + index) * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes;
    view.setFloat32(offset, index, true);
    view.setUint32(offset + 8, FIELD_GPU_SAMPLE_ABI.nativeValid, true);
    view.setUint32(offset + 12, FIELD_GPU_SAMPLE_ABI.scalarKind, true);
  }
  const buffer = context.device.createBuffer({ size: data.byteLength, usage: ['storage', 'copy_dst'] });
  buffers.push(buffer);
  buffer.write(data);
  return {
    buffer: buffer.gpu,
    sampleOffset: prefix,
    n: 3,
    kind: FIELD_GPU_SAMPLE_ABI.scalarKind,
    frame: { ...identityCompositionFrame },
  };
}

function writePointSample(context: WebGpuContext, root: FieldGpuRootSpan, sequence: number) {
  const sample = new ArrayBuffer(FIELD_GPU_SAMPLE_ABI.sampleStrideBytes),
    view = new DataView(sample),
    offset = (root.sampleOffset + 4) * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes,
    unavailable = sequence % 17 === 0,
    numericReject = sequence % 53 === 0;
  view.setFloat32(0, sequence + 0.25, true);
  view.setUint32(
    8,
    numericReject ? FIELD_GPU_SAMPLE_ABI.numericReject : unavailable ? 0 : FIELD_GPU_SAMPLE_ABI.nativeValid,
    true,
  );
  view.setUint32(12, FIELD_GPU_SAMPLE_ABI.scalarKind, true);
  context.device.gpu.queue.writeBuffer(root.buffer, offset, sample);
}

test('ordered scalar ring wraps without drops and keeps mapped captures independent of live writes', async () => {
  const { context, query } = await setup(),
    root = scalarRoot(context),
    input = { root, selection: { kind: 'scalar', output: 'value' } as const },
    ring = await query.createScalarRecordingRing(),
    prototype = Object.getPrototypeOf(root.buffer) as GPUBuffer,
    originalMap = prototype.mapAsync;
  const maps = vi.spyOn(prototype, 'mapAsync');
  const firstValues = Array.from({ length: 300 }, (_, index) => index),
    secondValues = Array.from({ length: 512 }, (_, index) => index + 300);

  for (const sequence of firstValues) {
    writePointSample(context, root, sequence);
    expect(await query.appendScalarRecordingPoint(ring, input, [1, 1], 'lattice')).toBe(true);
  }
  expect(maps).not.toHaveBeenCalled();
  expect(query.stats.readbackBytes).toBe(0);
  const firstCapture = await query.captureScalarRecording(ring);
  expect(firstCapture.count).toBe(300);

  let releaseMap!: () => void, mapStarted!: () => void;
  const mapHeld = new Promise<void>((resolve) => (releaseMap = resolve)),
    mapObserved = new Promise<void>((resolve) => (mapStarted = resolve));
  vi.spyOn(prototype, 'mapAsync').mockImplementation(function (
    this: GPUBuffer,
    ...args: Parameters<GPUBuffer['mapAsync']>
  ) {
    mapStarted();
    return mapHeld.then(() => originalMap.apply(this, args));
  });
  const firstRead = query.readScalarRecordingCapture(firstCapture);
  await mapObserved;
  for (const sequence of secondValues) {
    writePointSample(context, root, sequence);
    expect(await query.appendScalarRecordingPoint(ring, input, [1, 1], 'lattice')).toBe(true);
  }
  writePointSample(context, root, 812);
  expect(await query.appendScalarRecordingPoint(ring, input, [1, 1], 'lattice')).toBe(false);
  releaseMap();

  const first = await firstRead;
  expect(first).toHaveLength(300);
  firstValues.forEach((sequence, index) => {
    const valid = sequence % 17 !== 0 && sequence % 53 !== 0;
    expect(first[index].components[0]).toBe(valid ? sequence + 0.25 : 0);
    expect(first[index].nativeValid).toBe(valid);
    expect(first[index].numericReject).toBe(sequence % 53 === 0);
  });
  const secondCapture = await query.captureScalarRecording(ring);
  expect(secondCapture.count).toBe(512);
  query.retireScalarRecordingRing(ring);
  const second = await query.readScalarRecordingCapture(secondCapture);
  expect(second).toHaveLength(512);
  secondValues.forEach((sequence, index) => {
    const valid = sequence % 17 !== 0 && sequence % 53 !== 0;
    expect(second[index].components[0]).toBe(valid ? sequence + 0.25 : 0);
    expect(second[index].nativeValid).toBe(valid);
    expect(second[index].numericReject).toBe(sequence % 53 === 0);
  });
  expect(maps).toHaveBeenCalledTimes(2);
  expect(query.stats).toMatchObject({
    readbackBytes: 812 * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes,
    liveBuffers: 0,
  });
});

test('recording capture map failure and adapter disposal release ring and staging resources', async () => {
  const { context, query } = await setup(),
    root = scalarRoot(context),
    input = { root, selection: { kind: 'scalar', output: 'value' } as const },
    ring = await query.createScalarRecordingRing(),
    prototype = Object.getPrototypeOf(root.buffer) as GPUBuffer;
  writePointSample(context, root, 4);
  await query.appendScalarRecordingPoint(ring, input, [1, 1], 'lattice');
  const capture = await query.captureScalarRecording(ring),
    original = prototype.mapAsync;
  vi.spyOn(prototype, 'mapAsync').mockImplementationOnce(function (
    this: GPUBuffer,
    ...args: Parameters<GPUBuffer['mapAsync']>
  ) {
    return Promise.reject(Error('injected recording map failure'));
  });
  await expect(query.readScalarRecordingCapture(capture)).rejects.toThrow('injected recording map failure');
  expect(query.stats.liveBuffers).toBe(4);

  writePointSample(context, root, 5);
  await query.appendScalarRecordingPoint(ring, input, [1, 1], 'lattice');
  const pending = await query.captureScalarRecording(ring);
  query.dispose();
  expect(query.stats.liveBuffers).toBe(0);
  await expect(query.readScalarRecordingCapture(pending)).rejects.toThrow(/capture|disposed/i);
  expect(original).toBeTypeOf('function');
  expect(context.status).toBe('alive');
});
