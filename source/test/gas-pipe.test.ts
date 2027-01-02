import { expect, test } from 'vite-plus/test';

import { nozzle } from '../model/engine-gas';
import { hotBulb, machines } from '../model/engine-machine';
import { woolRound } from '../model/exhaust-line';
import { createGasLine } from '../model/gas-line';
import { createGasPipe, gasThrough, gasWave } from '../model/gas-pipe';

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

test('what flows through an opening is solved to the end, however small the difference', () => {
  const still = { gas: 287, gamma: 1.38, heat: 300, speed: 0 };
  for (const [area, across] of [
    [0.0113, 0.12],
    [7e-4, 0.034],
    [5e-5, 0.056],
  ] as const) {
    const pipe = (Math.PI * across ** 2) / 4;
    for (const more of [0.1, 1, 10, 100, 1000, 1e4, 1e5]) {
      const one = { ...still, pressure: 101_300 + more, area: pipe },
        other = { ...still, pressure: 101_300, area: pipe },
        from = gasWave(one),
        to = gasWave(other);
      // The same balance by halving: what the nozzle lets through while just that much flows.
      // From nothing to what would flow without waves.
      let low = 0,
        high = area * nozzle(from.density, from.still, to.still, 1.38);
      for (let k = 0; k < 200; k++) {
        const flow = 0.5 * (low + high),
          giver = from.still - from.each * flow + 0.5 * from.density * (flow / from.density / pipe) ** 2,
          taker = to.still + to.each * flow,
          given = giver > taker ? area * nozzle((from.density * giver) / from.still, giver, taker, 1.38) : 0;
        if (given > flow) {
          low = flow;
        } else {
          high = flow;
        }
      }
      expect(Math.abs(gasThrough(area, one, other) / low - 1)).toBeLessThan(1e-3);
    }
  }
});

test('a blow into an intake with its valves shut dies away', () => {
  for (const pipes of [hotBulb.pipes, machines.small.pipes]) {
    const line = createGasLine(pipes, undefined, { gas: 287, gamma: 1.38 }),
      room = { side: () => ({ pressure: 1.2e5, heat: 320, gas: 287, gamma: 1.38, share: 0 }), moves() {} },
      gates = { throttle: pipes.throttle, intake: 0, exhaust: 0 },
      mouth: number[] = [];
    line.ear.hears = (_seconds, _tail, flow) => mouth.push(flow);
    line.step(0.004, { ...gates, intake: 0.001 }, room);
    mouth.length = 0;
    line.step(0.1, gates, room);
    const blow = Math.max(...mouth.map(Math.abs));
    line.step(1, gates, room);
    mouth.length = 0;
    line.step(0.1, gates, room);
    // Fed by a search that stopped short, it swung on for ever at a tenth of the blow and more.
    expect(Math.max(...mouth.map(Math.abs))).toBeLessThan(0.01 * blow);
  }
});

type Sides = NonNullable<Parameters<typeof createGasPipe>[0]['sides']>;
/** dB that a piece of pipe `long` slices long keeps from what lies behind it, at each pitch: a short puff goes through it,
 * and through plain pipe instead, and is heard before its echo from the open end comes back. */
function keepsBack(
  pitches: readonly number[],
  slice: number,
  pipe: number,
  long: number,
  area: number,
  side?: Sides[0],
) {
  // prettier-ignore
  const before = Math.round(6 / slice),
    count = before + long + Math.round(8 / slice),
    at = before + long + Math.round(0.5 / slice),
    within = (i: number) => i >= before && i < before + long,
    hears = (silent: boolean) => {
      const line = createGasPipe({
          ...air,
          slice,
          areas: Array.from({ length: count }, (_, i) => (silent && within(i) ? area : round(pipe))),
          sides: Array.from({ length: count }, (_, i) => (silent && within(i) ? side : undefined)),
        }),
        sums = pitches.map(() => [0, 0] as [number, number]);
      for (let time = 0; time < 12 / sound;) {
        const by = line.longest(),
          puff = 2e-4 * Math.exp(-(((time - 1.5e-3) / 4e-4) ** 2));
        line.step(by, { ...shut, flow: puff }, undefined);
        time += by;
        pitches.forEach((pitch, k) => {
          sums[k]![0] += by * line.momentum[at]! * Math.cos(2 * Math.PI * pitch * time);
          sums[k]![1] += by * line.momentum[at]! * Math.sin(2 * Math.PI * pitch * time);
        });
      }
      return sums.map(([a, b]) => Math.hypot(a, b));
    },
    [plain, silenced] = [hears(false), hears(true)];
  return pitches.map((_, k) => 20 * Math.log10(plain[k]! / silenced[k]!));
}

test('a chamber keeps back as much sound as the textbook says, by its width and its length', () => {
  const pitches = [100, 190, 290, 386, 500];
  for (const [ratio, long] of [
    [3, 15],
    [7.4, 15],
    [12, 10],
  ] as const) {
    const got = keepsBack(pitches, 0.03, 0.04, long, ratio * round(0.04));
    pitches.forEach((pitch, k) => {
      const phase = (2 * Math.PI * pitch * long * 0.03) / sound,
        said = 10 * Math.log10(1 + 0.25 * (ratio - 1 / ratio) ** 2 * Math.sin(phase) ** 2);
      expect(Math.abs(got[k]! - said), `${ratio} times as wide, ${pitch} Hz: ${got[k]}, ${said}`).toBeLessThan(1); // prettier-ignore
    });
  }
});

test('a pipe full of holes through wool keeps back what was measured on one', () => {
  // Lee, dissertation, Ohio State University 2005, fig. 7.16 a, read off: 49 mm through a can of 164.4 by 257.2 mm, 100 g of
  // glass fibre a litre. Above some 800 Hz the model keeps back too little: 25 dB of 28 at 1 kHz, 29 of 40 at 2 kHz.
  const measured = [
    [125, 10],
    [250, 16],
    [500, 22.5],
    [750, 25.5],
  ] as const;
  const slice = 0.2572 / 13,
    got = keepsBack(measured.map(([pitch]) => pitch), slice, 0.049, 13, round(0.049), woolRound(0.049, 0.1644, slice, 1)); // prettier-ignore
  measured.forEach(([pitch, loss], k) =>
    expect(Math.abs(got[k]! - loss), `${pitch} Hz: ${got[k]}`).toBeLessThan(3),
  );
});

test('a wide room in the pipe costs a steady flow its jet and the sharp edge behind it, however fine the slices', () => {
  const small = round(0.038),
    large = round(0.13),
    part = small / large;
  for (const slice of [0.03, 0.015]) {
    const drop = (area: number) => {
      const areas = Array.from({ length: Math.round(1.5 / slice) }, (_, i) =>
          i * slice >= 0.5 && i * slice < 1 ? area : small,
        ),
        pipe = createGasPipe({ ...air, slice, areas });
      for (let k = 0; k < 20_000 * (0.03 / slice); k++) {
        pipe.step(pipe.longest(), { ...shut, flow: 20 * 1.177 * small }, undefined);
      }
      return pipe.side(-1).pressure - air.outside.pressure;
    };
    // Borda and Carnot, and Weisbach's half for the edge.
    const costs = 0.5 * 1.177 * 20 ** 2 * ((1 - part) ** 2 + 0.5 * (1 - part));
    expect((drop(large) - drop(small)) / costs).toBeGreaterThan(0.6);
    expect((drop(large) - drop(small)) / costs).toBeLessThan(1.1);
  }
});

test('rooms of wool beside the pipe neither make nor lose gas or heat, and leave still gas still', () => {
  const sides: Sides = Array.from({ length: 40 }, (_, i) => i >= 10 && i < 25 ? woolRound(0.04, 0.12, 0.03, 1.5) : undefined), // prettier-ignore
    make = () => createGasPipe({ ...air, slice: 0.03, areas: Array(40).fill(round(0.04)), sides }),
    still = make();
  for (let k = 0; k < 500; k++) {
    still.step(still.longest(), shut, undefined);
  }
  expect(Math.max(...still.momentum.map(Math.abs))).toBeLessThan(1e-6);
  const pipe = make(),
    before = pipe.holds();
  let came = 0;
  for (let k = 0; k < 4000; k++) {
    const by = pipe.longest();
    pipe.step(by, { flow: 0.04 * Math.max(0, Math.sin(k / 60)), heat: 900, share: 1 }, undefined);
    came += by * (pipe.flows.first - pipe.flows.last);
  }
  expect((pipe.holds() - before) / came).toBeCloseTo(1, 9);
  expect(Math.max(...pipe.share)).toBeLessThan(1 + 1e-9);
  // Shut at both ends and struck: what the gas in the pipe loses, the wool has. (The pipe's own walls take next to nothing.)
  const struck = make();
  struck.heats(5, 0.3);
  const has = struck.stores();
  for (let k = 0; k < 4000; k++) {
    struck.step(struck.longest(), shut, shut);
  }
  expect(Math.abs(struck.stores() - has)).toBeLessThan(0.05 * 5);
});
