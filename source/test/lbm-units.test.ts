import { expect, test } from 'vite-plus/test';

import { applyFieldEdits } from '../model/field-edits';
import { decodeFieldRecipe, encodeFieldRecipe } from '../model/field-recipe';
import { createFieldScene } from '../model/field-scenes';
import { validateMainWorkspaceBindings } from '../model/field-workspace';
import { defaultGridDefinition, validateGridDefinition, type GridDefinition } from '../model/grid-field';
import {
  followWing,
  lbmInflowSpeed,
  lbmReynolds,
  lbmSlice,
  lbmStepsPerSecond,
  startWing,
} from '../runtime/grid-solvers/lbm';

const grid = (params: Record<string, number>, size = 384): GridDefinition => {
  const base = defaultGridDefinition('lbm');
  return { ...base, size, params: { ...base.params, ...params } };
};

test('the slice makes the authored inflow the lattice speed: steps a second = inflow · size / latticeSpeed', () => {
  const definition = grid({ inflow: 0.3, latticeSpeed: 0.0384 });
  expect(lbmStepsPerSecond(definition)).toBeCloseTo(3000, 9);
  expect(lbmInflowSpeed(definition)).toBeCloseTo(0.0384, 12);
  // No clamp: a lattice speed past the old 0.1 cap is taken as asked.
  expect(lbmInflowSpeed(grid({ inflow: 1, latticeSpeed: 0.25 }))).toBeCloseTo(0.25, 12);
});

test('below 60 steps a second the slice is floored and the effective lattice speed falls under the asked one', () => {
  const slow = grid({ inflow: 0.01, latticeSpeed: 0.1 }, 384);
  expect(lbmStepsPerSecond(slow)).toBe(60);
  expect(lbmInflowSpeed(slow)).toBeCloseTo((0.01 * 384) / 60, 12);
  expect(lbmInflowSpeed(slow)).toBeLessThan(0.1);
  // No inflow: no division by zero, the floor rate.
  expect(lbmSlice(grid({ inflow: 0 }))).toBe(1 / 60);
  expect(lbmInflowSpeed(grid({ inflow: 0 }))).toBe(0);
});

test('Re = inflow · length / viscosity does not depend on the lattice speed', () => {
  const a = lbmReynolds(grid({ inflow: 0.3, viscosity: 1e-3, latticeSpeed: 0.02 }), 0.3),
    b = lbmReynolds(grid({ inflow: 0.3, viscosity: 1e-3, latticeSpeed: 0.08 }), 0.3);
  expect(a).toBeCloseTo(90, 9);
  expect(b).toBe(a);
  // Also below the floor, where the lattice speed is not the asked one.
  expect(lbmReynolds(grid({ inflow: 0.01, viscosity: 1e-3, latticeSpeed: 0.3 }), 0.3)).toBeCloseTo(3, 9);
});

test('each wind scene runs its own steps a second at its Reynolds number', () => {
  for (const [id, reynolds, rate] of [
    ['grid-lbm-wind-tunnel', 10_000, 1612.8],
    ['grid-lbm-karman', 150, 1720.32],
    ['grid-lbm-car', 4000, 2150.4],
    ['grid-lbm-spinning-ball', 200, 2688],
  ] as const) {
    const { document, workspace } = createFieldScene(id),
      object = validateMainWorkspaceBindings(document, workspace).get(`${id}-grid`);
    if (object?.kind !== 'grid') {
      throw new Error(`${id} has no grid`);
    }
    expect(lbmStepsPerSecond(object.grid)).toBeCloseTo(rate, 6);
    expect(lbmReynolds(object.grid)).toBeCloseTo(reynolds, 6);
  }
});

test('Reynolds length is an editable, recipe-owned value of each LBM grid', () => {
  const id = 'grid-lbm-karman';
  const { document, workspace } = createFieldScene(id);
  const original = validateMainWorkspaceBindings(document, workspace).get(`${id}-grid`)!;
  if (original.kind !== 'grid') {
    throw Error('The fixture needs an LBM grid');
  }
  const other = { ...original, id: 'another-lbm-grid', grid: { ...original.grid, reynoldsLength: 0.25 } };
  const pair = applyFieldEdits(document, [
    {
      kind: 'insert-object',
      parent: document.root.id,
      object: other,
    },
  ]).document;
  const changed = applyFieldEdits(pair, [
    {
      kind: 'replace-grid',
      target: original.id,
      grid: { ...original.grid, reynoldsLength: 0.14 },
    },
  ]);
  const loaded = decodeFieldRecipe(encodeFieldRecipe(changed.document, workspace));
  const grids = validateMainWorkspaceBindings(loaded.document, loaded.workspace);
  expect(grids.get(original.id)).toMatchObject({
    grid: { reynoldsLength: 0.14, params: original.grid.params },
  });
  expect(grids.get(other.id)).toMatchObject({ grid: { reynoldsLength: 0.25 } });
  const undone = applyFieldEdits(loaded.document, changed.inverse).document;
  expect(validateMainWorkspaceBindings(undone, workspace).get(original.id)).toEqual(original);
  expect(() => validateGridDefinition({ ...defaultGridDefinition('wave'), reynoldsLength: 0.25 })).toThrow(
    'Reynolds length requires a Lattice Boltzmann grid',
  );
});

test('a recipe carrying the old steps param is refused', () => {
  const { latticeSpeed: _speed, ...params } = defaultGridDefinition('lbm').params;
  expect(() =>
    validateGridDefinition({ ...defaultGridDefinition('lbm'), params: { ...params, steps: 2000 } }),
  ).toThrow();
  expect(() => validateGridDefinition(defaultGridDefinition('lbm'))).not.toThrow();
});

test('a Flow setup uses earlier grid edits in the batch and restores the prior setup', () => {
  const { document, workspace } = createFieldScene('grid-lbm-wind-tunnel');
  const target = 'grid-lbm-wind-tunnel-grid';
  const edited = applyFieldEdits(document, [
    { kind: 'patch-grid-parameter', target, parameter: 'inflow', value: 0.35 },
    { kind: 'apply-grid-setup', target, preset: 'flows/vortex-street' },
  ]);
  const object = validateMainWorkspaceBindings(edited.document, workspace).get(target);
  if (object?.kind !== 'grid') {
    throw Error('The fixture needs a wind grid');
  }
  expect(object.grid.params.inflow).toBe(0.35);
  expect(lbmReynolds(object.grid)).toBeCloseTo(140);
  expect(object.setupPresetId).toBe('flows/vortex-street');
  expect(applyFieldEdits(edited.document, edited.inverse).document).toEqual(document);
  expect(() =>
    applyFieldEdits(document, [{ kind: 'apply-grid-setup', target, preset: 'flows/creeping' }]),
  ).toThrow('Lower Inflow speed');
});

test('the wing turns to the tilt that is asked for, at most 60 degrees a second either way', () => {
  const up = grid({ chord: 0.3, tilt: 24 });
  expect(startWing(up).tilt).toBe(24);
  expect(followWing({ tilt: 8 }, up, 0.1).tilt).toBeCloseTo(14, 9);
  expect(followWing({ tilt: 23 }, up, 0.1).tilt).toBe(24);
  expect(followWing({ tilt: 24 }, grid({ chord: 0.3, tilt: 0 }), 0.1).tilt).toBeCloseTo(18, 9);
});
