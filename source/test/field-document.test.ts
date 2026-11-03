import { expect, test } from 'vite-plus/test';

import { identityOrbitalOrientation, xyOrbitalSlice } from '../model/complex-field';
import {
  fieldOutputUnits,
  validateFieldDocument,
  type ExperimentReferences,
  type FieldDocument,
  type FieldGroupDefinition,
  type FieldObjectDefinition,
  type ScalarFieldObject,
} from '../model/field-document';
import { scalarObjectDefaults } from '../model/scalar-document';
import { convertSceneDefinition } from '../model/scene-document';
import { createScene, scenePresets } from '../scenes';

const references: ExperimentReferences = { painted: '$painted', living: '$living', scalarAggregate: 'root' };
const group = (
  id: string,
  children: readonly FieldObjectDefinition[],
  aggregate: FieldGroupDefinition['aggregate'] = null,
): FieldGroupDefinition => ({
  ...scalarObjectDefaults(id),
  kind: 'group',
  motion: { mode: 'still' },
  memberMotion: { mode: 'still' },
  aggregate,
  children,
});
const painted = (id: string, samples = 2, values: readonly number[] = [0, 1, 1, 0]): ScalarFieldObject => ({
  ...scalarObjectDefaults(id),
  kind: 'field',
  motion: { mode: 'still' },
  gain: 1,
  offset: 0,
  producer: { kind: 'painted', samples, values },
});
const scalar = (id: string): ScalarFieldObject => ({
  ...scalarObjectDefaults(id),
  kind: 'field',
  gain: 1,
  offset: 0,
  producer: { kind: 'influence', formula: 'blob', code: '', softness: 0.12 },
});
function document(
  scalarRoot = group('root', [scalar('blob')], {
    kind: 'scalar',
    method: 'sum',
    units: 'legacy-value',
    gain: 1,
    offset: 0,
  }),
  extras: readonly FieldObjectDefinition[] = [],
): FieldDocument {
  return {
    format: 'field-explorer',
    version: 2,
    root: group('$document', [painted('$painted'), group('$living', [scalarRoot, ...extras])]),
  };
}
const orbital = (id: string): FieldObjectDefinition => ({
  ...scalarObjectDefaults(id),
  kind: 'complex-field',
  producer: {
    kind: 'orbital',
    terms: [{ n: 2, l: 1, m: 0, coefficient: [1, 0] }],
    slice: xyOrbitalSlice,
    orientation: identityOrbitalOrientation,
    modelTimeRate: 1,
  },
});

test('every existing scene admits through the shared tree without losing the independent Painted branch', () => {
  for (const scene of scenePresets) {
    const converted = convertSceneDefinition(createScene(scene.id, 123));
    const candidate = document(converted.root);
    const refs = { ...references, scalarAggregate: converted.root.id };
    const before = JSON.stringify(candidate);
    const index = validateFieldDocument(candidate, refs);
    expect(fieldOutputUnits(index, converted.scalarOutput)).toBe('legacy-value');
    expect(index.get('$painted')?.kind).toBe('field');
    expect(JSON.stringify(candidate)).toBe(before);
  }
});

test('organization-only Living admits without a designated scalar aggregate', () => {
  const candidate = document(group('organization', [scalar('selected-leaf')])),
    index = validateFieldDocument(candidate, {
      painted: '$painted',
      living: '$living',
      scalarAggregate: null,
    });
  expect(fieldOutputUnits(index, { object: 'selected-leaf', kind: 'scalar', output: 'value' })).toBe(
    'legacy-value',
  );
  expect(index.get('organization')?.kind).toBe('group');
  expect(index.get('$painted')?.kind).toBe('field');
});

test('native velocity and complex projections retain their units and reject unavailable ports', () => {
  const flow: FieldObjectDefinition = {
    ...scalarObjectDefaults('flow'),
    kind: 'vector-field',
    producer: { kind: 'velocity', kernel: 'vortex', strength: 1, scale: 1, seed: 7 },
  };
  const index = validateFieldDocument(document(undefined, [flow, orbital('cloud')]), references);
  expect(
    fieldOutputUnits(index, { object: 'flow', kind: 'vector', output: 'velocity', meaning: 'velocity' }),
  ).toBe('world/scene-second');
  expect(
    fieldOutputUnits(index, {
      object: 'flow',
      kind: 'scalar',
      output: 'velocity',
      projection: { kind: 'magnitude' },
    }),
  ).toBe('world/scene-second');
  expect(fieldOutputUnits(index, { object: 'cloud', kind: 'complex', output: 'amplitude' })).toBe('a0^-3/2');
  for (const [kind, unit] of [
    ['density', 'a0^-3'],
    ['phase', 'radian'],
  ] as const) {
    expect(
      fieldOutputUnits(index, { object: 'cloud', kind: 'scalar', output: 'amplitude', projection: { kind } }),
    ).toBe(unit);
  }
  expect(() => fieldOutputUnits(index, { object: 'cloud', kind: 'scalar', output: 'value' })).toThrow();
  expect(() => fieldOutputUnits(index, { object: '$living', kind: 'scalar', output: 'value' })).toThrow(
    /Organization/,
  );
  expect(() => fieldOutputUnits(index, { object: 'missing', kind: 'scalar', output: 'value' })).toThrow(
    /Unknown/,
  );
});

test('coherent amplitudes and incoherent densities expose different ports and enforce operand kinds', () => {
  for (const kind of ['coherent-amplitude', 'incoherent-density'] as const) {
    const combined = group('clouds', [orbital('a'), orbital('b')], { kind, units: 'a0^-3/2' });
    const index = validateFieldDocument(document(undefined, [combined]), references);
    if (kind === 'coherent-amplitude') {
      expect(fieldOutputUnits(index, { object: 'clouds', kind: 'complex', output: 'amplitude' })).toBe(
        'a0^-3/2',
      );
    } else {
      expect(fieldOutputUnits(index, { object: 'clouds', kind: 'scalar', output: 'density' })).toBe('a0^-3');
      expect(() =>
        fieldOutputUnits(index, {
          object: 'clouds',
          kind: 'scalar',
          output: 'amplitude',
          projection: { kind: 'phase' },
        }),
      ).toThrow();
    }
  }
  const bad = group('bad', [orbital('a'), scalar('b')], { kind: 'coherent-amplitude', units: 'a0^-3/2' });
  expect(() => validateFieldDocument(document(undefined, [bad]), references)).toThrow(/incompatible/);
});

test('scalar composition uses only direct selected child outputs and cannot relabel dimensional values', () => {
  const density = group('density', [orbital('a'), orbital('b')], {
    kind: 'scalar',
    method: 'sum',
    units: 'a0^-3',
    gain: 0.7,
    offset: -0.2,
    childOutputs: {
      a: { kind: 'scalar', output: 'amplitude', projection: { kind: 'density' } },
      b: { kind: 'scalar', output: 'amplitude', projection: { kind: 'density' } },
    },
  });
  expect(
    fieldOutputUnits(validateFieldDocument(document(undefined, [density]), references), {
      object: 'density',
      kind: 'scalar',
      output: 'value',
    }),
  ).toBe('a0^-3');
  for (const aggregate of [
    { ...density.aggregate!, units: 'legacy-value' },
    { ...density.aggregate!, method: 'product' },
    { ...density.aggregate!, childOutputs: { elsewhere: { kind: 'scalar', output: 'value' } } },
  ]) {
    expect(() =>
      validateFieldDocument(
        document(undefined, [{ ...density, aggregate } as FieldGroupDefinition]),
        references,
      ),
    ).toThrow();
  }
});

test('retained Painted data does not consume any of the 32 Living leaves or its painted-data allowance', () => {
  const root = group(
    'root',
    Array.from({ length: 32 }, (_, i) => scalar(`field-${i}`)),
    { kind: 'scalar', method: 'sum', units: 'legacy-value', gain: 1, offset: 0 },
  );
  expect(validateFieldDocument(document(root), references).size).toBe(36);
  expect(() =>
    validateFieldDocument(document({ ...root, children: [...root.children, scalar('extra')] }), references),
  ).toThrow(/32 field/);
  const values = Array<number>(1024 ** 2).fill(0);
  const large = document(group('root', [painted('living-paint', 1024, values)], root.aggregate));
  const both: FieldDocument = {
    ...large,
    root: { ...large.root, children: [painted('$painted', 1024, values), large.root.children[1]] },
  };
  expect(() => validateFieldDocument(both, references)).not.toThrow();
  const overflow = group('root', [painted('living-paint', 1024, values), painted('excess')], root.aggregate);
  expect(() => validateFieldDocument(document(overflow), references)).toThrow(/living budget/);
});

test('malformed payloads, cycles, repeated ids, bad wrappers and dangling child selections reject', () => {
  const base = document(),
    living = base.root.children[1] as FieldGroupDefinition;
  const duplicate = group('duplicate', [scalar('same'), scalar('same')]);
  expect(() => validateFieldDocument(document(undefined, [duplicate]), references)).toThrow(/Duplicate/);
  const aliased = scalar('alias');
  expect(() =>
    validateFieldDocument(document(undefined, [group('aliased', [aliased, aliased])]), references),
  ).toThrow(/single-parent/);
  expect(() =>
    validateFieldDocument(
      {
        ...base,
        root: { ...base.root, children: [base.root.children[0], { ...living, children: [base.root] }] },
      },
      references,
    ),
  ).toThrow();
  expect(() => validateFieldDocument(base, { ...references, scalarAggregate: 'missing' })).toThrow(
    /designated/,
  );
  expect(() =>
    validateFieldDocument(
      { ...base, root: { ...base.root, frame: { ...base.root.frame, size: 2 } } },
      references,
    ),
  ).toThrow(/identity/);
  expect(() =>
    validateFieldDocument(
      document(undefined, [
        { ...scalar('bad'), producer: { kind: 'influence', formula: 'unknown', code: '', softness: 0.12 } },
      ]),
      references,
    ),
  ).toThrow(/Unknown influence/);
});
