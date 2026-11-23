import { afterEach, expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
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

test('actual session records accepted GPU publications and drains them when stopped', async () => {
  const events: FieldSessionEvent[] = [],
    session = new FieldSession(makeCanvas(), { onEvent: (event) => events.push(event) });
  sessions.push(session);
  await session.ready;

  const recipe = initialMainRecipe(),
    view = recipe.workspace.modes.living.views[0],
    output = view.binding.output;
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
  const loaded = await session.replace(recipe.document, recipe.workspace, false);
  expect(loaded.kind).toBe('commit');

  const first = await session.advance(1 / 60),
    second = await session.advance(1 / 60);
  expect(first.kind).toBe('commit');
  expect(second.kind).toBe('commit');
  if (first.kind !== 'commit' || second.kind !== 'commit') {
    throw Error('Expected field commits');
  }

  await session.setWorkspace({
    ...recipe.workspace,
    probes: { ...recipe.workspace.probes, recording: false },
  });
  await waitFor(() => events.some((event) => event.kind === 'recording-batch' && event.closed));
  const streamEvents = events.filter((event) => event.kind === 'recording-batch');
  const observations = streamEvents.flatMap((event) =>
    event.kind === 'recording-batch' ? event.observations : [],
  );
  expect(observations.map((entry) => entry.sequence)).toEqual([1, 2, 3]);
  expect(observations.map((entry) => entry.generation.update)).toEqual([0, 1, 2]);
  expect(observations.map((entry) => entry.time)).toEqual([0, first.time, second.time]);
  expect(streamEvents.some((event) => event.closed && event.observations.length === 0)).toBe(true);
  expect(observations.every((entry) => entry.value === null || Number.isFinite(entry.value))).toBe(true);
});

test('samples reach the main side while recording continues, including the last one after the session goes quiet', async () => {
  const events: FieldSessionEvent[] = [],
    session = new FieldSession(makeCanvas(), { onEvent: (event) => events.push(event) });
  sessions.push(session);
  await session.ready;

  const recipe = initialMainRecipe(),
    view = recipe.workspace.modes.living.views[0],
    output = view.binding.output;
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
  await session.replace(recipe.document, recipe.workspace, false);
  // Back to back, so later samples land while an earlier read is still in flight.
  for (let step = 0; step < 4; step++) {
    await session.advance(1 / 60);
  }
  const delivered = () =>
    events.flatMap((event) => (event.kind === 'recording-batch' ? event.observations : []));
  await waitFor(() => delivered().length === 5);
  expect(delivered().map((entry) => entry.sequence)).toEqual([1, 2, 3, 4, 5]);
  expect(events.some((event) => event.kind === 'recording-batch' && event.closed)).toBe(false);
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
