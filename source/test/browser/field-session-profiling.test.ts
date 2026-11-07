import { afterEach, expect, test, vi } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import { FieldSession, type FieldSessionEvent } from '../../runtime/field-session';

const sessions: FieldSession[] = [];

afterEach(() => {
  sessions.splice(0).forEach((session) => session.dispose());
});

function canvas(): HTMLCanvasElement {
  const value = document.createElement('canvas');
  value.width = 96;
  value.height = 96;
  return value;
}

test('main FieldSession captures stamped GPU passes when enabled before readiness and stops new captures when disabled', async ({
  skip,
}) => {
  const events: FieldSessionEvent[] = [],
    session = new FieldSession(canvas(), { onEvent: (event) => events.push(event) });
  sessions.push(session);
  session.setProfiling(true);
  const capabilities = await session.ready;
  if (!capabilities.gpuTimingSupported) {
    skip('The adapter does not advertise timestamp-query; no supported GPU timing sample can be asserted.');
  }

  const recipe = initialMainRecipe(),
    accepted = await session.replace(recipe.document, recipe.workspace, false);
  expect(accepted.kind).toBe('commit');
  await vi.waitFor(() =>
    expect(
      events.some(
        (event) =>
          event.kind === 'gpu-timing' &&
          event.sample.stamp?.generation.document === accepted.generation.document &&
          event.sample.spans.some((span) => span.label === 'field.evaluate'),
      ),
    ).toBe(true),
  );
  const captured = events.filter(
      (event) =>
        event.kind === 'gpu-timing' &&
        event.sample.stamp?.generation.document === accepted.generation.document,
    ),
    fieldSample = captured.find(
      (event) =>
        event.kind === 'gpu-timing' && event.sample.spans.some((span) => span.label === 'field.evaluate'),
    );
  expect(fieldSample?.kind).toBe('gpu-timing');
  if (fieldSample?.kind !== 'gpu-timing') {
    throw Error('Expected a field GPU timing event');
  }
  expect(fieldSample.sample.stamp).toMatchObject({
    generation: accepted.generation,
    time: accepted.time,
  });
  const elapsed = captured.flatMap((event) => (event.kind === 'gpu-timing' ? event.sample.spans : []));
  expect(elapsed.some((span) => span.label === 'field.evaluate')).toBe(true);
  expect(elapsed.every((span) => Number.isFinite(span.milliseconds) && span.milliseconds >= 0)).toBe(true);
  expect(elapsed.reduce((sum, span) => sum + span.milliseconds, 0)).toEqual(expect.any(Number));
  const viewLabels = elapsed.map((span) => span.label).filter((label) => label.startsWith('view.'));
  expect(
    viewLabels.every((label) =>
      /^view\.(policy|contours|render|compose|overlays)\.(primary|comparison)$/.test(label),
    ),
  ).toBe(true);

  session.setProfiling(false);
  const stepped = await session.advance(1 / 60);
  expect(stepped.generation.update).toBe(accepted.generation.update + 1);
  expect(
    events.some(
      (event) =>
        event.kind === 'gpu-timing' &&
        event.sample.stamp?.generation.document === stepped.generation.document &&
        event.sample.stamp.generation.update === stepped.generation.update,
    ),
  ).toBe(false);
});
