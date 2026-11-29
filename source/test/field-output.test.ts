import { expect, test } from 'vite-plus/test';

import {
  fieldRefKey,
  validateFieldRef,
  vectorReadingUnits,
  type FieldRef,
  type FieldSelection,
} from '../model/field-output';

test('output identity ignores property order and distinguishes projections and reference phase', () => {
  const a: FieldRef = {
    object: 'wave',
    output: 'amplitude',
    derive: [{ op: 'signed-amplitude', referencePhase: 0.123456789012345 }],
  };
  const b: FieldRef = {
    derive: [{ referencePhase: 0.123456789012345, op: 'signed-amplitude' }],
    output: 'amplitude',
    object: 'wave',
  };
  expect(fieldRefKey(a)).toBe(fieldRefKey(b));
  expect(fieldRefKey(a)).not.toBe(fieldRefKey({ ...a, derive: [{ op: 'phase' }] }));
  expect(fieldRefKey(a)).not.toBe(
    fieldRefKey({ ...a, derive: [{ op: 'signed-amplitude', referencePhase: 0.123456789012346 }] }),
  );
});

test('finite output selections retain native quantities and explicit scalar projections', () => {
  const selections: FieldSelection[] = [
    { output: 'value' },
    { output: 'density' },
    { output: 'amplitude', derive: [{ op: 'density' }] },
    { output: 'amplitude', derive: [{ op: 'phase' }] },
    {
      output: 'amplitude',
      derive: [{ op: 'signed-amplitude', referencePhase: 0.123456789012345 }],
    },
    { output: 'velocity', derive: [{ op: 'magnitude' }] },
    { output: 'velocity', derive: [{ op: 'direction' }] },
    { output: 'velocity', meaning: 'velocity' },
    { output: 'amplitude' },
  ];
  for (const selection of selections) {
    const ref: FieldRef = { ...selection, object: 'producer' };
    const before = JSON.stringify(ref);
    expect(() => validateFieldRef(ref)).not.toThrow();
    expect(JSON.stringify(ref)).toBe(before);
  }
});

test('invalid ports and implicit or mismatched projections are rejected', () => {
  for (const selection of [
    { output: 'velocity', meaning: 'gradient' },
    { output: 'velocity' },
    { output: 'amplitude', derive: [] },
    { output: 'amplitude', derive: [{ op: 'magnitude' }] },
    { output: 'velocity', derive: [{ op: 'phase' }] },
    { output: 'value', derive: [{ op: 'phase' }] },
    { output: 'density', projection: null },
  ]) {
    expect(() => validateFieldRef({ ...selection, object: 'producer' })).toThrow();
  }
});

test('a stored kind is refused on every output but a named one', () => {
  for (const selection of [
    { kind: 'scalar', output: 'value' },
    { kind: 'vector', output: 'velocity', meaning: 'velocity' },
    { kind: 'complex', output: 'amplitude' },
    { kind: 'scalar', output: 'amplitude', derive: [{ op: 'phase' }] },
    { kind: 'scalar', output: 'velocity', derive: [{ op: 'curl' }] },
  ]) {
    const { kind, ...bare } = selection;
    expect(() => validateFieldRef({ ...bare, object: 'producer' })).not.toThrow();
    expect(() => validateFieldRef({ ...selection, object: 'producer' })).toThrow();
    expect(kind).toBeDefined();
  }
  expect(() =>
    validateFieldRef({ object: 'g', kind: 'vector', output: 'named', name: 'flux' }),
  ).not.toThrow();
  expect(() =>
    validateFieldRef({
      object: 'g',
      kind: 'vector',
      output: 'named',
      name: 'flux',
      derive: [{ op: 'direction' }],
    }),
  ).not.toThrow();
  expect(() =>
    validateFieldRef({
      object: 'g',
      kind: 'scalar',
      output: 'named',
      name: 'pressure',
      derive: [{ op: 'direction' }],
    }),
  ).toThrow();
  expect(() => validateFieldRef({ object: 'g', output: 'named', name: 'flux' })).toThrow();
});

test('reference identity and signed phase reject malformed data without coercion', () => {
  const good = {
    output: 'amplitude',
    derive: [{ op: 'signed-amplitude', referencePhase: -0.0123456789012345 }],
  };
  for (const object of ['', 'x'.repeat(129), 12, null, undefined]) {
    expect(() => validateFieldRef({ ...good, object })).toThrow();
  }
  for (const referencePhase of [NaN, Infinity, -Infinity, '0', undefined]) {
    expect(() =>
      validateFieldRef({ ...good, object: 'a', derive: [{ op: 'signed-amplitude', referencePhase }] }),
    ).toThrow();
  }
  for (const ref of [null, undefined, 1, [], 'a']) {
    expect(() => validateFieldRef(ref)).toThrow();
  }
});

test('direction is a typed angle and always reports radians', () => {
  const direction: FieldRef = { object: 'flow', output: 'velocity', derive: [{ op: 'direction' }] };
  expect(() => validateFieldRef(direction)).not.toThrow();
  expect(fieldRefKey(direction)).not.toBe(
    fieldRefKey({ object: 'flow', output: 'velocity', derive: [{ op: 'magnitude' }] }),
  );
  expect(vectorReadingUnits('world/scene-second', 'direction')).toBe('radian');
  expect(vectorReadingUnits('dimensionless', 'direction')).toBe('radian');
});
