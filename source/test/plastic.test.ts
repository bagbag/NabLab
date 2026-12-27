import { expect, test } from 'vite-plus/test';

import { plasticSheet, plasticShapes, plasticView } from '../model/plastic';
import { lightTable, whiteLight } from '../model/polarised-light';

test('every shape starts with a pull on something that moves, and stands clear of the edge', () => {
  const { nx, ny } = plasticView;
  for (const shape of plasticShapes) {
    const { start, holds, filled } = plasticSheet(shape);
    expect(holds(start.x, start.y)).toBe(true);
    expect(holds(0.02, 0.02)).toBe(false);
    for (const e of filled) {
      expect(e % nx > 4 && e % nx < nx - 5 && e > 4 * nx && e < nx * (ny - 4)).toBe(true);
    }
  }
});

test('two gears share no cell, and each way of turning has a flank that pushes', () => {
  const { flanks, turn } = plasticSheet('gears');
  expect(flanks[0].length).toBeGreaterThan(5);
  expect(Math.abs(flanks[0].length - flanks[1].length)).toBeLessThan(5);
  // Up at the right gear's right rim turns it the other way round than the clock.
  expect(turn(0.85, 0.375, 0, 1)).toBe(1);
  expect(turn(0.85, 0.375, 0, -1)).toBe(0);
});

test('white light starts black, turns purple after a wave of yellow and then blue', () => {
  const light = whiteLight(),
    at = (nm: number) => light.subarray(4 * (nm / lightTable.step), 4 * (nm / lightTable.step) + 3);
  expect(Math.max(...at(0))).toBe(0);
  const [red, green, blue] = at(552);
  expect(Math.min(red, blue)).toBeGreaterThan(green);
  const next = at(664);
  expect(next[2]).toBeGreaterThan(Math.max(next[0], next[1]));
});
