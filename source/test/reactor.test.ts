import { expect, test } from 'vite-plus/test';

import { gridLattice } from '../model/grid-field';
import { nuclearSceneParts } from '../model/nuclear-scenes';
import {
  cityLights,
  createControls,
  createReactor,
  fullPower,
  heldFor,
  openedReactor,
  reactorGrid,
  steamIn,
  waterDensity,
  type Reactor,
} from '../model/reactor';

const kAt = (depth: number, steam = 0) => {
  const reactor = createReactor({ feedback: false });
  reactor.set(depth, steam);
  return reactor.multiplication(1500, 20).k;
};

test('rods decide whether the reaction dies out or grows, and steam slows it', () => {
  expect(kAt(1)).toBeLessThan(0.85);
  expect(kAt(0)).toBeGreaterThan(1.1);
  expect(kAt(0.5, 0.3)).toBeLessThan(kAt(0.5) - 0.05);
});

test('water at 70 bar: a little steam by weight is most of the room', () => {
  expect(steamIn(280)).toBe(0);
  // One part in ten boiled off: 0.1 / (0.1 + 0.9 · 36.5 / 739.7).
  expect(steamIn(286 + 27.8)).toBeCloseTo(0.692, 2);
  expect(waterDensity(286 + 278)).toBeCloseTo(36.5 / 739.7, 3);
});

test('the scene opens at a few percent and stays there until a rod is drawn', () => {
  const reactor = createReactor(),
    mean = () => {
      let sum = 0;
      for (let n = 0; n < 60; n++) {
        reactor.advance(0.1);
        sum += reactor.power / 60;
      }
      return sum;
    };
  expect(openedReactor().power).toBeGreaterThan(0.015);
  expect(openedReactor().power).toBeLessThan(0.05);
  reactor.advance(40);
  const before = mean();
  reactor.advance(20);
  expect(mean() / before).toBeGreaterThan(0.7);
  expect(mean() / before).toBeLessThan(1.4);
  reactor.move(0.4);
  reactor.advance(3);
  expect(reactor.power / before).toBeGreaterThan(2);
});

/** Seconds until 10 % power after all rods start to rise. */
const climb = (reactor: Reactor) => {
  let seconds = 0;
  for (reactor.move(0.3); reactor.power < 0.1 && seconds < 40; seconds += 0.1) {
    reactor.advance(0.1);
  }
  return seconds;
};

test('late neutrons make the climb slow enough for a hand', () => {
  const all = climb(createReactor({ late: 0 })),
    some = climb(createReactor());
  expect(some).toBeGreaterThan(1.5 * all);
  expect(some).toBeLessThan(25);
});

test('too much power drops the rods, and they can be drawn again, one by one too', () => {
  const reactor = createReactor({ late: 0 });
  reactor.move(0);
  for (let n = 0; n < 200 && !reactor.controls.reading.dropped; n++) {
    reactor.advance(0.1);
  }
  expect(reactor.controls.reading.dropped).toBe(true);
  // As long as they fall no hand holds them.
  reactor.move(0);
  reactor.advance(3);
  expect(reactor.controls.reading.rods).toEqual([1, 1, 1, 1, 1]);
  expect(reactor.power).toBeLessThan(0.3);
  reactor.move(0.5, 1);
  reactor.advance(2);
  expect(reactor.controls.reading.rods).toEqual([1, 0.5, 1, 1, 1]);
  expect(reactor.controls.reading.dropped).toBe(false);
});

test('a task counts only seconds without a break, then the next one is on', () => {
  const controls = createControls(),
    run = (power: number, seconds: number) => {
      for (let n = 0; n < 10 * seconds; n++) {
        controls.count(0.1 * power * fullPower, 0.1);
      }
      return controls.reading;
    };
  expect(run(1, heldFor - 1).task).toBe(0);
  expect(run(0.8, 3).held).toBe(0);
  expect(run(1, heldFor + 3).task).toBe(1);
  expect(run(0.5, heldFor + 5).task).toBe(2);
});

test('the grid of the scene has a node for every cell of the core', () => {
  const { grid, frame } = nuclearSceneParts('reactor-rods').grid,
    { nx, ny } = gridLattice(grid, frame);
  expect([nx, ny]).toEqual([reactorGrid.nx, reactorGrid.ny]);
});

test('the city has light from a tenth of full power on, and is dark soon after the rods dropped', () => {
  expect(cityLights({ power: 0.03, dropped: false })).toBe(0);
  expect(cityLights({ power: 0.5, dropped: false })).toBeCloseTo(0.47, 2);
  expect(cityLights({ power: 1, dropped: false })).toBe(1);
  // The limit of 120 % switches nothing off at once: the lights go as the power falls.
  expect(cityLights({ power: 1.2, dropped: true })).toBeCloseTo(1);
  expect(cityLights({ power: 0.3, dropped: true })).toBe(0);
});
