import type { Buffer } from 'vgpu/core';
import { afterEach, expect, test, vi } from 'vite-plus/test';

import { squareLattice } from '../../model/lattice';
import { FIELD_GPU_SCALAR_FRAME_ABI, type FieldGpuRootSpan } from '../../runtime/field-gpu-layout';
import {
  createFieldWebGpuQueries,
  type FieldWebGpuQueries,
  type FieldGpuQueryInput,
  type FieldGpuScalarFrameConfig,
  type FieldGpuScalarFrameObservation,
} from '../../runtime/field-webgpu-queries';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';
import { stepAuto, thresholdStep, type AutoOracleState } from '../fixtures/auto-threshold';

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
      lattice: squareLattice(n),
      kind: 1,
    });
    return { root, selection: { kind: 'scalar', output: 'value' } };
  }
  return { context, query, input };
}
function identity(tick = 0, policyRevision = 0) {
  return {
    channel: '0/scalar',
    generation: { session: 1, document: 1, update: tick },
    time: tick / 60,
    output: { object: 'scalar', output: 'value' as const },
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
    sceneSeconds: 0,
    attackSeconds: 1,
    holdSeconds: 0,
    memorySeconds: 0,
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
function effective(actual: FieldGpuScalarFrameObservation, expected: AutoOracleState) {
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
  let frame = await query.updateScalarFrame(firstInput, config({ attackSeconds: 0 }), identity());
  const mixed = clean.map((value, i) => (i % 101 === 0 ? undefined : i % 103 === 0 ? NaN : value));
  const selected = input(mixed, n);
  frame = await query.updateScalarFrame(selected, config({ attackSeconds: 0 }), identity(1), frame);
  expect(frame.input.root).toBe(selected.root);
  expect(frame.effective.size).toBe(FIELD_GPU_SCALAR_FRAME_ABI.effectiveBytes);
  expect(frame.statistics.size).toBe(FIELD_GPU_SCALAR_FRAME_ABI.statisticsBytes);
  const capture = await query.captureScalarFrame(frame, true);
  expect(capture.byteLength).toBe(300);
  expect(maps).not.toHaveBeenCalled();
  expect(query.stats.readbackBytes).toBe(0);
  expect(query.stats.liveBuffers).toBe(4);
  const capturedRevision = frame.revision;
  frame = await query.updateScalarFrame(firstInput, config(), identity(2), frame);
  const result = await query.readCapture(capture),
    h = histogram(mixed, n);
  expect(maps).toHaveBeenCalledTimes(1);
  expect(query.stats.readbackBytes).toBe(300);
  expect(result.revision).toBe(capturedRevision);
  expect(result.identity.generation.update).toBe(1);
  expect(result.statistics.histogram).toEqual(h.bins);
  expect(result.statistics).toMatchObject({
    available: true,
    min: -32,
    max: 31,
    validCount: mixed.filter((value) => value !== undefined && Number.isFinite(value)).length,
    unavailableCount: mixed.filter((value) => value === undefined || Number.isNaN(value)).length,
  });
  expect('input' in result).toBe(false);
  const steady = query.stats.liveBuffers;
  for (let tick = 3; tick < 15; tick++) {
    frame = await query.updateScalarFrame(firstInput, config({ sceneSeconds: 0.016 }), identity(tick), frame);
    expect(query.stats.liveBuffers).toBe(steady);
  }
  expect(steady).toBe(3);
  query.releaseScalarFrame(frame);
  expect(query.stats.liveBuffers).toBe(0);
});

test('resident Auto holds unusable frames and resumes with the entire interval and current config', async () => {
  const { query, input } = await setup();
  let frame = await query.updateScalarFrame(input(oldValues), config(), identity());
  let cpu = stepAuto(null, histogram(oldValues), 0, 'relative', 0.5, {
    attackSeconds: 1,
    holdSeconds: 0,
    memorySeconds: 0,
  });
  for (const tick of [1, 2]) {
    frame = await query.updateScalarFrame(
      input(Array.from({ length: 9 }, () => NaN)),
      config({ sceneSeconds: 0.1, attackSeconds: tick === 1 ? 1 : 3 }),
      identity(tick, tick),
      frame,
    );
    const result = await query.readCapture(await query.captureScalarFrame(frame, true));
    effective(result, cpu);
    expect(result.statistics).toMatchObject({ available: false, validCount: 0, unavailableCount: 9 });
    expect(result.statistics.histogram).toEqual(new Uint32Array(64));
    expect(result.statistics.min).toBeUndefined();
  }
  const resumed = config({ sceneSeconds: 0.1, fraction: 0.8, attackSeconds: 0.5 });
  frame = await query.updateScalarFrame(input(nextValues), resumed, identity(3, 3), frame);
  cpu = stepAuto(cpu, histogram(nextValues), 0.3, 'relative', 0.8, {
    attackSeconds: 0.5,
    holdSeconds: 0,
    memorySeconds: 0,
  });
  effective(await query.readCapture(await query.captureScalarFrame(frame)), cpu);
  const changed = config({ sceneSeconds: 0.1, fraction: 0.2, attackSeconds: 3 });
  frame = await query.updateScalarFrame(input(nextValues), changed, identity(4, 4), frame);
  cpu = stepAuto(cpu, histogram(nextValues), 0.1, 'relative', 0.2, {
    attackSeconds: 3,
    holdSeconds: 0,
    memorySeconds: 0,
  });
  effective(await query.readCapture(await query.captureScalarFrame(frame)), cpu);
  frame = await query.updateScalarFrame(
    input(nextValues),
    config({ rule: 'zero', attackSeconds: 0 }),
    identity(5, 5),
    frame,
  );
  cpu = stepAuto(cpu, histogram(nextValues), 0, 'zero', 0.5, {
    attackSeconds: 0,
    holdSeconds: 0,
    memorySeconds: 0,
  });
  effective(await query.readCapture(await query.captureScalarFrame(frame)), cpu);
});

test('effective channels freeze independently, explicit manual values win, and unusable frames keep admitted fallback', async () => {
  const { query, input } = await setup();
  const missing = input(Array.from({ length: 9 }, () => undefined));
  let frame = await query.updateScalarFrame(missing, config(), identity());
  let result = await query.readCapture(await query.captureScalarFrame(frame));
  expect(result.effective).toMatchObject({
    threshold: 0.5,
    bounds: { min: -2, max: 3 },
    step: Math.fround(0.01),
  });
  frame = await query.updateScalarFrame(
    input(Array.from({ length: 9 }, () => 2)),
    config({ attackSeconds: 0 }),
    identity(1),
    frame,
  );
  result = await query.readCapture(await query.captureScalarFrame(frame));
  const frozenBounds = result.effective.bounds;
  frame = await query.updateScalarFrame(
    input(nextValues),
    config({ autoRange: false, attackSeconds: 0 }),
    identity(2),
    frame,
  );
  result = await query.readCapture(await query.captureScalarFrame(frame));
  expect(result.effective.bounds).toEqual(frozenBounds);
  expect(result.effective.threshold).toBe(frozenBounds.min);
  frame = await query.updateScalarFrame(
    input(nextValues),
    config({ autoRange: false, autoLevel: false, applyManualBounds: true }),
    identity(3),
    frame,
  );
  result = await query.readCapture(await query.captureScalarFrame(frame));
  expect(result.effective.bounds).toEqual({ min: -2, max: 3 });
  expect(result.effective.threshold).toBe(frozenBounds.min);
  expect(result.effective.step).toBeCloseTo(0.01, 7);
  frame = await query.updateScalarFrame(
    missing,
    config({
      autoRange: false,
      autoLevel: false,
      applyManualBounds: true,
      bounds: { min: -0.1, max: 0.1 },
    }),
    identity(4),
    frame,
  );
  result = await query.readCapture(await query.captureScalarFrame(frame));
  expect(result.effective.bounds.min).toBeCloseTo(-0.1, 7);
  expect(result.effective.bounds.max).toBeCloseTo(0.1, 7);
  expect(result.effective.threshold).toBeCloseTo(0.1, 7);
  frame = await query.updateScalarFrame(
    input(nextValues),
    config({ autoRange: false, applyManualThreshold: true, threshold: 0.075 }),
    identity(5),
    frame,
  );
  result = await query.readCapture(await query.captureScalarFrame(frame));
  expect(result.effective.threshold).toBeCloseTo(0.075, 7);
  frame = await query.updateScalarFrame(
    input(nextValues),
    config({ autoRange: false, autoLevel: false }),
    identity(6),
    frame,
  );
  const held = await query.readCapture(await query.captureScalarFrame(frame));
  expect(held.effective).toEqual(result.effective);
});

test('detached maps do not block a scalar update and map failure/disposal release bounded capture resources', async () => {
  const { query, input } = await setup();
  let frame = await query.updateScalarFrame(input(oldValues), config(), identity());
  const capture = await query.captureScalarFrame(frame);
  expect(capture.byteLength).toBe(44);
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
  frame = await query.updateScalarFrame(input(nextValues), config({ sceneSeconds: 0.1 }), identity(1), frame);
  expect(query.stats.liveBuffers).toBe(4);
  release();
  const old = await pending;
  expect(old.identity.generation.update).toBe(0);
  expect(query.stats.liveBuffers).toBe(3);
  expect(query.stats.readbackBytes).toBe(44);
  await expect(query.readCapture(capture)).rejects.toThrow(/Stale/);
  maps.mockRejectedValueOnce(Error('Injected mapping failure'));
  await expect(query.readCapture(await query.captureScalarFrame(frame))).rejects.toThrow(/mapping failure/);
  expect(query.stats.liveBuffers).toBe(3);
  await query.captureScalarFrame(frame, true);
  query.dispose();
  expect(query.stats.liveBuffers).toBe(0);
});

test('scalar frame snapshots inputs and protects the prior loan during the update', async () => {
  const { query, input } = await setup();
  const selected = input(oldValues),
    stamp = identity(1);
  const prior = await query.updateScalarFrame(selected, config(), identity());
  const controls = {
    ...config({ autoRange: false, applyManualBounds: true }),
    bounds: { min: -2, max: 3 },
  };
  const pending = query.updateScalarFrame(selected, controls, stamp, prior);
  expect(() => query.releaseScalarFrame(prior)).toThrow(/GPU context busy/);
  stamp.generation.update = 99;
  stamp.output.object = 'mutated';
  controls.bounds.min = -99;
  const frame = await pending;
  expect(frame.identity.generation.update).toBe(1);
  expect(frame.identity.output.object).toBe('scalar');
  const read = await query.readCapture(await query.captureScalarFrame(frame));
  expect(read.effective.bounds).toEqual({ min: -2, max: 3 });
  expect(query.stats.liveBuffers).toBe(3);
  const reset = await query.updateScalarFrame(
    selected,
    config({ reset: true }),
    {
      ...identity(2),
      latticeId: 2,
    },
    frame,
  );
  expect(reset.identity.latticeId).toBe(2);
});

test('Breathe sweeps the level, clamps it to the range and leaves the threshold and Auto untouched', async () => {
  const { query, input } = await setup();
  const fixed = { autoRange: false, autoLevel: false, applyManualBounds: true, applyManualThreshold: true };
  // Bounds -2..3: half range 2.5 around a centre of 0.5.
  let frame = await query.updateScalarFrame(
    input(nextValues),
    config({ ...fixed, breatheOffset: 0 }),
    identity(0),
  );
  let seen = await query.readCapture(await query.captureScalarFrame(frame));
  expect(seen.effective.level).toBeCloseTo(0.5, 6);
  expect(seen.effective.level).toBe(seen.effective.threshold);
  for (const [offset, level] of [
    [0.5, 0.5 + 0.5 * 2.5],
    [-0.5, 0.5 - 0.5 * 2.5],
    [1, 3],
    [-1, -2],
  ] as const) {
    frame = await query.updateScalarFrame(
      input(nextValues),
      config({ ...fixed, breatheOffset: offset }),
      identity(1),
      frame,
    );
    seen = await query.readCapture(await query.captureScalarFrame(frame));
    expect(seen.effective.level).toBeCloseTo(level, 5);
    expect(seen.effective.threshold).toBeCloseTo(0.5, 6);
  }
  // A centre near the edge clamps the swept level.
  frame = await query.updateScalarFrame(
    input(nextValues),
    config({ ...fixed, threshold: 2.5, breatheOffset: 0.9 }),
    identity(2),
    frame,
  );
  seen = await query.readCapture(await query.captureScalarFrame(frame));
  expect(seen.effective.level).toBe(3);
  expect(seen.effective.threshold).toBeCloseTo(2.5, 6);

  // Auto's centre and range match a run without Breathe.
  const plain = await setup(),
    auto = await query.updateScalarFrame(input(oldValues), config({ breatheOffset: 0.8 }), identity(3)),
    reference = await plain.query.updateScalarFrame(plain.input(oldValues), config(), identity(3));
  const [a, b] = [
    await query.readCapture(await query.captureScalarFrame(auto)),
    await plain.query.readCapture(await plain.query.captureScalarFrame(reference)),
  ];
  expect(a.effective.threshold).toBe(b.effective.threshold);
  expect(a.effective.bounds).toEqual(b.effective.bounds);
  expect(a.effective.level).not.toBe(a.effective.threshold);
});
