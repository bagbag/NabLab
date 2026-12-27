import { expect, test } from 'vite-plus/test';

import { isingCriticalTemperature } from '../model/grid-field';
import { createMagnetGauge, type MagnetReading } from '../runtime/magnet-gauge';
import { isingSweep } from './fixtures/ising-reference';

const n = 64;

/** Follows a lattice that starts all up through steps of temperature and push, `sweeps` each. */
function follow(steps: readonly (readonly [temperature: number, push: number])[], sweeps: number) {
  const spins = new Int8Array(n * n).fill(1),
    gauge = createMagnetGauge(),
    readings: MagnetReading[] = [];
  let count = 0;
  for (const [temperature, push] of steps) {
    for (let k = 0; k < sweeps; k++) {
      isingSweep(spins, n, temperature, push, 3, count++);
    }
    readings.push(gauge(Float32Array.from(spins), temperature, push));
  }
  return readings;
}

/** Yang's exact pull of the endless square lattice (Physical Review 85, 808, 1952). */
const exactPull = (temperature: number) =>
  temperature < isingCriticalTemperature ? (1 - Math.sinh(2 / temperature) ** -4) ** (1 / 8) : 0;

test('warmed from all up, the magnet’s pull follows the exact curve and ends at the known temperature', () => {
  const cold = follow(
    [1.4, 1.7, 2, 2.1].map((temperature) => [temperature, 0]),
    100,
  );
  for (const { temperature, pull } of cold) {
    expect(Math.abs(pull - exactPull(temperature)), String(temperature)).toBeLessThan(0.05);
  }
  expect(cold.at(-1)!.trail).toHaveLength(4);
  const hot = follow(
    [2.6, 2.8, 3].map((temperature) => [temperature, 0]),
    250,
  ).at(-1)!;
  expect(Math.abs(hot.pull)).toBeLessThan(0.12);
}, 20_000);

test('pushed there and back, a cold magnet draws an open loop and a warm one draws none', () => {
  const way = [0.4, 0.2, 0, -0.05, -0.4, -0.2, 0, 0.05, 0.4],
    loop = (temperature: number) =>
      follow(
        way.map((push) => [temperature, push]),
        temperature < isingCriticalTemperature ? 60 : 120,
      ).map(({ pull }) => pull);
  const cold = loop(1.9);
  // Let go, it keeps the way it was last pushed, and even a light push the other way does not turn it.
  expect(cold[2]).toBeGreaterThan(0.85);
  expect(cold[3]).toBeGreaterThan(0.7);
  expect(cold[4]).toBeLessThan(-0.9);
  expect(cold[6]).toBeLessThan(-0.85);
  expect(cold[7]).toBeLessThan(-0.7);
  expect(cold[8]).toBeGreaterThan(0.9);
  const warm = loop(3.2);
  expect(Math.abs(warm[2] - warm[6])).toBeLessThan(0.2);
}, 20_000);

test('a trail grows only where something changes', () => {
  const gauge = createMagnetGauge(),
    spins = Float32Array.from([1, 1, 1, -1]);
  gauge(spins, 2, 0);
  expect(gauge(spins, 2, 0)).toMatchObject({ temperature: 2, push: 0, pull: 0.5 });
  expect(gauge(spins, 2, 0).trail).toHaveLength(1);
  expect(gauge(spins, 2, 0.1).trail).toHaveLength(2);
});
