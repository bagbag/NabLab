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

test('world-unit readouts use three decimals; other units keep two', () => {
  for (const [value, text] of [
    [0, '0.000'],
    [-0.0004, '0.000'],
    [0.0005, '0.001'],
    [-0.0005, '-0.001'],
    [0.0213, '0.021'],
    [-1.2345, '-1.234'],
  ]) {
    assert.equal(formatSampleValue(value, 'world'), text);
  }
  assert.equal(formatSampleValue(0.0213, 'dimensionless'), '0.02');
  assert.equal(formatSampleValue(0.004, 'radian'), '0.00');
});

test('Point readouts can retain a tiny nonzero magnitude and sign', () => {
  for (const [value, unit, text] of [
    [6.819015106884763e-5, 'dimensionless', '6.82e-5'],
    [-1.326593519479502e-5, 'dimensionless', '-1.33e-5'],
    [-0.0004, 'world', '-4.00e-4'],
    [0.004, 'radian', '4.00e-3'],
    [0, 'dimensionless', '0.00'],
    [-0, 'world', '0.000'],
    [-0.005, 'dimensionless', '-0.01'],
    [1.234, 'dimensionless', '1.23'],
    [0.0213, 'world', '0.021'],
  ]) {
    assert.equal(formatSampleValue(value, unit, 'preserve-nonzero'), text);
  }
});
