import { expect, test } from 'vite-plus/test';

import { patchLook } from '../../looks';
import { type FieldDocument } from '../../model/field-document';
import { applyFieldEdits } from '../../model/field-edits';
import { createFieldScene } from '../../model/field-scenes';
import { gridBandCells } from '../../model/grid-field';
import { FieldSession } from '../../runtime/field-session';
import {
  id,
  phasePlateId,
  wavelength,
  period,
  capturePeriods,
  type Point,
  type Phasor,
  gridOf,
  opticalPoint,
  observe,
  cuts,
  incidentDirection,
  directionalPower,
  nativePorts,
  powers,
} from '../fixtures/mach-zehnder-ports';
import { textureCanvas } from './canvas';

const indexId = 'mach-zehnder-index';
type Placement = 'incident-reference' | 'parked' | 'inserted';
type IndexProbe = readonly [label: string, point: Point, expectedIndex: number];

function endpoint(document: FieldDocument, placement: Placement): FieldDocument {
  const grid = gridOf(document);
  if (placement === 'inserted') {
    const [, y] = opticalPoint(8.5, 8);
    return applyFieldEdits(document, [
      { kind: 'patch-spatial-transform', target: phasePlateId, patch: { frame: { y } } },
    ]).document;
  }
  if (placement === 'incident-reference') {
    const emitters = grid.grid.inputs.emitters;
    return {
      ...document,
      root: {
        ...document.root,
        children: document.root.children.map((object) =>
          object.id === grid.id ? { ...grid, grid: { ...grid.grid, inputs: { emitters } } } : object,
        ),
      },
    };
  }
  return document;
}

function indexProbes(placement: 'parked' | 'inserted'): readonly IndexProbe[] {
  const point = opticalPoint;
  const sourceChecks: IndexProbe[] = Array.from({ length: 11 }, (_, i) => [
    `emitter ${i}`,
    point(1.5, 8 + 0.5 * (i - 5)),
    1,
  ]);
  const splitterChecks: IndexProbe[] = [
    [4.5, 8],
    [12.5, 16],
  ].flatMap(([x, y], plate) =>
    Array.from({ length: 9 }, (_, i): IndexProbe => {
      const j = i - 4;
      return [`splitter ${plate + 1} diagonal row ${j}`, point(x + j / 32, y), Math.abs(j) <= 3 ? 1.84 : 1];
    }),
  );
  const plateChecks: IndexProbe[] = [8, 4].flatMap((y) =>
    Array.from({ length: 35 }, (_, i): IndexProbe => {
      const dx = i - 17;
      const present = y === (placement === 'inserted' ? 8 : 4);
      const index = !present || Math.abs(dx) > 16 ? 1 : Math.abs(dx) === 16 ? 1.25 : 1.5;
      return [`phase y=${y} axial row ${dx}`, point(8.5 + dx / 32, y), index];
    }),
  );
  return [...sourceChecks, ...splitterChecks, ...plateChecks];
}

async function atRest(session: FieldSession, placement: Placement) {
  const scene = createFieldScene(id);
  const source = endpoint(scene.document, placement);
  const grid = gridOf(source);
  expect(grid.grid.size * wavelength).toBe(32);
  expect(grid.grid.units).toBe('scaled');
  expect(gridBandCells(grid.grid, wavelength)).toBe(64);
  // The view draws the wave only; an Analysis layer has the grid publish the index as a drawn reading too.
  const [view] = scene.workspace.viewState.views;
  const workspace = {
    ...scene.workspace,
    viewState: {
      ...scene.workspace.viewState,
      views: [
        {
          ...view,
          look: patchLook(view.look, {
            layers: {
              analysis: { quantity: { object: indexId, output: 'value' }, points: true, hidden: undefined },
            },
          }),
        },
      ],
    },
  };
  let commit = await session.replace(
    source,
    placement === 'incident-reference' ? scene.workspace : workspace,
  );
  if (placement !== 'incident-reference') {
    const probes = indexProbes(placement);
    const result = await observe(
      session,
      commit,
      indexId,
      'value',
      probes.map(([, point]) => point),
    );
    const samples = probes.map(([label, , expected], i) => ({
      label,
      expected,
      index: 1 + result.samples[i].components[0],
    }));
    console.log('MACH_ZEHNDER_INDEX', JSON.stringify({ placement, samples }));
    for (const { label, index, expected } of samples) {
      expect(index, label).toBeCloseTo(expected, 3);
    }
  }
  let elapsed = 0;
  const frames = [];
  for (const periods of capturePeriods) {
    const target = periods * period;
    while (target - elapsed > 1e-8) {
      const step = Math.min(target - elapsed, 0.5);
      commit = await session.advance(step);
      elapsed += step;
    }
    expect(commit.time).toBeCloseTo(target, 7);
    if (placement === 'incident-reference') {
      const reading = await observe(session, commit, grid.id, 'amplitude', cuts().incident);
      frames.push({
        time: reading.time,
        incident: reading.samples.map(({ components: [a, b] }): Phasor => [a, b]),
      });
    } else {
      frames.push(await nativePorts(session, commit, grid));
    }
  }
  return frames;
}

test(
  'the authored Mach–Zehnder swaps its fixed port powers at both settled captures',
  { timeout: 120_000 },
  async () => {
    const canvas = textureCanvas(96, 96);
    const session = new FieldSession(canvas, {});
    try {
      await session.ready;
      const parked = await atRest(session, 'parked');
      const inserted = await atRest(session, 'inserted');
      const incident = await atRest(session, 'incident-reference');
      const records = capturePeriods.map((periods, i) => {
        const before = parked[i];
        const after = inserted[i];
        const input = incident[i];
        if (!('right' in before) || !('right' in after) || !('incident' in input)) {
          throw Error('Expected the two ports and their matched incident reference');
        }
        expect(before.time).toBeCloseTo(input.time, 7);
        expect(after.time).toBeCloseTo(input.time, 7);
        const slope = incidentDirection(input.incident);
        const turn = (Math.sign(slope) * Math.PI) / 2;
        return {
          periods,
          slope,
          incidentPower: directionalPower(input.incident, turn),
          parked: powers(before, turn),
          inserted: powers(after, turn),
          raw: { incident: input, parked: before, inserted: after },
        };
      });
      console.log('MACH_ZEHNDER_POWER', JSON.stringify(records));
      for (const { slope, incidentPower, parked: before, inserted: after } of records) {
        expect(Math.abs(Math.abs(slope) - Math.PI / 2)).toBeLessThan(Math.PI / 4);
        expect(incidentPower).toBeGreaterThan(0);
        expect(before.rightShare).toBeGreaterThan(0.7);
        expect(after.upperShare).toBeGreaterThan(0.7);
        expect(before.total / incidentPower).toBeGreaterThanOrEqual(0.5);
        expect(after.total / incidentPower).toBeGreaterThanOrEqual(0.5);
        expect(Math.abs(after.total / before.total - 1)).toBeLessThanOrEqual(0.25);
      }
    } finally {
      session.dispose();
    }
  },
);
