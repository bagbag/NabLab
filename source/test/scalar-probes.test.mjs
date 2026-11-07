import assert from 'node:assert/strict';

import { test } from 'vite-plus/test';

import { decodeScalarRecipe } from '../model/scalar-document.ts';
import { scalarLinePoints, appendScalarObservation } from '../model/scalar-probes.ts';
import {
  createGaussianDocument,
  defaultScalarWorkspace,
  encodeScalarRecipe,
} from './fixtures/scalar-recipe.ts';
import { sparseArray } from './fixtures/sparse-array.ts';

test('line profiles keep direction and full precision, with a single point for zero-length lines', () => {
  const line = scalarLinePoints([0.12345678901234566, 0.75], [1, 0.25]);
  assert.equal(line.length, 64);
  assert.deepEqual(line[0], [0.12345678901234566, 0.75]);
  assert.deepEqual(line.at(-1), [1, 0.25]);
  assert.deepEqual(scalarLinePoints([0.4, 0.6], [0.4, 0.6]), [[0.4, 0.6]]);
});

test('recording bounds ordered observations including gaps and replaces same-time values in either direction', () => {
  const observation = (time, value = 0.12345678901234566 + time) => ({
    time,
    value,
    generation: { session: 1, document: 1, update: Math.round(time * 60) },
  });
  let history = [];
  for (let i = 0; i < 600; i++) {
    history = appendScalarObservation(history, observation(i / 60, i === 590 ? null : undefined));
  }
  assert.equal(history.length, 512);
  assert.equal(history[0].time, 88 / 60);
  assert.equal(history.at(-1).time, 599 / 60);
  assert.equal(history[502].time, 590 / 60);
  assert.equal(history[502].value, null);
  const changed = { ...history.at(-1), value: 0.12345678901234566 };
  history = appendScalarObservation(history, changed);
  assert.equal(history.length, 512);
  assert.equal(history.at(-1).value, changed.value);

  const time = 599 / 60;
  history = appendScalarObservation(history, observation(time, null));
  assert.equal(history.length, 512);
  assert.equal(history.at(-1).value, null);
  history = appendScalarObservation(history, observation(time, 8));
  assert.equal(history.length, 512);
  assert.equal(history.at(-1).value, 8);
  assert.deepEqual(appendScalarObservation(history, observation(0)), [observation(0)]);
});

test('recipes retain probe geometry and recording preference without runtime history', () => {
  const workspace = {
    ...defaultScalarWorkspace(),
    probes: {
      point: [0.12345678901234566, 0.6],
      line: [
        [0, 1],
        [1, 0],
      ],
      recording: true,
    },
  };
  assert.deepEqual(
    decodeScalarRecipe(encodeScalarRecipe(createGaussianDocument(), workspace)).workspace,
    workspace,
  );
  const outside = { ...workspace, probes: { ...workspace.probes, point: [1.5, -0.25] } };
  assert.deepEqual(
    decodeScalarRecipe(encodeScalarRecipe(createGaussianDocument(), outside)).workspace,
    outside,
  );
  for (const probes of [
    { point: [NaN, 0], line: null, recording: false },
    { point: null, line: [[0, 0]], recording: false },
    { point: null, line: sparseArray(2), recording: false },
    { point: null, line: null, recording: 'true' },
  ]) {
    assert.throws(() => encodeScalarRecipe(createGaussianDocument(), { ...workspace, probes }));
  }
  assert.equal(decodeScalarRecipe(encodeScalarRecipe(createGaussianDocument())).workspace.probes, undefined);
});
