import { expect, test } from 'vite-plus/test';

import { nozzle } from '../model/engine-gas';
import { createGasPipe, gasThrough } from '../model/gas-pipe';

const air = { gas: 287, gamma: 1.4, outside: { pressure: 1.013e5, heat: 300 }, walls: 300 },
  sound = Math.sqrt(1.4 * 287 * 300),
  shut = { flow: 0, heat: 300, share: 0 },
  round = (wide: number) => (Math.PI * wide ** 2) / 4;

test('a pipe shut at one end rings with four times its length', () => {
  for (const slice of [0.04, 0.02]) {
    const pipe = createGasPipe({ ...air, slice, areas: Array(Math.round(1 / slice)).fill(round(0.04)) }),
      count = pipe.count,
      saved = pipe.save();
    for (let i = 0; i < count; i++) {
      const swells = 1 + 0.01 * Math.cos(((i + 0.5) * Math.PI) / 2 / count);
      saved[i]! *= swells ** (1 / 1.4);
      saved[2 * count + i]! *= swells;
    }
    pipe.load(saved);
    const turns: number[] = [];
    let time = 0,
      was = 1;
    while (turns.length < 9) {
      const by = pipe.longest();
      pipe.step(by, shut, undefined);
      time += by;
      const off = pipe.side(-1).pressure - air.outside.pressure;
      if (off * was < 0) {
        turns.push(time);
      }
      was = off;
    }
    expect(4 / (turns[8]! - turns[0]!) / (sound / 4)).toBeCloseTo(1, 2);
  }
});

test('gas is neither made nor lost, also over a change of width, and what is marked stays marked', () => {
  const areas = Array.from({ length: 50 }, (_, i) => round(i > 20 && i < 35 ? 0.1 : 0.04)),
    pipe = createGasPipe({ ...air, slice: 0.02, areas }),
    before = pipe.holds();
  let came = 0;
  for (let k = 0; k < 4000; k++) {
    const by = pipe.longest(),
      flow = 0.05 * Math.max(0, Math.sin(k / 60));
    pipe.step(by, { flow, heat: 900, share: 1 }, undefined);
    came += by * (pipe.flows.first - pipe.flows.last);
  }
  expect((pipe.holds() - before) / came).toBeCloseTo(1, 9);
  expect(Math.min(...pipe.share)).toBeGreaterThan(-1e-9);
  expect(Math.max(...pipe.share)).toBeLessThan(1 + 1e-9);
  // Still gas stays still where the pipe widens.
  const still = createGasPipe({ ...air, slice: 0.02, areas });
  for (let k = 0; k < 200; k++) {
    still.step(still.longest(), shut, undefined);
  }
  expect(Math.max(...still.momentum.map(Math.abs))).toBeLessThan(1e-6);
});

test('a steady flow through a throttle between two pipes is that of a nozzle, and no opening makes it run away', () => {
  const room = { pressure: 3e5, heat: 900, gas: 287, gamma: 1.4 };
  // Out of a room into another: the plain nozzle.
  expect(gasThrough(1e-4, room, { ...air, ...air.outside })).toBeCloseTo(
    1e-4 * nozzle(3e5 / 287 / 900, 3e5, air.outside.pressure, 1.4),
    6,
  );
  for (const share of [0.02, 0.3, 1]) {
    const pipe = createGasPipe({ ...air, slice: 0.02, areas: Array(40).fill(round(0.04)) });
    let flow = 0;
    for (let k = 0; k < 6000; k++) {
      flow = gasThrough(share * round(0.04), room, pipe.side(-1));
      pipe.step(pipe.longest(), { flow, heat: room.heat, share: 0 }, undefined);
    }
    // No more than a choked nozzle lets through, and all that comes in leaves.
    expect(flow).toBeLessThanOrEqual(share * round(0.04) * nozzle(3e5 / 287 / 900, 3e5, 1e3, 1.4) + 1e-9);
    expect(flow).toBeGreaterThan(share < 0.1 ? 0.95 * share * round(0.04) * nozzle(3e5 / 287 / 900, 3e5, 1e3, 1.4) : 0.05); // prettier-ignore
    expect(pipe.flows.last / flow).toBeCloseTo(1, 1);
  }
});
