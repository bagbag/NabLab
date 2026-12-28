import { expect, test } from 'vite-plus/test';

import { falling, hangerPlaces, hangingLoad, hangingWeights } from '../model/plastic-load';

const { bench, each, hanger } = hangingWeights,
  frame = 1 / 60;

test('a new weight is taken up gently, swings a little and then pulls with what it weighs', () => {
  const load = hangingLoad(),
    weighs = 3 * each * 9.81;
  let most = 0,
    widest = 0;
  for (let t = 0; t < 12; t += frame) {
    load.advance(frame, 3);
    most = Math.max(most, Math.hypot(...load.pull()));
    widest = t > 1 ? Math.max(widest, Math.abs(load.turn)) : 0;
  }
  // So 100 g never tears what bears 110.
  expect(most / weighs).toBeLessThan(1.02);
  expect(widest).toBeGreaterThan(0.01);
  const [right, up] = load.pull();
  expect(-up / weighs).toBeCloseTo(1, 2);
  expect(Math.abs(right) / weighs).toBeLessThan(0.02);
  for (let t = 0; t < 3; t += frame) {
    load.advance(frame, 0);
  }
  expect(Math.hypot(...load.pull())).toBe(0);
});

test('what falls takes as long as it should, and comes to lie on the bench', () => {
  const places = hangerPlaces({ x: 512, y: 196 }, 0.05, 3),
    low = Math.min(...places.map(({ y }) => y)),
    thing = falling(places);
  let first = 0,
    hard = 0;
  for (let t = 0; t < 4; t += frame) {
    const blow = thing.advance(frame);
    if (blow && !first) {
      first = t + frame;
      hard = blow;
    }
  }
  const metres = ((low - bench) * 0.24) / 1024;
  expect(Math.abs(first - Math.sqrt((2 * metres) / 9.81))).toBeLessThan(frame);
  expect(hard).toBeCloseTo(Math.sqrt(2 * 9.81 * metres), 1);
  const { x, y, turn, from } = thing.now,
    lowest = Math.min(
      ...places.map((p) => y + Math.sin(turn) * (p.x - from.x) + Math.cos(turn) * (p.y - from.y)),
    );
  expect(lowest).toBeCloseTo(bench, 0);
  // It hung askew and stands straight.
  expect(turn).toBeCloseTo(-0.05, 3);
  expect(Math.abs(x - from.x)).toBeLessThan(hanger.disc);
  const before = thing.now;
  thing.advance(1);
  expect(thing.now).toEqual(before);
});
