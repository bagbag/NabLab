import { expect, test } from 'vite-plus/test';

import { defaultGridDefinition } from '../model/grid-field';
import { splashSolver } from '../runtime/grid-solvers/splash';

const water = defaultGridDefinition('splash');
const stir = (x: number, y: number) =>
  splashSolver.poke(water, { x: 3, y: 4 }, 0, { x, y }).slice(4, 7) as [number, number, number];

test('a slow hand drags water at its own speed, a fast one stays within what a particle may move', () => {
  expect(stir(0.3, -0.4)).toEqual([0.3 * water.size, -0.4 * water.size, 1]);
  const [x, y] = stir(1e6, -1e6);
  expect(x).toBeCloseTo(-y, 6);
  // Cells a slice: particles are held to 8.
  expect(Math.hypot(x, y) * splashSolver.slice!(water)).toBeCloseTo(4, 9);
});
