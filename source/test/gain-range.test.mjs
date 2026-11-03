import { expect, test } from 'vite-plus/test';

import { gainRange } from '../app/gain-property.ts';
import { formatSampleValue } from '../visuals.ts';

const typical = { min: -3, max: 3 };

test('ordinary idle gains use the original window without quantizing the authored value', () => {
  for (const value of [-3, -0.001, 0, 1.1234567890123457, 3]) {
    expect(gainRange(value, typical)).toBe(typical);
  }
  expect(formatSampleValue(-0.001)).toBe('0.00');
  expect(formatSampleValue(0.001)).toBe('0.00');
  expect(formatSampleValue(1.1234567890123457)).toBe('1.12');
});

test.each([-100000, 100000])('imported %s fits with headroom instead of clipping the thumb', (value) => {
  const range = gainRange(value, typical);
  expect(range.min).toBeLessThan(value);
  expect(range.max).toBeGreaterThan(value);
  expect(range.min).toBeLessThanOrEqual(-3);
  expect(range.max).toBeGreaterThanOrEqual(3);
  expect(value < 0 ? value - range.min : range.max - value).toBeCloseTo(10000.3, 8);
  expect(typical).toEqual({ min: -3, max: 3 });
});

test.each([-100000, 100000])(
  'focused drag/keyboard movement from %s holds bounds through zero and back',
  (value) => {
    const held = gainRange(value, typical);
    for (const next of [value * 0.9, value * 0.5, 1, 0, value * 0.75, value, held.min, held.max]) {
      expect(gainRange(next, typical, held)).toBe(held);
    }
  },
);

test('an outside external value remains representable during an active edit', () => {
  let held = gainRange(1, typical);
  for (const value of [3.1, 3.72, 4.464, -100000, 100000]) {
    const before = held;
    held = gainRange(value, typical, held);
    expect(held.min).toBeLessThanOrEqual(value);
    expect(held.max).toBeGreaterThanOrEqual(value);
    expect(held.min).toBeLessThanOrEqual(before.min);
    expect(held.max).toBeGreaterThanOrEqual(before.max);
  }
  expect(gainRange(1, typical, held)).toBe(held);
});

test('release/idle Undo/new scene refit instead of retaining a huge prior editing window', () => {
  const held = gainRange(100000, typical);
  expect(gainRange(1, typical, held)).toBe(held);
  expect(gainRange(1, typical)).toBe(typical);
  const after = gainRange(4, typical);
  expect(after.min).toBe(-3);
  expect(after.max).toBeCloseTo(4.7);
  expect(gainRange(-100000, typical).max).toBe(3);
});
