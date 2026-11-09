import { expect, test } from 'vite-plus/test';

import { createCombiner } from '../field';
import {
  scalarCombineMethods,
  validateScalarReduction,
  type FieldAggregate,
  type FieldDocument,
  type FieldGroupDefinition,
} from '../model/field-document';
import { applyFieldEdits } from '../model/field-edits';
import { decodeFieldRecipe, encodeFieldRecipe } from '../model/field-recipe';
import { createShapeUnionScene } from '../model/field-scenes';
import { pointContributions } from '../runtime/field-contributions';
import { FIELD_GPU_SAMPLE_ABI } from '../runtime/field-gpu-layout';
import { prepareFieldWgsl } from '../runtime/field-wgsl';
import { contributionsDocumentC, contributionsProgram } from './fixtures/contributions';

type Scalar = Extract<FieldAggregate, { kind: 'scalar' }>;
const influence: Scalar = { kind: 'scalar', method: 'sum', units: 'dimensionless', gain: 1, offset: 0 };

test('Strongest takes the largest magnitude with its sign and the first child on a tie', () => {
  const strongest = createCombiner('strongest');
  expect(strongest([0.5, -0.9, 0.7])).toBe(-0.9);
  expect(strongest([0.5, 0.9, -0.7])).toBe(0.9);
  expect(strongest([0.5, -0.5])).toBe(0.5);
  expect(strongest([-0.5, 0.5])).toBe(-0.5);
  expect(strongest([])).toBe(0);
});

test('Saturating sum is about the sum near zero, odd and bounded by the level', () => {
  const saturate = createCombiner('saturate', { level: 2 });
  expect(saturate([0.01, 0.02])).toBeCloseTo(0.03, 4);
  expect(saturate([-0.4])).toBeCloseTo(-saturate([0.4]), 12);
  expect(saturate([40, 50])).toBeCloseTo(2, 12);
  expect(Math.abs(saturate([1e6]))).toBeLessThanOrEqual(2);
  expect(() => createCombiner('saturate', { level: 0 })).toThrow();
});

test('smooth Max and Min equal the hard ones at width 0 and where the values are a width apart', () => {
  const blend = { width: 0.5, profile: 'cubic' as const };
  for (const profile of ['cubic', 'circular'] as const) {
    const settings = { blend: { width: 0.5, profile } };
    expect(createCombiner('max', { blend: { width: 0, profile } })([0.3, 0.31])).toBe(0.31);
    expect(createCombiner('min', { blend: { width: 0, profile } })([0.3, 0.31])).toBe(0.3);
    expect(createCombiner('max', settings)([0.1, 0.7])).toBeCloseTo(0.7, 12);
    expect(createCombiner('min', settings)([0.1, 0.7])).toBeCloseTo(0.1, 12);
    // Close values round the crease off: Max rises above and Min falls below the hard result.
    expect(createCombiner('max', settings)([0.5, 0.52])).toBeGreaterThan(0.52);
    expect(createCombiner('min', settings)([0.5, 0.52])).toBeLessThan(0.5);
  }
  expect(createCombiner('max')([0.5, 0.52])).toBe(0.52);
  expect(createCombiner('max', { blend })([0.5])).toBe(0.5);
});

test('Level only on Saturating sum; blend required on shape methods, optional on Max and Min, else rejected', () => {
  const accepts = (aggregate: Partial<Scalar>) => validateScalarReduction({ ...influence, ...aggregate });
  accepts({ method: 'strongest' });
  accepts({ method: 'saturate', level: 0.5 });
  accepts({ method: 'max' });
  accepts({ method: 'min', blend: { width: 0.1, profile: 'circular' } });
  expect(() => accepts({ method: 'saturate' })).toThrow('requires level');
  expect(() => accepts({ method: 'saturate', level: 0 })).toThrow();
  expect(() => accepts({ method: 'sum', level: 1 })).toThrow('takes no level');
  expect(() => accepts({ method: 'strongest', blend: { width: 0, profile: 'cubic' } })).toThrow();
  expect(() => accepts({ method: 'max', blend: { width: -1, profile: 'cubic' } })).toThrow();
  expect(scalarCombineMethods('dimensionless')).toEqual(expect.arrayContaining(['strongest', 'saturate']));
  expect(scalarCombineMethods('a0^-3')).toEqual(expect.arrayContaining(['strongest', 'saturate']));
  expect(scalarCombineMethods('world')).not.toContain('strongest');
});

/** The shape scene's living group with an influence group appended, to patch its aggregate. */
function withGroup() {
  const scene = createShapeUnionScene(),
    living = scene.document.root.children[1] as FieldGroupDefinition,
    group = {
      ...(living.children[0] as FieldGroupDefinition),
      id: 'mix',
      children: [],
      aggregate: influence,
    } satisfies FieldGroupDefinition;
  const document: FieldDocument = {
    ...scene.document,
    root: {
      ...scene.document.root,
      children: [scene.document.root.children[0], { ...living, children: [...living.children, group] }],
    },
  };
  return { scene, document };
}
const aggregateOf = (document: FieldDocument) =>
  ((document.root.children[1] as FieldGroupDefinition).children[1] as FieldGroupDefinition)
    .aggregate as Scalar;

test('Combine, Blend and Level edits keep each method its own parameters and undo exactly', () => {
  const { document } = withGroup();
  const patch = (from: FieldDocument, value: object) =>
    applyFieldEdits(from, [{ kind: 'patch-scalar-aggregate', target: 'mix', patch: value }]);
  const undoes = (from: FieldDocument, result: ReturnType<typeof patch>) =>
    expect(applyFieldEdits(result.document, result.inverse).document).toEqual(from);

  const saturate = patch(document, { method: 'saturate' });
  expect(aggregateOf(saturate.document)).toMatchObject({ method: 'saturate', level: 1 });
  expect(saturate.recompileIds).toEqual(['mix']);
  undoes(document, saturate);
  const level = patch(saturate.document, { level: 0.4 });
  expect(level.recompileIds).toEqual([]);
  expect(aggregateOf(level.document).level).toBe(0.4);
  undoes(saturate.document, level);
  const back = patch(level.document, { method: 'strongest' });
  expect(aggregateOf(back.document)).not.toHaveProperty('level');
  undoes(level.document, back);

  // A Max starts hard; the first width creates a cubic blend, which recompiles, and later widths do not.
  const max = patch(document, { method: 'max' });
  expect(aggregateOf(max.document)).not.toHaveProperty('blend');
  const width = patch(max.document, { blend: { width: 0.2 } });
  expect(aggregateOf(width.document).blend).toEqual({ width: 0.2, profile: 'cubic' });
  expect(width.recompileIds).toEqual(['mix']);
  undoes(max.document, width);
  const wider = patch(width.document, { blend: { width: 0.3 } });
  expect(wider.recompileIds).toEqual([]);
  expect(aggregateOf(wider.document).blend).toEqual({ width: 0.3, profile: 'cubic' });
  undoes(width.document, wider);
  const unblended = patch(width.document, { method: 'sum' });
  expect(aggregateOf(unblended.document)).not.toHaveProperty('blend');
  undoes(width.document, unblended);
  expect(() => patch(document, { level: 1 })).toThrow('takes no level');
});

test('a recipe with Level and a blended Max round trips', () => {
  const { scene, document } = withGroup();
  const edited = applyFieldEdits(document, [
    {
      kind: 'patch-scalar-aggregate',
      target: 'mix',
      patch: { method: 'saturate', level: 0.7 },
    },
  ]).document;
  expect(aggregateOf(decodeFieldRecipe(encodeFieldRecipe(edited, scene.workspace)).document)).toEqual(
    aggregateOf(edited),
  );
  const blended = applyFieldEdits(document, [
    {
      kind: 'patch-scalar-aggregate',
      target: 'mix',
      patch: { method: 'max', blend: { width: 0.2, profile: 'circular' } },
    },
  ]).document;
  const decoded = decodeFieldRecipe(encodeFieldRecipe(blended, scene.workspace)).document;
  expect(aggregateOf(decoded)).toEqual(aggregateOf(blended));
});

test('the new methods generate their reductions; Level and Blend width are parameter words', () => {
  const prepared = contributionsProgram(contributionsDocumentC),
    code = prepareFieldWgsl(prepared).code;
  expect(code).toContain('tanh(clamp(');
  expect(code).toContain('sf_smax(');
  expect(code).toContain('abs(');
  const root = prepared.descriptors.find((descriptor) => descriptor.id === '$scalar'),
    blended = prepared.descriptors.find((descriptor) => descriptor.id === 'P');
  expect(root).toMatchObject({ kind: 'scalar-reducer', level: 0.8 });
  expect(root).not.toHaveProperty('blendWidth');
  expect(blended).toMatchObject({ kind: 'scalar-reducer', blendWidth: 0.6 });
});

test('Strongest marks the row of the largest magnitude, first on ties; Saturating sum marks none', () => {
  const split = { code: 'x', additive: false, method: 'strongest', objects: ['a', 'b', 'c'] } as const;
  const sample = (value: number) => ({
    components: [value, 0] as [number, number],
    flags: 1,
    kind: FIELD_GPU_SAMPLE_ABI.scalarKind,
    nativeValid: true,
  });
  expect(pointContributions(split, [sample(-2), sample(1), sample(-2), sample(2)]).marked).toBe('b');
  expect(pointContributions(split, [sample(2), sample(2), sample(-2), sample(1)]).marked).toBe('a');
  expect(
    pointContributions({ ...split, method: 'saturate' }, [sample(2), sample(1), sample(-2), sample(1)])
      .marked,
  ).toBeNull();
});
