import { afterEach, expect, test, vi } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import type { FieldObjectDefinition } from '../../model/field-document';
import { fieldRefKey, type FieldRef, type ScalarSelection } from '../../model/field-output';
import {
  scalarChannelKey,
  subjectPolicy,
  viewQuantities,
  type MainWorkspace,
  type ScalarPolicy,
} from '../../model/field-workspace';
import { kindOf } from '../../model/quantity';
import { FieldSession, type FieldSessionEvent } from '../../runtime/field-session';
import type { FieldGpuScalarFrameObservation } from '../../runtime/field-webgpu-queries';

// Restart time, Loop laps and Breathe through a real session (fx-8dj).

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

async function start(sceneId?: string) {
  const events: FieldSessionEvent[] = [];
  const view = document.createElement('canvas');
  view.width = view.height = 64;
  document.body.append(view);
  canvases.push(view);
  const session = new FieldSession(view, { onEvent: (event) => events.push(event) });
  sessions.push(session);
  await session.ready;
  const initial = initialMainRecipe(sceneId);
  const shown = initial.workspace.modes.living.views[0].subject;
  if (kindOf(shown) !== 'scalar') {
    throw Error('The scene shows a scalar');
  }
  const output = shown as FieldRef<ScalarSelection>;
  let workspace: MainWorkspace = initial.workspace;
  let revision = 0;
  const channel = scalarChannelKey('living', 0, output);
  const edit = (change: (current: MainWorkspace) => MainWorkspace) => (workspace = change(workspace));
  const setPolicy = (patch: Record<string, unknown>) =>
    edit((current) => {
      const living = current.modes.living,
        first = living.views[0];
      const policy = subjectPolicy(first);
      if (!policy) {
        throw Error('scalar view');
      }
      return {
        ...current,
        modes: {
          ...current.modes,
          living: {
            ...living,
            views: [
              { ...first, ...viewQuantities(first.subject, { ...policy, ...patch } as ScalarPolicy) },
              ...living.views.slice(1),
            ],
          },
        },
      };
    });
  /** The controls read of the next update tagged with a fresh policy revision. */
  async function controls(run: (update: { channel: string; revision: number }) => Promise<unknown>) {
    const tag = ++revision;
    await run({ channel, revision: tag });
    await session.draw();
    const find = () =>
      events
        .flatMap((event) => (event.kind === 'scalar-controls' ? [event.observation] : []))
        .findLast(
          (observation: FieldGpuScalarFrameObservation) =>
            fieldRefKey(observation.identity.output) === fieldRefKey(output) &&
            observation.identity.policyRevision === tag,
        );
    await vi.waitFor(() => expect(find()).toBeDefined());
    return find()!;
  }
  const loaded = await session.replace(initial.document, workspace, false);
  await session.setWorkspace(workspace, [{ channel, revision: ++revision }]);
  const sources = leaves(initial.document.root)
    .filter((node) => node.kind === 'field')
    .map((node) => node.id);
  return { session, loaded, setPolicy, controls, workspace: () => workspace, sources };
}

test('Restart time returns to time 0 with a fresh update number and keeps edits', async () => {
  const run = await start();
  const first = run.loaded;
  const strong = await run.controls((update) => run.session.setWorkspace(run.workspace(), [update], 'all'));
  await run.session.edit(
    [{ kind: 'patch-scalar-values', targets: run.sources, patch: { gain: 0.25 } }],
    false,
  );
  const advanced = await run.session.advance(1.5);
  expect(advanced.time).toBeCloseTo(first.time + 1.5, 6);
  expect(advanced.poses).not.toEqual(first.poses);
  const restarted = await run.session.restartTime();
  expect(restarted.time).toBe(0);
  expect(restarted.generation.update).toBeGreaterThan(advanced.generation.update);
  expect(restarted.generation.document).toBe(advanced.generation.document);
  expect(restarted.poses).toEqual(first.poses);
  // The edit survived: the restarted field is still the weak one.
  const after = await run.controls((update) => run.session.setWorkspace(run.workspace(), [update]));
  expect(after.statistics.max!).toBeLessThan(strong.statistics.max! * 0.5);
  const onward = await run.session.advance(0.25);
  expect(onward.time).toBeCloseTo(0.25, 6);
});

test('a Loop lap cuts back to time 0 and plays on from there', async () => {
  const run = await start();
  run.setPolicy({});
  await run.session.setWorkspace({
    ...run.workspace(),
    playback: { ...run.workspace().playback, loop: 0.5 },
  });
  const a = await run.session.advance(0.3);
  expect(a.time).toBeCloseTo(0.3, 6);
  const lap = await run.session.advance(0.3);
  expect(lap.time).toBe(0);
  expect(lap.generation.update).toBeGreaterThan(a.generation.update);
  expect((await run.session.advance(0.1)).time).toBeCloseTo(0.1, 6);
});

test('Breathe sweeps the level around an unchanged threshold with the scene time', async () => {
  const run = await start();
  run.setPolicy({ breathe: { amount: 0.5, period: 4 } });
  const still = await run.controls((update) => run.session.setWorkspace(run.workspace(), [update]));
  expect(still.effective.level).toBe(still.effective.threshold);
  await run.session.advance(1);
  // A quarter period in: the sine is at its peak.
  const peak = await run.controls((update) => run.session.setWorkspace(run.workspace(), [update]));
  const half = (peak.effective.bounds.max - peak.effective.bounds.min) / 2;
  expect(peak.effective.level - peak.effective.threshold).toBeCloseTo(0.5 * half, 4);
  // The cell inspector classifies against the drawn level, not the centre.
  const cell = await run.session.observe(
    {
      view: 0,
      kind: 'cell',
      output: peak.identity.output,
      latticeId: peak.identity.latticeId,
      policyRevision: peak.identity.policyRevision,
      geometryRevision: 1,
      cell: [3, 3],
      ambiguity: 'center',
      thresholdPolicy: { kind: 'effective' },
    },
    peak.identity.generation.document,
  );
  expect(cell.kind === 'cell' && cell.threshold).toBeCloseTo(peak.effective.level, 5);
  expect(peak.effective.level).not.toBeCloseTo(peak.effective.threshold, 3);
  run.setPolicy({ breathe: undefined });
  const off = await run.controls((update) => run.session.setWorkspace(run.workspace(), [update]));
  expect(off.effective.level).toBe(off.effective.threshold);
});
