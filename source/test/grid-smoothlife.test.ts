import { expect, test } from 'vite-plus/test';

import {
  copyGridDefinition,
  defaultGridDefinition,
  gridMediumRoles,
  validateGridDefinition,
} from '../model/grid-field';
import { smoothLifeSlice, smoothLifeWeightSums } from '../runtime/grid-solvers/smoothlife';

test('the SmoothLife grid is valid by default, wraps only, and seeds through one initial role', () => {
  const definition = defaultGridDefinition('smoothlife');
  validateGridDefinition(definition);
  expect(copyGridDefinition(definition)).toEqual(definition);
  expect(definition.edges).toBe('wrap');
  expect(gridMediumRoles('smoothlife').map(({ key }) => key)).toEqual(['seed']);
  expect(() => validateGridDefinition({ ...definition, edges: 'reflect' })).toThrow('wrap');
});

test('a slice is one model step at the authored rate, so the time step only trades accuracy for cost', () => {
  const definition = defaultGridDefinition('smoothlife');
  expect(smoothLifeSlice(definition)).toBeCloseTo(0.15 / 5, 12);
  expect(smoothLifeSlice({ ...definition, timeStep: 0.05, params: { ...definition.params, rate: 10 } })).toBe(
    0.005,
  );
});

test('the disc and annulus weights sum to about their areas', () => {
  const [disc, annulus] = smoothLifeWeightSums(6);
  expect(Math.abs(disc - Math.PI * 4)).toBeLessThan(1.5);
  expect(Math.abs(annulus - Math.PI * 32)).toBeLessThan(4);
});
