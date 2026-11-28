import assert from 'node:assert/strict';

import { test } from 'vite-plus/test';

import { createLook } from '../looks.ts';
import { defaultMainWorkspace } from '../model/field-workspace.ts';
import {
  createFieldRecipeLink,
  decodeExplorerRecipeFragment,
  maxRecipeFragmentLength,
} from '../model/recipe-link.ts';
import { scalarObjectDefaults } from '../model/scalar-document.ts';
import { convertSceneDefinition } from '../model/scene-document.ts';
import { createScene } from '../scenes.ts';

test('field recipe links preserve current document, workspace, custom manifest, and precision', () => {
  const { document, workspace } = fieldFixture(),
    leaf = firstField(document.root.children[0]);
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
  assert.deepEqual(decoded.document, document);
  assert.deepEqual(decoded.workspace, workspace);
  assert.deepEqual(decoded.customCode, [{ id: leaf.id, code: leaf.producer.code }]);
  assert.equal(firstField(decoded.document.root.children[0]).producer.softness, 0.12345678901234566);
});

test('a link carrying a retired recipe format is refused', () => {
  const hash =
    '#field=' +
    Buffer.from(JSON.stringify({ format: 'nablab', version: 1, scene: {}, workspace: {} }))
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
  assert.throws(() => decodeExplorerRecipeFragment(hash), /Unsupported field recipe format\/version/);
});

test('explorer links share fragment size, encoding, and UTF-8 validation', () => {
  const { document, workspace } = fieldFixture(),
    oversized = structuredClone(document);
  firstField(oversized.root.children[0]).producer = {
    kind: 'influence',
    formula: 'custom',
    code: 'x'.repeat(55_000),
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
    root = {
      ...scalarObjectDefaults('$doc'),
      kind: 'group',
      motion: { mode: 'still' },
      memberMotion: { mode: 'still' },
      aggregate: null,
      children: [liveRoot],
    },
    document = { format: 'nablab', version: 3, root },
    look = createLook('recommended', scene),
    workspace = defaultMainWorkspace(liveRoot.id, look);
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
