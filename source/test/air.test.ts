import { expect, test } from 'vite-plus/test';

import { airScale } from '../model/air';

test('lift follows from size and warmth, and running faster keeps speeds and lift in step', () => {
  const room = airScale(3),
    doubled = airScale(3, 2);
  // g·ΔT/T in a room: 14 K is about 0.45 m/s².
  expect(room.lift(14) * 3).toBeCloseTo(0.444, 2);
  // A flame never falls upward faster than gravity.
  expect(airScale(1).lift(1500)).toBeLessThan(9.81);
  expect(doubled.speed(1)).toBeCloseTo(2 * room.speed(1));
  expect(doubled.lift(14)).toBeCloseTo(4 * room.lift(14));
  expect(doubled.speed(1) * doubled.metresPerSecond).toBeCloseTo(1);
});
