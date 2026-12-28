import { expect, test } from 'vite-plus/test';

import { houseArea, houseLayout } from '../model/house-scene';
import { createHouseGauge } from '../runtime/house-gauge';

const [nx, ny, size] = [640, 384, 320];
/** The house's reading while the air at (x, up), in metres, moves at `velocity`, in world units per second. */
const reading = (velocity: (x: number, up: number) => readonly [right: number, down: number]) => {
  const planes = new Float32Array(6 * nx * ny),
    { air } = houseLayout;
  for (let k = 0; k < nx * ny; k++) {
    planes.set(velocity(air.left + ((k % nx) + 0.5) / 32, air.top - (Math.floor(k / nx) + 0.5) / 32), 2 * k);
  }
  return createHouseGauge(nx, ny, size)(planes);
};
const changes = (velocity: Parameters<typeof reading>[0]) => reading(velocity).changes;

test('air that sinks in the flue beside smoke that rises is no fresh air for the rooms', () => {
  const [from, to] = houseLayout.chimney.flue,
    inFlue = (x: number, up: number) => x > from && x < to && up > houseLayout.stove.top;
  expect(changes((x, up) => [0, inFlue(x, up) ? (x < (from + to) / 2 ? 0.1 : -0.1) : 0])).toBeCloseTo(0);
  // 1 m/s down the whole flue of 0.25 m, into rooms of `houseArea` m².
  expect(changes((x, up) => [0, inFlue(x, up) ? 0.1 : 0])).toBeCloseTo((3600 * 0.25) / houseArea);
});

test('air that comes in below and leaves above by one window airs the house', () => {
  // The living-room window, 1.25 m high, in by its lower half at 1 m/s.
  expect(
    changes((x, up) => [x < 0.25 && up > 1 && up < 2.25 ? (up < 1.625 ? 0.1 : -0.1) : 0, 0]),
  ).toBeCloseTo((3600 * 0.625) / houseArea);
});

test('a window reads what comes in below and what leaves above, each at its height, and the flue what rises', () => {
  const [from, to] = houseLayout.chimney.flue,
    { flows } = reading((x, up) => [
      x < 0.25 && up > 1 && up < 2.25 ? (up < 1.625 ? 0.1 : -0.05) : 0,
      x > from && x < to && up > 5 ? -0.1 : 0,
    ]),
    flow = (id: string) => flows.find((entry) => entry.id === id)!;
  // 1 m/s through half of 1.25 m by the house's 4 m, and half as fast out by the other half.
  expect(flow('window-living').inward.flow).toBeCloseTo(3600 * 0.625 * 4);
  expect(flow('window-living').inward.at).toBeCloseTo(1.3125, 1);
  expect(flow('window-living').outward.flow).toBeCloseTo(3600 * 0.625 * 4 * 0.5);
  expect(flow('window-living').outward.at).toBeCloseTo(1.9375, 1);
  expect(flow('window-kitchen').inward.flow).toBe(0);
  expect(flow('chimney-flap').outward.flow).toBeCloseTo(3600 * 0.25 * 4);
  expect(flow('chimney-flap').inward.flow).toBe(0);
});
