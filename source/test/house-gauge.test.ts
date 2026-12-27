import { expect, test } from 'vite-plus/test';

import { houseArea, houseLayout } from '../model/house-scene';
import { createHouseGauge } from '../runtime/house-gauge';

const [nx, ny, size] = [640, 384, 320];
/** Air changes an hour while the air at (x, up), in metres, moves at `velocity`, in world units per second. */
const changes = (velocity: (x: number, up: number) => readonly [right: number, down: number]) => {
  const planes = new Float32Array(6 * nx * ny),
    { air } = houseLayout;
  for (let k = 0; k < nx * ny; k++) {
    planes.set(velocity(air.left + ((k % nx) + 0.5) / 32, air.top - (Math.floor(k / nx) + 0.5) / 32), 2 * k);
  }
  return createHouseGauge(nx, ny, size)(planes).changes;
};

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
