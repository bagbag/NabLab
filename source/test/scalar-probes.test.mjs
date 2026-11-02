import { test } from 'vitest';
import assert from 'node:assert/strict';
import { planScalarProbe, resolveScalarProbe, scalarLinePoints, appendScalarObservation } from '../model/scalar-probes.ts';
import { createGaussianDocument, defaultScalarWorkspace, encodeScalarRecipe, decodeScalarRecipe } from '../model/scalar-document.ts';

test('probes reconstruct requested coordinates from bounded actual lattice samples including edges', () => {
  const positions = [[0, 0], [1, 1], [.25, .75], [1, .5], [0, .5]];
  const plan = planScalarProbe(positions, 2);
  assert.equal(plan.points.length, 4);
  const values = Float32Array.from(plan.points, ([x, y]) => [[1, 0], [0, 1]][y][x]);
  assert.deepEqual(resolveScalarProbe(plan, values), [1, 1, .375, .5, .5]);
});

test('line profiles keep direction, full precision and a single point for zero-length lines', () => {
  const line = scalarLinePoints([.12345678901234567, .75], [1, .25]);
  assert.equal(line.length, 64); assert.deepEqual(line[0], [.12345678901234567, .75]); assert.deepEqual(line.at(-1), [1, .25]);
  const plan = planScalarProbe(line, 1024); assert.ok(plan.points.length <= 256);
  assert.deepEqual(scalarLinePoints([.4, .6], [.4, .6]), [[.4, .6]]);
  const values = Float32Array.from(plan.points, ([x, y]) => x / 1023 + 2 * y / 1023);
  resolveScalarProbe(plan, values).forEach((value, i) => assert.ok(Math.abs(value - line[i][0] - 2 * line[i][1]) < 2e-7));
});

test('invalid measurement geometry/data rejects instead of returning partial profiles', () => {
  for (const points of [[[NaN, 0]], [[-.1, .5]], [[1.1, .5]], [[.5]], new Array(1), Array(65).fill([0, 0])]) assert.throws(() => planScalarProbe(points, 64));
  for (const n of [1, 4.5, 1025]) assert.throws(() => planScalarProbe([[0, 0]], n));
  const plan = planScalarProbe([[.5, .5]], 2);
  assert.throws(() => resolveScalarProbe(plan, new Float32Array(3)));
  assert.throws(() => resolveScalarProbe(plan, new Float32Array([1, NaN, 2, 3])));
});

test('recording bounds observations, replaces duplicate times and resets on backward simulation time', () => {
  const observation = time => ({ time, value: .12345678901234567 + time, generation: { session: 1, document: 1, tick: Math.round(time * 60) } });
  let history = [];
  for (let i = 0; i < 600; i++) history = appendScalarObservation(history, observation(i / 60));
  assert.equal(history.length, 512); assert.equal(history.at(-1).time, 599 / 60);
  const changed = { ...history.at(-1), value: .12345678901234567 };
  history = appendScalarObservation(history, changed); assert.equal(history.length, 512); assert.equal(history.at(-1).value, changed.value);
  assert.deepEqual(appendScalarObservation(history, observation(0)), [observation(0)]);
});

test('recipes retain probe geometry and recording preference without runtime history', () => {
  const workspace = { ...defaultScalarWorkspace(), probes: { point: [.12345678901234567, .6], line: [[0, 1], [1, 0]], recording: true } };
  assert.deepEqual(decodeScalarRecipe(encodeScalarRecipe(createGaussianDocument(), workspace)).workspace, workspace);
  for (const probes of [{ point: [2, 0], line: null, recording: false }, { point: null, line: [[0, 0]], recording: false }, { point: null, line: new Array(2), recording: false }, { point: null, line: null, recording: 'true' }]) {
    assert.throws(() => encodeScalarRecipe(createGaussianDocument(), { ...workspace, probes }));
  }
  assert.equal(decodeScalarRecipe(encodeScalarRecipe(createGaussianDocument())).workspace.probes, undefined);
});
