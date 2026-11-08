import { expect, test } from 'vite-plus/test';

import { createLook } from '../looks';
import {
  fieldOutputUnits,
  validateFieldDocument,
  type FieldDocument,
  type FieldGroupDefinition,
  type FieldObjectDefinition,
  type GridFieldObject,
  type ScalarFieldObject,
} from '../model/field-document';
import { applyFieldEdits } from '../model/field-edits';
import { decodeFieldRecipe, encodeFieldRecipe } from '../model/field-recipe';
import { defaultMainWorkspace, defaultViewBinding } from '../model/field-workspace';
import { defaultGridDefinition, gridLattice, type GridDefinition } from '../model/grid-field';
import { squareLattice } from '../model/lattice';
import { scalarObjectDefaults } from '../model/scalar-document';
import { createOrderedFieldProgram, prepareFieldProgram } from '../runtime/field-plan';
import { prepareFieldWgsl } from '../runtime/field-wgsl';
import { createSpatialState } from '../runtime/spatial-state';

const references = { painted: '$paint', living: '$live', scalarAggregate: null };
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
const walls: ScalarFieldObject = {
  ...scalarObjectDefaults('wall'),
  kind: 'field',
  gain: 1,
  offset: 0,
  producer: { kind: 'influence', formula: 'blob', code: '', softness: 0.12 },
};
const wave = (grid: Partial<GridDefinition> = {}, base: Partial<GridFieldObject> = {}): GridFieldObject => ({
  ...scalarObjectDefaults('pond'),
  motion: { mode: 'still' },
  kind: 'grid',
  grid: { ...defaultGridDefinition('wave'), ...grid },
  ...base,
});
const bound = (object = 'wall') => wave({ inputs: { walls: { object, mapping: { level: 0.5 } } } });
function document(...living: FieldObjectDefinition[]): FieldDocument {
  return {
    format: 'field-explorer',
    version: 2,
    root: group('$doc', [
      {
        ...scalarObjectDefaults('$paint'),
        kind: 'field',
        motion: { mode: 'still' },
        gain: 1,
        offset: 0,
        producer: { kind: 'painted', samples: 2, values: [0, 0, 0, 0] },
      },
      group('$live', living),
    ]),
  };
}

test('a wave grid with a bound wall field admits and publishes its row outputs, value first', () => {
  const index = validateFieldDocument(document(walls, bound()), references);
  expect(fieldOutputUnits(index, { object: 'pond', kind: 'scalar', output: 'value' })).toBe('dimensionless');
  expect(fieldOutputUnits(index, { object: 'pond', kind: 'scalar', output: 'density' })).toBe(
    'dimensionless',
  );
  expect(fieldOutputUnits(index, { object: 'pond', kind: 'complex', output: 'amplitude' })).toBe(
    'dimensionless',
  );
  expect(
    fieldOutputUnits(index, {
      object: 'pond',
      kind: 'scalar',
      output: 'amplitude',
      projection: { kind: 'phase' },
    }),
  ).toBe('radian');
  expect(() =>
    fieldOutputUnits(index, { object: 'pond', kind: 'vector', output: 'velocity', meaning: 'velocity' }),
  ).toThrow(/no 'velocity' output/);
  // The native output is the first: a scalar sum takes the grid's value.
  const sum = group('sum', [wave()], {
    kind: 'scalar',
    method: 'sum',
    units: 'dimensionless',
    gain: 1,
    offset: 0,
  });
  expect(() => validateFieldDocument(document(sum), references)).not.toThrow();
});

const rejects = (node: FieldObjectDefinition, message: RegExp) =>
  expect(() => validateFieldDocument(document(walls, node), references)).toThrow(message);

test('a grid only moves, and its settings stay in the row ranges', () => {
  rejects(wave({}, { frame: { x: 0.5, y: 0.5, size: 2, rotation: 0 } }), /frame size 1/);
  rejects(wave({}, { frame: { x: 0.5, y: 0.5, size: 1, rotation: 0.1 } }), /frame size 1/);
  rejects(wave({}, { motion: { mode: 'drift' } }), /Still motion/);
  rejects(wave({ size: 4096 }), /Grid size/);
  rejects(wave({ timeStep: 1 }), /time step/);
  rejects(wave({ params: {} }), /params requires exactly dropWidth, bandWidth/);
  rejects(wave({ params: { dropWidth: 0.01, bandWidth: 0.1 } }), /Band width/);
  rejects(wave({ inputs: { mass: { object: 'wall', mapping: {} } } }), /no 'mass' input/);
  rejects(wave({ inputs: { walls: { object: 'wall', mapping: {} } } }), /mapping requires exactly level/);
  rejects(bound('missing'), /binds no usable object/);
  rejects(bound('pond'), /binds no usable object/);
  rejects(bound('$live'), /binds no usable object|organization group/);
});

test('a recipe keeps exactly the authored grid and drops anything else', () => {
  const source = document(walls, bound()),
    look = createLook('color-field'),
    workspace = defaultMainWorkspace(
      references,
      { painted: look, living: look },
      defaultViewBinding({ object: 'pond', kind: 'scalar', output: 'value' }),
    );
  const wire = JSON.parse(encodeFieldRecipe(source, workspace));
  wire.scene.root.children[1].children[1].grid.state = [1, 2, 3];
  wire.scene.root.children[1].children[1].grid.inputs.walls.cache = 'runtime';
  const decoded = decodeFieldRecipe(JSON.stringify(wire));
  expect(decoded.document).toEqual(source);
});

test('grid edits keep the solver and frame rules, invert, and keep bound media in place', () => {
  const start = document(walls, wave());
  const next = { ...defaultGridDefinition('wave'), size: 1024, edges: 'wrap' as const };
  const edited = applyFieldEdits(start, [{ kind: 'replace-grid', target: 'pond', grid: next }]);
  expect((edited.document.root.children[1] as FieldGroupDefinition).children[1]).toMatchObject({
    grid: next,
  });
  expect(edited.recompileIds).toContain('pond');
  expect(applyFieldEdits(edited.document, edited.inverse).document).toEqual(start);

  expect(() =>
    applyFieldEdits(start, [{ kind: 'replace-grid', target: 'pond', grid: bound('missing').grid }]),
  ).toThrow(/binds no usable object/);
  expect(() =>
    applyFieldEdits(start, [
      { kind: 'replace-grid', target: 'pond', grid: { ...next, solver: 'heat' as 'wave' } },
    ]),
  ).toThrow(/Unknown grid solver/);

  // An inserted grid may bind an object already in the tree.
  const inserted = applyFieldEdits(document(walls), [
    { kind: 'insert-object', parent: '$live', object: bound() },
  ]);
  expect(inserted.addedIds).toEqual(['pond']);

  expect(() =>
    applyFieldEdits(start, [
      { kind: 'patch-spatial-transform', target: 'pond', patch: { frame: { size: 2 } } },
    ]),
  ).toThrow(/only moves/);
  const moved = applyFieldEdits(start, [
    { kind: 'patch-spatial-transform', target: 'pond', patch: { frame: { x: 0.25 } } },
  ]);
  expect(moved.spatialTargets).toEqual(['pond']);
});

test('removing a bound object unbinds its roles in the same edit, in any order, and Undo restores both', () => {
  const pond = (doc: FieldDocument) =>
    (doc.root.children[1] as FieldGroupDefinition).children.find(
      (node) => node.id === 'pond',
    ) as GridFieldObject;
  const start = document(walls, bound());
  const removed = applyFieldEdits(start, [{ kind: 'remove-object', target: 'wall' }]);
  expect(pond(removed.document).grid.inputs).toEqual({});
  expect(removed.recompileIds).toContain('pond');
  expect(applyFieldEdits(removed.document, removed.inverse).document).toEqual(start);

  // Delete builds its batch in selection order: both orders succeed and both undo.
  for (const order of [
    ['wall', 'pond'],
    ['pond', 'wall'],
  ]) {
    const both = applyFieldEdits(
      start,
      order.map((target) => ({ kind: 'remove-object' as const, target })),
    );
    expect(both.removedIds.toSorted()).toEqual(['pond', 'wall']);
    expect(applyFieldEdits(both.document, both.inverse).document).toEqual(start);
  }

  // A bound object inside a removed group unbinds too, from every grid binding it.
  const second = {
    ...bound(),
    id: 'lake',
    grid: { ...bound().grid, inputs: { loss: { object: 'wall', mapping: { scale: 1 } } } },
  };
  const nested = document(group('media', [walls]), bound(), second);
  const dropped = applyFieldEdits(nested, [{ kind: 'remove-object', target: 'media' }]);
  expect(pond(dropped.document).grid.inputs).toEqual({});
  expect(
    ((dropped.document.root.children[1] as FieldGroupDefinition).children[1] as GridFieldObject).grid.inputs,
  ).toEqual({});
  expect(applyFieldEdits(dropped.document, dropped.inverse).document).toEqual(nested);

  // The batch is validated once at its end: a grid may bind a medium inserted after it.
  const later = applyFieldEdits(document(), [
    { kind: 'insert-object', parent: '$live', object: bound() },
    { kind: 'insert-object', parent: '$live', object: walls },
  ]);
  expect(later.addedIds.toSorted()).toEqual(['pond', 'wall']);
  expect(() =>
    applyFieldEdits(document(), [{ kind: 'insert-object', parent: '$live', object: bound() }]),
  ).toThrow(/binds no usable object/);
});

test('grid nodes sit on multiples of the step in the parent frame and keep their count when moved', () => {
  const grid = { ...defaultGridDefinition('wave'), size: 100, extent: { width: 0.5, height: 0.25 } };
  const at = gridLattice(grid, { x: 0.5, y: 0.5 }),
    moved = gridLattice(grid, { x: 0.5134, y: 0.5 });
  // 50 nodes centred on 0.5: 0.26 to 0.75.
  expect(at).toEqual({ i0: 26, j0: 38, nx: 50, ny: 25, h: 0.01 });
  expect(moved).toMatchObject({ i0: 27, nx: 50, ny: 25 });
});

test('a grid compiles as a grid-sample of the output it is asked for, and only where it is read', () => {
  const source = document(walls, bound()),
    index = validateFieldDocument(source, references);
  const wall = {
    ref: { object: 'wall', kind: 'scalar', output: 'value' } as const,
    lattice: squareLattice(17),
  };
  const program = createOrderedFieldProgram(source, index, references, 'living', [wall]);
  expect(program.instructions.map(({ id }) => id)).toEqual(['wall']);
  const sampled = createOrderedFieldProgram(source, index, references, 'living', [
    wall,
    { ...wall, ref: { ...wall.ref, object: 'pond' } },
  ]);
  expect(sampled.instructions[sampled.roots[1].instruction]).toMatchObject({
    id: 'pond',
    kind: 'grid-sample',
    selection: { kind: 'scalar', output: 'value' },
    // The walls input masks it per pixel.
    operands: [{ instruction: sampled.instructions.findIndex(({ id }) => id === 'wall') }],
  });
  expect(() =>
    createOrderedFieldProgram(source, index, references, 'living', [
      { ...wall, ref: { object: 'pond', kind: 'scalar', output: 'density' } },
    ]),
  ).toThrow(/publishes no density output yet/);
});

test('every input role binds only its own branch, refused at edit and load, and no enabled grid output, refused at compile whether or not the grid is shown', () => {
  const pondRef = { object: 'pond', kind: 'scalar', output: 'value' } as const,
    compile = (source: FieldDocument, shown = true) =>
      createOrderedFieldProgram(
        source,
        validateFieldDocument(source, references),
        references,
        'living',
        shown ? [{ ref: pondRef, lattice: squareLattice(17) }] : [],
      );
  const sum = {
    kind: 'scalar' as const,
    method: 'sum' as const,
    gain: 1,
    offset: 0,
    units: 'dimensionless' as const,
  };
  const lake = { ...wave(), id: 'lake' };
  const roles = {
    walls: (object: string) => ({ walls: { object, mapping: { level: 0.5 } } }),
    index: (object: string) => ({ index: { object, mapping: {} } }),
    loss: (object: string) => ({ loss: { object, mapping: { scale: 1 } } }),
  };
  for (const [role, input] of Object.entries(roles)) {
    expect(
      () => validateFieldDocument(document(wave({ inputs: input('$paint') })), references),
      role,
    ).toThrow(/outside the grid's branch/);
    // A disabled grid is refused too, so enabling it later never surfaces the binding as an unrelated refusal.
    expect(() =>
      applyFieldEdits(document(wave({}, { enabled: false })), [
        { kind: 'replace-grid', target: 'pond', grid: wave({ inputs: input('$paint') }).grid },
      ]),
    ).toThrow(/outside the grid's branch/);
    for (const shown of [true, false]) {
      expect(
        () => compile(document(group('media', [walls, lake], sum), wave({ inputs: input('media') })), shown),
        role,
      ).toThrow(/depends on a grid's output/);
      expect(
        () => compile(document(group('media', [walls, wave({ inputs: input('media') })], sum)), shown),
        role,
      ).toThrow(/depends on the grid's own output/);
    }
  }
});

test('a running grid binds its medium as one bound entry per object, never a root, and a disabled grid binds none', () => {
  const pond = wave({ inputs: { ...bound().grid.inputs, loss: { object: 'wall', mapping: { scale: 2 } } } }),
    source = document(walls, pond),
    index = validateFieldDocument(source, references);
  const program = createOrderedFieldProgram(source, index, references, 'living', []);
  expect(program.roots).toEqual([]);
  expect(program.bound).toEqual([
    {
      object: 'wall',
      instruction: program.instructions.findIndex((item) => item.id === 'wall'),
      closure: [0],
    },
  ]);
  expect(program.closure).toEqual([0]);
  const frozen = document(walls, { ...pond, enabled: false });
  expect(
    createOrderedFieldProgram(frozen, validateFieldDocument(frozen, references), references, 'living', [])
      .bound,
  ).toEqual([]);
  expect(createOrderedFieldProgram(source, index, references, 'painted', []).bound).toEqual([]);
});

test("dragging a bound medium changes only the field program's words, so the medium pass keeps its compiled library", () => {
  const library = (x: number) => {
    const source = document({ ...walls, frame: { ...walls.frame, x } }, bound()),
      program = createOrderedFieldProgram(
        source,
        validateFieldDocument(source, references),
        references,
        'living',
        [],
      );
    return prepareFieldWgsl(prepareFieldProgram(program, source, createSpatialState(source.root), []));
  };
  const [before, after] = [library(0.3), library(0.6)];
  expect(after.bound.get('wall')).toBe(before.bound.get('wall'));
  expect(after.params).not.toEqual(before.params);
});
