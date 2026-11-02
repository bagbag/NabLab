import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createGaussianDocument, createPaintedSaddleDocument, defaultScalarWorkspace } from '../model/scalar-document.ts';
import { createRecipeLink, decodeRecipeFragment, maxRecipeFragmentLength } from '../model/recipe-link.ts';

test('static recipe links preserve subpaths, Unicode and full-precision definitions/settings', () => {
  for (const document of [createGaussianDocument(), createPaintedSaddleDocument()]) {
    document.root.name = '波 · 🌊';
    const workspace = { ...defaultScalarWorkspace(), playing: false, grid: true, values: true, palette: 'magma',
      threshold: { min: -.12345678901234567, max: 2.1234567890123457, level: .5000000001, automatic: false, averagingSeconds: .37 } };
    const link = new URL(createRecipeLink('https://example.test/project/gpu-preview.html?view=1#old', document, workspace));
    assert.equal(link.origin + link.pathname + link.search, 'https://example.test/project/gpu-preview.html?view=1');
    assert.deepEqual(decodeRecipeFragment(link.hash), { document, workspace, customCode: [] });
    assert.match(link.hash, /^#field=[A-Za-z0-9_-]+$/);
  }
});

test('shared custom code is inventoried without evaluating it', () => {
  const document = createGaussianDocument();
  const code = '(()=>{throw Error("must not execute")})()';
  document.root.children[0].children[0].producer = { kind: 'influence', formula: 'custom', code, softness: .12 };
  const fragment = new URL(createRecipeLink('https://example.test/project/gpu-preview.html', document)).hash;
  assert.deepEqual(decodeRecipeFragment(fragment).customCode, [{ id: 'blob', code }]);
});

test('link decoding ignores unrelated fragments and rejects malformed or unsupported recipes', () => {
  for (const hash of ['', '#top', '#another=value']) assert.equal(decodeRecipeFragment(hash), null);
  for (const hash of ['#field=', '#field=a', '#field=@@', '#field=eyI=', '#field=_w', '#field=bnVsbA']) {
    assert.throws(() => decodeRecipeFragment(hash));
  }
  const invalid = btoa(JSON.stringify({ format: 'field-explorer', version: 99 })).replace(/=/g, '');
  assert.throws(() => decodeRecipeFragment(`#field=${invalid}`), /format\/version/);
});

test('share links have a bounded payload and guide large recipes to JSON files', () => {
  assert.throws(() => decodeRecipeFragment('#field=' + 'a'.repeat(maxRecipeFragmentLength)), /too large.*JSON/i);
  const document = createPaintedSaddleDocument();
  document.root.children[0].producer = { kind: 'painted', samples: 128, values: Array(128 ** 2).fill(.125) };
  assert.throws(() => createRecipeLink('https://example.test/', document), /too large.*JSON/i);
});
