import { expect, test } from 'vite-plus/test';

import { createLook, lookPresets } from '../looks';
import { identityOrbitalOrientation, xyOrbitalSlice, type Vec3 } from '../model/complex-field';
import type { FieldDocument, FieldGroupDefinition, FieldObjectDefinition } from '../model/field-document';
import { decodeExplorerRecipe, decodeFieldRecipe, encodeFieldRecipe } from '../model/field-recipe';
import { createFlowVortexScene, createQuantumScene, createSignedOrbitalScene } from '../model/field-scenes';
import {
  defaultMainWorkspace,
  defaultScalarPolicy,
  withAddedView,
  withSelectedOutput,
  withViewLook,
  withViewPolicy,
  type MainWorkspace,
} from '../model/field-workspace';
import { scalarObjectDefaults } from '../model/scalar-document';
import { convertSceneDefinition } from '../model/scene-document';
import { complexTermBytes, packComplexProducer } from '../runtime/complex-plan';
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
    format: 'nablab',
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

test('the grid upscale Look setting round-trips a recipe, an absent one stays absent, and an unknown one is refused', () => {
  const { document, workspace } = fixture();
  const withUpscale = (gridUpscale: string | undefined): MainWorkspace => {
    const wire = JSON.parse(JSON.stringify(workspace));
    wire.modes.living.views[0].look.gridUpscale = gridUpscale;
    return wire;
  };
  const look = (decoded: ReturnType<typeof decodeFieldRecipe>) =>
    decoded.workspace.modes.living.views[0].look;
  expect(look(decodeFieldRecipe(encodeFieldRecipe(document, withUpscale('catmull-rom')))).gridUpscale).toBe(
    'catmull-rom',
  );
  expect(
    look(decodeFieldRecipe(encodeFieldRecipe(document, withUpscale(undefined)))).gridUpscale,
  ).toBeUndefined();
  expect(() => encodeFieldRecipe(document, withUpscale('lanczos'))).toThrow();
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
  wire.workspace.modes.living.views[0].binding.output.object = '$paint';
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

type Raw = Record<string, any>;
/** The workspace as saved before views (fx-3ti): primary/comparison, one Look per mode, global policies and grid. */
function savedBeforeViews(document: FieldDocument, workspace: MainWorkspace): Raw {
  const wire = JSON.parse(encodeFieldRecipe(document, workspace)),
    saved = wire.workspace;
  const unbound = ({ policy: _policy, ...binding }: Raw) => binding;
  saved.scalarPolicies = [];
  for (const mode of Object.values(saved.modes) as Raw[]) {
    const [a, b] = mode.views as Raw[];
    for (const view of mode.views as Raw[]) {
      if (view.binding.kind === 'scalar') {
        saved.scalarPolicies.push({ output: view.binding.output, ...view.binding.policy });
      }
    }
    mode.primary = unbound(a.binding);
    mode.comparison = b ? unbound(b.binding) : null;
    mode.look = a.look;
    mode.lookId = a.lookId;
    mode.inspectedCell = mode.inspectedCell && {
      output: mode.views.find((view: Raw) => view.id === mode.inspectedCell.view).binding.output,
      cell: mode.inspectedCell.cell,
    };
    saved.preferredAnalysisSamples = a.samples;
    delete mode.views;
  }
  return wire;
}

test('a recipe saved before Auto remembered loads its averaging as attack, with hold and memory defaulted', () => {
  const { document, workspace } = fixture();
  const wire = savedBeforeViews(document, workspace);
  expect(wire.workspace.scalarPolicies.length).toBeGreaterThan(0);
  for (const policy of wire.workspace.scalarPolicies) {
    policy.averagingSeconds = 0.75;
    delete policy.attackSeconds;
    delete policy.holdSeconds;
    delete policy.memorySeconds;
  }
  const decoded = decodeFieldRecipe(JSON.stringify(wire));
  for (const mode of [decoded.workspace.modes.painted, decoded.workspace.modes.living]) {
    const binding = mode.views[0].binding;
    expect(binding.kind === 'scalar' && binding.policy).toMatchObject({
      attackSeconds: 0.75,
      holdSeconds: 3,
      memorySeconds: 10,
    });
    expect(binding.kind === 'scalar' && binding.policy).not.toHaveProperty('averagingSeconds');
  }
  expect(decodeExplorerRecipe(JSON.stringify(wire)).kind).toBe('field-v2');
});

test('a recipe saved before views opens with A and B, each with its own policy, Look and grid settings', () => {
  const { document, workspace } = fixture();
  const living = workspace.modes.living.views[0],
    output = living.binding.output;
  const live = document.root.children[1] as FieldGroupDefinition,
    scene = live.children[0] as FieldGroupDefinition;
  const other = { ...output, object: scene.children[0].id } as typeof output;
  const added = withAddedView(
    withViewPolicy(workspace, [0], (view) => ({ ...view.binding.policy, threshold: 0.9 })),
    0,
  )!;
  const wire = savedBeforeViews(document, withSelectedOutput(added.workspace, [added.id], other));
  const saved = wire.workspace;
  // An unshown output's policy is dropped; B's shading becomes its own Look.
  saved.scalarPolicies.push({ ...defaultScalarPolicy(), output: { ...output, object: 'gone' } });
  saved.modes.living.comparison.shadingOverride = 'mix';
  Object.assign(saved, { fixedGrid: true, xray: true, preferredAnalysisSamples: 96 });
  saved.modes.living.inspectedCell = { output: other, cell: [2, 3] };
  saved.probes = {
    point: { output: other, position: [0.25, 0.5] },
    line: { output: { ...output, object: 'gone' }, start: [0, 0], end: [1, 1] },
    recording: true,
  };
  const decoded = decodeFieldRecipe(JSON.stringify(wire)).workspace;
  const [a, b] = decoded.modes.living.views;
  expect(decoded.modes.living.views).toHaveLength(2);
  expect(a).toMatchObject({ id: 0, lookId: living.lookId, samples: 96, fixedGrid: true, xray: true });
  expect(a.binding).toMatchObject({ output, policy: { threshold: 0.9 } });
  expect(b).toMatchObject({ id: 1, lookId: 'custom', look: { shading: 'mix' }, samples: 96, xray: true });
  expect(b.binding).toMatchObject({
    output: other,
    contourMode: 'marching-squares',
    policy: defaultScalarPolicy(),
  });
  expect(decoded.modes.painted.views[0]).toMatchObject({ xray: true, fixedGrid: true });
  expect(decoded.modes.living.inspectedCell).toEqual({ view: 1, cell: [2, 3] });
  expect(decoded.probes).toEqual({ point: { view: 1, position: [0.25, 0.5] }, line: null, recording: true });
  for (const key of ['scalarPolicies', 'preferredAnalysisSamples', 'fixedGrid', 'xray']) {
    expect(decoded).not.toHaveProperty(key);
  }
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
  Object.assign(wire.workspace.modes.living.views[0].binding.appearance, {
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
  const saved = encodeFieldRecipe(document, withViewLook(workspace, [0], look, 'art-neon'));
  const loaded = decodeFieldRecipe(saved).workspace.modes.living.views[0];
  expect(lookPresets.some((preset) => preset.id === loaded.lookId)).toBe(false);
  expect(loaded.lookId).toBe('art-neon');
  expect(loaded.look).toMatchObject({ bloom: true, bloomLine: 22, bloomTint: '#ff00aa' });
});

/** The packing before the screen became the slice (fx-9ednq): slice axes and orientation as separate saved turns. */
function oldRecords(
  slice: { originBohr: Vec3; right: Vec3; up: Vec3; bohrPerLocalUnit: number },
  orientation: readonly Vec3[],
  frame: { x: number; y: number; size: number; rotation: number },
): Float32Array {
  const size = frame.size,
    c = Math.cos(frame.rotation) / size,
    s = Math.sin(frame.rotation) / size,
    lo = [-c * frame.x - s * frame.y, s * frame.x - c * frame.y],
    b = slice.bohrPerLocalUnit;
  const back = (p: readonly number[]) =>
    orientation.map((axis) => axis[0] * p[0] + axis[1] * p[1] + axis[2] * p[2]);
  const along = (a: number, d: number) => [0, 1, 2].map((i) => b * (slice.right[i] * a + slice.up[i] * d));
  const origin = back(
      [0, 1, 2].map((i) => slice.originBohr[i] + b * (slice.right[i] * lo[0] - slice.up[i] * lo[1])),
    ),
    dx = back(along(c, s)),
    dy = back(along(s, -c));
  return Float32Array.from([...origin, 0, ...dx, 0, ...dy, 0]);
}
const packedVectors = (records: ArrayBuffer): Float32Array =>
  new Float32Array(records, 32, 12).slice().map((value, i) => (i % 4 === 3 ? 0 : value));

test('a recipe saved with a slice plane opens to the packing it had: exact when aligned, within f32 rounding when oblique', () => {
  expect(complexTermBytes).toBe(80);
  const turn = (a: number): Vec3[] => [
    [Math.cos(a), Math.sin(a), 0],
    [-Math.sin(a), Math.cos(a), 0],
    [0, 0, 1],
  ];
  const aligned: Vec3[] = [
      [0, 1, 0],
      [0, 0, 1],
      [1, 0, 0],
    ],
    oblique = { right: [2 / 3, 2 / 3, 1 / 3] as Vec3, up: [-1 / 3, 2 / 3, -2 / 3] as Vec3 };
  const frames = [
    { x: 0.5, y: 0.5, size: 1, rotation: 0 },
    { x: 0.3, y: 0.6, size: 0.75, rotation: Math.PI / 2 },
    { x: 0.7, y: 0.2, size: 0.5, rotation: 0.4 },
  ];
  const cases: { right: Vec3; up: Vec3; orientation: Vec3[]; exact: boolean }[] = [
    {
      right: [1, 0, 0],
      up: [0, 0, 1],
      orientation: [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ],
      exact: true,
    },
    { right: [0, 1, 0], up: [0, 0, 1], orientation: aligned, exact: true },
    { right: [0, -1, 0], up: [1, 0, 0], orientation: aligned, exact: true },
    { ...oblique, orientation: turn(0.6), exact: false },
    { ...oblique, orientation: aligned, exact: false },
  ];
  for (const { right, up, orientation, exact } of cases) {
    const { document, workspace } = fixture();
    const saved = JSON.parse(encodeFieldRecipe(document, workspace));
    const old = { originBohr: [1, -2, 3] as Vec3, right, up, bohrPerLocalUnit: 3 };
    const orbital = JSON.stringify(saved).includes('"orbital"');
    expect(orbital).toBe(true);
    const visit = (node: any) => {
      if (node.producer?.kind === 'orbital') {
        node.producer.slice = old;
        node.producer.orientation = orientation;
      }
      node.children?.forEach(visit);
    };
    visit(saved.scene.root);
    const decoded = decodeFieldRecipe(JSON.stringify(saved));
    let producer: any;
    const find = (node: any) => {
      producer = node.producer?.kind === 'orbital' ? node.producer : producer;
      node.children?.forEach(find);
    };
    find(decoded.document.root);
    expect(producer.slice.right).toBeUndefined();
    for (const frame of frames) {
      const now = packedVectors(packComplexProducer(producer, frame, 0).records),
        before = oldRecords(old, orientation, frame);
      if (exact) {
        expect([...now].map((v) => v + 0)).toEqual([...before].map((v) => v + 0));
      } else {
        before.forEach((value, i) => expect(now[i]).toBeCloseTo(value, 4));
      }
    }
  }
});

/** A quantum scene's recipe as saved before the detector screen, averaging and flux params (fx-qvlq2). */
function savedQuantum(mutate?: (params: Record<string, unknown>) => void) {
  const scene = createQuantumScene('quantum-double-slit');
  const wire = JSON.parse(encodeFieldRecipe(scene.document, scene.workspace));
  const visit = (node: {
    kind?: string;
    grid?: { params: Record<string, unknown> };
    children?: unknown[];
  }) => {
    if (node.kind === 'grid') {
      for (const key of ['screenX', 'fireRepeatedly', 'averaging', 'flux', 'solenoidX', 'solenoidY']) {
        delete node.grid!.params[key];
      }
      mutate?.(node.grid!.params);
    }
    (node.children as (typeof node)[] | undefined)?.forEach(visit);
  };
  visit(wire.scene.root);
  return { scene, saved: JSON.stringify(wire) };
}

test('a quantum grid saved before the screen, averaging and flux params opens with their defaults', () => {
  const { scene, saved } = savedQuantum();
  expect(decodeFieldRecipe(saved).document).toEqual(scene.document);
});

test('a quantum grid with an unknown param still fails to open', () => {
  const { saved } = savedQuantum((params) => {
    params.bogus = 1;
  });
  expect(() => decodeFieldRecipe(saved)).toThrow(/Quantum params requires exactly/);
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
