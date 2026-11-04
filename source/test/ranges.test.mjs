import assert from 'node:assert/strict';

import { test } from 'vite-plus/test';

import { sourceFormulas, createSources, sampleLivingField } from '../field.ts';
import { analyzeThresholdField, thresholdStep } from '../ranges.ts';

const near = (a, b) => assert.ok(Math.abs(a - b) <= 1e-12, `${a} ≈ ${b}`);
const source = (overrides = {}) => ({ ...createSources()[0], ...overrides });

test('threshold analysis: Otsu binary plateau chooses an interior midpoint boundary', () => {
  for (const field of [
    [[0, 1]],
    [[0, 0, 0, 1]],
    [
      [0, 1],
      [0, 1],
    ],
  ]) {
    const a = analyzeThresholdField(field);
    assert.deepEqual(a, { min: 0, max: 1, level: 0.5, flat: false });
    const values = field.flat();
    assert.ok(values.some((v) => v < a.level) && values.some((v) => v >= a.level));
  }
  const signed = analyzeThresholdField([
    [-5, -1],
    [-5, -1],
  ]);
  near(signed.level, -3);
  assert.equal(signed.flat, false);
  near(analyzeThresholdField([[-3, 2]]).level, -0.5);
  const separated = analyzeThresholdField([[0, 0.1, 0.9, 1]]);
  assert.ok(separated.level > 0.1 && separated.level < 0.9);
});

test('threshold analysis: separated and coincident native droplets get useful occupancy and scale-aware levels', () => {
  const separated = createSources(),
    aligned = separated.map((s) => ({ ...s, x: 0.5, y: 0.5 }));
  const a = sampleLivingField(separated, 128, 'sum'),
    b = sampleLivingField(aligned, 128, 'sum');
  const x = analyzeThresholdField(a),
    y = analyzeThresholdField(b);
  for (const [field, result] of [
    [a, x],
    [b, y],
  ]) {
    const total = field.length * field[0].length,
      high = field.reduce((sum, row) => sum + row.filter((v) => v >= result.level).length, 0);
    assert.ok(high > 0 && high < total);
    assert.ok(result.level > result.min && result.level < result.max);
  }
  assert.ok(y.level > x.level * 1.5);
  const scaled = analyzeThresholdField(a.map((row) => row.map((v) => v * 4)));
  near(scaled.level, x.level * 4);
});

test('threshold analysis: ring, noise and non-bimodal ramps remain deterministic and finite', () => {
  for (const id of ['ring', 'noise', 'fractal']) {
    const preset = sourceFormulas.find((p) => p.id === id),
      field = sampleLivingField([source({ shape: id, evaluate: preset.evaluate })], 65, 'sum', 1.7);
    const a = analyzeThresholdField(field);
    assert.deepEqual(analyzeThresholdField(field), a);
    assert.ok(Number.isFinite(a.level) && a.level > a.min && a.level <= a.max);
  }
  const ramp = analyzeThresholdField([Array.from({ length: 256 }, (_, i) => i / 255)]);
  assert.ok(ramp.level > 0.4 && ramp.level < 0.6);
});

test('threshold analysis: flat fields, numeric extremes and invalid inputs', () => {
  for (const value of [0, -2, 3, Number.MIN_VALUE, Number.MAX_VALUE]) {
    assert.deepEqual(analyzeThresholdField([[value, value]]), {
      min: value,
      max: value,
      level: value,
      flat: true,
    });
  }
  for (const [min, max] of [
    [-Number.MAX_VALUE, Number.MAX_VALUE],
    [0, Number.MIN_VALUE],
    [1e-300, 2e-300],
    [1e308, 1.000000000000001e308],
  ]) {
    const a = analyzeThresholdField([[min, max]]);
    assert.ok(Number.isFinite(a.level));
    assert.ok(a.level > min && a.level <= max);
    assert.equal(a.flat, false);
  }
  for (const field of [[], [[]], [[1], [1, 2]], [[0, NaN]], [[Infinity, 0]], [[0, '1']], Array(2)]) {
    assert.throws(() => analyzeThresholdField(field), /field|finite|rectangular/i);
  }
  for (const budget of [0, -1, 1.5, NaN, Infinity, '4']) {
    assert.throws(() => analyzeThresholdField([[0, 1]], budget), /sample|budget/i);
  }
  const frozen = Object.freeze([Object.freeze([0, 1]), Object.freeze([0.2, 0.8])]);
  analyzeThresholdField(frozen);
});

test('threshold analysis: 512 grid reads are bounded by the stratified budget plus row shape checks', () => {
  let reads = 0;
  const field = Array.from(
    { length: 512 },
    (_, y) =>
      new Proxy(
        Array.from({ length: 512 }, (_, x) => x + y),
        {
          get(target, key, receiver) {
            if (typeof key === 'string' && /^\d+$/.test(key)) {
              reads++;
            }
            return Reflect.get(target, key, receiver);
          },
        },
      ),
  );
  analyzeThresholdField(field);
  assert.ok(reads <= 4096, `${reads} reads`);
  assert.ok(reads > 0);
  reads = 0;
  analyzeThresholdField(field, 17);
  assert.ok(reads <= 17);
  reads = 0;
  analyzeThresholdField(field, 99999);
  assert.ok(reads <= 4096);
  field[511] = [1];
  assert.throws(() => analyzeThresholdField(field), /rectangular/i);
});

test('threshold step: finite positive nice steps refine tiny spans down to representable subnormals', () => {
  for (const span of [0.5, 1, 100, Number.MAX_VALUE]) {
    assert.equal(thresholdStep(span), 0.01);
  }
  for (const [span, expected] of [
    [0.1, 0.001],
    [0.01, 0.0001],
    [0.001, 0.00001],
    [1e-14, 1e-16],
    [1e-300, 1e-302],
  ]) {
    assert.equal(thresholdStep(span), expected);
  }
  for (const span of [1e-320, Number.MIN_VALUE, Number.MIN_VALUE * 2]) {
    const step = thresholdStep(span);
    assert.ok(Number.isFinite(step) && step > 0 && step <= span);
  }
  for (const span of [0, -1, NaN, Infinity, -Infinity, '1', null]) {
    assert.throws(() => thresholdStep(span), /span|finite|positive/i);
  }
});
