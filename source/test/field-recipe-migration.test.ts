import { expect, test } from 'vite-plus/test';

import { sourceColorHex } from '../colors';
import { createLook } from '../looks';
import type { FieldDocument, FieldGroupDefinition, FieldObjectDefinition } from '../model/field-document';
import { decodeExplorerRecipe, decodeFieldRecipe, encodeFieldRecipe } from '../model/field-recipe';
import { migrateScalarRecipe } from '../model/field-recipe-migration';
import { defaultMainWorkspace, validateMainWorkspaceBindings } from '../model/field-workspace';
import { decodeScalarRecipe, scalarObjectDefaults, type ScalarDocument } from '../model/scalar-document';
import { convertSceneDefinition } from '../model/scene-document';
import { advanceSpatialState, createSpatialState } from '../runtime/spatial-state';
import { createScene } from '../scenes';
import {
  createGaussianDocument,
  createPaintedSaddleDocument,
  defaultScalarWorkspace,
  encodeScalarRecipe,
} from './fixtures/scalar-recipe';

function fixture(samples = 2) {
  const scene = createScene('droplets'),
    scalar = convertSceneDefinition(scene).root;
  const group = (id: string, children: readonly FieldObjectDefinition[]): FieldGroupDefinition => ({
    ...scalarObjectDefaults(id),
    kind: 'group',
    motion: { mode: 'still' },
    memberMotion: { mode: 'still' },
    aggregate: null,
    children,
  });
  const painted: FieldObjectDefinition = {
    ...scalarObjectDefaults('$paint'),
    kind: 'field',
    motion: { mode: 'still' },
    gain: 1,
    offset: 0,
    producer: { kind: 'painted', samples, values: Array(samples ** 2).fill(0.123456789012345) },
  };
  const document: FieldDocument = {
    format: 'field-explorer',
    version: 2,
    root: group('$doc', [painted, group('$live', [scalar])]),
  };
  const look = createLook('recommended', scene);
  const workspace = defaultMainWorkspace(
    { painted: '$paint', living: '$live', scalarAggregate: scalar.id },
    { painted: look, living: look },
  );
  return { document, workspace, painted };
}
function imported(document = createGaussianDocument()) {
  return decodeScalarRecipe(encodeScalarRecipe(document));
}
function index(document: FieldDocument) {
  const nodes = new Map<string, FieldObjectDefinition>();
  const visit = (node: FieldObjectDefinition): void => {
    nodes.set(node.id, node);
    if (node.kind === 'group') {
      node.children.forEach(visit);
    }
  };
  visit(document.root);
  return nodes;
}

test('remaps only incoming retained-wrapper/history collisions and protects untouched incoming ids', () => {
  const retained = fixture(),
    base = createGaussianDocument();
  const document: ScalarDocument = {
    ...base,
    root: {
      ...base.root,
      id: '$doc',
      children: [
        { ...base.root.children[0], id: '$paint' },
        {
          ...base.root.children[0],
          id: '$paint~import-1',
          kind: 'group',
          children: [],
          aggregate: { kind: 'scalar', method: 'sum', gain: 1, offset: 0 },
          memberMotion: { mode: 'still' },
        },
      ],
    },
    selectedField: { object: '$doc', kind: 'scalar', output: 'value' },
  };
  const result = migrateScalarRecipe(
    imported(document),
    retained.document,
    retained.workspace,
    new Set(['blob']),
  );
  const nodes = index(result.document);
  expect(result.workspace.experiments.scalarAggregate).toBe('$doc~import-1');
  expect(nodes.has('$paint~import-2')).toBe(true);
  expect(nodes.has('$paint~import-1')).toBe(true);
  expect(nodes.has('blob~import-1')).toBe(true);
  expect(result.workspace.modes.living.views[0].binding.output.object).toBe('$doc~import-1');
  const unchanged = migrateScalarRecipe(imported(), retained.document, retained.workspace);
  expect(unchanged.workspace.experiments.scalarAggregate).toBe('root');
  expect(index(unchanged.document).has('blob')).toBe(true);
  validateMainWorkspaceBindings(result.document, result.workspace);
});

test('retains the authored 1024 Painted payload, wrapper ids, workspace and policy without aliasing incoming data', () => {
  const retained = fixture(1024),
    incoming = imported(createPaintedSaddleDocument());
  const result = migrateScalarRecipe(incoming, retained.document, retained.workspace);
  expect(index(result.document).get('$paint')).toBe(retained.painted);
  expect(result.document.root.id).toBe(retained.document.root.id);
  expect(result.workspace.experiments.living).toBe('$live');
  expect(result.workspace.modes.painted).toEqual(retained.workspace.modes.painted);
  expect(result.workspace.modes.painted).not.toBe(retained.workspace.modes.painted);
  const incomingPaint = index(result.document).get('painted');
  expect(incomingPaint?.kind).toBe('field');
  if (incomingPaint?.kind !== 'field' || incomingPaint.producer.kind !== 'painted') {
    throw Error('Missing paint');
  }
  expect(incomingPaint.producer.values).toEqual([1, 0, 0, 1]);
  expect(incomingPaint.producer).not.toBe(
    (incoming.document.root.children[0] as { producer: unknown }).producer,
  );
  const original = incoming.document.root.children[0];
  if (original.kind !== 'field' || original.producer.kind !== 'painted') {
    throw Error('Missing original paint');
  }
  expect(incomingPaint.producer.values).not.toBe(original.producer.values);
  incomingPaint.producer.values.forEach((value, i) => expect(value).toBe([1, 0, 0, 1][i]));
  expect(result.workspace.modes.painted.views[0].binding).toEqual(
    retained.workspace.modes.painted.views[0].binding,
  );
});

test('preserves all V1 workspace precision and maps bindings, with imported provenance and cleared stale override', () => {
  const retained = fixture(),
    document = createGaussianDocument();
  const incoming = decodeScalarRecipe(
    encodeScalarRecipe(
      { ...document, samples: 17, selectedField: { kind: 'scalar', output: 'value', object: 'blob' } },
      {
        ...defaultScalarWorkspace(),
        shading: 'fill',
        palette: 'batlow',
        threshold: {
          level: 0.123456789012345,
          min: -0.987654321098765,
          max: 1.987654321098765,
          automatic: false,
          averagingSeconds: 1.123456789012345,
        },
        ambiguity: 'low',
        speed: 1.987654321098765,
        playing: false,
        grid: true,
        values: true,
        contour: false,
        fixedColorBounds: { min: -0.123456789012345, max: 9.987654321098764 },
        probes: {
          point: [0.123456789012345, 0.9],
          line: [
            [0, 0],
            [1, 1],
          ],
          recording: true,
        },
      },
    ),
  );
  const result = migrateScalarRecipe(incoming, retained.document, {
    ...retained.workspace,
    analysisPresetOverride: { preset: 'contour-lab', samples: 17 },
  });
  const mode = result.workspace.modes.living,
    view = mode.views[0],
    look = view.look,
    binding = view.binding;
  if (binding.kind !== 'scalar') {
    throw Error('Expected a scalar view');
  }
  const policy = binding.policy;
  expect(binding.output.object).toBe('blob');
  expect(mode.provenance).toEqual({ kind: 'authored', origin: 'imported' });
  expect(look.shading).toBe('solid');
  expect(look.colorRange).toBe('fixed');
  expect(look.fixedColorBounds).toEqual(incoming.workspace.fixedColorBounds);
  expect(look.overlays).toEqual({
    contour: false,
    grid: true,
    values: true,
    points: false,
    markers: false,
    orbitPaths: false,
  });
  expect(policy).toMatchObject({
    threshold: incoming.workspace.threshold.level,
    bounds: { min: incoming.workspace.threshold.min, max: incoming.workspace.threshold.max },
    autoThreshold: false,
    attackSeconds: incoming.workspace.threshold.averagingSeconds,
    holdSeconds: 3,
    memorySeconds: 10,
    ambiguity: 'low',
  });
  expect(result.workspace.playback).toEqual({ playing: false, speed: incoming.workspace.speed });
  expect(view.samples).toBe(17);
  expect(result.workspace.analysisPresetOverride).toBeUndefined();
  expect(result.workspace.probes.point).toEqual({
    view: view.id,
    position: [0.123456789012345, 0.9],
  });
  expect(result.workspace.probes.recording).toBe(true);
  expect(result.workspace.probes.point?.position).not.toBe(incoming.workspace.probes!.point);
  const decoded = decodeFieldRecipe(encodeFieldRecipe(result.document, result.workspace));
  expect(decoded).toEqual(result);
  expect(decodeExplorerRecipe(encodeFieldRecipe(result.document, result.workspace)).kind).toBe('field-v2');
});

test('imports an organization-only V1 root with a remapped selected leaf and untouched retained Painted data', () => {
  const retained = fixture(7),
    base = createGaussianDocument(),
    sourceGroup = base.root.children[0];
  if (sourceGroup.kind !== 'group') {
    throw Error('Fixture group required');
  }
  const sourceLeaf = sourceGroup.children[0];
  if (sourceLeaf.kind !== 'field' || sourceLeaf.producer.kind !== 'influence') {
    throw Error('Fixture scalar field required');
  }
  const { motionKey: _discardedMotionKey, ...leafWithoutMotionKey } = sourceLeaf;
  const selectedLeaf = {
      ...leafWithoutMotionKey,
      id: '$paint',
      gain: 0.123456789012345,
      offset: -0.987654321098765,
      producer: { ...sourceLeaf.producer, softness: 0.234567890123456 },
    },
    movingLeaf = {
      ...sourceLeaf,
      id: 'motion-record',
      motionKey: 'motion-record',
      frame: { ...sourceLeaf.frame, x: 0.234567890123456 },
    };
  const importedDocument: ScalarDocument = {
    ...base,
    samples: 37,
    selectedField: { object: '$paint', kind: 'scalar', output: 'value' },
    root: {
      ...base.root,
      id: '$doc',
      aggregate: null,
      children: [
        {
          ...sourceGroup,
          id: '$live',
          aggregate: null,
          children: [selectedLeaf, movingLeaf],
        },
      ],
    },
  };
  const incoming = decodeScalarRecipe(
    encodeScalarRecipe(importedDocument, {
      ...defaultScalarWorkspace(),
      threshold: {
        ...defaultScalarWorkspace().threshold,
        level: 0.345678901234567,
        min: -1.23456789012345,
        max: 2.34567890123456,
      },
    }),
  );
  expect(incoming.document.root.aggregate).toBeNull();

  const result = migrateScalarRecipe(
    incoming,
    retained.document,
    retained.workspace,
    new Set(['motion-record']),
  );
  const nodes = index(result.document),
    remappedSelected = nodes.get('$paint~import-1'),
    remappedMotion = nodes.get('motion-record~import-1');
  expect(result.workspace.experiments.scalarAggregate).toBeNull();
  expect(result.workspace.modes.living.views[0].binding).toMatchObject({
    kind: 'scalar',
    output: { object: '$paint~import-1', kind: 'scalar', output: 'value' },
    policy: {
      threshold: 0.345678901234567,
      bounds: { min: -1.23456789012345, max: 2.34567890123456 },
    },
  });
  expect(remappedSelected).toMatchObject({
    motionKey: '$paint',
    gain: 0.123456789012345,
    offset: -0.987654321098765,
    producer: { kind: 'influence', softness: 0.234567890123456 },
  });
  expect(remappedSelected?.kind === 'field' && remappedSelected.color).toBe(sourceColorHex({ id: '$paint' }));
  expect(remappedMotion).toMatchObject({ motionKey: 'motion-record', frame: { x: 0.234567890123456 } });
  expect(remappedMotion?.kind === 'field' && remappedMotion.color).toBe(
    sourceColorHex({ id: 'motion-record' }),
  );
  expect(result.document.root.children[0]).toBe(retained.painted);
  expect(retained.painted.kind === 'field' && retained.painted.producer.kind === 'painted');
  if (retained.painted.kind !== 'field' || retained.painted.producer.kind !== 'painted') {
    throw Error('Retained Painted field is missing');
  }
  expect(retained.painted.producer.values).toEqual(Array(49).fill(0.123456789012345));
});

test('absent new workspace settings use canonical defaults, independent of previous Living settings', () => {
  const retained = fixture(),
    wire = JSON.parse(encodeScalarRecipe(createGaussianDocument()));
  delete wire.workspace.fixedColorBounds;
  delete wire.workspace.grid;
  delete wire.workspace.values;
  const incoming = decodeScalarRecipe(JSON.stringify(wire));
  const result = migrateScalarRecipe(incoming, retained.document, {
    ...retained.workspace,
    camera: { x: 0.2, y: 0.8, zoom: 7 },
    tool: 'edit',
    keepCurrentLook: true,
    selection: [],
  });
  expect(result.workspace.camera).toEqual({ x: 0.5, y: 0.5, zoom: 1 });
  expect(result.workspace.tool).toBe('pan');
  expect(result.workspace.keepCurrentLook).toBe(false);
  expect(result.workspace.modes.living.views).toHaveLength(1);
  expect(result.workspace.modes.living.inspectedCell).toBeNull();
  expect(result.workspace.modes.living.views[0]).toMatchObject({
    look: {
      colorRange: 'fixed',
      cyclicIntensity: 'validity',
      fixedColorBounds: { min: 0, max: 1 },
      levelCount: 8,
      arrowDensity: 3,
      mixMode: 'weighted',
      levels: false,
      gradient: false,
      overlays: { grid: false, values: false },
    },
  });
  expect(result.workspace.modes.living.views[0].binding).toMatchObject({
    policy: { autoRule: 'otsu', autoFraction: 0.5, rangeMode: 'auto' },
  });
  expect(result.workspace.probes).toEqual({ point: null, line: null, recording: false });
});

test('materializes original colors and motion identity before collision rename and preserves deterministic Wander', () => {
  const retained = fixture(),
    base = createGaussianDocument(),
    moving = base.root.children[0];
  if (moving.kind !== 'group') {
    throw Error('Fixture group required');
  }
  const leaf = moving.children[0];
  const document: ScalarDocument = {
    ...base,
    root: {
      ...base.root,
      children: [
        {
          ...moving,
          memberMotion: { mode: 'wander' },
          motion: { mode: 'still' },
          children: [{ ...leaf, id: '$paint' }],
        },
      ],
    },
  };
  const result = migrateScalarRecipe(imported(document), retained.document, retained.workspace);
  const renamed = index(result.document).get('$paint~import-1');
  expect(renamed?.motionKey).toBe('$paint');
  expect(renamed?.kind === 'field' && renamed.color).toBe(sourceColorHex({ id: '$paint' }));
  let before = createSpatialState(document.root),
    after = createSpatialState(result.document.root);
  for (let i = 0; i < 8; i++) {
    before = advanceSpatialState(document.root, before, 1 / 60);
    after = advanceSpatialState(result.document.root, after, 1 / 60, undefined, '$live');
  }
  expect(after.poses['$paint~import-1']).toEqual(before.poses.$paint);
});

test('custom code including disabled producers remains inert and staged with final remapped ids', () => {
  const retained = fixture(),
    base = createGaussianDocument();
  const code = '(x,y) => { throw new Error("must never execute during migration") }';
  const document: ScalarDocument = {
    ...base,
    root: {
      ...base.root,
      children: [
        {
          ...scalarObjectDefaults('$paint'),
          enabled: false,
          kind: 'field',
          gain: 1,
          offset: 0,
          producer: { kind: 'influence', formula: 'custom', code, softness: 0.12 },
        },
      ],
    },
  };
  const result = migrateScalarRecipe(imported(document), retained.document, retained.workspace);
  expect(result.customCode).toEqual([{ id: '$paint~import-1', code }]);
  expect(decodeFieldRecipe(encodeFieldRecipe(result.document, result.workspace))).toEqual(result);
});

test('rejects malformed programmatic imports atomically through existing validation owners', () => {
  const retained = fixture(),
    incoming = imported();
  const before = encodeFieldRecipe(retained.document, retained.workspace);
  expect(() =>
    migrateScalarRecipe(
      { ...incoming, document: { ...incoming.document, samples: NaN } },
      retained.document,
      retained.workspace,
    ),
  ).toThrow();
  expect(() =>
    migrateScalarRecipe(
      { ...incoming, workspace: { ...incoming.workspace, speed: Infinity } },
      retained.document,
      retained.workspace,
    ),
  ).toThrow();
  expect(encodeFieldRecipe(retained.document, retained.workspace)).toBe(before);
});

test('remaps child-output selection keys and all selected/probe/policy references together', () => {
  const retained = fixture(),
    base = createGaussianDocument();
  const leaf = {
    ...scalarObjectDefaults('$paint'),
    kind: 'field' as const,
    motionKey: 'prior-identity',
    gain: 0.123456789012345,
    offset: -0.123456789012345,
    producer: { kind: 'influence' as const, formula: 'blob', code: '', softness: 0.123456789012345 },
  };
  // Spread from a variable: an inline literal would trip excess-property checks on the legacy aggregate shape.
  const withChildOutputs = { childOutputs: { $paint: { kind: 'scalar', output: 'value' } } };
  const document: ScalarDocument = {
    ...base,
    selectedField: { object: '$paint', kind: 'scalar', output: 'value' },
    root: {
      ...base.root,
      aggregate: { ...base.root.aggregate!, ...withChildOutputs },
      children: [leaf],
    },
  };
  const incoming = decodeScalarRecipe(
    encodeScalarRecipe(
      { ...document, root: { ...document.root, children: [{ ...leaf, motionKey: undefined }] } },
      {
        ...defaultScalarWorkspace(),
        probes: {
          point: [0.1, 0.2],
          line: [
            [0.3, 0.4],
            [0.5, 0.6],
          ],
          recording: true,
        },
      },
    ),
  );
  // V1 cannot export an override, but the shared spatial validator admits an already decoded one.
  const withMotion = {
    ...incoming,
    document: { ...incoming.document, root: { ...incoming.document.root, children: [leaf] } },
  };
  const result = migrateScalarRecipe(withMotion, retained.document, retained.workspace);
  const scalarAggregate = result.workspace.experiments.scalarAggregate;
  if (scalarAggregate === null) {
    throw Error('Expected designated scalar aggregate');
  }
  const scalar = index(result.document).get(scalarAggregate);
  expect(scalar?.kind === 'group' && scalar.aggregate?.childOutputs).toEqual({
    '$paint~import-1': { kind: 'scalar', output: 'value' },
  });
  expect(result.workspace.modes.living.views[0].binding.output.object).toBe('$paint~import-1');
  expect(result.workspace.probes.point?.view).toBe(result.workspace.modes.living.views[0].id);
  expect(result.workspace.probes.line?.view).toBe(result.workspace.modes.living.views[0].id);
  expect(index(result.document).get('$paint~import-1')).toMatchObject({
    motionKey: 'prior-identity',
    gain: leaf.gain,
    offset: leaf.offset,
    producer: leaf.producer,
  });
  expect(decodeFieldRecipe(encodeFieldRecipe(result.document, result.workspace))).toEqual(result);
});

test('handles maximum-length colliding ids deterministically within the existing id budget', () => {
  const retained = fixture(),
    base = createGaussianDocument(),
    id = 'x'.repeat(128);
  const incoming = imported({
    ...base,
    root: { ...base.root, id },
    selectedField: { object: id, kind: 'scalar', output: 'value' },
  });
  const result = migrateScalarRecipe(incoming, retained.document, retained.workspace, new Set([id]));
  const scalarAggregate = result.workspace.experiments.scalarAggregate;
  if (scalarAggregate === null) {
    throw Error('Expected designated scalar aggregate');
  }
  expect(scalarAggregate).toHaveLength(128);
  expect(scalarAggregate.endsWith('~import-1')).toBe(true);
  expect(migrateScalarRecipe(incoming, retained.document, retained.workspace, new Set([id]))).toEqual(result);
});
