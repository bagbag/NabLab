import assert from 'node:assert/strict';

import { test } from 'vite-plus/test';

import { createLook } from '../looks.ts';
import { defaultMainWorkspace } from '../model/field-workspace.ts';
import {
  createFieldRecipeLink,
  createRecipeLink,
  decodeExplorerRecipeFragment,
  maxRecipeFragmentLength,
} from '../model/recipe-link.ts';
import {
  createGaussianDocument,
  createPaintedSaddleDocument,
  defaultScalarWorkspace,
  scalarObjectDefaults,
} from '../model/scalar-document.ts';
import { convertSceneDefinition } from '../model/scene-document.ts';
import { createScene } from '../scenes.ts';

test('static recipe links preserve subpaths, Unicode and full-precision definitions/settings', () => {
  for (const document of [createGaussianDocument(), createPaintedSaddleDocument()]) {
    document.root.name = '波 · 🌊';
    const workspace = {
      ...defaultScalarWorkspace(),
      playing: false,
      grid: true,
      values: true,
      palette: 'magma',
      threshold: {
        min: -0.12345678901234566,
        max: 2.1234567890123457,
        level: 0.5000000001,
        automatic: false,
        averagingSeconds: 0.37,
      },
    };
    const link = new URL(
      createRecipeLink('https://example.test/project/gpu-preview.html?view=1#old', document, workspace),
    );
    assert.equal(
      link.origin + link.pathname + link.search,
      'https://example.test/project/gpu-preview.html?view=1',
    );
    assert.deepEqual(decodeExplorerRecipeFragment(link.hash), {
      kind: 'scalar-v1',
      document,
      workspace,
      customCode: [],
    });
    assert.match(link.hash, /^#field=[A-Za-z0-9_-]+$/);
  }
});

test('field recipe links preserve V2 document, workspace, custom manifest, and precision', () => {
  const { document, workspace } = fieldFixture(),
    leaf = firstField(document.root.children[1]);
  workspace.playback.speed = 0.123456789012345;
  leaf.producer = {
    kind: 'influence',
    formula: 'custom',
    code: '(()=>{throw Error("must remain inert")})()',
    softness: 0.12345678901234566,
  };
  const link = new URL(createFieldRecipeLink('https://example.test/project/?x=1#old', document, workspace));
  assert.equal(link.origin + link.pathname + link.search, 'https://example.test/project/?x=1');
  assert.match(link.hash, /^#field=[A-Za-z0-9_-]+$/);
  const decoded = decodeExplorerRecipeFragment(link.hash);
  assert.equal(decoded.kind, 'field-v2');
  assert.deepEqual(decoded.document, document);
  assert.deepEqual(decoded.workspace, workspace);
  assert.deepEqual(decoded.customCode, [{ id: leaf.id, code: leaf.producer.code }]);
  assert.equal(firstField(decoded.document.root.children[1]).producer.softness, 0.12345678901234566);
});

test('explorer fragment decoder tags legacy V1 recipes', () => {
  const document = createGaussianDocument(),
    workspace = defaultScalarWorkspace(),
    legacyHash = new URL(createRecipeLink('https://example.test/', document, workspace)).hash,
    decoded = decodeExplorerRecipeFragment(legacyHash);
  assert.equal(decoded.kind, 'scalar-v1');
  assert.deepEqual(decoded.document, document);
  assert.deepEqual(decoded.workspace, workspace);
});

test('explorer links share fragment size, encoding, and UTF-8 validation', () => {
  const { document, workspace } = fieldFixture(),
    oversized = structuredClone(document);
  firstField(oversized.root.children[1]).producer = {
    kind: 'influence',
    formula: 'custom',
    code: 'x'.repeat(50_000),
    softness: 0.12,
  };
  assert.throws(
    () => createFieldRecipeLink('https://example.test/', oversized, workspace),
    /too large.*JSON/i,
  );
  for (const hash of ['#field=', '#field=@@', '#field=_w']) {
    assert.throws(() => decodeExplorerRecipeFragment(hash));
  }
  const invalidUtf8 = btoa(String.fromCharCode(0xff, 0x00))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  assert.throws(() => decodeExplorerRecipeFragment(`#field=${invalidUtf8}`), /encoded data|utf-8|UTF-8/i);
  const tooLong = '#field=' + 'a'.repeat(maxRecipeFragmentLength);
  assert.throws(() => decodeExplorerRecipeFragment(tooLong), /too large.*JSON/i);
  assert.equal(decodeExplorerRecipeFragment('#other=ignored'), null);
});

function fieldFixture() {
  const scene = createScene('droplets', 13),
    liveRoot = convertSceneDefinition(scene).root,
    paint = {
      ...scalarObjectDefaults('$paint'),
      kind: 'field',
      motion: { mode: 'still' },
      gain: 1,
      offset: 0,
      producer: { kind: 'painted', samples: 2, values: [-0.123456789012345, 1, 0.3, 0] },
    },
    live = {
      ...scalarObjectDefaults('$live'),
      kind: 'group',
      motion: { mode: 'still' },
      memberMotion: { mode: 'still' },
      aggregate: null,
      children: [liveRoot],
    },
    root = {
      ...scalarObjectDefaults('$doc'),
      kind: 'group',
      motion: { mode: 'still' },
      memberMotion: { mode: 'still' },
      aggregate: null,
      children: [paint, live],
    },
    document = { format: 'field-explorer', version: 2, root },
    look = createLook('recommended', scene),
    workspace = defaultMainWorkspace(
      { painted: '$paint', living: '$live', scalarAggregate: liveRoot.id },
      { painted: look, living: look },
    );
  return { document, workspace };
}

function firstField(node) {
  if (node.kind === 'field') {
    return node;
  }
  for (const child of node.children) {
    const field = firstField(child);
    if (field) {
      return field;
    }
  }
}
