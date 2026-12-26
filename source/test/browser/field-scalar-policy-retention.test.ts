import type { Buffer } from 'vgpu/core';
import { afterEach, expect, test, vi } from 'vite-plus/test';

import { squareLattice } from '../../model/lattice';
import { FIELD_GPU_SCALAR_FRAME_ABI } from '../../runtime/field-gpu-layout';
import {
  createFieldWebGpuQueries,
  type FieldGpuQueryInput,
  type FieldGpuScalarFrameConfig,
  type FieldWebGpuQueries,
} from '../../runtime/field-webgpu-queries';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';
import { stepAuto } from '../fixtures/auto-threshold';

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
function identity(tick = 0, latticeId = 1) {
  return {
    channel: '0/scalar',
    generation: { session: 1, document: 1, update: tick },
    time: tick / 60,
    output: { object: 'scalar', output: 'value' as const },
    latticeId,
    policyRevision: 0,
  };
}
async function setupQuery() {
  const context = await createWebGpuContext();
  contexts.push(context);
  const query = await createFieldWebGpuQueries(context);
  queries.push(query);
  function input(n: number, unavailable = false): FieldGpuQueryInput {
    const data = new ArrayBuffer(n * n * 16),
      view = new DataView(data);
    for (let i = 0; i < n * n; i++) {
      view.setFloat32(i * 16, i, true);
      view.setUint32(i * 16 + 8, unavailable ? 0 : 1, true);
      view.setUint32(i * 16 + 12, 1, true);
    }
    const buffer = context.device.createBuffer({ size: data.byteLength, usage: ['storage', 'copy_dst'] });
    buffers.push(buffer);
    buffer.write(data);
    return {
      root: { buffer: buffer.gpu, lattice: squareLattice(n), sampleOffset: 0, kind: 1 },
      selection: { kind: 'scalar', output: 'value' },
    };
  }
  return { query, input };
}

test('dormant policy owns exactly two buffers, reattaches fresh statistics and preserves freeze through math reset', async () => {
  const { query, input } = await setupQuery(),
    first = input(3);
  const maps = vi.spyOn(Object.getPrototypeOf(first.root.buffer), 'mapAsync');
  let frame = await query.updateScalarFrame(first, config({ attackSeconds: 0 }), identity());
  frame = await query.updateScalarFrame(
    first,
    config({ autoLevel: false, autoRange: false }),
    identity(1),
    frame,
  );
  const before = await query.captureScalarFrame(frame),
    count = maps.mock.calls.length;
  const policy = query.detachScalarPolicy(frame);
  expect(query.stats.liveBuffers).toBe(3); // Two retained buffers plus independent capture staging.
  expect(Object.keys(policy)).toEqual([]);
  await expect(query.captureScalarFrame(frame)).rejects.toThrow(/Stale/);
  const next = input(5);
  const frozen = config({ autoLevel: false, autoRange: false, reset: true });
  const accepted = await query.updateScalarFrame(next, frozen, identity(2, 2), policy);
  expect(() => query.releaseScalarPolicy(policy)).toThrow(/Stale/);
  expect(accepted.input.root).toBe(next.root);
  expect(accepted.effective.size).toBe(FIELD_GPU_SCALAR_FRAME_ABI.effectiveBytes);
  expect(accepted.statistics.size).toBe(272);
  const after = await query.captureScalarFrame(accepted);
  expect(maps.mock.calls.length).toBe(count);
  const old = await query.readCapture(before),
    current = await query.readCapture(after);
  // Frozen channels survive the reset; the range Fit field colors use is not one of them and snaps to the field.
  const { fieldRange, ...frozenChannels } = current.effective;
  expect(frozenChannels).toEqual({ ...old.effective, fieldRange: undefined });
  expect(fieldRange).toEqual({ min: 0, max: 24 });
  expect(current.statistics).toMatchObject({ min: 0, max: 24, validCount: 25 });
  const explicit = await query.updateScalarFrame(
    next,
    {
      ...frozen,
      applyManualThreshold: true,
      threshold: 0.5,
      applyManualBounds: true,
      bounds: { min: -2, max: 3 },
    },
    identity(3, 2),
    accepted,
  );
  const patched = await query.readCapture(await query.captureScalarFrame(explicit));
  expect(patched.effective).toMatchObject({ threshold: 0.5, bounds: { min: -2, max: 3 } });
  const retained = query.detachScalarPolicy(explicit);
  expect(query.stats.liveBuffers).toBe(2);
  query.releaseScalarPolicy(retained);
  expect(query.stats.liveBuffers).toBe(0);
});

test('dormant EMA and pending skipped-frame delta survive new roots without a math reset', async () => {
  const { query, input } = await setupQuery(),
    first = input(3);
  let frame = await query.updateScalarFrame(first, config(), identity());
  frame = await query.updateScalarFrame(input(3, true), config({ sceneSeconds: 0.15 }), identity(1), frame);
  const policy = query.detachScalarPolicy(frame),
    next = input(5);
  const resumed = await query.updateScalarFrame(next, config({ sceneSeconds: 0.35 }), identity(2, 2), policy);
  const captured = await query.readCapture(await query.captureScalarFrame(resumed));
  // The relative rule reads the range alone, so any one-bin histogram stands for the frame.
  const summary = (max: number) => ({ min: 0, max, bins: [1, ...Array.from({ length: 63 }, () => 0)] });
  const times = { attackSeconds: 1, holdSeconds: 0, memorySeconds: 0 };
  const old = stepAuto(null, summary(8), 0, 'relative', 0.5, times);
  const expected = stepAuto(old, summary(24), 0.5, 'relative', 0.5, times);
  expect(captured.effective.threshold).toBeCloseTo(expected.level, 5);
  expect(captured.effective.bounds.min).toBeCloseTo(expected.bounds.min, 5);
  expect(captured.effective.bounds.max).toBeCloseTo(expected.bounds.max, 5);
});
