import { expect, test } from 'vite-plus/test';

import { createLook, lookPresets } from '../looks';
import { identityOrbitalOrientation, xyOrbitalSlice } from '../model/complex-field';
import type { FieldDocument, FieldGroupDefinition, FieldObjectDefinition } from '../model/field-document';
import { decodeExplorerRecipe, decodeFieldRecipe, encodeFieldRecipe } from '../model/field-recipe';
import { createFlowVortexScene } from '../model/field-scenes';
import { defaultMainWorkspace, withLookSettings } from '../model/field-workspace';
import { scalarObjectDefaults } from '../model/scalar-document';
import { convertSceneDefinition } from '../model/scene-document';
import { createScene } from '../scenes';
import { createGaussianDocument, encodeScalarRecipe } from './fixtures/scalar-recipe';

function fixture() {
  const scene = createScene('droplets', 13),
    root = convertSceneDefinition(scene).root;
  const extra: FieldObjectDefinition[] = [
    {
      ...scalarObjectDefaults('flow'),
      kind: 'vector-field',
      producer: { kind: 'velocity', kernel: 'vortex', strength: 1, scale: 1, seed: 0xabcdef12 },
    },
    {
      ...scalarObjectDefaults('orbital'),
      kind: 'complex-field',
      motionKey: 'original-orbital',
      producer: {
        kind: 'orbital',
        modelTimeRate: 1.123456789012345,
        terms: [{ n: 3, l: 1, m: -1, coefficient: [0.123456789012345, -0.987654321098765] }],
        slice: xyOrbitalSlice,
        orientation: identityOrbitalOrientation,
      },
    },
  ];
  const group = (id: string, children: readonly FieldObjectDefinition[]): FieldGroupDefinition => ({
    ...scalarObjectDefaults(id),
    kind: 'group',
    motion: { mode: 'still' },
    memberMotion: { mode: 'still' },
    aggregate: null,
    children,
  });
  const document: FieldDocument = {
    format: 'field-explorer',
    version: 2,
    root: group('$doc', [
      {
        ...scalarObjectDefaults('$paint'),
        kind: 'field',
        motion: { mode: 'still' },
        gain: 1,
        offset: 0,
        producer: { kind: 'painted', samples: 2, values: [-0.123456789012345, 1, 0.3, 0] },
      },
      group('$live', [root, ...extra]),
    ]),
  };
  const look = createLook('recommended', scene);
  const workspace = defaultMainWorkspace(
    { painted: '$paint', living: '$live', scalarAggregate: root.id },
    { painted: look, living: look },
  );
  return { document, workspace };
}

test('mixed recipes preserve both experiments, complex coefficients, independent seeds and complete workspace', () => {
  const { document, workspace } = fixture();
  const saved = encodeFieldRecipe(document, workspace),
    decoded = decodeFieldRecipe(saved);
  expect(decoded.document).toEqual(document);
  expect(decoded.workspace).toEqual(workspace);
  expect(decoded.customCode).toEqual([]);
  expect(decodeExplorerRecipe(saved)).toEqual({ kind: 'field-v2', ...decoded });
  expect(JSON.parse(saved).scene.version).toBeUndefined();
  expect(JSON.parse(saved).scene.format).toBeUndefined();
});

test('custom code remains inert data and includes disabled producers in the activation manifest', () => {
  const value = fixture();
  const text = JSON.parse(encodeFieldRecipe(value.document, value.workspace));
  const leaf = text.scene.root.children[1].children[0].children[0];
  leaf.enabled = false;
  leaf.producer = {
    kind: 'influence',
    formula: 'custom',
    code: '(x,y) => { throw new Error("must not run") }',
    softness: 0.12,
  };
  const decoded = decodeFieldRecipe(JSON.stringify(text));
  expect(decoded.customCode).toEqual([{ id: leaf.id, code: leaf.producer.code }]);
});

test('unknown runtime fields are excluded while public metadata and unrounded authored numbers survive', () => {
  const value = fixture();
  const wire = JSON.parse(encodeFieldRecipe(value.document, value.workspace));
  wire.scene.root.runtime = { handle: 'never serialize' };
  wire.scene.root.children[1].children[2].producer.cache = [99, 100];
  wire.workspace.pendingDraft = 'never serialize';
  const decoded = decodeFieldRecipe(JSON.stringify(wire));
  const normalized = JSON.parse(encodeFieldRecipe(decoded.document, decoded.workspace));
  expect(normalized.scene.root.runtime).toBeUndefined();
  expect(normalized.scene.root.children[1].children[2].producer.cache).toBeUndefined();
  expect(normalized.workspace.pendingDraft).toBeUndefined();
  expect(decoded.document).toEqual(value.document);
});

test('version dispatch preserves the existing v1 decoder and rejects unsupported or invalid mixed state', () => {
  const legacy = createGaussianDocument();
  const decoded = decodeExplorerRecipe(encodeScalarRecipe(legacy));
  expect(decoded.kind).toBe('scalar-v1');
  expect(decoded.document).toEqual(legacy);
  const value = fixture();
  const wire = JSON.parse(encodeFieldRecipe(value.document, value.workspace));
  for (const version of [0, 3, '2']) {
    expect(() => decodeExplorerRecipe(JSON.stringify({ ...wire, version }))).toThrow();
  }
  wire.workspace.modes.living.primary.output.object = '$paint';
  expect(() => decodeFieldRecipe(JSON.stringify(wire))).toThrow(/outside/);
  expect(() => decodeFieldRecipe('{')).toThrow();
});

test('a recipe saved with the retired legacy-value unit loads as dimensionless', () => {
  const { document, workspace } = fixture();
  const text = encodeFieldRecipe(document, workspace);
  expect(text).toContain('"units":"dimensionless"');
  const saved = text.replaceAll('"units":"dimensionless"', '"units":"legacy-value"');
  expect(saved).not.toBe(text);
  const decoded = decodeFieldRecipe(saved);
  expect(encodeFieldRecipe(decoded.document, decoded.workspace)).toBe(text);
  expect(decodeExplorerRecipe(saved).kind).toBe('field-v2');
});

test('a recipe saved before Auto remembered loads its averaging as attack, with hold and memory defaulted', () => {
  const { document, workspace } = fixture();
  const wire = JSON.parse(encodeFieldRecipe(document, workspace));
  expect(wire.workspace.scalarPolicies.length).toBeGreaterThan(0);
  expect(wire.workspace.scalarPolicies[0]).not.toHaveProperty('averagingSeconds');
  for (const policy of wire.workspace.scalarPolicies) {
    policy.averagingSeconds = 0.75;
    delete policy.attackSeconds;
    delete policy.holdSeconds;
    delete policy.memorySeconds;
  }
  const decoded = decodeFieldRecipe(JSON.stringify(wire));
  for (const policy of decoded.workspace.scalarPolicies) {
    expect(policy).toMatchObject({ attackSeconds: 0.75, holdSeconds: 3, memorySeconds: 10 });
    expect(policy).not.toHaveProperty('averagingSeconds');
  }
  expect(decodeExplorerRecipe(JSON.stringify(wire)).kind).toBe('field-v2');
});

test('a recipe saved with dot tracer settings opens with them dropped', () => {
  const { document, workspace } = createFlowVortexScene(17);
  const text = encodeFieldRecipe(document, workspace),
    wire = JSON.parse(text);
  const flows: Record<string, unknown>[] = [];
  const visit = (node: { kind: string; children?: unknown[] }) => {
    if (node.kind === 'vector-field') {
      flows.push(node as Record<string, unknown>);
    }
    (node.children as { kind: string }[] | undefined)?.forEach(visit);
  };
  visit(wire.scene.root);
  expect(flows).toHaveLength(1);
  // As saved before ribbons replaced dot tracers (fx-pcu.1).
  flows[0].tracers = { tracerCount: 256, seed: 17, lifetime: 8, boundary: 'wrap', substeps: 8 };
  Object.assign(wire.workspace.modes.living.primary.appearance, {
    tracers: true,
    tracerColor: '#e5eaff',
    tracerRadiusCss: 1.5,
  });
  const decoded = decodeFieldRecipe(JSON.stringify(wire));
  expect(decoded.document).toEqual(document);
  expect(decoded.workspace).toEqual(workspace);
  expect(encodeFieldRecipe(decoded.document, decoded.workspace)).toBe(text);
});

test('a recipe naming a removed preset loads as a Custom look with its settings intact', () => {
  const { document, workspace } = fixture();
  const look = {
    ...createLook('recommended', createScene('ring', 51)),
    bloom: true,
    bloomLine: 22,
    bloomTint: '#ff00aa',
  };
  const saved = encodeFieldRecipe(document, withLookSettings(workspace, 'living', look, 'art-neon'));
  const loaded = decodeFieldRecipe(saved).workspace.modes.living;
  expect(lookPresets.some((preset) => preset.id === loaded.lookId)).toBe(false);
  expect(loaded.lookId).toBe('art-neon');
  expect(loaded.look).toMatchObject({ bloom: true, bloomLine: 22, bloomTint: '#ff00aa' });
});
