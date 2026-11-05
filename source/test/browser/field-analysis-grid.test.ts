import { afterEach, expect, test } from 'vite-plus/test';

import { createLook } from '../../looks';
import type { FieldDocument, FieldGroupDefinition, FieldObjectDefinition } from '../../model/field-document';
import { defaultMainWorkspace, withFixedGrid, type MainWorkspace } from '../../model/field-workspace';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { convertSceneDefinition } from '../../model/scene-document';
import { FieldSession, type FieldSessionEvent } from '../../runtime/field-session';
import { createScene } from '../../scenes';
import { observeCell, observeSamples } from '../fixtures/observe';

const sessions: FieldSession[] = [];
afterEach(() => sessions.splice(0).forEach((session) => session.dispose()));

function fixture() {
  const preset = createScene('droplets', 17),
    scalar = convertSceneDefinition(preset).root;
  const leaf: FieldObjectDefinition = {
    ...scalarObjectDefaults('moving'),
    kind: 'field',
    gain: 1,
    offset: 0,
    frame: { x: 0.5, y: 0.5, size: 0.2, rotation: 0 },
    initialVelocity: { x: 0, y: 0 },
    motion: { mode: 'still' },
    producer: { kind: 'influence', formula: 'blob', code: '', softness: 0.2 },
  };
  const group = (id: string, children: readonly FieldObjectDefinition[]): FieldGroupDefinition => ({
    ...scalarObjectDefaults(id),
    kind: 'group',
    motion: { mode: 'still' },
    memberMotion: { mode: 'still' },
    aggregate: null,
    children,
  });
  const document: FieldDocument = {
    format: 'field-explorer',
    version: 2,
    root: group('$document', [
      {
        ...scalarObjectDefaults('$painted'),
        kind: 'field',
        motion: { mode: 'still' },
        gain: 1,
        offset: 0,
        producer: { kind: 'painted', samples: 2, values: [1, 0, 0, 1] },
      },
      group('$living', [{ ...scalar, children: [leaf] }]),
    ]),
  };
  const look = createLook('color-field', preset);
  const workspace: MainWorkspace = {
    ...defaultMainWorkspace(
      { painted: '$painted', living: '$living', scalarAggregate: scalar.id },
      { painted: look, living: look },
    ),
    preferredAnalysisSamples: 17,
  };
  return { document, workspace };
}
async function setup(events: FieldSessionEvent[] = []) {
  const canvas = document.createElement('canvas');
  canvas.width = 96;
  canvas.height = 96;
  const session = new FieldSession(canvas, { onEvent: (event) => events.push(event) });
  sessions.push(session);
  await session.ready;
  return session;
}

// Cell 8, 8 sits at the world centre, so every mild pan and zoom below keeps it on the grid.
const cell = [8, 8] as const;
const views = [
  { x: 0.56, y: 0.47, zoom: 1.2 },
  { x: 0.5, y: 0.5, zoom: 0.25 },
  { x: 0.2, y: 0.9, zoom: 0.6 },
] as const;

for (const fixed of [false, true]) {
  test(`${fixed ? 'fixed' : 'following'} grid: a cell, a sample and the descriptor keep their values through pan, zoom and resize`, async () => {
    const session = await setup(),
      source = fixture(),
      base = withFixedGrid(source.workspace, fixed);
    const first = await session.replace(source.document, base, false);
    expect(first.drawErrors).toEqual([]);
    const { ref, lattice } = first.outputs[0].descriptor;
    const before = await observeCell(session, ref, lattice.id, cell, 0.5),
      sample = await observeSamples(session, ref, lattice.id, [[0.43, 0.61]]);
    expect(before.observation.available).toBe(true);
    for (const camera of views) {
      const moved = await session.setWorkspace({ ...base, camera });
      expect(moved.drawErrors).toEqual([]);
      expect(moved.outputs[0].descriptor.lattice).toEqual(lattice);
      const cellAfter = await observeCell(session, ref, lattice.id, cell, 0.5);
      expect(cellAfter.observation.corners).toEqual(before.observation.corners);
      expect((await observeSamples(session, ref, lattice.id, [[0.43, 0.61]])).samples).toEqual(
        sample.samples,
      );
    }
    await session.resizeView('primary', 130.5, 70.25, 2);
    const resized = await session.setWorkspace({ ...base, camera: views[0] });
    expect(resized.outputs[0].descriptor.lattice).toEqual(lattice);
    expect((await observeCell(session, ref, lattice.id, cell, 0.5)).observation.corners).toEqual(
      before.observation.corners,
    );
  });
}

test('the following grid reaches past the unit square at zoom 0.25 and the fixed grid stops at it', async () => {
  const session = await setup(),
    source = fixture();
  const first = await session.replace(source.document, source.workspace, false);
  const { ref, lattice } = first.outputs[0].descriptor;
  await session.setWorkspace({ ...source.workspace, camera: { x: 0.5, y: 0.5, zoom: 0.25 } });
  const outside = [-3, 4] as const;
  expect((await observeCell(session, ref, lattice.id, outside, 0.5)).observation.available).toBe(true);
  expect((await observeCell(session, ref, lattice.id, [-3000, 4], 0.5)).observation).toMatchObject({
    available: false,
    offScreen: true,
  });
  await session.setWorkspace({
    ...withFixedGrid(source.workspace, true),
    camera: { x: 0.5, y: 0.5, zoom: 0.25 },
  });
  expect((await observeCell(session, ref, lattice.id, outside, 0.5)).observation).toMatchObject({
    available: false,
    offScreen: true,
  });
  expect((await observeCell(session, ref, lattice.id, [0, 0], 0.5)).observation.available).toBe(true);
});

test('Auto statistics are the same after pan, zoom, resize and the mode toggle', async () => {
  const events: FieldSessionEvent[] = [],
    session = await setup(events),
    source = fixture();
  await session.replace(source.document, source.workspace, false);
  await session.setWorkspace({ ...source.workspace, camera: views[1] });
  await session.setWorkspace({ ...withFixedGrid(source.workspace, true), camera: views[2] });
  await session.resizeView('primary', 130.5, 70.25, 2);
  await session.setWorkspace({ ...source.workspace, camera: views[0] });
  const observations = events.flatMap((event) =>
    event.kind === 'scalar-controls' ? [event.observation] : [],
  );
  expect(observations.length).toBeGreaterThan(0);
  for (const observation of observations) {
    expect(observation).toEqual(observations[0]);
  }
});

test('a pan does not run custom code again, upload inputs, or move a custom value', async () => {
  const session = await setup(),
    source = fixture();
  await session.replace(source.document, source.workspace, false);
  const activated = await session.edit(
    [
      {
        kind: 'patch-scalar-influence',
        targets: ['moving'],
        patch: { formula: 'custom', customCode: '(x,y,t,s) => Math.random()' },
      },
    ],
    true,
  );
  const { ref, lattice } = activated.outputs[0].descriptor;
  const points = [
    [0.5, 0.5],
    [0.31, 0.77],
  ] as const;
  const before = (await observeSamples(session, ref, lattice.id, points)).samples;
  const before2 = (await observeSamples(session, ref, lattice.id, points)).samples;
  expect(before2).toEqual(before);
  for (const camera of views) {
    const moved = await session.setWorkspace({ ...source.workspace, camera });
    expect(moved.diagnostics.inputUploadBytes).toBe(activated.diagnostics.inputUploadBytes);
    expect((await observeSamples(session, ref, lattice.id, points)).samples).toEqual(before);
  }
});
