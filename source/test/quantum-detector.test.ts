import { expect, test } from 'vite-plus/test';

import { crowdEvent, particleEvent } from '../model/grid-field';
import {
  columnTotal,
  createElectronScreen,
  createScreenWatch,
  createStripes,
  crowdSize,
  detectorWindow,
  sampleColumn,
  seededStream,
} from '../runtime/grid-solvers/quantum-detector';

/** Two Gaussian peaks of unequal weight over 64 rows, with a negative floor of 0.02 (the conserved density dips below zero) the sampler must ignore. */
const twoPeaks = () =>
  Float32Array.from(
    { length: 64 },
    (_, k) => 2 * Math.exp(-((k - 16) ** 2) / 8) + Math.exp(-((k - 44) ** 2) / 8) - 0.02,
  );

test('inverse cumulative sampling reproduces a two-peak column: chi-square over 10 000 draws stays under the 1% bound', () => {
  const column = twoPeaks(),
    total = columnTotal(column),
    next = seededStream(5),
    seen = new Float64Array(column.length);
  for (let k = 0; k < 10000; k++) {
    seen[sampleColumn(column, next())]++;
  }
  let chi = 0,
    bins = 0;
  column.forEach((value, k) => {
    const expected = (10000 * Math.max(value, 0)) / total;
    if (expected >= 5) {
      chi += (seen[k] - expected) ** 2 / expected;
      bins++;
    }
  });
  // Pearson's chi-square with bins - 1 degrees of freedom; 99th percentile of this size is below 60 (about 36 bins).
  expect(bins).toBeGreaterThan(15);
  expect(chi).toBeLessThan(bins + 5 * Math.sqrt(2 * bins));
  // Negative rows are never drawn, and the extremes of u land inside the column.
  expect(seen.every((count, k) => column[k] > 0 || count === 0)).toBe(true);
  expect(sampleColumn(column, 0)).toBeGreaterThanOrEqual(0);
  expect(column[sampleColumn(column, 0.999999)]).toBeGreaterThan(0);
});

const column = (total: number) => Float32Array.from({ length: 8 }, (_, k) => (k === 3 ? total : 0));
const draw = () => {
  const next = seededStream(1);
  return Array.from({ length: 5 }, () => sampleColumn(twoPeaks(), next()));
};

test('the watch calls a packet arrived once the total grows under 1% over a window, then makes no second hit', () => {
  const watch = createScreenWatch(3);
  expect(watch.due(0)).toBe(false);
  watch.arm();
  // Reads at once, then every window; the packet has not reached the screen.
  expect(watch.due(0)).toBe(true);
  expect(watch.observe(column(0), 0)).toBeUndefined();
  expect(watch.due(detectorWindow / 2)).toBe(false);
  expect(watch.due(detectorWindow)).toBe(true);
  // Arriving (growing), then a window under 1%.
  expect(watch.observe(column(1), detectorWindow)).toBeUndefined();
  expect(watch.observe(column(5), 2 * detectorWindow)).toBeUndefined();
  expect(watch.observe(column(5.02), 3 * detectorWindow)).toBe(3);
  // One hit per launch; a new launch starts the watch again.
  expect(watch.due(10)).toBe(false);
  expect(watch.observe(column(5.02), 10)).toBeUndefined();
  watch.arm();
  expect(watch.observe(column(5.02), 11)).toBeUndefined();
});

test('the same seed draws the same rows, so Restart replays the same hits', () => {
  expect(draw()).toEqual(draw());
});

/** A screen whose wave arrives over the next few readings. */
const arrive = (screen: ReturnType<typeof createElectronScreen>, time: number) => {
  for (const [k, share] of [0, 0.5, 1, 1].entries()) {
    screen.observe(
      twoPeaks().map((value) => share * value),
      time + k * detectorWindow,
    );
  }
};

test('particles fly one at a time, each leaves one dot, and nothing flies unasked', () => {
  const screen = createElectronScreen(1);
  // The first packet stands ready: the first press only lets the grid begin.
  screen.press(particleEvent, false);
  expect(screen.take(0, false, 64)).toEqual({ launch: false, rows: [] });
  // Asked for while the first is on its way, the second waits.
  screen.press(particleEvent, true);
  expect(screen.take(1, false, 64).launch).toBe(false);
  arrive(screen, 1);
  expect(screen.picture.hits).toHaveLength(1);
  const second = screen.take(4, false, 64);
  expect(second.launch).toBe(true);
  expect(second.rows).toHaveLength(1);
  arrive(screen, 4);
  expect(screen.picture.hits).toHaveLength(2);
  expect(screen.take(7, false, 64).launch).toBe(false);
  // Keep firing sets the next one off, also when it is switched on after the last has landed.
  expect(screen.take(7, true, 64).launch).toBe(true);
});

test('a hundred more come from the wave that arrived, by its chances, and are dotted without disturbing the next', () => {
  const screen = createElectronScreen(1);
  screen.press(crowdEvent, false);
  expect(screen.picture.hits).toHaveLength(0);
  arrive(screen, 0);
  expect(screen.picture.hits).toHaveLength(1 + crowdSize);
  for (let k = 0; k < 40; k++) {
    screen.press(crowdEvent, true);
  }
  const { hits } = screen.picture;
  expect(hits).toHaveLength(1 + 41 * crowdSize);
  // Two peaks over 64 rows, the upper one twice as strong, nothing between them.
  const near = (row: number) => hits.filter((hit) => Math.abs(64 * hit - 0.5 - row) < 8).length;
  expect(near(16) / near(44)).toBeGreaterThan(1.8);
  expect(near(16) / near(44)).toBeLessThan(2.2);
  expect(near(30)).toBeLessThan(0.01 * hits.length);
  // At most as many at once as there is room for; none while a packet comes near.
  expect(screen.take(3, false, 64).rows).toHaveLength(64);
  expect(screen.take(3, true, 64)).toMatchObject({ launch: true });
  expect(screen.take(3 + 2 * detectorWindow, true, 64).rows).toHaveLength(0);
  // Another experiment: a wave of its own comes first.
  arrive(screen, 5);
  screen.changed();
  const before = screen.picture.hits.length;
  screen.press(crowdEvent, true);
  expect(screen.picture.hits).toHaveLength(before);
  expect(screen.take(8, false, 64).launch).toBe(true);
});

test('stripes with the hidden magnet stand beside those measured without it, until anything else changes', () => {
  const stripes = createStripes(),
    [off, on] = [twoPeaks(), column(1)],
    arrived = (now: Float32Array, settled = true) => ({ hits: [], arrived: now, settled });
  expect(stripes('a', 0, arrived(off, false))).toEqual({ now: off });
  expect(stripes('a', 0.5, arrived(on))).toEqual({ now: on });
  stripes('a', 0, arrived(off));
  expect(stripes('a', 0, arrived(off)).without).toBeUndefined();
  expect(stripes('a', 0.5, { hits: [], settled: false })).toEqual({ now: undefined, without: off });
  expect(stripes('a', 0.5, arrived(on)).without).toBe(off);
  expect(stripes('b', 0.5, arrived(on)).without).toBeUndefined();
});
