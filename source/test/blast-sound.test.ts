import { expect, test } from 'vite-plus/test';

import { blastSound } from '../model/blast-sound';

test('a blast begins with its front at once, on its side, and its echoes follow', { timeout: 30_000 }, () => {
  const rate = 24000,
    blast = { metres: 45, side: -0.6, size: 4 },
    [left, right] = blastSound(blast, rate, false),
    [soon] = blastSound(blast, rate, true),
    loud = (ear: Float32Array, from: number, to: number) =>
      Math.sqrt(
        ear.subarray(from * rate, to * rate).reduce((sum, v) => sum + v ** 2, 0) / (to - from) / rate,
      );
  expect(loud(left, 0, 0.02)).toBeGreaterThan(1.1 * loud(right, 0, 0.02));
  expect(loud(left, 0, 0.02)).toBeGreaterThan(5 * loud(left, 0.5, 1));
  // What is worked out first is the same front, without the echoes.
  expect(loud(soon, 0, 0.02) / loud(left, 0, 0.02)).toBeCloseTo(1, 1);
  expect(loud(left, 2, 2.5)).toBeGreaterThan(0.0005);
  expect(loud(left, 6.95, 7)).toBeLessThan(0.002);
});
