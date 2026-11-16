import { expect, test } from 'vite-plus/test';

import { defaultGridDefinition } from '../model/grid-field';
import { gasDynamicsSlice, gasGamma, gasSpeedBound } from '../runtime/grid-solvers/gas-dynamics';

const grid = defaultGridDefinition('gas-dynamics');

test('the speed bound is the margin times the sound speed of the highest pressure over the lowest density', () => {
  expect(gasSpeedBound(grid)).toBeCloseTo(2 * Math.sqrt(gasGamma), 10);
  const sod = {
    ...grid,
    params: { ...grid.params, density: 0.125, pressure: 0.1 },
    inputs: {
      density: { object: 'left', mapping: { level: 0, value: 1 } },
      pressure: { object: 'left', mapping: { level: 0, value: 1 } },
    },
  };
  expect(gasSpeedBound(sod)).toBeCloseTo(2 * Math.sqrt((gasGamma * 1) / 0.125), 10);
  expect(gasDynamicsSlice(sod)).toBeCloseTo(0.5 / (grid.size * gasSpeedBound(sod)), 12);
});

test('an inflow adds its speed and state only on open edges', () => {
  const inflow = { ...grid, params: { ...grid.params, inflowSpeed: 3, inflowPressure: 4 } };
  expect(gasSpeedBound(inflow)).toBe(gasSpeedBound(grid));
  expect(gasSpeedBound({ ...inflow, edges: 'open' })).toBeCloseTo(2 * (3 + Math.sqrt(gasGamma * 4)), 10);
});
