import { expect, test } from 'vite-plus/test';

import type { AirPicture } from '../runtime/air-pictures';
import { struckAt } from '../runtime/strike-ear';

test('a bolt counts for what it came down on, also once that was moved', () => {
  const cell = 1 / 288,
    things: AirPicture['things'] = [
      [0, 0, 0, 0],
      [0.62, 0.81, 0, 1],
      [0.222, 0.919, 0, 1],
      [1.03, 0.916, 0, 1],
    ],
    at = (x: number, y: number, of = things) => struckAt(of, x, y, cell);
  expect(at(0.622, 0.69)).toBe('mast');
  expect(at(0.17, 0.78)).toBe('church');
  expect(at(0.25, 0.89)).toBe('church');
  expect(at(1.04, 0.87)).toBe('tree');
  expect(at(0.45, 0.932)).toBe('ground');
  expect(at(0.45, 0.7, things.with(1, [0.45, 0.81, 0, 1]))).toBe('mast');
  // Without a mast.
  expect(at(0.622, 0.69, things.with(1, [0, 0, 0, 0]))).toBe('ground');
});
