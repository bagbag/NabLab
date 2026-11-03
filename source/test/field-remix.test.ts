import { expect, test } from 'vite-plus/test';

import type {
  FieldDocument,
  FieldGroupDefinition,
  FieldObjectDefinition,
  ScalarFieldObject,
} from '../model/field-document';
import { hasRemixableFieldScalars, remixFieldDocument } from '../model/field-remix';
import { createCoherentOrbitalScene, createFlowVortexScene } from '../model/field-scenes';
import { scalarObjectDefaults } from '../model/scalar-document';

const scalar = (id: string, gain = 1.25): ScalarFieldObject => ({
  ...scalarObjectDefaults(id),
  kind: 'field',
  gain,
  offset: 0.125,
  producer: { kind: 'influence', formula: 'cone', code: '', softness: 0.12 },
});

function group(id: string, children: readonly FieldObjectDefinition[], enabled = true): FieldGroupDefinition {
  return {
    ...scalarObjectDefaults(id),
    enabled,
    kind: 'group',
    children,
    aggregate: null,
    memberMotion: { mode: 'still' },
  };
}

function mixedDocument() {
  const source = createFlowVortexScene(9),
    orbital = createCoherentOrbitalScene(),
    live = source.document.root.children[1];
  if (live.kind !== 'group') {
    throw new Error('Expected Living wrapper');
  }
  const complex = orbital.document.root.children[1];
  if (complex.kind !== 'group') {
    throw new Error('Expected orbital Living wrapper');
  }
  const complexNode = complex.children[0].kind === 'group' ? complex.children[0].children[0] : undefined;
  if (complexNode?.kind !== 'group' || complexNode.children[0]?.kind !== 'complex-field') {
    throw new Error('Expected orbital field');
  }
  const document: FieldDocument = {
    ...source.document,
    root: {
      ...source.document.root,
      children: [
        source.document.root.children[0],
        {
          ...live,
          children: [
            ...live.children,
            scalar('scalar-a'),
            group('disabled-container', [scalar('disabled-scalar')], false),
            complexNode.children[0],
            scalar('scalar-b', -0.75),
          ],
        },
      ],
    },
  };
  return { document, workspace: source.workspace };
}

function find(document: FieldDocument, id: string): FieldObjectDefinition {
  const visit = (node: FieldObjectDefinition): FieldObjectDefinition | undefined =>
    node.id === id ? node : node.kind === 'group' ? node.children.map(visit).find(Boolean) : undefined;
  const result = visit(document.root);
  if (!result) {
    throw new Error(`Missing field '${id}'`);
  }
  return result;
}

test('seeded field Remix edits active scalar influences and preserves mixed-family nodes', () => {
  const { document, workspace } = mixedDocument();
  expect(hasRemixableFieldScalars(document, workspace)).toBe(true);
  const result = remixFieldDocument(document, workspace, 1000),
    repeated = remixFieldDocument(document, workspace, 1000),
    different = remixFieldDocument(document, workspace, 0);
  expect(result).toEqual(repeated);
  expect(result).not.toEqual(different);
  for (const id of ['scalar-a', 'scalar-b']) {
    const before = find(document, id),
      after = find(result, id);
    expect(before.kind).toBe('field');
    expect(after.kind).toBe('field');
    if (before.kind === 'field' && after.kind === 'field') {
      expect(after.gain).not.toBe(before.gain);
      expect(after.offset).toBe(before.offset);
      expect(after.producer.kind).toBe('influence');
      if (after.producer.kind === 'influence') {
        expect(after.producer.softness).not.toBe(
          before.producer.kind === 'influence' ? before.producer.softness : -1,
        );
      }
    }
  }
  expect(find(result, 'disabled-scalar')).toBe(find(document, 'disabled-scalar'));
  expect(find(result, 'vortex-flow')).toBe(find(document, 'vortex-flow'));
  expect(find(result, 'orbital-wavefunction')).toBe(find(document, 'orbital-wavefunction'));
  expect(result.root.children[0]).toBe(document.root.children[0]);
});

test('Remix follows the active retained branch and painted-only scenes are exact no-ops', () => {
  const { document, workspace } = mixedDocument();
  const paintedWorkspace = {
    ...workspace,
    experiments: { ...workspace.experiments, active: 'painted' as const },
    selection: [],
  };
  expect(hasRemixableFieldScalars(document, paintedWorkspace)).toBe(false);
  expect(remixFieldDocument(document, paintedWorkspace, 42)).toBe(document);
  expect(() => remixFieldDocument(document, workspace, -1)).toThrow(/unsigned 32-bit/);
});

test('disabled document root blocks Remix and remains an exact no-op', () => {
  const { document: original, workspace } = mixedDocument(),
    document: FieldDocument = { ...original, root: { ...original.root, enabled: false } };
  expect(hasRemixableFieldScalars(document, workspace)).toBe(false);
  expect(remixFieldDocument(document, workspace, 1000)).toBe(document);
});

test('disabled active Living wrapper blocks Remix and remains an exact no-op', () => {
  const { document: original, workspace } = mixedDocument(),
    living = original.root.children[1];
  if (living.kind !== 'group') {
    throw new Error('Expected Living wrapper');
  }
  const document: FieldDocument = {
    ...original,
    root: { ...original.root, children: [original.root.children[0], { ...living, enabled: false }] },
  };
  expect(hasRemixableFieldScalars(document, workspace)).toBe(false);
  expect(remixFieldDocument(document, workspace, 1000)).toBe(document);
});
