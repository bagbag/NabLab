import { expect, test } from 'vite-plus/test';

import { heardThunder, loudestThunder, soundRate, thunder } from '../model/thunder';
import { thunderPlaces, type Mountain } from '../model/thunder-scene';

const left = { x: -1650, size: 1 },
  right = { x: 1560, size: 1.15 };

/** Seconds from the flash until a sound first comes to 3% of its loudest sixtieth of a second, at each ear. */
function arrival(mountains: readonly Mountain[], listener: number, without?: readonly Mountain[]) {
  const all = thunder(thunderPlaces(-100, mountains, listener), soundRate),
    less = without && thunder(thunderPlaces(-100, without, listener), soundRate),
    late = less ? Math.round((all.delay - less.delay) * soundRate) : 0,
    frame = soundRate / 60;
  const [energies, other] = all.ears.map((ear, k) => {
    const levels = new Float64Array(Math.ceil(ear.length / frame));
    ear.forEach((value, i) => {
      levels[Math.floor(i / frame)] += (value - (less?.ears[k][i + late] ?? 0)) ** 2;
    });
    return levels;
  });
  const first = (levels: Float64Array) => {
    const most = Math.max(...levels);
    return all.delay + levels.findIndex((value) => value > most / 1000) / 60;
  };
  const sum = (levels: Float64Array) => levels.reduce((total, value) => total + value, 0);
  return { at: first(energies.map((value, k) => value + other[k])), rightward: sum(other) / sum(energies) };
}

test('thunder and its echoes come when the picture has them at the house, each from its side', () => {
  // The strong pieces of the bolt and the nearest cliffs that mirror them, by the way over the land of the scene.
  const direct = arrival([], 760);
  expect(Math.abs(direct.at - 1.164)).toBeLessThan(2 / 60);
  expect(direct.rightward).toBeLessThan(1);
  const near = arrival([right], 760, []);
  expect(Math.abs(near.at - 2.464)).toBeLessThan(2 / 60);
  expect(near.rightward).toBeGreaterThan(1.3);
  const far = arrival([left], 760, []);
  expect(Math.abs(far.at - 7.065)).toBeLessThan(2 / 60);
  expect(far.rightward).toBeLessThan(0.8);
  // The house moved 400 m toward the bolt.
  expect(arrival([], 360).at).toBeLessThan(direct.at - 0.5);
}, 30_000);

test('a strike keeps under its limit beside the house and is louder there than from afar', () => {
  const most = (listener: number) =>
    Math.max(
      ...heardThunder(thunder(thunderPlaces(-100, [left, right], listener), soundRate), soundRate).map(
        (ear) => ear.reduce((peak, value) => Math.max(peak, Math.abs(value)), 0),
      ),
    );
  expect(most(-100)).toBeLessThanOrEqual(loudestThunder);
  expect(most(-100)).toBeGreaterThan(1.5 * most(760));
}, 30_000);
