import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';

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

test('field recipe links preserve current document, workspace, and precision', async () => {
  const { document, workspace } = fieldFixture(),
    leaf = firstField(document.root.children[0]);
  workspace.playback.speed = 0.123456789012345;
  leaf.producer = {
    kind: 'influence',
    formula: 'blob',
    softness: 0.12345678901234566,
  };
  const link = new URL(
    await createFieldRecipeLink('https://example.test/project/?x=1#old', document, workspace),
  );
  assert.equal(link.origin + link.pathname + link.search, 'https://example.test/project/?x=1');
  assert.match(link.hash, /^#field=[A-Za-z0-9_-]+$/);
  const decoded = await decodeExplorerRecipeFragment(link.hash);
  assert.deepEqual(decoded.document, document);
  assert.deepEqual(decoded.workspace, workspace);
  assert.equal(firstField(decoded.document.root.children[0]).producer.softness, 0.12345678901234566);
});

test('a link carrying a retired recipe format is refused', async () => {
  const hash =
    '#field=' +
    deflateRawSync(JSON.stringify({ format: 'nablab', version: 1, scene: {}, workspace: {} }))
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
  await assert.rejects(decodeExplorerRecipeFragment(hash), /Unsupported field recipe format\/version/);
});

test('explorer links share fragment size, encoding, and UTF-8 validation', async () => {
  const { document, workspace } = fieldFixture(),
    oversized = structuredClone(document);
  firstField(oversized.root.children[0]).producer = {
    kind: 'painted',
    samples: 128,
    values: Array.from({ length: 128 ** 2 }, (_, index) => Math.sin(index + 1)),
  };
  await assert.rejects(
    createFieldRecipeLink('https://example.test/', oversized, workspace),
    /too large.*JSON/i,
  );
  for (const hash of ['#field=', '#field=@@', '#field=_w']) {
    await assert.rejects(decodeExplorerRecipeFragment(hash));
  }
  const invalidUtf8 = deflateRawSync(Buffer.from([0xff, 0x00]))
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  await assert.rejects(decodeExplorerRecipeFragment(`#field=${invalidUtf8}`), /encoded data|utf-8|UTF-8/i);
  const tooLong = '#field=' + 'a'.repeat(maxRecipeFragmentLength);
  await assert.rejects(decodeExplorerRecipeFragment(tooLong), /too large.*JSON/i);
  assert.equal(await decodeExplorerRecipeFragment('#other=ignored'), null);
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
