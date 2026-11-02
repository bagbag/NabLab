import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const code = ['ranges.ts', 'auto-threshold.ts'].map(file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')).join('\n');
const { updateAutoThreshold, analyzeThresholdField, thresholdStep } = await import('data:text/javascript;base64,' + Buffer.from(stripTypeScriptTypes(code) + '\nexport {updateAutoThreshold,analyzeThresholdField,thresholdStep};').toString('base64'));
const field = peak => [[0, 0, 0, peak / 4], [0, peak / 2, peak, 0]];
const near = (actual, expected, tolerance = 1e-12) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} ≈ ${expected}`);

test('startup uses observed Otsu and useful bounds rather than the possible three-source maximum', () => {
  const values = field(1), state = updateAutoThreshold(null, values, 0);
  assert.equal(state.level, analyzeThresholdField(values).level);
  near(state.bounds.min, -.1);
  near(state.bounds.max, 1.1);
  assert.equal(state.step, thresholdStep(state.bounds.max - state.bounds.min));
  assert.ok(state.level > 0 && state.level < 1);
});

test('flat fields have finite usable controls and an honest constant level', () => {
  for (const value of [0, 2, -2, 1e-8]) {
    const state = updateAutoThreshold(null, [[value, value]], 0);
    assert.equal(state.level, value);
    assert.ok(state.bounds.min < value && state.bounds.max > value);
    assert.ok(Number.isFinite(state.step) && state.step > 0);
  }
});

test('a narrow field becoming flat cannot widen bounds during contraction', () => {
  for (const rule of ['otsu', 'relative']) {
    let state = updateAutoThreshold(null, [[100, 101]], 0, rule);
    const initial = { ...state.bounds };
    for (let time = 100; time <= 2200; time += 100) {
      state = updateAutoThreshold(state, [[100.5, 100.5]], time, rule);
      assert.ok(state.bounds.min >= initial.min && state.bounds.max <= initial.max);
      assert.ok(state.bounds.min < state.bounds.max);
    }
  }
});

test('explicit relative fraction is measured against observed values; zero stays exact for signed motion', () => {
  const state = updateAutoThreshold(null, [[-2, 6]], 0, 'relative', .25);
  assert.equal(state.level, 0);
  let zero = updateAutoThreshold(null, [[-1, 3]], 0, 'zero');
  for (let time = 100; time <= 2000; time += 100) {
    zero = updateAutoThreshold(zero, [[-time / 100, time / 50]], time, 'zero');
    assert.equal(zero.level, 0);
    assert.ok(zero.bounds.min < 0 && zero.bounds.max > 0);
  }
  const positive = updateAutoThreshold(null, [[1, 2]], 0, 'zero');
  assert.equal(positive.level, 0);
  assert.ok(positive.bounds.min <= 0);
});

test('tiny custom ranges retain useful bounds, relative levels and fine slider steps', () => {
  const state = updateAutoThreshold(null, [[0, 1e-8]], 0, 'relative', .3);
  near(state.level, 3e-9, 1e-23);
  near(state.bounds.max, 1.1e-8, 1e-23);
  assert.ok(state.step > 0 && state.step < 1e-9);
  assert.ok(updateAutoThreshold(null, [[-1e-8, 1e-8]], 0, 'zero').bounds.min < 0);
});

test('large fields inspect at most 4096 values and skip inspection between cadence ticks', () => {
  let reads = 0;
  const values = Array.from({ length: 100 }, () => Array.from({ length: 100 }, (_, i) => i / 99));
  for (const row of values) for (let i = 0; i < row.length; i++) {
    const value = row[i];
    Object.defineProperty(row, i, { get() { reads++; return value; } });
  }
  const state = updateAutoThreshold(null, values, 0);
  assert.equal(reads, 4096);
  updateAutoThreshold(state, values, 31);
  assert.equal(reads, 4096);
  updateAutoThreshold(state, values, 100);
  assert.equal(reads, 8192);
});

test('negative bounds expand and contract independently while zero remains pinned', () => {
  let state = updateAutoThreshold(null, [[-1, 1]], 0, 'zero');
  state = updateAutoThreshold(state, [[-4, 1]], 100, 'zero');
  near(state.bounds.min, -4.5);
  near(state.bounds.max, 1.2);
  for (let time = 200; time <= 1100; time += 100) state = updateAutoThreshold(state, [[-1, 1]], time, 'zero');
  near(state.bounds.min, -4.5);
  state = updateAutoThreshold(state, [[-1, 1]], 1200, 'zero');
  near(state.bounds.min, -1.2);
  near(state.bounds.max, 1.2);
  assert.equal(state.level, 0);
});

test('analysis is throttled, expansion is prompt and levels converge over 60 ms', () => {
  const start = updateAutoThreshold(null, field(1), 0, 'relative');
  const before = structuredClone(start);
  const skipped = updateAutoThreshold(start, [[NaN]], 31, 'relative');
  assert.deepEqual(start, before);
  assert.deepEqual(skipped.bounds, start.bounds);
  let state = updateAutoThreshold(start, field(3), 100, 'relative');
  near(state.bounds.max, 3.3);
  near(state.level, .5 + (1 - Math.exp(-100/60)));
  for (let time = 200; time <= 2000; time += 100) state = updateAutoThreshold(state, field(3), time, 'relative');
  near(state.level, 1.5, .0001);
});

test('shrink needs a sustained second of margin and an excursion restarts the timer', () => {
  let state = updateAutoThreshold(null, field(3), 0);
  for (let time = 100; time <= 1000; time += 100) state = updateAutoThreshold(state, field(1), time);
  near(state.bounds.max, 3.3);
  state = updateAutoThreshold(state, field(3), 1100);
  for (let time = 1200; time <= 2100; time += 100) state = updateAutoThreshold(state, field(1), time);
  near(state.bounds.max, 3.3);
  state = updateAutoThreshold(state, field(1), 2200);
  near(state.bounds.max, 1.1);
});

test('small animated changes do not jitter the chosen level or envelope', () => {
  let state = updateAutoThreshold(null, field(1), 0, 'relative');
  const initial = structuredClone(state);
  for (let time = 100; time <= 5000; time += 100) {
    state = updateAutoThreshold(state, field(1 + .005 * (time % 200 ? 1 : -1)), time, 'relative');
    assert.equal(state.level, initial.level);
    assert.deepEqual(state.bounds, initial.bounds);
  }
});

test('a large scale collapse keeps the effective level inside the contracted controls', () => {
  for (const sign of [-1, 1]) {
    let state = updateAutoThreshold(null, [[0, sign * 1e6]], 0, 'relative');
    for (let time = 100; time <= 1200; time += 100) {
      state = updateAutoThreshold(state, [[0, sign * 1e-8]], time, 'relative');
      assert.ok(state.level >= state.bounds.min && state.level <= state.bounds.max);
    }
  }
});

test('reset and rule changes apply immediately; invalid input fails without mutating state', () => {
  const state = updateAutoThreshold(null, field(1), 0);
  assert.equal(updateAutoThreshold(null, field(4), 1, 'relative').level, 2);
  assert.equal(updateAutoThreshold(state, field(1), 1, 'zero').level, 0);
  const before = structuredClone(state);
  for (const time of [-1, NaN, Infinity]) assert.throws(() => updateAutoThreshold(state, field(1), time), /time/);
  for (const fraction of [-.1, 1.1, NaN]) assert.throws(() => updateAutoThreshold(state, field(1), 100, 'relative', fraction), /fraction/);
  assert.throws(() => updateAutoThreshold(state, field(1), 100, 'other'), /rule/);
  assert.throws(() => updateAutoThreshold(state, [[NaN]], 100), /finite/);
  assert.throws(() => updateAutoThreshold(state, [[0], [0, 1]], 100), /rectangular/);
  assert.deepEqual(state, before);
});
