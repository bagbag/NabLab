import type { Buffer } from 'vgpu/core';
import { afterEach, expect, test, vi } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import { updateAutoThresholdObservation } from '../../auto-threshold';
import { identityCompositionFrame } from '../../composition';
import { fieldRefKey } from '../../model/field-output';
import { FieldSession, type FieldSessionEvent } from '../../runtime/field-session';
import {
  createFieldWebGpuQueries,
  type FieldGpuQueryInput,
  type FieldGpuScalarFrameConfig,
  type FieldGpuScalarFrameObservation,
  type FieldWebGpuQueries,
} from '../../runtime/field-webgpu-queries';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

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
    wallDeltaMs: 0,
    averagingSeconds: 1,
    threshold: 0.5,
    bounds: { min: -2, max: 3 },
    ...patch,
  };
}
function identity(tick = 0, latticeId = 1) {
  return {
    generation: { session: 1, document: 1, tick },
    time: tick / 60,
    output: { object: 'scalar', kind: 'scalar' as const, output: 'value' as const },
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
      root: { buffer: buffer.gpu, n, sampleOffset: 0, kind: 1, frame: { ...identityCompositionFrame } },
      selection: { kind: 'scalar', output: 'value' },
    };
  }
  return { query, input };
}

test('dormant policy owns exactly two buffers, reattaches fresh statistics and preserves freeze through math reset/abort', async () => {
  const { query, input } = await setupQuery(),
    first = input(3);
  const maps = vi.spyOn(Object.getPrototypeOf(first.root.buffer), 'mapAsync');
  let frame = query.acceptScalarFrame(
    await query.stageScalarFrame(first, config({ averagingSeconds: 0 }), identity()),
  );
  frame = query.acceptScalarFrame(
    await query.stageScalarFrame(first, config({ autoLevel: false, autoRange: false }), identity(1), frame),
  );
  const before = await query.captureScalarFrame(frame),
    count = maps.mock.calls.length;
  const policy = query.detachScalarPolicy(frame);
  expect(query.stats.liveBuffers).toBe(3); // Two retained buffers plus independent capture staging.
  expect(Object.keys(policy)).toEqual([]);
  await expect(query.captureScalarFrame(frame)).rejects.toThrow(/Stale/);
  const next = input(5);
  const frozen = config({ autoLevel: false, autoRange: false, reset: true });
  const aborted = await query.stageScalarFrame(next, frozen, identity(2, 2), policy);
  expect(() => query.releaseScalarPolicy(policy)).toThrow(/outstanding/);
  query.abortScalarFrame(aborted);
  expect(query.stats.liveBuffers).toBe(3);
  const accepted = query.acceptScalarFrame(
    await query.stageScalarFrame(next, frozen, identity(2, 2), policy),
  );
  expect(() => query.releaseScalarPolicy(policy)).toThrow(/Stale/);
  expect(accepted.input.root).toBe(next.root);
  expect(accepted.effective.size).toBe(16);
  expect(accepted.statistics.size).toBe(272);
  const after = await query.captureScalarFrame(accepted);
  expect(maps.mock.calls.length).toBe(count);
  const old = await query.readCapture(before),
    current = await query.readCapture(after);
  expect(current.effective).toEqual(old.effective);
  expect(current.statistics).toMatchObject({ min: 0, max: 24, validCount: 25 });
  const explicit = query.acceptScalarFrame(
    await query.stageScalarFrame(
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
    ),
  );
  const patched = await query.readCapture(await query.captureScalarFrame(explicit));
  expect(patched.effective).toMatchObject({ threshold: 0.5, bounds: { min: -2, max: 3 } });
  const retained = query.detachScalarPolicy(explicit);
  expect(query.stats.liveBuffers).toBe(2);
  await expect(
    query.stageScalarFrame(
      next,
      config(),
      { ...identity(4), generation: { session: 1, document: 0, tick: 4 } },
      retained,
    ),
  ).rejects.toThrow(/context changed/);
  await expect(
    query.stageScalarFrame(
      next,
      config(),
      { ...identity(4), output: { ...identity().output, object: 'other' } },
      retained,
    ),
  ).rejects.toThrow(/context changed/);
  await expect(
    query.stageScalarFrame(
      next,
      config(),
      { ...identity(4), generation: { session: 2, document: 1, tick: 4 } },
      retained,
    ),
  ).rejects.toThrow(/context changed/);
  query.releaseScalarPolicy(retained);
  expect(query.stats.liveBuffers).toBe(0);
});

test('dormant EMA and pending skipped-frame delta survive new roots without a math reset', async () => {
  const { query, input } = await setupQuery(),
    first = input(3);
  let frame = query.acceptScalarFrame(await query.stageScalarFrame(first, config(), identity()));
  frame = await query.updateNativeScalarFrame(
    frame,
    input(3, true),
    config({ wallDeltaMs: 150 }),
    identity(1),
  );
  const policy = query.detachScalarPolicy(frame),
    next = input(5);
  const resumed = query.acceptScalarFrame(
    await query.stageScalarFrame(next, config({ wallDeltaMs: 350 }), identity(2, 2), policy),
  );
  const captured = await query.readCapture(await query.captureScalarFrame(resumed));
  const old = updateAutoThresholdObservation(null, { min: 0, max: 8, level: 4 }, 0, 'relative', 0.5, {
    averagingSeconds: 1,
  });
  const expected = updateAutoThresholdObservation(old, { min: 0, max: 24, level: 12 }, 500, 'relative', 0.5, {
    averagingSeconds: 1,
  });
  expect(captured.effective.threshold).toBeCloseTo(expected.level, 5);
  expect(captured.effective.bounds.min).toBeCloseTo(expected.bounds.min, 5);
  expect(captured.effective.bounds.max).toBeCloseTo(expected.bounds.max, 5);
});

test('actual inactive/reactivated output retains GPU frozen channels instead of authored fallback numbers', async () => {
  const initial = initialMainRecipe(),
    output = initial.workspace.modes.living.primary.output;
  if (output.kind !== 'scalar') {
    throw Error('Scalar fixture required');
  }
  const key = fieldRefKey(output);
  initial.workspace = {
    ...initial.workspace,
    preferredAnalysisSamples: 17,
    playback: { ...initial.workspace.playback, playing: false },
    scalarPolicies: initial.workspace.scalarPolicies.map((policy) =>
      fieldRefKey(policy.output) === key
        ? {
            ...policy,
            threshold: 0.5,
            bounds: { min: -2, max: 3 },
            autoThreshold: true,
            rangeMode: 'auto',
            autoRule: 'zero',
            averagingSeconds: 0,
          }
        : policy,
    ),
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
  const frozen = {
    ...initial.workspace,
    scalarPolicies: initial.workspace.scalarPolicies.map((policy) =>
      fieldRefKey(policy.output) === key
        ? { ...policy, autoThreshold: false, rangeMode: 'manual' as const }
        : policy,
    ),
  };
  await session.setWorkspace(frozen, [{ output, revision: 1 }]);
  const before = await controls(
    (value) => fieldRefKey(value.identity.output) === key && value.identity.policyRevision === 1,
  );
  expect(before.effective.threshold).toBe(0);
  const inactive = { ...frozen, experiments: { ...frozen.experiments, active: 'painted' as const } };
  const away = await session.setWorkspace(inactive);
  expect(away.outputs.some((entry) => fieldRefKey(entry.descriptor.ref) === key)).toBe(false);
  const painted = initial.document.root.children.find(
    (node) => node.id === inactive.modes.painted.primary.output.object,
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
  expect(frozen.scalarPolicies.find((policy) => fieldRefKey(policy.output) === key)).toMatchObject({
    threshold: 0.5,
    bounds: { min: -2, max: 3 },
  });
  await session.setWorkspace(inactive);
  await session.setWorkspace(inactive, [
    { output, revision: 2, threshold: 0.5, bounds: { min: -2, max: 3 } },
  ]);
  const tuned = {
    ...frozen,
    scalarPolicies: frozen.scalarPolicies.map((policy) =>
      fieldRefKey(policy.output) === key ? { ...policy, autoFraction: 0.3, averagingSeconds: 0.5 } : policy,
    ),
  };
  await session.setWorkspace({ ...tuned, experiments: inactive.experiments }, [{ output, revision: 3 }]);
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
