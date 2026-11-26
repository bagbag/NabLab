import { afterEach, expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import { defaultMotionSettings } from '../../field';
import type { Complex, EmitterProducer } from '../../model/complex-field';
import { emitterDopplerField, emitterField, emitterTiming } from '../../model/emitter';
import { defaultSliceRate } from '../../model/field-document';
import type { FieldDocument, FieldObjectDefinition } from '../../model/field-document';
import { fieldRefKey } from '../../model/field-output';
import type { SpatialObjectBase } from '../../model/spatial-document';
import {
  advanceEmitterHistory,
  emitterWindow,
  shiftEmitterHistory,
  type EmitterHistory,
} from '../../runtime/emitter-history';
import type { FieldSession } from '../../runtime/field-session';
import { TrackedSession, observeSamples } from '../fixtures/observe';

const sessions: FieldSession[] = [];
afterEach(() => sessions.splice(0).forEach((session) => session.dispose()));

// The orbital scene publishes its complex field's amplitude; the emitter replaces the orbital in it.
const recipe = initialMainRecipe('orbital-superposition', 17);
const output = recipe.workspace.modes.living.views[0].subject;
const centre = [0.47, 0.52] as const;

const withEmitter = (
  node: FieldObjectDefinition,
  producer: EmitterProducer,
  patch: Partial<Pick<SpatialObjectBase, 'motion' | 'initialVelocity'>> = {},
): FieldObjectDefinition =>
  node.kind === 'complex-field'
    ? { ...node, frame: { x: centre[0], y: centre[1], size: 0.6, rotation: 0.4 }, producer, ...patch }
    : node.kind === 'group'
      ? {
          ...node,
          // An emitter's amplitude is dimensionless, the orbital's a0^-3/2.
          aggregate:
            node.aggregate && 'units' in node.aggregate
              ? { ...node.aggregate, units: 'dimensionless' }
              : node.aggregate,
          children: node.children.map((child) => withEmitter(child, producer, patch)),
        }
      : node;

async function open(
  producer: EmitterProducer,
  patch: Partial<Pick<SpatialObjectBase, 'motion' | 'initialVelocity'>> = {},
) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const session = new TrackedSession(canvas);
  sessions.push(session);
  await session.ready;
  const edited: FieldDocument = {
    ...recipe.document,
    root: withEmitter(recipe.document.root, producer, patch) as FieldDocument['root'],
  };
  const latticeOf = (published: Pick<Awaited<ReturnType<FieldSession['replace']>>, 'outputs'>) =>
    published.outputs.find((entry) => fieldRefKey(entry.descriptor.ref) === fieldRefKey(output))!.descriptor
      .lattice;
  let lattice = latticeOf(await session.replace(edited, recipe.workspace, false));
  return {
    session,
    // Pan or zoom without advancing: the camera keeps the plan, and the draw re-places the view lattices, which
    // changes the distances the emitter tables cover, so they must be refilled.
    moveCamera: async (camera: (typeof recipe.workspace)['camera']) => {
      lattice = latticeOf(await session.setWorkspace({ ...recipe.workspace, camera }));
      expect((await session.draw())?.drawErrors).toEqual([]);
    },
    read: async (points: readonly (readonly [number, number])[]) =>
      (await observeSamples(session, output, lattice.id, points)).samples.map(
        (sample) => [sample.components[0], sample.components[1]] as Complex,
      ),
  };
}

const points: (readonly [number, number])[] = [];
for (const r of [0, 0.01, 0.05, 0.13, 0.27, 0.41]) {
  points.push([centre[0] + r * Math.cos(1.1 * r * 40), centre[1] + r * Math.sin(1.1 * r * 40)]);
}
const emitter = (
  waveform: EmitterProducer['waveform'],
  patch: Partial<EmitterProducer> = {},
): EmitterProducer => ({
  kind: 'emitter',
  waveform,
  frequency: 1.3,
  amplitude: [0.8, -0.35],
  phaseRate: 0.6,
  start: 0.25,
  detail: 16,
  ...patch,
});

test.each([
  ['steady', emitter({ kind: 'steady' }), [0.2, 1.1, 2.4, 5.3]],
  ['pulse', emitter({ kind: 'pulse' }), [0.5, 1.2, 2.2]],
  ['burst', emitter({ kind: 'burst', cycles: 3 }), [0.9, 2.1, 3.4]],
  ['chirp', emitter({ kind: 'chirp', endFrequency: 2.4, duration: 3 }), [1.4, 2.8]],
] as const)('a %s emitter in a scene reads its exact field, its frame placing it', async (_, e, times) => {
  const { session, read } = await open(e);
  let now = 0;
  for (const t of times) {
    await session.advance(t - now);
    now = t;
    await expectExact(e, await read(points), now, `t=${now}`);
  }
});

test('a pan or zoom while paused refills the distance table, so the field stays exact', async () => {
  const e = emitter({ kind: 'burst', cycles: 3 });
  const { session, read, moveCamera } = await open(e);
  // Advance with the emitter far out of view, so that command plans no table; the pans back must fill one.
  await moveCamera({ x: 3, y: 3, zoom: 1.3 });
  await session.advance(2.1);
  for (const camera of [
    { x: 0.55, y: 0.45, zoom: 1.3 },
    { x: 0.4, y: 0.6, zoom: 0.7 },
  ]) {
    await moveCamera(camera);
    await expectExact(e, await read(points), 2.1, `camera ${JSON.stringify(camera)}`);
  }
});

async function expectExact(e: EmitterProducer, gpu: Complex[], now: number, label: string) {
  const cpu = points.map(([x, y]) =>
    emitterField(e, Math.hypot(x - centre[0], y - centre[1]), now - e.start),
  );
  const peak = Math.max(1e-6, ...cpu.map((value) => Math.hypot(...value)));
  gpu.forEach((value, i) =>
    expect(Math.hypot(value[0] - cpu[i][0], value[1] - cpu[i][1]) / peak, `${label} point ${i}`).toBeLessThan(
      2e-3,
    ),
  );
}

const emitterId = (function find(node: FieldObjectDefinition): string | undefined {
  return node.kind === 'complex-field'
    ? node.id
    : node.kind === 'group'
      ? node.children.map(find).find(Boolean)
      : undefined;
})(recipe.document.root)!;
const wholeWorld = { left: -1, top: -1, right: 2, bottom: 2 };

/** A drifting steady emitter, and the path the test records from each commit as the session's rule keeps it. */
async function drifting(velocity: { x: number; y: number }) {
  const e = emitter({ kind: 'steady' }, { frequency: 2.5, phaseRate: 0, start: 0 });
  const run = await open(e, {
    motion: { mode: 'drift', settings: { ...defaultMotionSettings } },
    initialVelocity: velocity,
  });
  let history: EmitterHistory = new Map(),
    pose: { x: number; y: number } = { x: centre[0], y: centre[1] },
    now = 0;
  const record = (commit: { time: number; poses: Record<string, { frame: { x: number; y: number } }> }) => {
    now = commit.time;
    pose = { x: commit.poses[emitterId].frame.x, y: commit.poses[emitterId].frame.y };
    return pose;
  };
  return {
    ...run,
    e,
    pose: () => pose,
    now: () => now,
    history: () => history,
    shift: (dx: number, dy: number) =>
      (history = shiftEmitterHistory(history, new Map([[emitterId, { dx, dy }]]))),
    play: async (frames: number, step = 1 / 60) => {
      for (let i = 0; i < frames; i++) {
        record(await run.session.advance(step));
        history = advanceEmitterHistory(history, now, new Map([[emitterId, pose]]));
      }
    },
    record,
    /** Reads points around the emitter and compares them with the twin on the recorded path. */
    expectDoppler: async (label: string) => {
      const look = [
        [pose.x + 0.12, pose.y + 0.02],
        [pose.x - 0.12, pose.y - 0.02],
        [pose.x + 0.01, pose.y + 0.15],
        [pose.x - 0.2, pose.y + 0.08],
      ] as const;
      const window = emitterWindow(history.get(emitterId) ?? [], now, pose, wholeWorld, emitterTiming(e));
      expect(window, `${label}: a drifting emitter has a recorded path`).toBeDefined();
      const twin = look.map(([x, y]) => emitterDopplerField(e, window!.samples, x, y, now - e.start)),
        peak = Math.max(...twin.map((value) => Math.hypot(...value)));
      (await run.read(look)).forEach((value, i) =>
        expect(
          Math.hypot(value[0] - twin[i][0], value[1] - twin[i][1]) / peak,
          `${label} point ${i}`,
        ).toBeLessThan(2e-3),
      );
      return {
        twin,
        still: look.map(([x, y]) => emitterField(e, Math.hypot(x - pose.x, y - pose.y), now - e.start)),
        peak,
      };
    },
  };
}

test('a drifting emitter shows Doppler like the retarded-time twin, and playing or panning compiles nothing', async () => {
  const run = await drifting({ x: 0.1, y: 0.02 });
  // Count shader modules created from here on: a warmed session plays and pans on the pipelines it has.
  const proto = GPUDevice.prototype,
    create = proto.createShaderModule;
  let modules = 0;
  proto.createShaderModule = function (
    this: GPUDevice,
    ...args: Parameters<GPUDevice['createShaderModule']>
  ) {
    modules++;
    return create.apply(this, args);
  };
  try {
    await run.play(1);
    await run.moveCamera({ x: 0.5, y: 0.5, zoom: 1 });
    const warmed = modules;
    await run.play(180);
    await run.moveCamera({ x: 0.55, y: 0.45, zoom: 1.3 });
    await run.moveCamera({ x: 0.4, y: 0.6, zoom: 0.7 });
    expect(modules).toBe(warmed);
    const { twin, still, peak } = await run.expectDoppler('after play and pan');
    // Not the rigid picture: ahead of the emitter the waves differ from a still emitter's.
    expect(Math.hypot(twin[0][0] - still[0][0], twin[0][1] - still[0][1]) / peak).toBeGreaterThan(0.05);
  } finally {
    proto.createShaderModule = create;
  }
});

test('Restart time starts the path over, and dragging a moving emitter carries its pattern with it', async () => {
  const run = await drifting({ x: 0.1, y: 0.02 });
  await run.play(90);
  await run.session.restartTime();
  run.record(await run.session.advance(1 / 60));
  await run.play(60);
  await run.expectDoppler('after Restart time');
  // The drag moves the emitter and its past by the same step; the next frames carry on from there.
  const moved = await run.session.edit([
    {
      kind: 'patch-spatial-transform',
      target: emitterId,
      patch: { frame: { x: centre[0] + 0.1, y: centre[1] } },
    },
  ]);
  const before = run.pose();
  // The edit moves the stepped pose; the commit before it drew a slice behind (0.1 a second), so the drag
  // carries the emitter by the step plus at most that slice.
  const after = run.record(moved);
  expect(Math.abs(after.x - before.x - 0.1)).toBeLessThanOrEqual(0.1 / defaultSliceRate + 1e-9);
  run.shift(after.x - before.x, after.y - before.y);
  await run.expectDoppler('right after the drag');
  await run.play(30);
  await run.expectDoppler('after the drag');
});

test('an emitter faster than the waves carries a note that clears once its fast stretch has left the view', async () => {
  const run = await drifting({ x: 0.3, y: 0 }),
    noteOf = (commit: Awaited<ReturnType<FieldSession['advance']>>) =>
      commit.outputs.find((entry) => fieldRefKey(entry.descriptor.ref) === fieldRefKey(output))!.note;
  await run.session.advance(1 / 60);
  expect(noteOf(await run.session.advance(1 / 60))).toContain('faster than the waves');
  // Stopping it: the note stays while the fast stretch is in the window, then clears.
  const stopped = await run.session.edit([
    { kind: 'patch-motion', targets: [emitterId], patch: { motion: { mode: 'still' } } },
  ]);
  expect(noteOf(stopped)).toContain('faster than the waves');
  let last = noteOf(stopped);
  for (let i = 0; i < 40 && last; i++) {
    last = noteOf(await run.session.advance(0.25));
  }
  expect(last).toBeUndefined();
});
