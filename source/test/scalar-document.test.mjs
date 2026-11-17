import assert from 'node:assert/strict';

import { test } from 'vite-plus/test';

import { validateScalarDocument } from '../model/scalar-document.ts';
import { createGaussianDocument, createPaintedSaddleDocument } from './fixtures/scalar-recipe.ts';

test('documents reject duplicate ownership, broken outputs and nonfinite data before commit', () => {
  const document = createGaussianDocument();
  validateScalarDocument(document);
  validateScalarDocument(createPaintedSaddleDocument());
  for (const edit of [
    (d) => {
      d.root.children.push(d.root.children[0]);
    },
    (d) => {
      d.root.children[0].frame.size = 0;
    },
    (d) => {
      d.root.children[0].initialVelocity.x = Infinity;
    },
    (d) => {
      d.selectedField.object = 'missing';
    },
    (d) => {
      d.root.children[0].aggregate = null;
    },
  ]) {
    const changed = structuredClone(document);
    edit(changed);
    assert.throws(() => validateScalarDocument(changed));
  }
  const painted = createPaintedSaddleDocument();
  painted.root.children[0].producer.values.pop();
  assert.throws(() => validateScalarDocument(painted), /layout/);
});
