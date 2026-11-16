import { expect, test } from 'vite-plus/test';

import {
  copyGridDefinition,
  defaultGridDefinition,
  gridOutputBlockWords,
  gridOutputPlane,
  validateGridDefinition,
} from '../model/grid-field';
import { qualityGrid } from '../model/quality';
import { poissonSolver } from '../runtime/grid-solvers/poisson';
import { poissonCoarsest, poissonSolveEntries, poissonSolveSequence } from '../runtime/poisson-solve';

test('the Poisson row validates, copies and publishes the potential, then Field and Flux vectors', () => {
  const definition = defaultGridDefinition('poisson');
  validateGridDefinition(definition);
  expect(copyGridDefinition(definition)).toEqual(definition);
  expect(definition.edges).toBe('reflect');
  expect(() => validateGridDefinition({ ...definition, edges: 'open' })).toThrow(/reflect or wrap/);
  expect(() => validateGridDefinition({ ...definition, params: { iterations: 1 } })).toThrow(
    /between 2 and 16/,
  );
  expect(gridOutputPlane(definition, 100, 'value')).toEqual({ word: 0, components: 1 });
  expect(gridOutputPlane(definition, 100, 'field')).toEqual({ word: 100, components: 2 });
  expect(gridOutputPlane(definition, 100, 'flux')).toEqual({ word: 300, components: 2 });
  expect(gridOutputBlockWords(definition, 100)).toBe(500);
});

test('the quality presets set the iterations per slice', () => {
  const grid = defaultGridDefinition('poisson');
  expect(qualityGrid(grid, 'fast').params.iterations).toBe(2);
  expect(qualityGrid(grid, 'default').params.iterations).toBe(grid.params.iterations);
  expect(qualityGrid(grid, 'accurate').params.iterations).toBe(8);
});

test('the coarsest level is at most 8 nodes a side, rounding odd sides up', () => {
  expect(poissonCoarsest([8, 8])).toBe(0);
  expect(poissonCoarsest([9, 4])).toBe(1);
  expect(poissonCoarsest([512, 512])).toBe(6);
  expect(poissonCoarsest([65, 300])).toBe(6);
  expect(() => poissonCoarsest([4097, 8])).toThrow(/at most 2048 nodes/);
});

test('a slice names only compiled entries and runs the iterations the row sets', () => {
  const compiled = new Set([poissonSolver.entries.step, ...(poissonSolver.entries.extra ?? [])]);
  for (const iterations of [2, 4, 16]) {
    const sequence = poissonSolveSequence([512, 512], iterations);
    expect(sequence.every((entry) => compiled.has(entry))).toBe(true);
    expect(sequence.filter((entry) => entry === 'ps_ap')).toHaveLength(iterations);
    // A V-cycle precedes the first step and every step but the last.
    expect(sequence.filter((entry) => entry === 'ps_coarse_6')).toHaveLength(iterations);
  }
  expect(new Set(poissonSolveEntries).size).toBe(poissonSolveEntries.length);
  expect(poissonSolver.sequence!({ ...defaultGridDefinition('poisson'), size: 512 })).toEqual(
    poissonSolveSequence([512, 512], 4),
  );
});
