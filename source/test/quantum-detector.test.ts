import { expect, test } from 'vite-plus/test';

import {
  columnTotal,
  createScreenWatch,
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
