import { expect, test } from 'vite-plus/test';

import { boomSound } from '../model/boom-sound';

test('a bang begins at once, louder in the ear it comes to, and rolls away to silence', () => {
  const rate = 24000,
    [left, right] = boomSound({ across: 1.5, loud: 1 }, rate),
    loud = (ear: Float32Array, from: number, to: number) =>
      Math.sqrt(
        ear.subarray(from * rate, to * rate).reduce((sum, v) => sum + v ** 2, 0) / (to - from) / rate,
      );
  expect(loud(right, 0, 0.02)).toBeGreaterThan(1.1 * loud(left, 0, 0.02));
  expect(loud(right, 0, 0.02)).toBeGreaterThan(5 * loud(right, 1, 1.5));
  expect(loud(right, 1, 1.5)).toBeGreaterThan(2 * loud(right, 4, 4.5));
  expect(loud(right, 5.95, 6)).toBeLessThan(0.002);
});
