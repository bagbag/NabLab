import { expect, test } from 'vite-plus/test';

import { validateFieldRef } from '../model/field-output';
import { kindOf, typeOf } from '../model/quantity';

test('typeOf follows the derive chain from the output; a refused step has no type', () => {
  expect(typeOf({ output: 'value' })).toBe('scalar');
  expect(typeOf({ output: 'velocity' })).toBe('vector');
  expect(typeOf({ output: 'velocity', derive: [{ op: 'curl' }] })).toBe('scalar');
  expect(typeOf({ output: 'amplitude' })).toBe('complex');
  expect(typeOf({ output: 'amplitude', derive: [{ op: 'phase' }] })).toBe('angle');
  expect(typeOf({ output: 'named', kind: 'vector' })).toBe('vector');
  expect(typeOf({ output: 'named' })).toBeUndefined();
  expect(typeOf({ output: 'value', derive: [{ op: 'magnitude' }] })).toBeUndefined();
  expect(typeOf({ output: 'amplitude', derive: [{ op: 'curl' }] })).toBeUndefined();
});

test('kindOf is the native kind of the result: an angle is a scalar', () => {
  expect(kindOf({ output: 'amplitude' })).toBe('complex');
  expect(kindOf({ output: 'amplitude', derive: [{ op: 'phase' }] })).toBe('scalar');
  expect(kindOf({ output: 'velocity', derive: [{ op: 'magnitude' }] })).toBe('scalar');
  expect(kindOf({ output: 'velocity' })).toBe('vector');
  expect(kindOf({ output: 'named', kind: 'vector' })).toBe('vector');
});

test('kindOf refuses an unvalidated ref without a type instead of answering undefined', () => {
  expect(() => kindOf({ output: 'named' })).toThrow();
  expect(() => kindOf({ output: 'value', derive: [{ op: 'magnitude' }] })).toThrow();
});

test('an empty derive chain is refused on every output', () => {
  for (const ref of [
    { output: 'value' },
    { output: 'velocity', meaning: 'velocity' },
    { output: 'amplitude' },
  ]) {
    expect(() => validateFieldRef({ ...ref, object: 'f', derive: [] })).toThrow();
  }
});

test('a ref still carrying a projection is refused', () => {
  const ref = { object: 'f', output: 'velocity', derive: [{ op: 'curl' }] };
  expect(() => validateFieldRef(ref)).not.toThrow();
  expect(() => validateFieldRef({ ...ref, projection: { kind: 'curl' } })).toThrow();
});
