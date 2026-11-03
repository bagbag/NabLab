import { afterEach, expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import type { FieldSessionEvent } from '../../runtime/field-session';
import { FieldSession } from '../../runtime/field-session';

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
    output = recipe.workspace.modes.living.primary.output;
  if (output.kind !== 'scalar') {
    throw Error('Recording fixture requires a scalar primary output');
  }
  recipe.workspace = {
    ...recipe.workspace,
    preferredAnalysisSamples: 17,
    probes: { point: { output, position: [0.4, 0.6] }, line: null, recording: true },
  };
  const loaded = await session.replace(recipe.document, recipe.workspace, false);
  expect(loaded.kind).toBe('commit');

  const first = await session.advance(),
    second = await session.advance();
  expect(first.kind).toBe('frame-submitted');
  expect(second.kind).toBe('frame-submitted');
  if (first.kind !== 'frame-submitted' || second.kind !== 'frame-submitted') {
    throw Error('Expected native field publications');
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
  expect(observations.map((entry) => entry.generation.tick)).toEqual([0, 1, 2]);
  expect(observations.map((entry) => entry.time)).toEqual([0, first.time, second.time]);
  expect(streamEvents.some((event) => event.closed && event.observations.length === 0)).toBe(true);
  expect(observations.every((entry) => entry.value === null || Number.isFinite(entry.value))).toBe(true);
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
