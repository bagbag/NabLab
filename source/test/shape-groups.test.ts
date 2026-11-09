import { expect, test } from 'vite-plus/test';

import {
  validateFieldDocument,
  type FieldAggregate,
  type FieldDocument,
  type FieldGroupDefinition,
  type FieldObjectDefinition,
} from '../model/field-document';
import { applyFieldEdits } from '../model/field-edits';
import { decodeFieldRecipe, encodeFieldRecipe } from '../model/field-recipe';
import { createShapeUnionScene } from '../model/field-scenes';
import { squareLattice } from '../model/lattice';
import { scalarObjectDefaults } from '../model/scalar-document';
import { pointContributions } from '../runtime/field-contributions';
import { FIELD_GPU_SAMPLE_ABI } from '../runtime/field-gpu-layout';
import { createOrderedFieldProgram, prepareFieldProgram } from '../runtime/field-plan';
import { prepareFieldDisplayWgsl, prepareFieldWgsl } from '../runtime/field-wgsl';
import { createSpatialState } from '../runtime/spatial-state';

const scene = createShapeUnionScene();
const refs = scene.workspace.experiments;

function shapesGroup(document = scene.document): FieldGroupDefinition {
  const living = document.root.children[1] as FieldGroupDefinition;
  return living.children[0] as FieldGroupDefinition;
}

/** The scene with the shape group's children replaced. */
function withShapes(
  children: readonly FieldObjectDefinition[],
  patch: Partial<FieldGroupDefinition> = {},
): FieldDocument {
  const living = scene.document.root.children[1] as FieldGroupDefinition;
  const shapes = { ...shapesGroup(), ...patch, children };
  return {
    ...scene.document,
    root: {
      ...scene.document.root,
      children: [scene.document.root.children[0], { ...living, children: [shapes] }],
    },
  };
}

function shapeGroup(id: string, method: 'union' | 'intersection' | 'cut', children: FieldObjectDefinition[]) {
  return {
    ...scalarObjectDefaults(id),
    kind: 'group',
    children,
    memberMotion: { mode: 'still' },
    aggregate: {
      kind: 'scalar',
      method,
      units: 'world',
      gain: 1,
      offset: 0,
      blend: { width: 0.01, profile: 'cubic' },
    },
  } satisfies FieldGroupDefinition;
}

function program(document: FieldDocument, object = 'shapes') {
  const admitted = validateFieldDocument(document, refs);
  return createOrderedFieldProgram(document, admitted, refs, 'living', [
    { ref: { object, kind: 'scalar', output: 'value' }, lattice: squareLattice(9) },
  ]);
}

/** Operand object ids of a reducer, in order. */
function operands(document: FieldDocument, object = 'shapes') {
  const built = program(document, object),
    reducer = built.instructions.find((instruction) => instruction.id === object)!;
  return 'operands' in reducer
    ? reducer.operands.map((operand) => built.instructions[operand.instruction].id)
    : [];
}

test('a shape scene compiles shapes in world units with the blend as code and a parameter word', () => {
  const built = program(scene.document);
  const shapes = built.instructions.filter((instruction) => instruction.kind === 'shape');
  expect(shapes.map((instruction) => [instruction.id, instruction.shape, instruction.output.units])).toEqual([
    ['circle-a', 'circle', 'world'],
    ['circle-b', 'circle', 'world'],
    ['box', 'box', 'world'],
  ]);
  expect(built.instructions.at(-1)).toMatchObject({
    kind: 'scalar-reducer',
    method: 'union',
    profile: 'cubic',
  });
  const prepared = prepareFieldProgram(built, scene.document, createSpatialState(scene.document.root), []);
  expect(prepared.descriptors.find((descriptor) => descriptor.id === 'shapes')).toMatchObject({
    blendWidth: 0.03,
  });
  expect(prepared.descriptors.find((descriptor) => descriptor.id === 'box')).toMatchObject({ aspect: 1.6 });
  expect(prepareFieldWgsl(prepared).code).toContain('sf_smax(');
});

test('an empty nested group leaves its parent unchanged, and alone reads no valid samples', () => {
  const children = shapesGroup().children;
  const empty = shapeGroup('empty', 'union', []);
  expect(operands(withShapes([...children, empty]))).toEqual(operands(scene.document));
  expect(operands(withShapes([empty, ...children]))).toEqual(['circle-a', 'circle-b', 'box']);
  // A group holding only empty groups is empty too.
  expect(operands(withShapes([...children, shapeGroup('outer', 'union', [empty])]))).toEqual(
    operands(scene.document),
  );
  const alone = withShapes([...children, empty]),
    built = program(alone, 'empty');
  expect(built.instructions.find((instruction) => instruction.id === 'empty')).toMatchObject({
    operands: [],
  });
  const prepared = prepareFieldProgram(built, alone, createSpatialState(alone.root), []);
  expect(prepareFieldWgsl(prepared).code).toContain('fp_unavailable()');
  // A disabled shape group viewed on its own, likewise, rather than depth 0 flooding a threshold-0 fill.
  const disabled = withShapes(children, { enabled: false }),
    off = program(disabled);
  expect(off.instructions.find((instruction) => instruction.id === 'shapes')?.kind).toBe('typed-zero');
  const offPrepared = prepareFieldProgram(off, disabled, createSpatialState(disabled.root), []);
  expect(prepareFieldWgsl(offPrepared).code).toMatch(/let v\d+=fp_unavailable\(\);/);
});

test('a Cut whose first child is disabled or empty contains no shape and drops out', () => {
  const [a, b, box] = shapesGroup().children;
  const disabledFirst = shapeGroup('cut', 'cut', [{ ...a, enabled: false }, b]);
  expect(operands(withShapes([disabledFirst, box]))).toEqual(['box']);
  expect(operands(withShapes([disabledFirst, box]), 'cut')).toEqual([]);
  const emptyFirst = shapeGroup('cut', 'cut', [shapeGroup('empty', 'union', []), b]);
  expect(operands(withShapes([emptyFirst, box]))).toEqual(['box']);
  // A disabled later child is just one fewer cutter.
  expect(operands(withShapes([shapeGroup('cut', 'cut', [a, { ...b, enabled: false }]), box]), 'cut')).toEqual(
    ['circle-a'],
  );
});

test('world groups take only shape methods and shapes; other groups take neither; blend only where used', () => {
  const children = shapesGroup().children,
    aggregate = shapesGroup().aggregate as Extract<FieldAggregate, { kind: 'scalar' }>;
  const rejects = (document: FieldDocument) => expect(() => validateFieldDocument(document, refs)).toThrow();
  validateFieldDocument(scene.document, refs);
  for (const method of ['sum', 'max', 'product'] as const) {
    // With and without a blend: the unit alone rules these out.
    rejects(withShapes(children, { aggregate: { ...aggregate, method } }));
    const { blend: _blend, ...unblended } = aggregate;
    rejects(withShapes(children, { aggregate: { ...unblended, method } }));
  }
  rejects(withShapes(children, { aggregate: { ...aggregate, method: 'union', blend: undefined } }));
  rejects(withShapes(children, { aggregate: { ...aggregate, blend: { width: -0.01, profile: 'cubic' } } }));
  rejects(
    withShapes(children, {
      aggregate: { ...aggregate, blend: { width: 0.01, profile: 'exponential' as 'cubic' } },
    }),
  );
  // An influence child in a shape group, and a raw shape in an influence group.
  const influence: FieldObjectDefinition = {
    ...scalarObjectDefaults('blob'),
    kind: 'field',
    gain: 1,
    offset: 0,
    producer: { kind: 'influence', formula: 'blob', code: '', softness: 0.12 },
  };
  rejects(withShapes([...children, influence]));
  const influenceGroup: Extract<FieldAggregate, { kind: 'scalar' }> = {
    kind: 'scalar',
    method: 'sum',
    units: 'dimensionless',
    gain: 1,
    offset: 0,
  };
  rejects(withShapes(children, { aggregate: influenceGroup }));
  rejects(withShapes([influence], { aggregate: { ...influenceGroup, method: 'union' } }));
  rejects(
    withShapes([influence], { aggregate: { ...influenceGroup, blend: { width: 0, profile: 'cubic' } } }),
  );
  validateFieldDocument(withShapes([influence], { aggregate: influenceGroup }), refs);
});

test('Combine, Blend and Strength edits undo exactly; method and profile recompile, width does not', () => {
  const document = scene.document;
  expect(() =>
    applyFieldEdits(document, [
      { kind: 'patch-scalar-aggregate', target: 'shapes', patch: { method: 'sum' } },
    ]),
  ).toThrow();
  const width = applyFieldEdits(document, [
    { kind: 'patch-scalar-aggregate', target: 'shapes', patch: { blend: { width: 0.05, profile: 'cubic' } } },
  ]);
  expect(shapesGroup(width.document).aggregate).toMatchObject({ blend: { width: 0.05, profile: 'cubic' } });
  expect(width.recompileIds).toEqual([]);
  // Each part alone keeps the other: a width drag after a profile pick keeps the pick.
  const circular = applyFieldEdits(document, [
    { kind: 'patch-scalar-aggregate', target: 'shapes', patch: { blend: { profile: 'circular' } } },
  ]);
  const dragged = applyFieldEdits(circular.document, [
    { kind: 'patch-scalar-aggregate', target: 'shapes', patch: { blend: { width: 0.01 } } },
  ]);
  expect(shapesGroup(dragged.document).aggregate).toMatchObject({
    blend: { width: 0.01, profile: 'circular' },
  });
  expect(applyFieldEdits(width.document, width.inverse).document).toEqual(document);
  const profile = applyFieldEdits(document, [
    {
      kind: 'patch-scalar-aggregate',
      target: 'shapes',
      patch: { method: 'cut', blend: { width: 0.03, profile: 'circular' }, gain: 2, offset: 0.01 },
    },
  ]);
  expect(profile.recompileIds).toEqual(['shapes']);
  expect(applyFieldEdits(profile.document, profile.inverse).document).toEqual(document);
  const aspect = applyFieldEdits(document, [
    { kind: 'replace-scalar-producer', target: 'box', producer: { kind: 'shape', shape: 'box', aspect: 3 } },
  ]);
  expect(aspect.recompileIds).toEqual([]);
  expect(applyFieldEdits(aspect.document, aspect.inverse).document).toEqual(document);
  const capsule = applyFieldEdits(document, [
    {
      kind: 'replace-scalar-producer',
      target: 'box',
      producer: { kind: 'shape', shape: 'capsule', aspect: 1.6 },
    },
  ]);
  expect(capsule.recompileIds).toContain('box');
});

test('a shape recipe round trips through the codec', () => {
  const text = encodeFieldRecipe(scene.document, scene.workspace);
  expect(JSON.parse(text).version).toBe(2);
  const decoded = decodeFieldRecipe(text);
  expect(decoded.document).toEqual(scene.document);
  expect(shapesGroup(decoded.document).aggregate).toEqual(shapesGroup().aggregate);
});

test("contributions list each shape's own depth: Union marks the deepest, Intersection the shallowest, Cut none", () => {
  const built = program(scene.document),
    prepared = prepareFieldProgram(built, scene.document, createSpatialState(scene.document.root), []),
    split = prepareFieldDisplayWgsl(prepared, 0).contributions;
  expect(split).toMatchObject({ additive: false, method: 'union', objects: ['circle-a', 'circle-b', 'box'] });
  const sample = (value: number) => ({
    components: [value, 0] as [number, number],
    flags: 1,
    kind: FIELD_GPU_SAMPLE_ABI.scalarKind,
    nativeValid: true,
  });
  const read = [sample(0.05), sample(0.04), sample(-0.02), sample(-0.3)];
  expect(pointContributions(split, read).marked).toBe('circle-a');
  expect(pointContributions({ ...split, method: 'intersection' }, read).marked).toBe('box');
  expect(pointContributions({ ...split, method: 'cut' }, read).marked).toBeNull();
});
