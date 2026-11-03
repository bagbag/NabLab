import assert from 'node:assert/strict';

import { test } from 'vite-plus/test';

import {
  planScalarValuePoints,
  createScalarValueRefresh,
  scalarValueBatch,
  acceptScalarValueBatch,
  scalarValueRefreshComplete,
} from '../model/scalar-values.ts';
import { scalarValueIndices } from '../visuals.ts';

const identity = () => ({
  sceneRevision: 2,
  samples: 17,
  geometryRevision: 3,
  visible: true,
  generation: { session: 1, document: 4, tick: 5 },
});

test('label indices preserve even integer anchors including clipped and single-index ranges', () => {
  assert.deepEqual(scalarValueIndices(0, 16, 3), [0, 3, 6, 10, 13, 16]);
  assert.deepEqual(scalarValueIndices(4, 9, 2), [4, 7, 9]);
  assert.deepEqual(scalarValueIndices(4, 5, 3), [5]);
  assert.deepEqual(scalarValueIndices(0, -1, 1), []);
  assert.deepEqual(
    scalarValueIndices(0, 16, 1),
    Array.from({ length: 17 }, (_, i) => i),
  );
  assert.throws(() => scalarValueIndices(0, 16, 0));
});

test('289 readable nodes finish as one full-precision observation over two bounded batches', () => {
  const current = identity(),
    indices = scalarValueIndices(0, 16, 1);
  const points = planScalarValuePoints(17, indices, indices),
    refresh = createScalarValueRefresh(current, points);
  const expected = Float32Array.from(points, ([x, y]) => x / 16 - y / 8);
  assert.equal(points.length, 289);
  assert.deepEqual(points[0], [0, 0]);
  assert.deepEqual(points.at(-1), [16, 16]);
  const first = scalarValueBatch(refresh);
  assert.equal(first.points.length, 256);
  assert.equal(
    acceptScalarValueBatch(
      refresh,
      { offset: first.offset, values: expected.slice(0, 256), generation: current.generation },
      current,
    ),
    true,
  );
  assert.equal(scalarValueRefreshComplete(refresh), false);
  const last = scalarValueBatch(refresh);
  assert.equal(last.points.length, 33);
  assert.equal(last.offset, 256);
  assert.equal(
    acceptScalarValueBatch(
      refresh,
      { offset: last.offset, values: expected.slice(256), generation: current.generation },
      current,
    ),
    true,
  );
  assert.equal(scalarValueRefreshComplete(refresh), true);
  assert.deepEqual(refresh.values, expected);
  assert.equal(refresh.values[1], 0.0625);
  assert.notEqual(refresh.values[1], 0.06);
});

test('superseded scene, lattice, geometry, visibility or generation cannot complete a partial observation', () => {
  const current = identity(),
    points = planScalarValuePoints(17, scalarValueIndices(0, 16, 1), scalarValueIndices(0, 16, 1));
  const variants = [
    { ...current, sceneRevision: 3 },
    { ...current, samples: 2 },
    { ...current, geometryRevision: 4 },
    { ...current, visible: false },
    ...['session', 'document', 'tick'].map((key) => ({
      ...current,
      generation: { ...current.generation, [key]: current.generation[key] + 1 },
    })),
  ];
  for (const newer of variants) {
    const refresh = createScalarValueRefresh(current, points);
    assert.equal(
      acceptScalarValueBatch(
        refresh,
        { offset: 0, values: new Float32Array(256).fill(-0.125), generation: current.generation },
        current,
      ),
      true,
    );
    const before = refresh.values.slice();
    assert.equal(
      acceptScalarValueBatch(
        refresh,
        { offset: 256, values: new Float32Array(33).fill(0.125), generation: current.generation },
        newer,
      ),
      false,
    );
    assert.equal(refresh.cursor, 256);
    assert.deepEqual(refresh.values, before);
    assert.equal(scalarValueRefreshComplete(refresh), false);
  }
});

test('malformed or mismatched replies cannot partly overwrite a value observation', () => {
  const current = identity(),
    points = planScalarValuePoints(17, [0, 16], [0, 16]);
  const replies = [
    { offset: 1, values: new Float32Array(4), generation: current.generation },
    { offset: 0, values: new Float32Array(3), generation: current.generation },
    { offset: 0, values: new Float32Array([1, NaN, 3, 4]), generation: current.generation },
    { offset: 0, values: new Float32Array(4), generation: { ...current.generation, tick: 6 } },
  ];
  for (const reply of replies) {
    const refresh = createScalarValueRefresh(current, points);
    assert.equal(acceptScalarValueBatch(refresh, reply, current), false);
    assert.equal(refresh.cursor, 0);
    assert.deepEqual(refresh.values, new Float32Array(4));
  }
});

test('wide dense lattices keep readable coverage above 256 without reading every node', () => {
  const indices = scalarValueIndices(0, 1023, 59),
    points = planScalarValuePoints(1024, indices, indices);
  assert.equal(indices.length, 18);
  assert.equal(points.length, 324);
  assert.deepEqual(points[0], [0, 0]);
  assert.deepEqual(points.at(-1), [1023, 1023]);
  assert.equal(new Set(points.map((point) => point.join(','))).size, 324);
  const current = { ...identity(), samples: 1024 },
    refresh = createScalarValueRefresh(current, points);
  const lengths = [];
  while (!scalarValueRefreshComplete(refresh)) {
    const batch = scalarValueBatch(refresh);
    lengths.push(batch.points.length);
    assert.equal(
      acceptScalarValueBatch(
        refresh,
        {
          offset: batch.offset,
          values: new Float32Array(batch.points.length),
          generation: current.generation,
        },
        current,
      ),
      true,
    );
  }
  assert.deepEqual(lengths, [256, 68]);
});
