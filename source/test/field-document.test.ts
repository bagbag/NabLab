import { expect, test } from 'vite-plus/test';

import { defaultMotionSettings } from '../field';
import { identityOrbitalOrientation, defaultOrbitalSlice } from '../model/complex-field';
import {
  fieldOutputUnits,
  validateFieldDocument,
  type FieldDocument,
  type FieldGroupDefinition,
  type FieldObjectDefinition,
  type ScalarFieldObject,
} from '../model/field-document';
import { scalarObjectDefaults } from '../model/scalar-document';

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
    units: 'dimensionless',
    gain: 1,
    offset: 0,
  }),
  extras: readonly FieldObjectDefinition[] = [],
): FieldDocument {
  return {
    format: 'nablab',
    version: 3,
    root: group('$document', [scalarRoot, ...extras]),
  };
}
const flow = (id: string, enabled = true): FieldObjectDefinition => ({
  ...scalarObjectDefaults(id),
  enabled,
  kind: 'vector-field',
  producer: { kind: 'velocity', kernel: 'uniform', strength: 1, scale: 1, seed: 1 },
});
const orbital = (id: string): FieldObjectDefinition => ({
  ...scalarObjectDefaults(id),
  kind: 'complex-field',
  producer: {
    kind: 'orbital',
    terms: [{ n: 2, l: 1, m: 0, coefficient: [1, 0] }],
    slice: defaultOrbitalSlice,
    orientation: identityOrbitalOrientation,
    modelTimeRate: 1,
  },
});

test('saved Coulomb mass is bounded by actual q·Bz and Gravity refuses inherited Bz', () => {
  const charged = () =>
    group('root', [scalar('charge')], {
      kind: 'scalar',
      method: 'sum',
      units: 'dimensionless',
      gain: 1,
      offset: 0,
    });
  const underweight: FieldGroupDefinition = {
    ...charged(),
    memberMotion: {
      mode: 'coulomb',
      settings: { ...defaultMotionSettings, forceStrength: 3, bz: 3, mass: 0.01 },
    },
  };
  expect(() => validateFieldDocument(document(underweight))).toThrow(/turn-rate limit/);
  const valid: FieldGroupDefinition = {
    ...charged(),
    memberMotion: {
      mode: 'coulomb',
      settings: { ...defaultMotionSettings, forceStrength: 3, bz: 3, mass: 0.02 },
    },
  };
  expect(() => validateFieldDocument(document(valid))).not.toThrow();

  const gravityChild = { ...scalar('gravity-child'), motion: { mode: 'gravity' as const } };
  const inheritedBz: FieldGroupDefinition = {
    ...group('root', [gravityChild], {
      kind: 'scalar',
      method: 'sum',
      units: 'dimensionless',
      gain: 1,
      offset: 0,
    }),
    memberMotion: { mode: 'coulomb', settings: { ...defaultMotionSettings, bz: 1 } },
  };
  expect(() => validateFieldDocument(document(inheritedBz))).toThrow(/Gravity.*Bz/);
});
test('an organization-only scene admits scalar and Paint leaves', () => {
  const candidate = document(group('organization', [scalar('selected-leaf'), painted('paint')])),
    index = validateFieldDocument(candidate);
  expect(fieldOutputUnits(index, { object: 'selected-leaf', output: 'value' })).toBe('dimensionless');
  expect(index.get('organization')?.kind).toBe('group');
  expect(index.get('paint')?.kind).toBe('field');
});

test('native velocity and complex projections retain their units and reject unavailable ports', () => {
  const flow: FieldObjectDefinition = {
    ...scalarObjectDefaults('flow'),
    kind: 'vector-field',
    producer: { kind: 'velocity', kernel: 'vortex', strength: 1, scale: 1, seed: 7 },
  };
  const index = validateFieldDocument(document(undefined, [flow, orbital('cloud')]));
  expect(fieldOutputUnits(index, { object: 'flow', output: 'velocity', meaning: 'velocity' })).toBe(
    'world/scene-second',
  );
  expect(
    fieldOutputUnits(index, {
      object: 'flow',
      output: 'velocity',
      derive: [{ op: 'magnitude' }],
    }),
  ).toBe('world/scene-second');
  expect(fieldOutputUnits(index, { object: 'cloud', output: 'amplitude' })).toBe('a0^-3/2');
  expect(
    fieldOutputUnits(index, {
      object: 'cloud',
      output: 'amplitude',
      derive: [{ op: 'density-influence' }],
    }),
  ).toBe('dimensionless');
  for (const [kind, unit] of [
    ['density', 'a0^-3'],
    ['phase', 'radian'],
  ] as const) {
    expect(
      fieldOutputUnits(index, {
        object: 'cloud',
        output: 'amplitude',
        derive: [{ op: kind }],
      }),
    ).toBe(unit);
  }
  expect(() => fieldOutputUnits(index, { object: 'cloud', output: 'value' })).toThrow();
  expect(() => fieldOutputUnits(index, { object: '$document', output: 'value' })).toThrow(/Organization/);
  expect(() => fieldOutputUnits(index, { object: 'missing', output: 'value' })).toThrow(/Unknown/);
});

test('coherent amplitudes and incoherent densities expose different ports and enforce operand kinds', () => {
  for (const kind of ['coherent-amplitude', 'incoherent-density'] as const) {
    const combined = group('clouds', [orbital('a'), orbital('b')], { kind, units: 'a0^-3/2' });
    const index = validateFieldDocument(document(undefined, [combined]));
    if (kind === 'coherent-amplitude') {
      expect(fieldOutputUnits(index, { object: 'clouds', output: 'amplitude' })).toBe('a0^-3/2');
    } else {
      expect(fieldOutputUnits(index, { object: 'clouds', output: 'density' })).toBe('a0^-3');
      expect(() =>
        fieldOutputUnits(index, {
          object: 'clouds',
          output: 'amplitude',
          derive: [{ op: 'phase' }],
        }),
      ).toThrow();
    }
  }
  const bad = group('bad', [orbital('a'), scalar('b')], { kind: 'coherent-amplitude', units: 'a0^-3/2' });
  expect(() => validateFieldDocument(document(undefined, [bad]))).toThrow(/incompatible/);
});

test('Flow sums admit only analytic velocity leaves and nested sums with fixed readings', () => {
  const inner = group('inner-flow', [flow('uniform-a'), flow('uniform-b', false)], { kind: 'velocity-sum' });
  const combined = group('flow-sum', [inner, flow('uniform-c')], { kind: 'velocity-sum' });
  const empty = group('empty-flow', [], { kind: 'velocity-sum' });
  const index = validateFieldDocument(document(undefined, [combined, empty]));
  expect(fieldOutputUnits(index, { object: 'flow-sum', output: 'velocity', meaning: 'velocity' })).toBe(
    'world/scene-second',
  );
  expect(
    fieldOutputUnits(index, { object: 'flow-sum', output: 'velocity', derive: [{ op: 'magnitude' }] }),
  ).toBe('world/scene-second');
  expect(fieldOutputUnits(index, { object: 'flow-sum', output: 'velocity', derive: [{ op: 'curl' }] })).toBe(
    '1/scene-second',
  );
  expect(fieldOutputUnits(index, { object: 'empty-flow', output: 'velocity', meaning: 'velocity' })).toBe(
    'world/scene-second',
  );

  for (const badChild of [
    scalar('scalar'),
    orbital('complex'),
    group('organization', [flow('nested')]),
    { ...scalar('disabled-scalar'), enabled: false },
  ]) {
    const invalid = group('bad-flow', [badChild], { kind: 'velocity-sum' });
    expect(() => validateFieldDocument(document(undefined, [invalid]))).toThrow();
  }
  expect(() =>
    validateFieldDocument(
      document(undefined, [
        group('custom-read', [flow('source')], { kind: 'velocity-sum', childOutputs: {} }),
      ]),
    ),
  ).toThrow(/alternate child output/);
  expect(() => fieldOutputUnits(index, { object: 'flow-sum', output: 'value' })).toThrow();
});

test('scalar composition uses only direct selected child outputs and cannot relabel dimensional values', () => {
  const density = group('density', [orbital('a'), orbital('b')], {
    kind: 'scalar',
    method: 'sum',
    units: 'a0^-3',
    gain: 0.7,
    offset: -0.2,
    childOutputs: {
      a: { output: 'amplitude', derive: [{ op: 'density' }] },
      b: { output: 'amplitude', derive: [{ op: 'density' }] },
    },
  });
  expect(
    fieldOutputUnits(validateFieldDocument(document(undefined, [density])), {
      object: 'density',
      output: 'value',
    }),
  ).toBe('a0^-3');
  for (const aggregate of [
    { ...density.aggregate!, units: 'radian' },
    { ...density.aggregate!, method: 'product' },
    { ...density.aggregate!, childOutputs: { elsewhere: { output: 'value' } } },
  ]) {
    expect(() =>
      validateFieldDocument(document(undefined, [{ ...density, aggregate } as FieldGroupDefinition])),
    ).toThrow();
  }
});

test('Painted data shares one scene sample budget', () => {
  const root = group(
    'root',
    Array.from({ length: 32 }, (_, i) => scalar(`field-${i}`)),
    { kind: 'scalar', method: 'sum', units: 'dimensionless', gain: 1, offset: 0 },
  );
  expect(validateFieldDocument(document(root)).size).toBe(34);
  const values = Array<number>(1025 ** 2).fill(0);
  const large = document(group('root', [painted('living-paint', 1025, values)], root.aggregate));
  const both: FieldDocument = {
    ...large,
    root: { ...large.root, children: [painted('$painted', 1025, values), large.root.children[0]] },
  };
  expect(() => validateFieldDocument(large)).not.toThrow();
  expect(() => validateFieldDocument(both)).toThrow(/scene budget/);
  const overflow = group('root', [painted('living-paint', 1025, values), painted('excess')], root.aggregate);
  expect(() => validateFieldDocument(document(overflow))).toThrow(/scene budget/);
});

test('malformed payloads, cycles, repeated ids, bad wrappers and dangling child selections reject', () => {
  const base = document();
  const duplicate = group('duplicate', [scalar('same'), scalar('same')]);
  expect(() => validateFieldDocument(document(undefined, [duplicate]))).toThrow(/Duplicate/);
  const aliased = scalar('alias');
  expect(() => validateFieldDocument(document(undefined, [group('aliased', [aliased, aliased])]))).toThrow(
    /single-parent/,
  );
  expect(() =>
    validateFieldDocument({
      ...base,
      root: { ...base.root, children: [base.root] },
    }),
  ).toThrow();
  expect(() =>
    validateFieldDocument({ ...base, root: { ...base.root, frame: { ...base.root.frame, size: 2 } } }),
  ).toThrow(/identity/);
  expect(() =>
    validateFieldDocument(
      document(undefined, [
        { ...scalar('bad'), producer: { kind: 'influence', formula: 'unknown', code: '', softness: 0.12 } },
      ]),
    ),
  ).toThrow(/Unknown influence/);
});
