import { afterEach, expect, test, vi } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import { FieldSession, type FieldSessionEvent } from '../../runtime/field-session';

const sessions: FieldSession[] = [],
  canvases: HTMLCanvasElement[] = [],
  restores: (() => void)[] = [];

afterEach(() => {
  for (const restore of restores.splice(0)) {
    restore();
  }
  for (const session of sessions.splice(0)) {
    session.dispose();
  }
  for (const canvas of canvases.splice(0)) {
    canvas.remove();
  }
});

function canvas(): HTMLCanvasElement {
  const value = document.createElement('canvas');
  value.width = 96;
  value.height = 96;
  document.body.append(value);
  canvases.push(value);
  return value;
}

/** Holds the profiler's 512-byte staging maps on the actual GPU once asked, until released. */
function holdProfileMaps() {
  const prototype = GPUBuffer.prototype,
    original = prototype.mapAsync,
    releases: (() => void)[] = [];
  let holding = false;
  prototype.mapAsync = function (mode, offset, size) {
    const mapped = original.call(this, mode, offset, size);
    if (holding && this.size === 512) {
      return mapped.then(() => new Promise<void>((resolve) => releases.push(resolve)));
    }
    return mapped;
  };
  const release = () => {
    holding = false;
    for (const resolve of releases.splice(0)) {
      resolve();
    }
  };
  restores.push(() => {
    prototype.mapAsync = original;
    release();
  });
  return {
    hold: () => {
      holding = true;
    },
    held: () => releases.length,
    release,
  };
}

test('the actual session publishes a field while its profiler staging map is held', async ({ skip }) => {
  const maps = holdProfileMaps(),
    events: FieldSessionEvent[] = [];
  const session = new FieldSession(canvas(), { onEvent: (event) => events.push(event) });
  sessions.push(session);
  const capabilities = await session.ready;
  if (!capabilities.gpuTimingSupported) {
    skip('Adapter does not advertise timestamp-query; no actual profiler-map behavior was measured.');
  }
  const timings = () => events.flatMap((event) => (event.kind === 'gpu-timing' ? [event.sample] : []));

  session.setProfiling(true);
  maps.hold();
  const recipe = initialMainRecipe();
  // The publication resolves although the profiler map stays held.
  const publication = await session.replace(recipe.document, recipe.workspace, false);
  await vi.waitFor(() => expect(maps.held()).toBeGreaterThan(0));
  expect(
    timings().some(
      (sample) =>
        sample.stamp?.commandId === 1 && sample.spans.some((span) => span.label === 'field.evaluate'),
    ),
  ).toBe(false);
  // Frames that cannot get a staging buffer while the map is held report 'dropped' without spans; no
  // measured sample may arrive before release.
  expect(timings().some((sample) => sample.status !== 'dropped' || sample.spans.length > 0)).toBe(false);

  maps.release();
  await vi.waitFor(() =>
    expect(
      timings().some(
        (sample) =>
          sample.stamp?.commandId === 1 && sample.spans.some((span) => span.label === 'field.evaluate'),
      ),
    ).toBe(true),
  );
  const timing = timings().find(
    (sample) => sample.stamp?.commandId === 1 && sample.spans.some((span) => span.label === 'field.evaluate'),
  )!;
  expect(timing.stamp).toMatchObject({
    generation: publication.generation,
    time: publication.time,
    commandId: 1,
  });
  expect(timing.spans.every((span) => Number.isFinite(span.milliseconds) && span.milliseconds >= 0)).toBe(
    true,
  );
});
