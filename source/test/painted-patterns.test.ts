import { expect, test } from 'vite-plus/test';

import { createPaintedPattern, paintedPatterns, resamplePaintedProducer } from '../model/painted-patterns.ts';

test('pattern descriptors and samples preserve the four existing reset patterns', () => {
  expect(paintedPatterns).toEqual([
    { id: 'islands', label: 'Islands' },
    { id: 'saddle', label: 'Saddle' },
    { id: 'gradient', label: 'Gradient' },
    { id: 'empty', label: 'Empty' },
  ]);
  expect(createPaintedPattern('empty', 3).values).toEqual(Array(9).fill(0));
  expect(createPaintedPattern('gradient', 3).values).toEqual([0, 0.5, 1, 0, 0.5, 1, 0, 0.5, 1]);

  const saddle = createPaintedPattern('saddle', 3);
  expect(saddle.values[4]).toBe(0.5 + ((7 - 7.5) * (7 - 7.5) * 0.8) / 9);
  expect(saddle.values[2]).toBe(0);

  const islands = createPaintedPattern('islands', 2),
    expectedCorner = Math.exp(-((5 ** 2 + 6 ** 2) / 18)) + Math.exp(-((10 ** 2 + 8 ** 2) / 14)) * 0.9;
  expect(islands.values[0]).toBe(expectedCorner);
});

test('bilinear resampling preserves endpoints, interpolates interiors and retains full precision', () => {
  const values = [0.123456789012345, 2.23456789012345, 4.3456789012345, 6.456789012345],
    producer = { kind: 'painted', samples: 2, values } as const,
    resampled = resamplePaintedProducer(producer, 3),
    center = (values[0] * 0.5 + values[1] * 0.5) * 0.5 + (values[2] * 0.5 + values[3] * 0.5) * 0.5;
  expect(resampled.values).toEqual([
    values[0],
    (values[0] + values[1]) / 2,
    values[1],
    (values[0] + values[2]) / 2,
    center,
    (values[1] + values[3]) / 2,
    values[2],
    (values[2] + values[3]) / 2,
    values[3],
  ]);
  expect(resampled.values).not.toBe(values);
  expect(values).toEqual([0.123456789012345, 2.23456789012345, 4.3456789012345, 6.456789012345]);
  expect(resamplePaintedProducer(producer, 2)).toBe(producer);
});

test('invalid pattern ids, sample counts and producer grids fail without mutating inputs', () => {
  expect(() => createPaintedPattern('unknown', 2)).toThrow(/pattern/i);
  for (const samples of [1, 1026, 2.5, NaN]) {
    expect(() => createPaintedPattern('empty', samples)).toThrow(/sample|count/i);
  }
  const values = [1, 2, 3, 4],
    invalid = { kind: 'painted', samples: 3, values } as const;
  expect(() => resamplePaintedProducer(invalid, 2)).toThrow(/painted sample layout/i);
  expect(values).toEqual([1, 2, 3, 4]);
  expect(() => resamplePaintedProducer({ kind: 'painted', samples: 2, values }, 1026)).toThrow(
    /sample|count/i,
  );
});

test('size 1024 is reachable: the grid holds 1025 samples per side (fx-5zkl)', () => {
  expect(createPaintedPattern('empty', 1025).values).toHaveLength(1025 ** 2);
});
