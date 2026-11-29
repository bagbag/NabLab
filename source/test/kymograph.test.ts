import { expect, test } from 'vite-plus/test';

import {
  appendKymographRow,
  interpolateKymographValue,
  angularPlotCrossesSeam,
  kymographRowLimit,
  kymographTimeBracket,
  type KymographRow,
} from '../app/kymograph';

const row = (time: number): KymographRow => ({
  time,
  generation: { session: 1, document: 1, update: time },
  values: [time, null],
});

test('kymograph appends each distinct time and retains only the newest rows', () => {
  const first = row(0),
    sameTime = row(0),
    next = row(1);
  expect(appendKymographRow([first], sameTime)).toEqual([first]);
  expect(appendKymographRow([first], next)).toEqual([first, next]);

  const rows = Array.from({ length: kymographRowLimit + 2 }, (_, time) => row(time)).reduce(
    appendKymographRow,
    [] as readonly KymographRow[],
  );
  expect(rows).toHaveLength(kymographRowLimit);
  expect(rows[0]?.time).toBe(2);
  expect(rows.at(-1)?.time).toBe(kymographRowLimit + 1);
});

test('kymograph positions rows by scene time and resets when time rewinds', () => {
  const rows = [
    { ...row(0), values: [0] },
    { ...row(1), values: [10] },
    { ...row(3), values: [30] },
  ];
  const bracket = kymographTimeBracket(rows, 2);
  expect(bracket).toEqual({ before: 1, after: 2, fraction: 0.5 });
  expect(
    interpolateKymographValue(
      rows[bracket.before]!.values[0],
      rows[bracket.after]!.values[0],
      bracket.fraction,
    ),
  ).toBe(20);
  expect(appendKymographRow(rows, row(0))).toEqual([row(0)]);
});

test('angular interpolation follows the short arc, gaps half-turn ambiguity and keeps exact row values', () => {
  const pi = Math.fround(Math.PI),
    nearPi = Math.PI - 1e-4,
    nearMinusPi = -Math.PI + 1e-4;
  expect(Math.abs(interpolateKymographValue(nearPi, nearMinusPi, 0.5, true)!)).toBeCloseTo(Math.PI, 3);
  expect(Math.abs(interpolateKymographValue(nearMinusPi, nearPi, 0.5, true)!)).toBeCloseTo(Math.PI, 3);
  expect(interpolateKymographValue(0, pi, 0.5, true)).toBeNull();
  expect(interpolateKymographValue(null, pi, 0, true)).toBeNull();
  expect(interpolateKymographValue(null, pi, 1, true)).toBe(pi);
  expect(angularPlotCrossesSeam(0, pi)).toBe(true);
  expect(angularPlotCrossesSeam(0, Math.PI - 1e-5)).toBe(false);
  expect(angularPlotCrossesSeam(0, Math.PI + 1e-5)).toBe(true);
  expect(interpolateKymographValue(0, 2, 0.5)).toBe(1);
});
