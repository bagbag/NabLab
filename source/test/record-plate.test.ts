import { expect, test } from 'vite-plus/test';

import {
  prepareRecordPlate,
  recordPlateFits,
  recordPlateOperations,
  recordPlatePlacement,
  recordPlateRectangle,
} from '../app/record-plate';
import {
  defaultSliceRate,
  fieldDocumentVersion,
  type FieldDocument,
  type FieldGroupDefinition,
  type FieldObjectDefinition,
  type GridFieldObject,
  type ScalarFieldObject,
} from '../model/field-document';
import { applyFieldEdits } from '../model/field-edits';
import { defaultGridDefinition } from '../model/grid-field';
import { scalarObjectDefaults } from '../model/scalar-document';
import { advanceSpatialState, createSpatialState } from '../runtime/spatial-state';

const target = { grid: 'wave', role: 'loss', output: 'density' } as const;
const generation = { session: 1, document: 1, update: 4 };
const capture = {
  generation,
  time: 1,
  width: 1,
  height: 2,
  values: [0.02, 0.53],
  frame: { x: 0.55, y: 0.5, size: 0.12, rotation: 0 },
};
const group = (
  id: string,
  children: readonly FieldObjectDefinition[],
  aggregate: FieldGroupDefinition['aggregate'] = null,
): FieldGroupDefinition => ({
  ...scalarObjectDefaults(id),
  kind: 'group',
  motion: { mode: 'still' },
  memberMotion: { mode: 'still' },
  aggregate,
  children,
});
const wave: GridFieldObject = {
  ...scalarObjectDefaults(target.grid),
  kind: 'grid',
  motion: { mode: 'still' },
  grid: defaultGridDefinition('wave'),
};
const mover: ScalarFieldObject = {
  ...scalarObjectDefaults('mover'),
  kind: 'field',
  motion: { mode: 'inherit' },
  frame: { x: 0.25, y: 0.5, size: 0.12, rotation: 0 },
  gain: 1,
  offset: 0,
  producer: { kind: 'influence', formula: 'well', code: '', softness: 0.12 },
};
const sum = group('sum', [wave], {
  kind: 'scalar',
  method: 'sum',
  units: 'dimensionless',
  gain: 1,
  offset: 0,
});

test('a released inherited Gravity mover and its reducer keep the same behavior after plate insertion', () => {
  const document: FieldDocument = {
    format: 'nablab',
    version: fieldDocumentVersion,
    root: { ...group('$document', [sum, mover]), memberMotion: { mode: 'gravity' } },
  };
  const placement = recordPlatePlacement(document, target);
  expect(placement).toEqual({ receiver: '$document', isolated: true });
  const abort = new AbortController();
  const draft = prepareRecordPlate(target, placement!, capture, 'plate', abort.signal)!;
  const operations = recordPlateOperations(document, generation, draft)!;
  const applied = applyFieldEdits(document, operations);
  const recorded = applied.document.root.children.at(-1);
  expect(
    recorded?.kind === 'group' && recorded.aggregate === null && recorded.children[0].kind === 'field',
  ).toBe(true);
  expect(applied.document.root.children[0]).toMatchObject({
    aggregate: sum.aggregate,
    children: [{ id: 'wave' }],
  });
  expect(applyFieldEdits(applied.document, applied.inverse).document).toEqual(document);

  const trajectory = (scene: FieldDocument) => {
    const held = advanceSpatialState(
      scene.root,
      createSpatialState(scene.root),
      0.1,
      defaultSliceRate,
      undefined,
      undefined,
      { held: [mover.id] },
    );
    return advanceSpatialState(scene.root, held, 0.1, defaultSliceRate).poses[mover.id];
  };
  expect(trajectory(applied.document)).toEqual(trajectory(document));

  const filled = applyFieldEdits(document, [
    {
      kind: 'replace-grid',
      target: wave.id,
      grid: { ...wave.grid, inputs: { loss: { object: mover.id, mapping: { scale: 7 } } } },
    },
  ]).document;
  expect(recordPlateOperations(filled, generation, draft)).toBeUndefined();
  expect(recordPlateOperations(document, { ...generation, document: 2 }, draft)).toBeUndefined();
  abort.abort();
  expect(recordPlateOperations(document, generation, draft)).toBeUndefined();
  expect(
    recordPlatePlacement(
      { ...document, root: { ...document.root, memberMotion: { mode: 'attract' } } },
      target,
    ),
  ).toBeUndefined();
});

test('the last half-cell snaps to the final native column and padded Paint uses the history bound', () => {
  const grid = {
    nx: 5,
    ny: 6,
    axes: { origin: { x: 0, y: 0 }, column: { x: 0, y: 0.25 }, row: { x: -0.25, y: 0 } },
  };
  const lastColumn = 4.5 * 0.25;
  expect(recordPlateRectangle(grid, { x: -0.25, y: lastColumn }, { x: -0.75, y: lastColumn })).toEqual({
    column: 4,
    row: 1,
    width: 1,
    height: 3,
  });
  expect(
    recordPlateRectangle(grid, { x: -0.25, y: lastColumn + 0.001 }, { x: -0.75, y: lastColumn + 0.001 }),
  ).toBeUndefined();
  expect(recordPlateFits(group('$document', []), 1024)).toBe(true);
  expect(recordPlateFits(group('$document', []), 1025)).toBe(false);
});
