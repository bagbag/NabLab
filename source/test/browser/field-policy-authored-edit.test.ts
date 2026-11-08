import { afterEach, expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import type { FieldObjectDefinition } from '../../model/field-document';
import { fieldRefKey } from '../../model/field-output';
import { FieldSession, type FieldSessionEvent } from '../../runtime/field-session';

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
function firstField(node: FieldObjectDefinition): string | undefined {
  return node.kind === 'field'
    ? node.id
    : node.kind === 'group'
      ? node.children.map(firstField).find((id) => id !== undefined)
      : undefined;
}

test.each([false, true])(
  'same-time authored edit keeps admitted scalar policy and recording stream (Auto=%s)',
  async (automatic) => {
    const initial = initialMainRecipe(),
      view = initial.workspace.modes.living.views[0],
      output = view.binding.output;
    const key = fieldRefKey(output);
    const leaf = firstField(
      initial.document.root.children.find((node) => node.id === initial.workspace.experiments.living)!,
    );
    if (!leaf || view.binding.kind !== 'scalar') {
      throw Error('Scalar Living fixture required');
    }
    initial.workspace = {
      ...initial.workspace,
      modes: {
        ...initial.workspace.modes,
        living: {
          ...initial.workspace.modes.living,
          views: [
            {
              ...view,
              samples: 17,
              binding: {
                ...view.binding,
                policy: {
                  ...view.binding.policy,
                  threshold: 0.63,
                  bounds: { min: -1, max: 2 },
                  autoThreshold: automatic,
                  rangeMode: automatic ? 'auto' : 'manual',
                  autoRule: 'zero',
                  attackSeconds: 0,
                  memorySeconds: 0,
                },
              },
            },
          ],
        },
      },
      playback: { ...initial.workspace.playback, playing: false },
      probes: { point: { view: 0, position: [0.5, 0.5] }, line: null, recording: true },
    };
    const events: FieldSessionEvent[] = [];
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 32;
    document.body.append(canvas);
    canvases.push(canvas);
    const session = new FieldSession(canvas, { onEvent: (event) => events.push(event) });
    sessions.push(session);
    await session.ready;
    await session.replace(initial.document, initial.workspace, false);
    const advanced = await session.advance(1 / 60);
    const edited = await session.edit([
      { kind: 'patch-scalar-values', targets: [leaf], patch: { gain: 1.1 } },
    ]);
    expect(edited.generation).toEqual({ ...advanced.generation, document: advanced.generation.document + 1 });
    expect(edited.time).toBe(advanced.time);
    expect((await session.draw())?.drawErrors).toEqual([]);
    await expect
      .poll(() =>
        events.some(
          (event) =>
            event.kind === 'scalar-controls' &&
            fieldRefKey(event.observation.identity.output) === key &&
            event.observation.identity.generation.document === edited.generation.document,
        ),
      )
      .toBe(true);
    const controls = events.find(
      (event) =>
        event.kind === 'scalar-controls' &&
        fieldRefKey(event.observation.identity.output) === key &&
        event.observation.identity.generation.document === edited.generation.document,
    );
    if (controls?.kind !== 'scalar-controls') {
      throw Error('Missing edited controls');
    }
    expect(controls.observation.effective.threshold).toBe(automatic ? 0 : Math.fround(0.63));
    if (!automatic) {
      expect(controls.observation.effective.bounds).toEqual({ min: -1, max: 2 });
    }
    const next = await session.advance(1 / 60);
    expect(next.kind).toBe('commit');
    expect(next.generation.update).toBe(2);
    await session.setWorkspace({
      ...initial.workspace,
      probes: { ...initial.workspace.probes, recording: false },
    });
    await expect
      .poll(() => events.some((event) => event.kind === 'recording-batch' && event.closed))
      .toBe(true);
    const batches = events.filter((event) => event.kind === 'recording-batch');
    expect(new Set(batches.map((batch) => batch.stream.streamId)).size).toBe(1);
    const observations = batches.flatMap((batch) => batch.observations);
    expect(
      observations.some(
        (value) => value.generation.document === edited.generation.document && value.time === edited.time,
      ),
    ).toBe(true);
    expect(observations.at(-1)?.generation).toEqual(next.generation);
    expect(events.some((event) => event.kind === 'recording-error' || event.kind === 'context-lost')).toBe(
      false,
    );
  },
);
