import assert from 'node:assert/strict';

import { test } from 'vite-plus/test';

import { updateAutoThreshold, defaultAutoThresholdConfig } from '../auto-threshold.ts';
import { analyzeThresholdField, thresholdStep } from '../ranges.ts';

const field = (peak) => [
  [0, 0, 0, peak / 4],
  [0, peak / 2, peak, 0],
];
const near = (actual, expected, tolerance = 1e-12) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} ≈ ${expected}`);
const config = (averagingSeconds = 1) => ({ averagingSeconds });

test('default configuration is immutable one second; each field observation is analyzed; startup is immediate and observed', () => {
  assert.deepEqual(defaultAutoThresholdConfig, config());
  assert.ok(Object.isFrozen(defaultAutoThresholdConfig));
  const values = field(1),
    state = updateAutoThreshold(null, values, 0);
  assert.equal(state.level, analyzeThresholdField(values).level);
  near(state.bounds.min, -0.1);
  near(state.bounds.max, 1.1);
  assert.equal(state.step, thresholdStep(state.bounds.max - state.bounds.min));
});

test('flat fields retain finite usable controls without widening a narrow previous field', () => {
  for (const value of [0, 2, -2, 1e-8]) {
    const state = updateAutoThreshold(null, [[value, value]], 0);
    assert.equal(state.level, value);
    assert.ok(state.bounds.min < value && state.bounds.max > value);
  }
  let state = updateAutoThreshold(null, [[100, 101]], 0);
  const bounds = { ...state.bounds };
  for (let time = 100; time <= 30000; time += 100) {
    state = updateAutoThreshold(state, [[100.5, 100.5]], time);
  }
  assert.deepEqual(state.bounds, bounds);
});

test('relative uses the observed fraction and zero stays exact throughout signed motion', () => {
  assert.equal(updateAutoThreshold(null, [[-2, 6]], 0, 'relative', 0.25).level, 0);
  let state = updateAutoThreshold(null, [[-1, 3]], 0, 'zero');
  for (let time = 100; time <= 2000; time += 100) {
    state = updateAutoThreshold(state, [[-time / 100, time / 50]], time, 'zero');
    assert.equal(state.level, 0);
    assert.ok(state.bounds.min < 0 && state.bounds.max > 0);
  }
  const positive = updateAutoThreshold(null, [[1, 2]], 0, 'relative');
  state = updateAutoThreshold(positive, [[1, 2]], 1, 'zero');
  assert.equal(state.level, 0);
  assert.ok(state.bounds.min <= 0);
});

test('tiny custom ranges keep fine steps and proportional smoothing', () => {
  const start = updateAutoThreshold(null, [[0, 1e-8]], 0, 'relative', 0.3);
  near(start.level, 3e-9, 1e-23);
  near(start.bounds.max, 1.1e-8, 1e-23);
  assert.ok(start.step > 0 && start.step < 1e-9);
  const next = updateAutoThreshold(start, [[0, 2e-8]], 1000, 'relative', 0.3);
  near(next.level, 3e-9 + 3e-9 * (1 - Math.exp(-1)), 1e-23);
});

test('every frame is analyzed at any frame rate with at most 4096 samples', () => {
  for (const fps of [30, 60, 144]) {
    let reads = 0;
    const values = Array.from({ length: 100 }, () => Array.from({ length: 100 }, (_, i) => i / 99));
    for (const row of values) {
      for (let i = 0; i < row.length; i++) {
        const value = row[i];
        Object.defineProperty(row, i, {
          get() {
            reads++;
            return value;
          },
        });
      }
    }
    let state = updateAutoThreshold(null, values, 0);
    for (let tick = 1; tick <= fps; tick++) {
      state = updateAutoThreshold(state, values, (tick * 1000) / fps);
    }
    assert.equal(reads, (fps + 1) * 4096);
    near(state.analyzedAt, 1000);
  }
  const state = updateAutoThreshold(null, field(1), 0);
  assert.throws(() => updateAutoThreshold(state, [[NaN]], 1), /finite/);
});

test('level and both bounds use the same continuous exponential averaging', () => {
  const start = updateAutoThreshold(null, field(1), 0, 'relative');
  const before = structuredClone(start),
    alpha = 1 - Math.exp(-100 / 1000);
  const next = updateAutoThreshold(start, field(3), 100, 'relative');
  assert.deepEqual(start, before);
  near(next.level, 0.5 + alpha);
  near(next.bounds.min, -0.1 - 0.2 * alpha);
  near(next.bounds.max, 1.1 + 2.2 * alpha);
  assert.equal(next.target, 1.5);
});

test('one-second averaging has the same response at 30, 60 and 144 field frames per second', () => {
  for (const fps of [30, 60, 144]) {
    let state = updateAutoThreshold(null, field(1), 0, 'relative');
    for (let frame = 1; frame <= fps; frame++) {
      state = updateAutoThreshold(state, field(3), (frame * 1000) / fps, 'relative');
    }
    near(state.level, 1.5 - Math.exp(-1));
    near(state.bounds.max, 3.3 - 2.2 * Math.exp(-1));
  }
});

test('contraction begins immediately and approaches the target without a hold or snap', () => {
  let state = updateAutoThreshold(null, field(3), 0, 'relative');
  let upper = state.bounds.max;
  for (let time = 20; time <= 2000; time += 20) {
    state = updateAutoThreshold(state, field(1), time, 'relative');
    assert.ok(state.bounds.max < upper && state.bounds.max > 1.1);
    upper = state.bounds.max;
    assert.ok(state.level >= state.bounds.min && state.level <= state.bounds.max);
  }
});

test('changing averaging composes with existing state instead of reinitializing', () => {
  let state = updateAutoThreshold(null, field(1), 0, 'relative', 0.5, config(0.45));
  state = updateAutoThreshold(state, field(3), 200, 'relative', 0.5, config(0.45));
  const changed = updateAutoThreshold(state, field(9), 200, 'relative', 0.5, config(3));
  assert.equal(changed.level, state.level);
  assert.deepEqual(changed.bounds, state.bounds);
  const next = updateAutoThreshold(changed, field(9), 220, 'relative', 0.5, config(3));
  near(next.level, state.level + (4.5 - state.level) * (1 - Math.exp(-20 / 3000)));
  assert.ok(next.level < 4.5);
});

test('zero averaging tracks every new field immediately, including equal clock timestamps', () => {
  const cfg = config(0),
    start = updateAutoThreshold(null, field(1), 0, 'relative', 0.5, cfg);
  const next = updateAutoThreshold(start, field(9), 1, 'relative', 0.5, cfg);
  assert.equal(next.level, 4.5);
  const sameTime = updateAutoThreshold(next, field(3), 1, 'relative', 0.5, cfg);
  assert.equal(sameTime.level, 1.5);
  near(sameTime.bounds.max, 3.3);
});

test('small animated changes always retarget full-precision observations and average continuously', () => {
  for (const scale of [1, 1e-8]) {
    for (const rule of ['otsu', 'relative', 'zero']) {
      let state = updateAutoThreshold(null, field(scale), 0, rule);
      for (let time = 20; time <= 200; time += 20) {
        const previous = state,
          before = structuredClone(previous);
        const values = field(scale * (1 + time * 1e-7));
        const observed = analyzeThresholdField(values),
          padding = (observed.max - observed.min) * 0.1;
        state = updateAutoThreshold(previous, values, time, rule);
        const target =
          rule === 'zero'
            ? 0
            : rule === 'relative'
              ? observed.min * 0.5 + observed.max * 0.5
              : observed.level;
        const alpha = -Math.expm1(-20 / 1000);
        assert.equal(state.target, target);
        assert.equal(state.targetBounds.min, observed.min - padding);
        assert.equal(state.targetBounds.max, observed.max + padding);
        assert.ok(state.bounds.max > previous.bounds.max);
        assert.equal(state.level, rule === 'zero' ? 0 : previous.level + (target - previous.level) * alpha);
        if (rule !== 'zero') {
          assert.ok(state.level > previous.level);
        }
        assert.deepEqual(previous, before);
      }
    }
  }
});

test('constant tiny observations remain stable without internal rounding', () => {
  let state = updateAutoThreshold(null, field(1e-8), 0, 'relative');
  const initial = structuredClone(state);
  for (let time = 20; time <= 5000; time += 20) {
    state = updateAutoThreshold(state, field(1e-8), time, 'relative');
    assert.equal(state.level, initial.level);
    assert.deepEqual(state.bounds, initial.bounds);
  }
});

test('sub-centimal threshold and bounds retain double precision when averaging is disabled', () => {
  const values = [[0.1234567890123, 0.9876543210987]],
    fraction = 0.3141592653589;
  const cfg = config(0);
  const start = updateAutoThreshold(null, values, 0, 'relative', fraction, cfg);
  const nextValues = [[values[0][0] + 1e-9, values[0][1] + 2e-9]];
  const next = updateAutoThreshold(start, nextValues, 20, 'relative', fraction, cfg);
  const [min, max] = nextValues[0],
    padding = (max - min) * 0.1;
  assert.equal(next.level, min * (1 - fraction) + max * fraction);
  assert.equal(next.bounds.min, min - padding);
  assert.equal(next.bounds.max, max + padding);
  assert.notEqual(next.level, start.level);
});

test('a large scale collapse keeps the effective level inside the continuously averaged bounds', () => {
  for (const sign of [-1, 1]) {
    let state = updateAutoThreshold(null, [[0, sign * 1e6]], 0, 'relative');
    for (let time = 100; time <= 15000; time += 100) {
      state = updateAutoThreshold(state, [[0, sign * 1e-8]], time, 'relative');
      assert.ok(state.level >= state.bounds.min && state.level <= state.bounds.max);
    }
  }
});

test('scene reset is immediate; bad input/configuration cannot corrupt prior state', () => {
  const state = updateAutoThreshold(null, field(1), 100);
  assert.equal(updateAutoThreshold(null, field(4), 0, 'relative').level, 2);
  const before = structuredClone(state);
  for (const time of [0, -1, NaN, Infinity]) {
    assert.throws(() => updateAutoThreshold(state, field(1), time), /time/);
  }
  for (const fraction of [-0.1, 1.1, NaN]) {
    assert.throws(() => updateAutoThreshold(state, field(1), 200, 'relative', fraction), /fraction/);
  }
  for (const cfg of [null, config(NaN), config(Infinity), config(-0.1), config(3.1)]) {
    assert.throws(() => updateAutoThreshold(state, field(1), 200, 'relative', 0.5, cfg), /averaging/);
  }
  assert.throws(() => updateAutoThreshold(state, field(1), 200, 'other'), /rule/);
  assert.throws(() => updateAutoThreshold(state, [[NaN]], 200), /finite/);
  assert.throws(() => updateAutoThreshold(state, [[0], [0, 1]], 200), /rectangular/);
  assert.deepEqual(state, before);
});

test('fully converged averaging assigns tiny targets exactly after a large scale change', () => {
  for (const [averagingSeconds, elapsed] of [
    [0, 20],
    [1, 100000],
  ]) {
    const cfg = config(averagingSeconds),
      initial = updateAutoThreshold(null, [[0, 1e6]], 0, 'relative', 0.5, cfg);
    for (const max of [1e-8, 1e-12]) {
      const target = updateAutoThreshold(null, [[0, max]], elapsed, 'relative', 0.5, cfg);
      const actual = updateAutoThreshold(initial, [[0, max]], elapsed, 'relative', 0.5, cfg);
      assert.equal(actual.level, target.level);
      assert.deepEqual(actual.bounds, target.bounds);
    }
  }
});
