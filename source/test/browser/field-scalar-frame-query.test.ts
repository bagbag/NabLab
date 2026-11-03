import type { Buffer } from 'vgpu/core';
import { afterEach, expect, test, vi } from 'vite-plus/test';

import { updateAutoThresholdObservation, type AutoThresholdState } from '../../auto-threshold';
import { identityCompositionFrame } from '../../composition';
import { analyzeThresholdHistogram, thresholdStep } from '../../ranges';
import { FIELD_GPU_SCALAR_FRAME_ABI, type FieldGpuRootSpan } from '../../runtime/field-gpu-layout';
import {
  createFieldWebGpuQueries,
  type FieldWebGpuQueries,
  type FieldGpuQueryInput,
  type FieldGpuScalarFrameConfig,
  type FieldGpuScalarFrameObservation,
} from '../../runtime/field-webgpu-queries';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

const contexts: WebGpuContext[] = [],
  queries: FieldWebGpuQueries[] = [],
  buffers: Buffer[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const query of queries.splice(0)) {
    query.dispose();
  }
  for (const buffer of buffers.splice(0)) {
    buffer.destroy();
  }
  for (const context of contexts.splice(0)) {
    context.dispose();
  }
});

async function setup() {
  const context = await createWebGpuContext();
  contexts.push(context);
  const query = await createFieldWebGpuQueries(context);
  queries.push(query);
  function input(values: readonly (number | undefined)[], n = 3): FieldGpuQueryInput {
    const offset = 9,
      data = new ArrayBuffer((offset + n * n) * 16),
      view = new DataView(data);
    values.forEach((value, i) => {
      const at = (offset + i) * 16;
      view.setFloat32(at, value ?? 0, true);
      view.setUint32(at + 8, value === undefined ? 0 : 1, true);
      view.setUint32(at + 12, 1, true);
    });
    const buffer = context.device.createBuffer({ size: data.byteLength, usage: ['storage', 'copy_dst'] });
    buffers.push(buffer);
    buffer.write(data);
    const root: FieldGpuRootSpan = Object.freeze({
      buffer: buffer.gpu,
      sampleOffset: offset,
      n,
      kind: 1,
      frame: Object.freeze({ ...identityCompositionFrame }),
    });
    return { root, selection: { kind: 'scalar', output: 'value' } };
  }
  return { context, query, input };
}
function identity(tick = 0, policyRevision = 0) {
  return {
    generation: { session: 1, document: 1, tick },
    time: tick / 60,
    output: { object: 'scalar', kind: 'scalar' as const, output: 'value' as const },
    latticeId: 1,
    policyRevision,
  };
}
function config(patch: Partial<FieldGpuScalarFrameConfig> = {}): FieldGpuScalarFrameConfig {
  return {
    rule: 'relative',
    fraction: 0.5,
    autoRange: true,
    autoLevel: true,
    wallDeltaMs: 0,
    averagingSeconds: 1,
    threshold: 0.5,
    bounds: { min: -2, max: 3 },
    ...patch,
  };
}
function histogram(values: readonly (number | undefined)[], n = 3) {
  const valid = values.filter((value): value is number => value !== undefined && Number.isFinite(value));
  const min = Math.min(...valid),
    max = Math.max(...valid),
    bins = new Uint32Array(64),
    side = Math.min(n, 64);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const value =
        values[Math.round((y * (n - 1)) / (side - 1)) * n + Math.round((x * (n - 1)) / (side - 1))];
      if (value !== undefined && Number.isFinite(value)) {
        bins[max > min ? Math.min(63, Math.floor(((value - min) / (max - min)) * 64)) : 0]++;
      }
    }
  }
  return { min, max, bins };
}
function observation(values: readonly (number | undefined)[]) {
  const h = histogram(values);
  return analyzeThresholdHistogram(h.min, h.max, h.bins);
}
function effective(actual: FieldGpuScalarFrameObservation, expected: AutoThresholdState) {
  for (const [value, target] of [
    [actual.effective.threshold, expected.level],
    [actual.effective.bounds.min, expected.bounds.min],
    [actual.effective.bounds.max, expected.bounds.max],
  ]) {
    expect(Math.abs(value - target)).toBeLessThanOrEqual(3e-6 * Math.max(1, Math.abs(target)));
  }
  expect(actual.effective.step).toBeCloseTo(thresholdStep(expected.bounds.max - expected.bounds.min), 7);
}
const oldValues = [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1];
const nextValues = [-1, -0.5, 0, 0.25, 0.5, 0.75, 1, 1.5, 2];

test('resident summary excludes native invalid samples, matches exact ABI and never maps until detached capture', async () => {
  const { query, input } = await setup();
  const n = 65;
  const clean = Array.from({ length: n * n }, (_, i) => (i % 64) - 32);
  const firstInput = input(clean, n);
  const maps = vi.spyOn(Object.getPrototypeOf(firstInput.root.buffer), 'mapAsync');
  const token = await query.stageScalarFrame(firstInput, config({ averagingSeconds: 0 }), identity());
  let frame = query.acceptScalarFrame(token);
  const mixed = clean.map((value, i) => (i % 101 === 0 ? undefined : i % 103 === 0 ? NaN : value));
  const selected = input(mixed, n);
  frame = await query.updateNativeScalarFrame(frame, selected, config({ averagingSeconds: 0 }), identity(1));
  expect(frame.input.root).toBe(selected.root);
  expect(frame.effective.size).toBe(FIELD_GPU_SCALAR_FRAME_ABI.effectiveBytes);
  expect(frame.statistics.size).toBe(FIELD_GPU_SCALAR_FRAME_ABI.statisticsBytes);
  const capture = await query.captureScalarFrame(frame, true);
  expect(capture.byteLength).toBe(292);
  expect(maps).not.toHaveBeenCalled();
  expect(query.stats.readbackBytes).toBe(0);
  expect(query.stats.liveBuffers).toBe(4);
  const capturedRevision = frame.revision;
  frame = await query.updateNativeScalarFrame(frame, firstInput, config(), identity(2));
  const result = await query.readCapture(capture),
    h = histogram(mixed, n);
  expect(maps).toHaveBeenCalledTimes(1);
  expect(query.stats.readbackBytes).toBe(292);
  expect(result.revision).toBe(capturedRevision);
  expect(result.identity.generation.tick).toBe(1);
  expect(result.statistics.histogram).toEqual(h.bins);
  expect(result.statistics).toMatchObject({
    available: true,
    min: -32,
    max: 31,
    validCount: mixed.filter((value) => value !== undefined && Number.isFinite(value)).length,
    unavailableCount: mixed.filter((value) => value === undefined).length,
    numericRejectCount: mixed.filter((value) => value !== undefined && Number.isNaN(value)).length,
  });
  expect('input' in result).toBe(false);
  const steady = query.stats.liveBuffers;
  for (let tick = 3; tick < 15; tick++) {
    frame = await query.updateNativeScalarFrame(
      frame,
      firstInput,
      config({ wallDeltaMs: 16 }),
      identity(tick),
    );
    expect(query.stats.liveBuffers).toBe(steady);
  }
  expect(steady).toBe(3);
  query.releaseScalarFrame(frame);
  expect(query.stats.liveBuffers).toBe(0);
});

test('private policy staging retains valid native samples while strict field summaries still reject', async () => {
  const { query, input } = await setup();
  let frame = query.acceptScalarFrame(await query.stageScalarFrame(input(oldValues), config(), identity()));
  const values = [NaN, ...oldValues.slice(1)],
    selected = input(values),
    controls = config({ averagingSeconds: 0 });
  frame = await query.updateNativeScalarFrame(frame, selected, controls, identity(1));
  const staged = await query.stageScalarFrame(selected, controls, identity(2), frame);
  const observed = await query.readCapture(
    await query.captureScalarFrame(query.candidateScalarFrame(staged), true),
  );
  expect(observed.statistics.histogram).toEqual(histogram(values).bins);
  expect(observed.statistics.validCount).toBe(8);
  expect(observed.statistics.numericRejectCount).toBe(1);
  query.abortScalarFrame(staged);
  await expect(query.summarize(selected)).rejects.toThrow(/numeric/);
  expect((await query.readCapture(await query.captureScalarFrame(frame, true))).statistics.histogram).toEqual(
    histogram(values).bins,
  );
  query.releaseScalarFrame(frame);
});

test('resident Auto holds unusable frames and resumes with the entire interval and current config', async () => {
  const { query, input } = await setup();
  const token = await query.stageScalarFrame(input(oldValues), config(), identity());
  let frame = query.acceptScalarFrame(token);
  let cpu = updateAutoThresholdObservation(null, observation(oldValues), 0, 'relative');
  for (const tick of [1, 2]) {
    frame = await query.updateNativeScalarFrame(
      frame,
      input(Array.from({ length: 9 }, () => NaN)),
      config({ wallDeltaMs: 100, averagingSeconds: tick === 1 ? 1 : 3 }),
      identity(tick, tick),
    );
    const result = await query.readCapture(await query.captureScalarFrame(frame, true));
    effective(result, cpu);
    expect(result.statistics).toMatchObject({ available: false, validCount: 0, numericRejectCount: 9 });
    expect(result.statistics.histogram).toEqual(new Uint32Array(64));
    expect(result.statistics.min).toBeUndefined();
  }
  const resumed = config({ wallDeltaMs: 100, fraction: 0.8, averagingSeconds: 0.5 });
  frame = await query.updateNativeScalarFrame(frame, input(nextValues), resumed, identity(3, 3));
  cpu = updateAutoThresholdObservation(cpu, observation(nextValues), 300, 'relative', 0.8, {
    averagingSeconds: 0.5,
  });
  effective(await query.readCapture(await query.captureScalarFrame(frame)), cpu);
  const changed = config({ wallDeltaMs: 100, fraction: 0.2, averagingSeconds: 3 });
  frame = await query.updateNativeScalarFrame(frame, input(nextValues), changed, identity(4, 4));
  cpu = updateAutoThresholdObservation(cpu, observation(nextValues), 400, 'relative', 0.2, {
    averagingSeconds: 3,
  });
  effective(await query.readCapture(await query.captureScalarFrame(frame)), cpu);
  frame = await query.updateNativeScalarFrame(
    frame,
    input(nextValues),
    config({ rule: 'zero', averagingSeconds: 0 }),
    identity(5, 5),
  );
  cpu = updateAutoThresholdObservation(cpu, observation(nextValues), 400, 'zero', 0.5, {
    averagingSeconds: 0,
  });
  effective(await query.readCapture(await query.captureScalarFrame(frame)), cpu);
});

test('effective channels freeze independently, explicit manual values win, and unusable frames keep admitted fallback', async () => {
  const { query, input } = await setup();
  const missing = input(Array.from({ length: 9 }, () => undefined));
  let frame = query.acceptScalarFrame(await query.stageScalarFrame(missing, config(), identity()));
  let result = await query.readCapture(await query.captureScalarFrame(frame));
  expect(result.effective).toMatchObject({
    threshold: 0.5,
    bounds: { min: -2, max: 3 },
    step: Math.fround(0.01),
  });
  frame = await query.updateNativeScalarFrame(
    frame,
    input(Array.from({ length: 9 }, () => 2)),
    config({ averagingSeconds: 0 }),
    identity(1),
  );
  result = await query.readCapture(await query.captureScalarFrame(frame));
  const frozenBounds = result.effective.bounds;
  frame = await query.updateNativeScalarFrame(
    frame,
    input(nextValues),
    config({ autoRange: false, averagingSeconds: 0 }),
    identity(2),
  );
  result = await query.readCapture(await query.captureScalarFrame(frame));
  expect(result.effective.bounds).toEqual(frozenBounds);
  expect(result.effective.threshold).toBe(frozenBounds.min);
  frame = await query.updateNativeScalarFrame(
    frame,
    input(nextValues),
    config({ autoRange: false, autoLevel: false, applyManualBounds: true }),
    identity(3),
  );
  result = await query.readCapture(await query.captureScalarFrame(frame));
  expect(result.effective.bounds).toEqual({ min: -2, max: 3 });
  expect(result.effective.threshold).toBe(frozenBounds.min);
  expect(result.effective.step).toBeCloseTo(0.01, 7);
  frame = await query.updateNativeScalarFrame(
    frame,
    missing,
    config({
      autoRange: false,
      autoLevel: false,
      applyManualBounds: true,
      bounds: { min: -0.1, max: 0.1 },
    }),
    identity(4),
  );
  result = await query.readCapture(await query.captureScalarFrame(frame));
  expect(result.effective.bounds.min).toBeCloseTo(-0.1, 7);
  expect(result.effective.bounds.max).toBeCloseTo(0.1, 7);
  expect(result.effective.threshold).toBeCloseTo(0.1, 7);
  frame = await query.updateNativeScalarFrame(
    frame,
    input(nextValues),
    config({ autoRange: false, applyManualThreshold: true, threshold: 0.075 }),
    identity(5),
  );
  result = await query.readCapture(await query.captureScalarFrame(frame));
  expect(result.effective.threshold).toBeCloseTo(0.075, 7);
  frame = await query.updateNativeScalarFrame(
    frame,
    input(nextValues),
    config({ autoRange: false, autoLevel: false }),
    identity(6),
  );
  const held = await query.readCapture(await query.captureScalarFrame(frame));
  expect(held.effective).toEqual(result.effective);
});

test('candidate abort retains accepted policy, pending elapsed and loans; acceptance retires old loans', async () => {
  const { query, input } = await setup();
  let frame = query.acceptScalarFrame(await query.stageScalarFrame(input(oldValues), config(), identity()));
  frame = await query.updateNativeScalarFrame(
    frame,
    input(Array.from({ length: 9 }, () => NaN)),
    config({ wallDeltaMs: 100 }),
    identity(1),
  );
  const before = await query.readCapture(await query.captureScalarFrame(frame, true));
  const candidate = await query.stageScalarFrame(
    input(nextValues),
    config({ wallDeltaMs: 200, averagingSeconds: 0 }),
    identity(2),
    frame,
  );
  const candidateLoan = query.candidateScalarFrame(candidate);
  expect(candidateLoan.effective).not.toBe(frame.effective);
  expect(query.stats.liveBuffers).toBe(6);
  await expect(query.updateNativeScalarFrame(frame, input(oldValues), config(), identity(2))).rejects.toThrow(
    /outstanding candidate/,
  );
  const retained = await query.readCapture(await query.captureScalarFrame(frame, true));
  expect(retained.effective).toEqual(before.effective);
  expect(retained.statistics).toEqual(before.statistics);
  query.abortScalarFrame(candidate);
  expect(query.stats.liveBuffers).toBe(3);
  expect(() => query.candidateScalarFrame(candidate)).toThrow(/Stale/);
  await expect(query.captureScalarFrame(candidateLoan)).rejects.toThrow(/Stale/);
  frame = await query.updateNativeScalarFrame(
    frame,
    input(nextValues),
    config({ wallDeltaMs: 200 }),
    identity(2),
  );
  const cpu = updateAutoThresholdObservation(
    updateAutoThresholdObservation(null, observation(oldValues), 0, 'relative'),
    observation(nextValues),
    300,
    'relative',
  );
  effective(await query.readCapture(await query.captureScalarFrame(frame)), cpu);
  const old = frame;
  const success = await query.stageScalarFrame(
    input(nextValues),
    config({ autoRange: false, autoLevel: false }),
    identity(3),
    frame,
  );
  const staged = query.candidateScalarFrame(success);
  frame = query.acceptScalarFrame(success);
  expect(frame.effective).toBe(staged.effective);
  expect(frame).not.toBe(staged);
  expect(query.stats.liveBuffers).toBe(3);
  await expect(query.captureScalarFrame(old)).rejects.toThrow(/Stale/);
  await expect(query.captureScalarFrame(staged)).rejects.toThrow(/Stale/);
});

test('detached maps do not block native submission and map failure/disposal release bounded capture resources', async () => {
  const { query, input } = await setup();
  let frame = query.acceptScalarFrame(await query.stageScalarFrame(input(oldValues), config(), identity()));
  const capture = await query.captureScalarFrame(frame);
  expect(capture.byteLength).toBe(36);
  const prototype = Object.getPrototypeOf(frame.effective) as GPUBuffer,
    original = prototype.mapAsync;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const maps = vi.spyOn(prototype, 'mapAsync').mockImplementationOnce(function (
    this: GPUBuffer,
    mode: number,
  ) {
    return original.call(this, mode).then(() => gate);
  });
  const pending = query.readCapture(capture);
  frame = await query.updateNativeScalarFrame(
    frame,
    input(nextValues),
    config({ wallDeltaMs: 100 }),
    identity(1),
  );
  expect(query.stats.liveBuffers).toBe(4);
  release();
  const old = await pending;
  expect(old.identity.generation.tick).toBe(0);
  expect(query.stats.liveBuffers).toBe(3);
  expect(query.stats.readbackBytes).toBe(36);
  await expect(query.readCapture(capture)).rejects.toThrow(/Stale/);
  maps.mockRejectedValueOnce(Error('Injected mapping failure'));
  await expect(query.readCapture(await query.captureScalarFrame(frame))).rejects.toThrow(/mapping failure/);
  expect(query.stats.liveBuffers).toBe(3);
  await query.captureScalarFrame(frame, true);
  query.dispose();
  expect(query.stats.liveBuffers).toBe(0);
});

test('scalar frame snapshots CPU identity and config and rejects mismatched context before touching accepted buffers', async () => {
  const { query, input } = await setup();
  const selected = input(oldValues),
    stamp = identity();
  const controls = { ...config(), bounds: { min: -2, max: 3 } };
  const staged = query.stageScalarFrame(selected, controls, stamp);
  stamp.generation.tick = 99;
  stamp.output.object = 'mutated';
  controls.bounds.min = -99;
  const frame = query.acceptScalarFrame(await staged);
  expect(frame.identity.generation.tick).toBe(0);
  expect(frame.identity.output.object).toBe('scalar');
  await expect(
    query.updateNativeScalarFrame(frame, selected, config(), { ...identity(1), latticeId: 2 }),
  ).rejects.toThrow(/context changed/);
  await expect(
    query.stageScalarFrame(selected, config({ bounds: { min: 1, max: 1 } }), identity(1), frame),
  ).rejects.toThrow(/policy controls/);
  expect(query.stats.liveBuffers).toBe(3);
  const reset = await query.updateNativeScalarFrame(frame, selected, config({ reset: true }), {
    ...identity(1),
    latticeId: 2,
  });
  expect(reset.identity.latticeId).toBe(2);
});
