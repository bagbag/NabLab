import { expect, test } from 'vite-plus/test';

import {
  copyGridDefinition,
  defaultGridDefinition,
  gridMediumRoles,
  gridOutputBlockWords,
  validateGridDefinition,
  waterGravity,
} from '../model/grid-field';
import {
  deepestWater,
  shallowWaterSlice,
  shallowWaterSolver,
  shallowWaterStabilityLimit,
} from '../runtime/grid-solvers/shallow-water';

const water = defaultGridDefinition('shallow-water');
const bound = (deepest: number, seaLevel = 0) => ({
  ...water,
  params: { ...water.params, seaLevel },
  inputs: { ground: { object: 'ground', mapping: { level: 0, scale: 0.5, deepest } } },
});

test('a water grid publishes surface, depth, velocity, foam and wet ground, and accepts a ground', () => {
  validateGridDefinition(water);
  expect(copyGridDefinition(bound(0.3))).toEqual(bound(0.3));
  expect(gridMediumRoles('shallow-water').map(({ key }) => key)).toEqual(['ground']);
  expect(gridOutputBlockWords(water, 100)).toBe(600);
  validateGridDefinition({ ...water, edges: 'open' });
});

const limit = (depth: number, size = 512, timeStep = 0.8) =>
  (timeStep * shallowWaterStabilityLimit) / (size * Math.sqrt(waterGravity * depth));

test('the slice is the time step of the 2D limit at sqrt(g·h) of the deepest water the clamp, sea and margin allow', () => {
  // Unbound: the row's deepest 0.1, the margin 0.05.
  expect(deepestWater(water)).toBeCloseTo(0.15, 12);
  expect(shallowWaterSlice(water)).toBeCloseTo(limit(0.15), 12);
  // A deeper clamp or a higher sea takes a finer slice; the ground bed above the sea never lengthens it.
  expect(shallowWaterSlice(bound(0.4))).toBeCloseTo(limit(0.45), 12);
  expect(shallowWaterSlice(bound(0.1, 0.2))).toBeCloseTo(limit(0.35), 12);
  expect(shallowWaterSlice(bound(0.1, -0.5))).toBeCloseTo(limit(0.05), 12);
  expect(shallowWaterSlice({ ...water, size: 1024 })).toBeCloseTo(limit(0.15, 1024), 12);
  expect(shallowWaterSlice({ ...water, timeStep: 0.4 })).toBeCloseTo(limit(0.15, 512, 0.4), 12);
});

test('the kernel gets g·dt/h and dt/h, the clamp depth and the sea level, and drops raise by the drop width in cells', () => {
  const definition = bound(0.2, 0.05),
    k = shallowWaterSlice(definition) * definition.size;
  expect([...shallowWaterSolver.pack(definition, 0)].slice(0, 5)).toEqual(
    [k * waterGravity, k, 0.2, 0.05, 0].map(Math.fround),
  );
  expect(shallowWaterSolver.poke(definition, { x: 3, y: 4 }, 0.1)).toEqual([
    3,
    4,
    0.1,
    0.02 * 512,
    0,
    0,
    0,
    0,
  ]);
});

test('a slow hand drags water at its own speed, a fast one stays within what a slice can carry', () => {
  const stir = (definition: typeof water, x: number, y: number) =>
    shallowWaterSolver.poke(definition, { x: 3, y: 4 }, 0, { x, y }).slice(4);
  expect(stir(water, 0.03, -0.04)).toEqual([0.03, -0.04, 1, 0]);
  for (const timeStep of [0.1, 0.8, 0.99]) {
    for (const [advection, f0] of [
      [0, 0],
      [1, 0],
      [1, 8],
    ]) {
      const definition = { ...water, timeStep, params: { ...water.params, advection, f0 } };
      const [u, v] = stir(definition, 1e6, -1e6);
      expect(u).toBeCloseTo(-v, 12);
      // Cells a slice: below the bound the sea slice itself holds a flow to (SEA_FASTEST).
      const carried = Math.hypot(u, v) * definition.size * shallowWaterSlice(definition);
      expect(carried).toBeGreaterThan(0);
      expect(carried).toBeLessThan(0.45);
    }
  }
});

test('signed rotation limits the slice angle and leaves quiet water on its original one-pass path', () => {
  expect(shallowWaterSolver.sequence?.(water)).toEqual(['water_step']);
  const rotating = { ...water, size: 64, params: { ...water.params, f0: -7 } };
  const dt = shallowWaterSlice(rotating);
  expect(7 * dt).toBeCloseTo(rotating.timeStep / 32, 12);
  expect(shallowWaterSlice({ ...rotating, params: { ...rotating.params, f0: 7 } })).toBe(dt);
  expect(shallowWaterSolver.pack(rotating, 0)[4]).toBe(Math.fround(-7 * dt));
});

test('only open edges, advection or drag leave the plain slice', () => {
  const steps = (patch: Partial<typeof water>, params = {}) =>
    shallowWaterSolver.sequence?.({ ...water, ...patch, params: { ...water.params, ...params } });
  expect(steps({ edges: 'wrap' })).toEqual(['water_step']);
  for (const sea of [steps({ edges: 'open' }), steps({}, { advection: 1 }), steps({}, { drag: 0.01 })]) {
    expect(sea).toEqual(['water_sea_flux', 'water_sea_step']);
  }
  // Which carries momentum, so it takes a shorter slice.
  expect(shallowWaterSlice({ ...water, edges: 'open' })).toBeCloseTo(0.7 * limit(0.15), 12);
  expect(steps({ edges: 'open' }, { f0: 1 })?.at(-1)).toBe('water_sea_step');
});
