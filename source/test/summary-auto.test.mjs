import assert from 'node:assert/strict';

import { test } from 'vite-plus/test';

import { updateAutoThresholdObservation } from '../auto-threshold.ts';
import { analyzeThresholdHistogram } from '../ranges.ts';

test('GPU summaries and CPU analysis share the same histogram plateau interpretation', () => {
  for (const bins of [64, 256]) {
    const histogram = new Uint32Array(bins);
    histogram[0] = 32;
    histogram[bins - 1] = 32;
    assert.deepEqual(analyzeThresholdHistogram(0, 1, histogram), { min: 0, max: 1, level: 0.5, flat: false });
    assert.deepEqual(analyzeThresholdHistogram(1, 1, histogram), { min: 1, max: 1, level: 1, flat: true });
  }
});

test('per-frame observations retain precision and one-second wall-time averaging at different frame rates', () => {
  const first = { min: 0, max: 1, level: 0.12345678901234567 };
  const next = { min: -0.4, max: 2.4, level: 0.9876543210123456 };
  const initial = updateAutoThresholdObservation(null, first, 0);
  assert.equal(initial.level, first.level);
  const results = [];
  for (const fps of [30, 60, 144]) {
    let state = initial;
    for (let frame = 1; frame <= fps; frame++) {
      state = updateAutoThresholdObservation(state, next, (frame / fps) * 1000);
    }
    results.push(state);
    assert.ok(Math.abs(state.level - (next.level + (first.level - next.level) / Math.E)) < 1e-14);
  }
  assert.ok(Math.abs(results[0].bounds.max - results[2].bounds.max) < 1e-14);
  assert.equal(initial.level, first.level);
});

test('malformed GPU summaries and invalid observation times cannot contaminate Auto state', () => {
  for (const histogram of [[], [0, 0], [1, -0.1], [5000, 0], [1, NaN]]) {
    assert.throws(() => analyzeThresholdHistogram(0, 1, histogram));
  }
  const initial = updateAutoThresholdObservation(null, { min: 0, max: 1, level: 0.5 }, 100);
  assert.throws(() => updateAutoThresholdObservation(initial, { min: 0, max: 1, level: 2 }, 101));
  assert.throws(() => updateAutoThresholdObservation(initial, { min: 0, max: 1, level: 0.5 }, 99));
  assert.equal(initial.updatedAt, 100);
});
