import { afterEach, expect, test, vi } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import type { FieldObjectDefinition } from '../../model/field-document';
import type { FieldEditOperation } from '../../model/field-edits';
import { fieldRefKey, type FieldRef, type ScalarSelection } from '../../model/field-output';
import {
  scalarChannelKey,
  subjectPolicy,
  viewQuantities,
  type ScalarPolicy,
} from '../../model/field-workspace';
import { kindOf } from '../../model/quantity';
import { FieldSession, type FieldSessionEvent, type FieldSessionCommit } from '../../runtime/field-session';
import type { FieldGpuScalarFrameObservation } from '../../runtime/field-webgpu-queries';

// Auto remembers on scene time (fx-ziiy): what the session does with its snap points, and with time.

const sessions: FieldSession[] = [],
  canvases: HTMLCanvasElement[] = [];
afterEach(() => {
  for (const session of sessions.splice(0)) {
    session.dispose();
  }
  for (const canvas of canvases.splice(0)) {
    canvas.remove();
  }
});

const leaves = (node: FieldObjectDefinition): FieldObjectDefinition[] =>
  node.kind === 'group' ? node.children.flatMap(leaves) : [node];

/** A started session on Droplets with an Auto policy of the given times, and a way to read the result of a command. */
async function start(times: { attackSeconds: number; holdSeconds: number; memorySeconds: number }) {
  const events: FieldSessionEvent[] = [];
  const view = document.createElement('canvas');
  view.width = view.height = 64;
  document.body.append(view);
  canvases.push(view);
  const session = new FieldSession(view, { onEvent: (event) => events.push(event) });
  sessions.push(session);
  await session.ready;
  const initial = initialMainRecipe();
  const shown = initial.workspace.modes.living.views[0];
  if (kindOf(shown.subject) !== 'scalar') {
    throw Error('Droplets shows a scalar');
  }
  const output: FieldRef<ScalarSelection> = shown.subject as FieldRef<ScalarSelection>;
  const key = fieldRefKey(output),
    channel = scalarChannelKey('living', 0, output);
  let workspace = initial.workspace;
  /** Edits the Living view's scalar policy. */
  const setPolicy = (patch: Partial<ScalarPolicy>) => {
    const living = workspace.modes.living,
      view = living.views[0];
    const policy = subjectPolicy(view);
    if (!policy) {
      throw Error('Droplets shows a scalar');
    }
    workspace = {
      ...workspace,
      modes: {
        ...workspace.modes,
        living: {
          ...living,
          views: [{ ...view, ...viewQuantities(view.subject, { ...policy, ...patch }) }],
        },
      },
    };
    return workspace;
  };
  setPolicy({ autoThreshold: true, rangeMode: 'auto', autoRule: 'otsu', ...times });
  const sources = leaves(initial.document.root)
    .filter((node) => node.kind === 'field')
    .map((node) => node.id);
  const gain = (value: number): FieldEditOperation[] => [
    { kind: 'patch-scalar-values', targets: sources, patch: { gain: value } },
  ];
  let revision = 0;
  /** Runs a command tagged with a policy revision, then waits for the controls read of that very update. */
  async function observed(run: (update: { channel: string; revision: number }) => Promise<unknown>) {
    const tag = ++revision;
    await run({ channel, revision: tag });
    await session.draw();
    return controlsOf((observation) => observation.identity.policyRevision === tag);
  }
  async function controlsOf(match: (observation: FieldGpuScalarFrameObservation) => boolean) {
    await vi.waitFor(() => expect(find(match)).toBeDefined());
    return find(match)!;
  }
  const find = (match: (observation: FieldGpuScalarFrameObservation) => boolean) =>
    events
      .flatMap((event) => (event.kind === 'scalar-controls' ? [event.observation] : []))
      .findLast((observation) => fieldRefKey(observation.identity.output) === key && match(observation));
  const replaced = await observed(async (update) => {
    await session.replace(initial.document, workspace, false);
    await session.setWorkspace(workspace, [update]);
  });
  return {
    session,
    workspace: () => workspace,
    setPolicy,
    gain,
    observed,
    controlsOf,
    replaced,
    key,
    channel,
  };
}
/** What Fit field colors use, against what the field now spans. */
const fit = (observation: FieldGpuScalarFrameObservation) => ({
  remembered: observation.effective.fieldRange!.max,
  now: observation.statistics.max!,
});

test('an edit alone leaves the remembered range; a snap, Undo, a rule change, ticking Auto level and Fit colors now re-fit it', async () => {
  const run = await start({ attackSeconds: 0, holdSeconds: 3, memorySeconds: 10 });
  const strong = fit(run.replaced);
  // A weaker field: the remembered range stays at the strong one's.
  const weak = fit(
    await run.observed((update) =>
      run.session.edit(run.gain(0.25), false, undefined, undefined, undefined, [update]),
    ),
  );
  expect(weak.now).toBeLessThan(strong.now * 0.5);
  expect(weak.remembered).toBeCloseTo(strong.remembered, 4);
  const refit = (observation: FieldGpuScalarFrameObservation) => {
    const { remembered, now } = fit(observation);
    expect(remembered).toBeCloseTo(now, 4);
  };

  // A finished edit: the controller asks for the snap of everything.
  refit(await run.observed((update) => run.session.setWorkspace(run.workspace(), [update], 'all')));

  // Fit colors now names the channel.
  await run.observed((update) =>
    run.session.edit(run.gain(1), false, undefined, undefined, undefined, [update]),
  );
  const weaker = fit(
    await run.observed((update) =>
      run.session.edit(run.gain(0.25), false, undefined, undefined, undefined, [update]),
    ),
  );
  expect(weaker.remembered).toBeGreaterThan(weaker.now * 1.5);
  refit(await run.observed((update) => run.session.setWorkspace(run.workspace(), [update], [run.channel])));

  // Undo and Redo re-fit through the edit itself, here to the weaker field after a stronger one.
  const stronger = fit(
    await run.observed((update) =>
      run.session.edit(run.gain(1), false, undefined, undefined, undefined, [update]),
    ),
  );
  expect(stronger.remembered).toBeGreaterThan(weaker.now * 1.5);
  refit(
    await run.observed((update) =>
      run.session.edit(run.gain(0.25), false, undefined, undefined, undefined, [update], true),
    ),
  );

  // An Auto rule change.
  await run.observed((update) =>
    run.session.edit(run.gain(1), false, undefined, undefined, undefined, [update]),
  );
  const beforeRule = fit(
    await run.observed((update) =>
      run.session.edit(run.gain(0.25), false, undefined, undefined, undefined, [update]),
    ),
  );
  expect(beforeRule.remembered).toBeGreaterThan(beforeRule.now * 1.5);
  refit(
    await run.observed((update) =>
      run.session.setWorkspace(run.setPolicy({ autoRule: 'relative' }), [update]),
    ),
  );

  // Ticking Auto level on, but not unticking it, and not other settings.
  await run.observed((update) =>
    run.session.edit(run.gain(1), false, undefined, undefined, undefined, [update]),
  );
  const widened = fit(
    await run.observed((update) =>
      run.session.edit(run.gain(0.25), false, undefined, undefined, undefined, [update]),
    ),
  );
  expect(widened.remembered).toBeGreaterThan(widened.now * 1.5);
  const unticked = fit(
    await run.observed((update) =>
      run.session.setWorkspace(run.setPolicy({ autoThreshold: false }), [update]),
    ),
  );
  expect(unticked.remembered).toBeCloseTo(widened.remembered, 4);
  const retimed = fit(
    await run.observed((update) =>
      run.session.setWorkspace(run.setPolicy({ memorySeconds: 20, holdSeconds: 4, attackSeconds: 0.2 }), [
        update,
      ]),
    ),
  );
  expect(retimed.remembered).toBeCloseTo(widened.remembered, 4);
  refit(
    await run.observed((update) =>
      run.session.setWorkspace(run.setPolicy({ autoThreshold: true }), [update]),
    ),
  );
});

test('Auto runs on scene time: the same scene seconds in any step size give one range, and a pause gives none', async () => {
  // Hold 1 s, then let go over 2 s: seconds of scene time, so Speed 0.25 takes four times the wall time.
  const times = { attackSeconds: 0, holdSeconds: 1, memorySeconds: 2 };
  const rangeAfter = async (seconds: number, step: number) => {
    const run = await start(times);
    const strong = fit(run.replaced);
    // Weaker from now on, but the strong range is remembered.
    await run.observed((update) =>
      run.session.edit(run.gain(0.25), false, undefined, undefined, undefined, [update]),
    );
    let last: FieldSessionCommit | undefined;
    for (let elapsed = 0; elapsed < seconds - 1e-9; elapsed += step) {
      last = await run.session.advance(step);
    }
    await run.session.draw();
    const observation = await run.controlsOf(
      (candidate) => candidate.identity.generation.update === last!.generation.update,
    );
    return { ...fit(observation), strong: strong.remembered };
  };
  // Held through the first scene half second, at Speed 1 (0.1 s a frame) and Speed 0.25 (0.025 s a frame).
  for (const step of [0.1, 0.025]) {
    const held = await rangeAfter(0.5, step);
    expect(held.remembered).toBeCloseTo(held.strong, 4);
  }
  const released = [await rangeAfter(4, 0.1), await rangeAfter(4, 0.025)];
  // Four scene seconds: past Hold, a few Memory times of letting go, in either step size.
  expect(released[0].remembered).toBeLessThan(released[0].strong);
  expect(Math.abs(released[0].remembered - released[1].remembered)).toBeLessThan(
    0.1 * (released[0].strong - released[0].now),
  );

  // A pause advances nothing, so nothing changes however long the wall time.
  const run = await start(times);
  const before = fit(run.replaced);
  await run.observed((update) =>
    run.session.edit(run.gain(0.25), false, undefined, undefined, undefined, [update]),
  );
  for (let n = 0; n < 5; n++) {
    await run.session.draw();
  }
  const after = fit(await run.observed((update) => run.session.setWorkspace(run.workspace(), [update])));
  expect(after.remembered).toBeCloseTo(before.remembered, 4);
});
