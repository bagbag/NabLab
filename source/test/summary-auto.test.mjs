import assert from 'node:assert/strict';

import { test } from 'vite-plus/test';

import { analyzeThresholdHistogram } from '../ranges.ts';
import { stepAuto, weightedOtsu } from './fixtures/auto-threshold.ts';

const peaks = (pairs) => {
  const bins = Array.from({ length: 64 }, () => 0);
  for (const [bin, count] of pairs) {
    bins[bin] = count;
  }
  return bins;
};

test('GPU summaries and CPU analysis share the same histogram plateau interpretation', () => {
  for (const bins of [64, 256]) {
    const histogram = new Uint32Array(bins);
    histogram[0] = 32;
    histogram[bins - 1] = 32;
    assert.deepEqual(analyzeThresholdHistogram(0, 1, histogram), { min: 0, max: 1, level: 0.5, flat: false });
    assert.deepEqual(analyzeThresholdHistogram(1, 1, histogram), { min: 1, max: 1, level: 1, flat: true });
  }
});

test('the weighted oracle picks the same level as the integer analysis', () => {
  const bins = peaks([
    [3, 40],
    [4, 10],
    [50, 30],
    [60, 7],
  ]);
  assert.equal(weightedOtsu(bins, -1, 2), analyzeThresholdHistogram(-1, 2, bins).level);
});

test('attack and memory run on scene time: one scene second gives one state at any frame rate', () => {
  const first = { min: 0, max: 1, bins: peaks([[10, 100]]) };
  const next = { min: 0.2, max: 0.8, bins: peaks([[30, 100]]) };
  const attack = { attackSeconds: 1, holdSeconds: 0, memorySeconds: 0 };
  const remembering = { attackSeconds: 0.5, holdSeconds: 1, memorySeconds: 5 };
  for (const times of [attack, remembering]) {
    const results = [];
    for (const fps of [30, 60, 144]) {
      let state = stepAuto(null, first, 0, 'relative', 0.5, times);
      for (let frame = 1; frame <= 4 * fps; frame++) {
        state = stepAuto(state, next, 1 / fps, 'relative', 0.5, times);
      }
      results.push(state);
    }
    for (const state of results) {
      assert.ok(Math.abs(state.level - results[0].level) < 5e-3);
      assert.ok(Math.abs(state.field.max - results[0].field.max) < 5e-3);
    }
  }
});

test('a snap (no previous state) takes the field as it is; a pause (no scene time) changes nothing', () => {
  const frame = { min: 0, max: 1, bins: peaks([[10, 100]]) };
  const times = { attackSeconds: 0.5, holdSeconds: 3, memorySeconds: 10 };
  const wide = stepAuto(null, { min: -5, max: 5, bins: peaks([[10, 100]]) }, 0, 'relative', 0.5, times);
  const paused = stepAuto(wide, frame, 0, 'relative', 0.5, times);
  assert.deepEqual(paused.field, wide.field);
  assert.equal(paused.level, wide.level);
  const snapped = stepAuto(null, frame, 0, 'relative', 0.5, times);
  assert.deepEqual(snapped.field, { min: 0, max: 1 });
  assert.equal(snapped.level, 0.5);
});
