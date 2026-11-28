import { expect, test } from 'vite-plus/test';

import { defaultMotionSettings } from '../field';
import { createLook, lookPresets, patchLook } from '../looks';
import { identityOrbitalOrientation, defaultOrbitalSlice } from '../model/complex-field';
import { scalarSetup, scalarSetupBaseline } from '../model/desktop-preset-catalogue';
import { fieldDocumentVersion, fieldGroupMemberMotion, sceneGrids } from '../model/field-document';
import type { FieldDocument, FieldGroupDefinition, FieldObjectDefinition } from '../model/field-document';
import { applyFieldEdits } from '../model/field-edits';
import { decodeFieldRecipe, encodeFieldRecipe } from '../model/field-recipe';
import {
  createFieldScene,
  createFlowVortexScene,
  createQuantumScene,
  createSignedOrbitalScene,
} from '../model/field-scenes';
import { defaultMainWorkspace, withViewLook, type MainWorkspace } from '../model/field-workspace';
import { scalarObjectDefaults } from '../model/scalar-document';
import { convertSceneDefinition } from '../model/scene-document';
import { waveGlassMaterial } from '../model/wave-glass';
import { createScene } from '../scenes';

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
        slice: defaultOrbitalSlice,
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
    format: 'nablab',
    version: fieldDocumentVersion,
    root: group('$doc', [
      {
        ...scalarObjectDefaults('$paint'),
        kind: 'field',
        motion: { mode: 'still' },
        gain: 1,
        offset: 0,
        producer: { kind: 'painted', samples: 2, values: [-0.123456789012345, 1, 0.3, 0] },
      },
      root,
      ...extra,
    ]),
  };
  const look = createLook('recommended', scene);
  const workspace = defaultMainWorkspace(root.id, look);
  return { document, workspace };
}

test('Glass material and its skin undo together and stay with their authored Index object', () => {
  const { document, workspace } = createFieldScene('grid-glass-lens');
  const [{ node: grid }] = sceneGrids(document);
  const lens = grid.grid.inputs.index!.object;
  const authoredLens = (value: FieldDocument) => {
    const visit = (node: FieldObjectDefinition): FieldObjectDefinition | undefined =>
      node.id === lens ? node : node.kind === 'group' ? node.children.map(visit).find(Boolean) : undefined;
    return visit(value.root)!;
  };
  const initial = applyFieldEdits(document, [
    { kind: 'set-object-appearance', target: lens, appearance: null },
  ]).document;
  const material = { kind: 'apply-wave-glass', targets: [lens, grid.id] } as const;
  const edit = applyFieldEdits(initial, [material]);
  const saved = decodeFieldRecipe(encodeFieldRecipe(edit.document, workspace)).document;
  expect(authoredLens(saved)).toMatchObject({ appearance: 'glass-lens', waveMaterial: 'glass' });
  expect(waveGlassMaterial(saved, authoredLens(saved))).toMatchObject({ applied: true });
  expect(applyFieldEdits(edit.document, edit.inverse).document).toEqual(initial);
  const rebind = {
    kind: 'replace-grid',
    target: grid.id,
    grid: {
      ...grid.grid,
      inputs: { ...grid.grid.inputs, index: { object: 'lens-left', mapping: {} } },
    },
  } as const;
  const rebound = applyFieldEdits(saved, [rebind]).document;
  expect(authoredLens(rebound).waveMaterial).toBe('glass');
  expect(waveGlassMaterial(rebound, authoredLens(rebound))).toBeUndefined();
  expect(() => applyFieldEdits(saved, [rebind, material])).toThrow(/Index binding changed/);
});

test('a Setup keeps inherited settings and saves its origin in the same reversible batch', () => {
  const { document, workspace } = fixture();
  const object: FieldObjectDefinition = {
    ...scalarObjectDefaults('setup-source'),
    kind: 'field',
    gain: 1,
    offset: 0,
    producer: { kind: 'influence', formula: 'cone', code: '', softness: 0.2 },
  };
  const group: FieldGroupDefinition = {
    ...scalarObjectDefaults('setup-group'),
    kind: 'group',
    children: [object],
    aggregate: { kind: 'scalar', method: 'sum', units: 'dimensionless', gain: 1, offset: 0 },
    memberMotion: { mode: 'drift' },
  };
  const parents: FieldGroupDefinition = {
    ...scalarObjectDefaults('setup-parent'),
    kind: 'group',
    aggregate: null,
    memberMotion: { mode: 'still', settings: { ...defaultMotionSettings, spacing: 1.5 } },
    children: [group],
  };
  const original = {
    ...document,
    root: { ...document.root, children: [...document.root.children, parents] },
  };
  const edit = applyFieldEdits(original, scalarSetup('lively', group)!.operations);
  const saved = decodeFieldRecipe(encodeFieldRecipe(edit.document, workspace));
  const savedGroup = (saved.document.root.children.at(-1) as FieldGroupDefinition).children[0];
  expect(savedGroup).toMatchObject({
    setupPresetId: 'scalar/lively',
    memberMotion: { mode: 'drift', overrides: { activity: 0.8 } },
  });
  const motion = fieldGroupMemberMotion(saved.document.root, group.id)!;
  expect(motion.settings).toMatchObject({ activity: 0.8, spacing: 1.5 });
  expect(scalarSetupBaseline(savedGroup as FieldGroupDefinition, motion)).toMatchObject({ edited: false });
  expect(applyFieldEdits(edit.document, edit.inverse).document).toEqual(original);
});

test('appearance and ordered decorative props round-trip and undo without changing field topology', () => {
  const { document, workspace } = fixture();
  const prop = {
    id: 'battery-one',
    name: 'Battery',
    kind: 'battery' as const,
    frame: { x: 0.4, y: 0.5, size: 0.1, rotation: 0 },
  };
  const name = 'Power supply '.repeat(19).trim();
  const edit = applyFieldEdits(document, [
    {
      kind: 'set-object-appearance',
      target: workspace.scalarAggregate!,
      appearance: 'metal-plate',
    },
    { kind: 'put-decor-prop', prop },
    { kind: 'put-decor-prop', prop: { ...prop, id: 'wires-one', kind: 'wires', name: 'Wires' } },
    { kind: 'patch-decor-prop', propId: prop.id, patch: { name } },
    { kind: 'patch-decor-prop', propId: prop.id, patch: { frame: { x: 0.6 } } },
  ]);
  expect(edit).toMatchObject({ addedIds: [], removedIds: [], recompileIds: [], spatialTargets: [] });
  const decoded = decodeFieldRecipe(encodeFieldRecipe(edit.document, workspace)).document;
  expect(decoded).toEqual(edit.document);
  expect(decoded.props?.[0]).toEqual({ ...prop, name, frame: { ...prop.frame, x: 0.6 } });
  const removed = applyFieldEdits(decoded, [{ kind: 'remove-decor-prop', propId: prop.id }]);
  expect(applyFieldEdits(removed.document, removed.inverse).document).toEqual(decoded);
  expect(() =>
    applyFieldEdits(removed.document, [
      { kind: 'patch-decor-prop', propId: prop.id, patch: { frame: { x: 0.7 } } },
    ]),
  ).toThrow(/Unknown decorative prop/);
  expect(applyFieldEdits(decoded, edit.inverse).document).toEqual(document);
  expect(() => encodeFieldRecipe({ ...document, props: [prop, prop] }, workspace)).toThrow(
    /Duplicate decorative prop/,
  );
});

test('Capacitor recipes round-trip circuit routes and callouts, and Undo restores removed anchors', () => {
  const { document, workspace } = createFieldScene('grid-poisson-capacitor');
  const decoded = decodeFieldRecipe(encodeFieldRecipe(document, workspace)).document;
  expect(decoded).toEqual(document);
  const grid = workspace.viewState.views[0].subject.object;
  const removed = applyFieldEdits(decoded, [{ kind: 'remove-object', target: grid }]);
  expect(removed.document.callouts?.map(({ id }) => id)).toEqual(['fringe']);
  expect(applyFieldEdits(removed.document, removed.inverse).document).toEqual(decoded);
  const callout = {
    id: 'obsolete',
    text: 'Obsolete',
    anchor: { kind: 'object' as const, object: 'missing' },
  };
  expect(() => encodeFieldRecipe({ ...document, callouts: [callout] }, workspace)).toThrow(/scene object/);
});

test('mixed recipes preserve the scene and saved workspace, and reopen in Pan', () => {
  const { document, workspace } = fixture();
  const saved = encodeFieldRecipe(document, { ...workspace, tool: 'touch' }),
    decoded = decodeFieldRecipe(saved);
  expect(decoded.document).toEqual(document);
  expect(decoded.workspace).toEqual(workspace);
  expect(decoded.customCode).toEqual([]);
  expect(JSON.parse(saved).scene.version).toBeUndefined();
  expect(JSON.parse(saved).scene.format).toBeUndefined();
  expect(JSON.parse(saved).workspace.tool).toBeUndefined();
});

test('the grid upscale Look setting round-trips a recipe, an absent one stays absent, and an unknown one is refused', () => {
  const { document, workspace } = fixture();
  const withUpscale = (gridUpscale: string | undefined): MainWorkspace => {
    const wire = JSON.parse(JSON.stringify(workspace));
    wire.viewState.views[0].look.frame = { gridUpscale };
    return wire;
  };
  const look = (decoded: ReturnType<typeof decodeFieldRecipe>) => decoded.workspace.viewState.views[0].look;
  expect(
    look(decodeFieldRecipe(encodeFieldRecipe(document, withUpscale('catmull-rom')))).frame?.gridUpscale,
  ).toBe('catmull-rom');
  expect(
    look(decodeFieldRecipe(encodeFieldRecipe(document, withUpscale(undefined)))).frame?.gridUpscale,
  ).toBeUndefined();
  expect(() => encodeFieldRecipe(document, withUpscale('lanczos'))).toThrow();
});

test('custom code remains inert data and includes disabled producers in the activation manifest', () => {
  const value = fixture();
  const text = JSON.parse(encodeFieldRecipe(value.document, value.workspace));
  const leaf = text.scene.root.children[0];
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
  wire.scene.root.children[2].producer.cache = [99, 100];
  wire.workspace.pendingDraft = 'never serialize';
  const decoded = decodeFieldRecipe(JSON.stringify(wire));
  const normalized = JSON.parse(encodeFieldRecipe(decoded.document, decoded.workspace));
  expect(normalized.scene.root.runtime).toBeUndefined();
  expect(normalized.scene.root.children[2].producer.cache).toBeUndefined();
  expect(normalized.workspace.pendingDraft).toBeUndefined();
  expect(decoded.document).toEqual(value.document);
});

test('unsupported versions and invalid mixed state are refused', () => {
  const value = fixture();
  const wire = JSON.parse(encodeFieldRecipe(value.document, value.workspace));
  for (const version of [0, 2, '3']) {
    expect(() => decodeFieldRecipe(JSON.stringify({ ...wire, version }))).toThrow(/format\/version/);
  }
  wire.workspace.viewState.views[0].subject.object = 'missing';
  expect(() => decodeFieldRecipe(JSON.stringify(wire))).toThrow(/Unknown output object/);
  expect(() => decodeFieldRecipe('{')).toThrow();
});

test('a recipe naming a removed preset loads as a Custom look with its settings intact', () => {
  const { document, workspace } = fixture();
  const look = patchLook(createLook('recommended', createScene('ring', 51)), {
    effects: { bloom: { line: 22, tint: '#ff00aa' } },
  });
  const saved = encodeFieldRecipe(document, withViewLook(workspace, [0], look, 'art-neon'));
  const loaded = decodeFieldRecipe(saved).workspace.viewState.views[0];
  expect(lookPresets.some((preset) => preset.id === loaded.lookId)).toBe(false);
  expect(loaded.lookId).toBe('art-neon');
  expect(loaded.look.effects?.bloom).toEqual({ line: 22, tint: '#ff00aa' });
});

test('a Look in the old flat shape, and a view with the old binding, are refused', () => {
  const { document, workspace } = fixture();
  const wire = () => JSON.parse(encodeFieldRecipe(document, workspace));
  const flat = wire();
  flat.workspace.viewState.views[0].look = { shading: 'heatmap', palette: 'viridis', colorRange: 'field' };
  expect(() => decodeFieldRecipe(JSON.stringify(flat))).toThrow();
  const bound = wire();
  const view = bound.workspace.viewState.views[0];
  view.binding = { kind: 'scalar', output: view.subject, policy: view.policies[0]?.policy };
  delete view.subject;
  delete view.policies;
  expect(() => decodeFieldRecipe(JSON.stringify(bound))).toThrow();
});

test('a quantum grid recipe with missing or unknown params is refused', () => {
  const scene = createQuantumScene('quantum-double-slit');
  const refused = (change: (params: Record<string, unknown>) => void) => {
    const wire = JSON.parse(encodeFieldRecipe(scene.document, scene.workspace));
    const visit = (node: {
      kind?: string;
      grid?: { params: Record<string, unknown> };
      children?: unknown[];
    }) => {
      if (node.kind === 'grid') {
        change(node.grid!.params);
      }
      (node.children as (typeof node)[] | undefined)?.forEach(visit);
    };
    visit(wire.scene.root);
    return () => decodeFieldRecipe(JSON.stringify(wire));
  };
  expect(refused((params) => delete params.screenX)).toThrow(/Quantum params requires exactly/);
  expect(
    refused((params) => {
      params.bogus = 1;
    }),
  ).toThrow(/Quantum params requires exactly/);
});

test('derive refs round-trip through a recipe, and a saved projection ref is refused', () => {
  const signed = createSignedOrbitalScene(17),
    flow = createFlowVortexScene(17);
  for (const { document, workspace } of [signed, flow]) {
    const text = encodeFieldRecipe(document, workspace);
    const decoded = decodeFieldRecipe(text);
    expect(decoded.workspace).toEqual(workspace);
    expect(encodeFieldRecipe(decoded.document, decoded.workspace)).toBe(text);
  }
  const text = encodeFieldRecipe(signed.document, signed.workspace);
  expect(text).toContain('"derive":[{"op":"signed-amplitude","referencePhase":0}]');
  const old = text.replaceAll(
    '"derive":[{"op":"signed-amplitude","referencePhase":0}]',
    '"projection":{"kind":"signed-amplitude","referencePhase":0}',
  );
  expect(() => decodeFieldRecipe(old)).toThrow();
});

test('a saved non-named ref that stores its kind is refused, in a view and in a group child output', () => {
  const { document, workspace } = createFlowVortexScene(17),
    text = encodeFieldRecipe(document, workspace);
  const child = '"output":"velocity","derive":[{"op":"magnitude"}]',
    view = text.match(/"output":\{"object":"[^"]+",("output":"velocity"),"meaning":"velocity"\}/)!;
  expect(() => decodeFieldRecipe(text)).not.toThrow();
  expect(() => decodeFieldRecipe(text.replace(child, `"kind":"scalar",${child}`))).toThrow();
  expect(() =>
    decodeFieldRecipe(text.replace(view[0], view[0].replace(view[1], `"kind":"vector",${view[1]}`))),
  ).toThrow();
});

test('an emitter repeat round-trips a recipe and a once emitter keeps no repeat key', () => {
  const { document, workspace } = createFieldScene('wave-pulses', 17),
    decoded = decodeFieldRecipe(encodeFieldRecipe(document, workspace)),
    json = JSON.stringify(decoded.document);
  expect(json.match(/"repeat":10/g)).toHaveLength(3);
  const steady = createFieldScene('wifi-router', 17);
  expect(
    JSON.stringify(decodeFieldRecipe(encodeFieldRecipe(steady.document, steady.workspace)).document),
  ).not.toContain('repeat');
});
