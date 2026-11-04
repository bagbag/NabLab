import assert from 'node:assert/strict';

import { test } from 'vite-plus/test';

import { planScalarValuePoints } from '../model/scalar-values.ts';
import { scalarValueIndices } from '../visuals.ts';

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

test('wide dense lattices keep readable coverage above 256 without reading every node', () => {
  const indices = scalarValueIndices(0, 1023, 59),
    points = planScalarValuePoints(1024, indices, indices);
  assert.equal(indices.length, 18);
  assert.equal(points.length, 324);
  assert.deepEqual(points[0], [0, 0]);
  assert.deepEqual(points.at(-1), [1023, 1023]);
  assert.equal(new Set(points.map((point) => point.join(','))).size, 324);
});
