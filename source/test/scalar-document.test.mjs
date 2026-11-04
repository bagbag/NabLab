import assert from 'node:assert/strict';

import { test } from 'vite-plus/test';

import { validateScalarDocument, decodeScalarRecipe } from '../model/scalar-document.ts';
import {
  createGaussianDocument,
  createPaintedSaddleDocument,
  encodeScalarRecipe,
  defaultScalarWorkspace,
} from './fixtures/scalar-recipe.ts';

test('authored scalar recipes round trip without callables, runtime poses or display rounding', () => {
  for (const document of [createGaussianDocument(), createPaintedSaddleDocument()]) {
    validateScalarDocument(document);
    assert.deepEqual(decodeScalarRecipe(encodeScalarRecipe(document)), {
      document,
      workspace: defaultScalarWorkspace(),
      customCode: [],
    });
  }
  const document = createGaussianDocument();
  document.root.children[0].frame.rotation = -0.12345678901234566;
  assert.equal(
    decodeScalarRecipe(encodeScalarRecipe(document)).document.root.children[0].frame.rotation,
    -0.12345678901234566,
  );
});

test('recipe envelopes preserve appearance, manual threshold precision and transport separately from authored objects', () => {
  const document = createGaussianDocument(),
    workspace = {
      ...defaultScalarWorkspace(),
      palette: 'magma',
      playing: false,
      speed: 0.73,
      threshold: {
        min: -0.12345678901234566,
        max: 2.1234567890123457,
        level: 0.5000000001,
        automatic: false,
        averagingSeconds: 0.37,
      },
    };
  const text = encodeScalarRecipe(document, workspace),
    raw = JSON.parse(text);
  assert.deepEqual(raw.workspace, workspace);
  assert.equal(raw.scene.format, undefined);
  assert.deepEqual(decodeScalarRecipe(text), { document, workspace, customCode: [] });
  for (const patch of [
    { speed: 0 },
    { shading: 'unknown' },
    { threshold: { ...workspace.threshold, level: 999 } },
  ]) {
    assert.throws(() => encodeScalarRecipe(document, { ...workspace, ...patch }));
  }
});

test('fixed palette bounds preserve full precision and older workspaces default to 0…1', () => {
  const document = createGaussianDocument(),
    bounds = { min: -0.12345678901234566, max: 2.1234567890123457 };
  const workspace = { ...defaultScalarWorkspace(), fixedColorBounds: bounds };
  const decoded = decodeScalarRecipe(encodeScalarRecipe(document, workspace));
  assert.deepEqual(decoded.workspace.fixedColorBounds, bounds);
  const legacy = JSON.parse(encodeScalarRecipe(document, defaultScalarWorkspace()));
  delete legacy.workspace.fixedColorBounds;
  assert.deepEqual(decodeScalarRecipe(JSON.stringify(legacy)).workspace.fixedColorBounds, { min: 0, max: 1 });
});

test('fixed palette bounds reject an invalid pair', () => {
  const document = createGaussianDocument(),
    workspace = defaultScalarWorkspace();
  for (const fixedColorBounds of [
    { min: 1, max: 1 },
    { min: 2, max: 1 },
    { min: NaN, max: 1 },
    { min: 0, max: Infinity },
  ]) {
    assert.throws(() => encodeScalarRecipe(document, { ...workspace, fixedColorBounds }));
  }
});

test('grid workspace visibility preserves boolean state and treats old recipes as off', () => {
  const document = createGaussianDocument();
  for (const grid of [false, true]) {
    const decoded = decodeScalarRecipe(encodeScalarRecipe(document, { ...defaultScalarWorkspace(), grid }));
    assert.equal(decoded.workspace.grid, grid);
    assert.equal(decoded.document.version, 1);
  }
  const legacy = JSON.parse(encodeScalarRecipe(document));
  delete legacy.workspace.grid;
  assert.equal(decodeScalarRecipe(JSON.stringify(legacy)).workspace.grid, false);
  for (const grid of [null, 0, 1, 'true', [], {}]) {
    assert.throws(() => encodeScalarRecipe(document, { ...defaultScalarWorkspace(), grid }));
  }
});

test('sample-value visibility preserves boolean state, rejects invalid types and treats old recipes as off', () => {
  const document = createGaussianDocument();
  for (const values of [false, true]) {
    const decoded = decodeScalarRecipe(encodeScalarRecipe(document, { ...defaultScalarWorkspace(), values }));
    assert.equal(decoded.workspace.values, values);
    assert.equal(decoded.document.version, 1);
  }
  const legacy = JSON.parse(encodeScalarRecipe(document));
  delete legacy.workspace.values;
  assert.equal(decodeScalarRecipe(JSON.stringify(legacy)).workspace.values, false);
  for (const values of [null, 0, 1, 'true', [], {}]) {
    assert.throws(() => encodeScalarRecipe(document, { ...defaultScalarWorkspace(), values }));
  }
});

test('opening imported custom recipes inventories code without compiling an expression', () => {
  const document = createGaussianDocument();
  document.root.children[0].children[0].producer = {
    kind: 'influence',
    formula: 'custom',
    code: '(()=>{throw Error("must not execute")})()',
    softness: 0.12,
  };
  const result = decodeScalarRecipe(encodeScalarRecipe(document));
  assert.deepEqual(result.customCode, [{ id: 'blob', code: '(()=>{throw Error("must not execute")})()' }]);
});

test('recipes reject unsupported versions, duplicate ownership, broken outputs and nonfinite data before commit', () => {
  const document = createGaussianDocument();
  assert.throws(() => decodeScalarRecipe(JSON.stringify({ ...document, version: 99 })), /format\/version/);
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
