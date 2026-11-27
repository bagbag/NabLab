import { afterEach, expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import { applyFieldEdits, type FieldEditOperation } from '../../model/field-edits';
import { kindOf } from '../../model/quantity';
import { type FieldSessionEvent, FieldSession } from '../../runtime/field-session';

const sessions: FieldSession[] = [],
  canvases: HTMLCanvasElement[] = [];
afterEach(() => {
  for (const session of sessions.splice(0)) {
    session.dispose();
  }
  for (const surface of canvases.splice(0)) {
    surface.remove();
  }
});

function makeCanvas() {
  const value = document.createElement('canvas');
  value.width = value.height = 48;
  document.body.append(value);
  canvases.push(value);
  return value;
}

test('GPU recording delivers during playback and drains the last publication on stop', async () => {
  const events: FieldSessionEvent[] = [],
    session = new FieldSession(makeCanvas(), { onEvent: (event) => events.push(event) });
  sessions.push(session);
  await session.ready;

  const recipe = initialMainRecipe(),
    view = recipe.workspace.modes.living.views[0],
    output = view.subject;
  if (kindOf(output) !== 'scalar') {
    throw Error('Recording fixture requires a scalar primary output');
  }
  recipe.workspace = {
    ...recipe.workspace,
    modes: {
      ...recipe.workspace.modes,
      living: { ...recipe.workspace.modes.living, views: [{ ...view, samples: 17 }] },
    },
    probes: { point: { view: 0, position: [0.4, 0.6] }, line: null, recording: true },
  };
  const commits = [await session.replace(recipe.document, recipe.workspace, false)];
  // Back to back, so later samples land while an earlier read is still in flight.
  for (let step = 0; step < 4; step++) {
    commits.push(await session.advance(1 / 60));
  }
  const delivered = () =>
    events.flatMap((event) => (event.kind === 'recording-batch' ? event.observations : []));
  await waitFor(() => delivered().length === 5);
  expect(events.some((event) => event.kind === 'recording-batch' && event.closed)).toBe(false);

  const before = commits.at(-1)!;
  const operations = [
    { kind: 'set-object-appearance', target: output.object, appearance: 'metal-plate' },
    {
      kind: 'put-decor-prop',
      prop: {
        id: 'battery',
        kind: 'battery',
        name: 'Battery',
        frame: { x: 0.5, y: 0.5, size: 0.1, rotation: 0 },
      },
    },
  ] as const satisfies readonly FieldEditOperation[];
  const inverse = applyFieldEdits(recipe.document, operations).inverse;
  const edited = await session.edit(operations);
  const undone = await session.edit(inverse, false, undefined, undefined, undefined, undefined, true);
  for (const result of [edited, undone]) {
    expect(result.time).toBe(before.time);
    expect(result.poses).toEqual(before.poses);
    expect(result.outputs).toEqual(before.outputs);
    expect(result.diagnostics.parameterUploadBytes).toBe(before.diagnostics.parameterUploadBytes);
  }
  expect(edited.generation).toEqual(before.generation);
  expect(undone.generation).toEqual(before.generation);
  commits.push(await session.advance(1 / 60));
  await session.setWorkspace({
    ...recipe.workspace,
    probes: { ...recipe.workspace.probes, recording: false },
  });
  await waitFor(() => events.some((event) => event.kind === 'recording-batch' && event.closed));
  const observations = delivered();
  expect(observations.map((entry) => entry.sequence)).toEqual([1, 2, 3, 4, 5, 6]);
  expect(observations.map((entry) => entry.generation)).toEqual(commits.map((commit) => commit.generation));
  expect(observations.map((entry) => entry.time)).toEqual(commits.map((commit) => commit.time));
  expect(observations.every((entry) => entry.value === null || Number.isFinite(entry.value))).toBe(true);
  expect(
    events.some(
      (event) => event.kind === 'recording-batch' && event.closed && event.observations.length === 0,
    ),
  ).toBe(true);
  expect(events.some((event) => event.kind === 'recording-error')).toBe(false);
});

async function waitFor(predicate: () => boolean) {
  const deadline = Date.now() + 15000;
  while (!predicate()) {
    if (Date.now() >= deadline) {
      throw Error('Timed out waiting for native recording delivery');
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
