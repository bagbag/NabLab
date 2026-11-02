import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createGaussianDocument, createPaintedSaddleDocument, validateScalarDocument, encodeScalarRecipe, decodeScalarRecipe, defaultScalarWorkspace } from '../model/scalar-document.ts';

test('authored scalar recipes round trip without callables, runtime poses or display rounding', () => {
  for (const document of [createGaussianDocument(), createPaintedSaddleDocument()]) {
    validateScalarDocument(document);
    assert.deepEqual(decodeScalarRecipe(encodeScalarRecipe(document)), { document, workspace: defaultScalarWorkspace(), customCode: [] });
  }
  const document = createGaussianDocument();
  document.root.children[0].frame.rotation = -.12345678901234567;
  assert.equal(decodeScalarRecipe(encodeScalarRecipe(document)).document.root.children[0].frame.rotation, -.12345678901234567);
});

test('recipe envelopes preserve appearance, manual threshold precision and transport separately from authored objects', () => {
  const document = createGaussianDocument(), workspace = { ...defaultScalarWorkspace(), palette: 'magma', playing: false, speed: .73,
    threshold: { min: -.12345678901234567, max: 2.1234567890123457, level: .5000000001, automatic: false, averagingSeconds: .37 } };
  const text = encodeScalarRecipe(document, workspace), raw = JSON.parse(text);
  assert.deepEqual(raw.workspace, workspace); assert.equal(raw.scene.format, undefined);
  assert.deepEqual(decodeScalarRecipe(text), { document, workspace, customCode: [] });
  for (const patch of [{ speed: 0 }, { shading: 'unknown' }, { threshold: { ...workspace.threshold, level: 999 } }]) {
    assert.throws(() => encodeScalarRecipe(document, { ...workspace, ...patch }));
  }
});

test('opening imported custom recipes inventories code without compiling an expression', () => {
  const document = createGaussianDocument();
  document.root.children[0].children[0].producer = { kind: 'influence', formula: 'custom', code: '(()=>{throw Error("must not execute")})()', softness: .12 };
  const result = decodeScalarRecipe(encodeScalarRecipe(document));
  assert.deepEqual(result.customCode, [{ id: 'blob', code: '(()=>{throw Error("must not execute")})()' }]);
});

test('recipes reject unsupported versions, duplicate ownership, broken outputs and nonfinite data before commit', () => {
  const document = createGaussianDocument();
  assert.throws(() => decodeScalarRecipe(JSON.stringify({ ...document, version: 99 })), /format\/version/);
  for (const edit of [
    d => { d.root.children.push(d.root.children[0]); },
    d => { d.root.children[0].frame.size = 0; },
    d => { d.root.children[0].initialVelocity.x = Infinity; },
    d => { d.selectedField.object = 'missing'; },
    d => { d.root.children[0].aggregate = null; },
  ]) {
    const changed = structuredClone(document); edit(changed);
    assert.throws(() => validateScalarDocument(changed));
  }
  const painted = createPaintedSaddleDocument();
  painted.root.children[0].producer.values.pop();
  assert.throws(() => validateScalarDocument(painted), /layout/);
});
