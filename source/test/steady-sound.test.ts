// The sounds that go on: surf, a running tap and sliding sand.
import { expect, test } from 'vite-plus/test';

import {
  sandSounds,
  steadyBeds,
  steadySound,
  surfSounds,
  tapSounds,
  type Steady,
} from '../model/steady-sound';

const level = (all: readonly Steady[]) => all.reduce((sum, one) => sum + one.level, 0);

test('every bed runs round without a step at its seam, and is as loud as the others', () => {
  for (const bed of Object.values(steadyBeds)) {
    for (const ear of steadySound(bed, 24000)) {
      const n = ear.length,
        loud = Math.sqrt(ear.reduce((sum, v) => sum + v * v, 0) / n),
        steps = ear.map((v, i) => Math.abs(ear[(i + 1) % n] - v));
      expect(loud).toBeCloseTo(0.1, 3);
      expect(steps[n - 1]).toBeLessThanOrEqual(
        steps.subarray(0, n - 1).reduce((most, v) => Math.max(most, v), 0),
      );
    }
  }
});

test('where nothing breaks, falls or slides it is silent, and more of it is louder', () => {
  expect(level(surfSounds({ breaking: [0, 0], foam: [0, 0] }))).toBe(0);
  expect(level(tapSounds(0, 0.3))).toBe(0);
  // Sand at rest still trembles a little.
  expect(level(sandSounds([0.7, 0.7], 0.3))).toBe(0);
  const surf = (much: number) => surfSounds({ breaking: [much, 0], foam: [much, 0] });
  expect(level(surf(2e-6))).toBeGreaterThan(level(surf(5e-7)));
  expect(
    surf(1e-6)
      .filter((one) => one.level > 0)
      .every(({ side }) => side < 0),
  ).toBe(true);
  expect(level(sandSounds([0, 500], 0.3))).toBeGreaterThan(level(sandSounds([0, 50], 0.3)));
});

test('a glass rings higher the fuller it is, and water beside it does not ring', () => {
  const tone = (air: number | undefined) => tapSounds(0.02, air)[0].column;
  // A glass 12 cm high rings near 600 Hz when empty.
  expect(tone(0.33)).toBeGreaterThan(500);
  expect(tone(0.33)).toBeLessThan(700);
  expect(tone(0.1)!).toBeGreaterThan(1.8 * tone(0.33)!);
  expect(tone(undefined)).toBeUndefined();
});
