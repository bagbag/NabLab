import assert from 'node:assert/strict';

import { test } from 'vite-plus/test';

import { formatSampleValue } from '../visuals.ts';

test('sample readouts use two decimals and normalize signed display zero without changing values', () => {
  for (const [value, text] of [
    [0, '0.00'],
    [-0, '0.00'],
    [-0.000001, '0.00'],
    [0.0049, '0.00'],
    [-0.0049, '0.00'],
    [0.005, '0.01'],
    [-0.005, '-0.01'],
    [1.234, '1.23'],
    [-1.234, '-1.23'],
  ]) {
    assert.equal(formatSampleValue(value), text);
  }
});
