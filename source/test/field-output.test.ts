import { expect, test } from 'vite-plus/test';

import { fieldRefKey, validateFieldRef, type FieldRef, type FieldSelection } from '../model/field-output';

test('output identity ignores property order and distinguishes projections and reference phase', () => {
  const a: FieldRef = {
    object: 'wave',
    kind: 'scalar',
    output: 'amplitude',
    derive: [{ op: 'signed-amplitude', referencePhase: 0.123456789012345 }],
  };
  const b: FieldRef = {
    derive: [{ referencePhase: 0.123456789012345, op: 'signed-amplitude' }],
    output: 'amplitude',
    kind: 'scalar',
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
    { kind: 'scalar', output: 'value' },
    { kind: 'scalar', output: 'density' },
    { kind: 'scalar', output: 'amplitude', derive: [{ op: 'density' }] },
    { kind: 'scalar', output: 'amplitude', derive: [{ op: 'phase' }] },
    {
      kind: 'scalar',
      output: 'amplitude',
      derive: [{ op: 'signed-amplitude', referencePhase: 0.123456789012345 }],
    },
    { kind: 'scalar', output: 'velocity', derive: [{ op: 'magnitude' }] },
    { kind: 'vector', output: 'velocity', meaning: 'velocity' },
    { kind: 'complex', output: 'amplitude' },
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
    { kind: 'vector', output: 'velocity', meaning: 'gradient' },
    { kind: 'vector', output: 'amplitude' },
    { kind: 'complex', output: 'value' },
    { kind: 'complex', output: 'amplitude', derive: [{ op: 'density' }] },
    { kind: 'scalar', output: 'amplitude' },
    { kind: 'scalar', output: 'amplitude', derive: [{ op: 'magnitude' }] },
    { kind: 'scalar', output: 'velocity', derive: [{ op: 'phase' }] },
    { kind: 'scalar', output: 'value', derive: [{ op: 'phase' }] },
    { kind: 'scalar', output: 'density', projection: null },
  ]) {
    expect(() => validateFieldRef({ ...selection, object: 'producer' })).toThrow();
  }
});

test('reference identity and signed phase reject malformed data without coercion', () => {
  const good = {
    kind: 'scalar',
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
