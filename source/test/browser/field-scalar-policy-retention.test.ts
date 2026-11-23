import type { Buffer } from 'vgpu/core';
import { afterEach, expect, test, vi } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import { fieldRefKey } from '../../model/field-output';
import {
  scalarChannelKey,
  subjectPolicy,
  viewQuantities,
  type MainWorkspace,
  type ScalarPolicy,
} from '../../model/field-workspace';
import { squareLattice } from '../../model/lattice';
import { kindOf } from '../../model/quantity';
import { FIELD_GPU_SCALAR_FRAME_ABI } from '../../runtime/field-gpu-layout';
import { FieldSession, type FieldSessionEvent } from '../../runtime/field-session';
import {
  createFieldWebGpuQueries,
  type FieldGpuQueryInput,
  type FieldGpuScalarFrameConfig,
  type FieldGpuScalarFrameObservation,
  type FieldWebGpuQueries,
} from '../../runtime/field-webgpu-queries';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';
import { stepAuto } from '../fixtures/auto-threshold';

const sessions: FieldSession[] = [],
  canvases: HTMLCanvasElement[] = [];
const contexts: WebGpuContext[] = [],
  queries: FieldWebGpuQueries[] = [],
  buffers: Buffer[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const session of sessions.splice(0)) {
    session.dispose();
  }
  for (const canvas of canvases.splice(0)) {
    canvas.remove();
  }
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
    channel: 'living/0/scalar',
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

/** The workspace with the Living view's scalar policy edited (and its density, when given). */
function withLivingPolicy(workspace: MainWorkspace, patch: Partial<ScalarPolicy>, samples?: number) {
  const living = workspace.modes.living,
    view = living.views[0];
  const policy = subjectPolicy(view);
  if (!policy) {
    throw Error('Scalar fixture required');
  }
  return {
    ...workspace,
    modes: {
      ...workspace.modes,
      living: {
        ...living,
        views: [
          {
            ...view,
            samples: samples ?? view.samples,
            ...viewQuantities(view.subject, { ...policy, ...patch }),
          },
          ...living.views.slice(1),
        ],
      },
    },
  };
}

test('actual inactive/reactivated output retains GPU frozen channels instead of authored fallback numbers', async () => {
  const initial = initialMainRecipe(),
    output = initial.workspace.modes.living.views[0].subject;
  if (kindOf(output) !== 'scalar') {
    throw Error('Scalar fixture required');
  }
  const key = fieldRefKey(output),
    channel = scalarChannelKey('living', 0, output);
  initial.workspace = {
    ...withLivingPolicy(
      initial.workspace,
      {
        threshold: 0.5,
        bounds: { min: -2, max: 3 },
        autoThreshold: true,
        rangeMode: 'auto',
        autoRule: 'zero',
        attackSeconds: 0,
        memorySeconds: 0,
      },
      17,
    ),
    playback: { ...initial.workspace.playback, playing: false },
  };
  const events: FieldSessionEvent[] = [],
    waiting = new Set<() => void>();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  document.body.append(canvas);
  canvases.push(canvas);
  const session = new FieldSession(canvas, {
    onEvent: (event) => {
      events.push(event);
      for (const check of waiting) {
        check();
      }
    },
  });
  sessions.push(session);
  function controls(predicate: (value: FieldGpuScalarFrameObservation) => boolean) {
    return new Promise<FieldGpuScalarFrameObservation>((resolve, reject) => {
      const finish = (error?: Error, value?: FieldGpuScalarFrameObservation) => {
        clearTimeout(timer);
        waiting.delete(check);
        if (error) {
          reject(error);
        } else {
          resolve(value!);
        }
      };
      const check = () => {
        const failed = events.find(
          (event) => event.kind === 'context-lost' || event.kind === 'scalar-controls-error',
        );
        if (failed) {
          finish(Error(JSON.stringify(failed)));
          return;
        }
        const found = events.find(
          (event) => event.kind === 'scalar-controls' && predicate(event.observation),
        );
        if (found?.kind === 'scalar-controls') {
          finish(undefined, found.observation);
        }
      };
      const timer = setTimeout(() => finish(Error('Existing 15s session watchdog: missing controls')), 15000);
      waiting.add(check);
      check();
    });
  }
  await session.ready;
  await session.replace(initial.document, initial.workspace, false);
  const automatic = await controls(
    (value) => fieldRefKey(value.identity.output) === key && value.identity.policyRevision === 0,
  );
  expect(automatic.effective.threshold).toBe(0);
  const frozen = withLivingPolicy(initial.workspace, { autoThreshold: false, rangeMode: 'manual' });
  await session.setWorkspace(frozen, [{ channel, revision: 1 }]);
  const before = await controls(
    (value) => fieldRefKey(value.identity.output) === key && value.identity.policyRevision === 1,
  );
  expect(before.effective.threshold).toBe(0);
  const inactive = { ...frozen, experiments: { ...frozen.experiments, active: 'painted' as const } };
  const away = await session.setWorkspace(inactive);
  expect(away.outputs.some((entry) => fieldRefKey(entry.descriptor.ref) === key)).toBe(false);
  const painted = initial.document.root.children.find(
    (node) => node.id === inactive.modes.painted.views[0].subject.object,
  );
  if (painted?.kind !== 'field') {
    throw Error('Painted scalar fixture required');
  }
  await session.edit([{ kind: 'patch-scalar-values', targets: [painted.id], patch: { gain: 0.9 } }]);
  const back = await session.setWorkspace(frozen);
  const descriptor = back.outputs.find((entry) => fieldRefKey(entry.descriptor.ref) === key)!.descriptor;
  const after = await controls(
    (value) =>
      fieldRefKey(value.identity.output) === key &&
      value.identity.latticeId === descriptor.lattice.id &&
      value.revision > before.revision,
  );
  expect(after.effective).toEqual(before.effective);
  expect(subjectPolicy(frozen.modes.living.views[0])).toMatchObject({
    threshold: 0.5,
    bounds: { min: -2, max: 3 },
  });
  await session.setWorkspace(inactive);
  await session.setWorkspace(inactive, [
    { channel, revision: 2, threshold: 0.5, bounds: { min: -2, max: 3 } },
  ]);
  const tuned = withLivingPolicy(frozen, { autoFraction: 0.3, attackSeconds: 0.5 });
  await session.setWorkspace({ ...tuned, experiments: inactive.experiments }, [{ channel, revision: 3 }]);
  const returned = await session.setWorkspace(tuned);
  const returnedId = returned.outputs.find((entry) => fieldRefKey(entry.descriptor.ref) === key)!.descriptor
    .lattice.id;
  const explicit = await controls(
    (value) =>
      fieldRefKey(value.identity.output) === key &&
      value.identity.policyRevision === 3 &&
      value.identity.latticeId === returnedId,
  );
  expect(explicit.effective).toMatchObject({ threshold: 0.5, bounds: { min: -2, max: 3 } });
});
