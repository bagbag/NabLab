import { expect, test } from 'vite-plus/test';

import { growBolt } from '../model/bolt';
import { groundStrike, type Strike } from '../model/strike';
import { heardThunder, thunder } from '../model/thunder';
import { thunderPlaces, type Mountain } from '../model/thunder-scene';

const left = { x: -1650, size: 1 },
  right = { x: 1560, size: 1.15 },
  // Enough for the times; what is played has more.
  rate = 6000;

/** One straight channel over a foot 100 m left of the picture's middle, 12 m a piece. */
const pole: Strike = {
  pieces: Array.from({ length: 120 }, (_, k) => ({
    from: [-100, 1440 - 12 * k],
    to: [-100, 1428 - 12 * k],
    energy: 1,
    born: 0,
    way: 0,
    after: 0,
    inside: false,
  })),
  strokes: [[0, 1]],
};

/** Seconds from the flash until a sound first comes to 3% of its loudest sixtieth of a second, and how much of it is right. */
function arrival(mountains: readonly Mountain[], listener: number, without?: readonly Mountain[]) {
  const all = thunder(thunderPlaces(pole, mountains, listener), rate),
    less = without && thunder(thunderPlaces(pole, without, listener), rate),
    late = less ? Math.round((all.delay - less.delay) * rate) : 0,
    frame = rate / 60;
  const [energies, other] = all.ears.map((ear, k) => {
    const levels = new Float64Array(Math.ceil(ear.length / frame));
    ear.forEach((value, i) => {
      levels[Math.floor(i / frame)] += (value - (less?.ears[k][i + late] ?? 0)) ** 2;
    });
    return levels;
  });
  const total = energies.map((value, k) => value + other[k]),
    sum = (levels: Float64Array) => levels.reduce((so, value) => so + value, 0);
  return {
    at: all.delay + total.findIndex((value) => value > Math.max(...total) / 1000) / 60,
    rightward: sum(other) / sum(energies),
  };
}

test('thunder and its echoes come when their way is over, each from its side', () => {
  const direct = arrival([], 760);
  expect(Math.abs(direct.at - 860 / 343)).toBeLessThan(2 / 60);
  expect(direct.rightward).toBeLessThan(1);
  // The nearest rock on either side is some 400 m right and 1.5 km left of the house.
  const near = arrival([right], 760, []);
  expect(near.at).toBeGreaterThan(direct.at + 0.5);
  expect(near.rightward).toBeGreaterThan(1.05);
  const far = arrival([left], 760, []);
  expect(far.at).toBeGreaterThan(near.at + 1);
  expect(far.rightward).toBeLessThan(0.95);
  // The house moved 400 m toward the bolt.
  expect(Math.abs(arrival([], 360).at - 460 / 343)).toBeLessThan(2 / 60);
});

test('a strike beside the house is louder than one from afar, and its first piece is as loud as the whole', () => {
  const bolts = [1, 2, 3].map(growBolt),
    loudest = (x: number, soon?: boolean) => {
      const strike = groundStrike(bolts, [x, 200], [left, right], 760, 1);
      return heardThunder(thunder(thunderPlaces(strike, [left, right], 760), rate, soon), rate)[0].reduce(
        (most, value) => Math.max(most, Math.abs(value)),
        0,
      );
    };
  const near = loudest(700, true);
  expect(near).toBeGreaterThan(1.5 * loudest(-500, true));
  expect(Math.abs(near / loudest(700) - 1)).toBeLessThan(0.05);
});
