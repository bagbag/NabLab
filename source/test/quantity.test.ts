import { expect, test } from 'vite-plus/test';

import { validateFieldRef } from '../model/field-output';
import { typeOf } from '../model/quantity';

test('typeOf follows the derive chain from the output; a refused step has no type', () => {
  expect(typeOf({ output: 'value', kind: 'scalar' })).toBe('scalar');
  expect(typeOf({ output: 'velocity', kind: 'vector' })).toBe('vector');
  expect(typeOf({ output: 'velocity', kind: 'scalar', derive: [{ op: 'curl' }] })).toBe('scalar');
  expect(typeOf({ output: 'amplitude', kind: 'complex' })).toBe('complex');
  expect(typeOf({ output: 'amplitude', kind: 'scalar', derive: [{ op: 'phase' }] })).toBe('angle');
  expect(typeOf({ output: 'named', kind: 'vector' })).toBe('vector');
  expect(typeOf({ output: 'value', kind: 'scalar', derive: [{ op: 'magnitude' }] })).toBeUndefined();
  expect(typeOf({ output: 'amplitude', kind: 'complex', derive: [{ op: 'curl' }] })).toBeUndefined();
});

test('a stored kind that disagrees with the result type is refused', () => {
  const ok = { object: 'f', kind: 'scalar', output: 'velocity', derive: [{ op: 'curl' }] };
  expect(() => validateFieldRef(ok)).not.toThrow();
  for (const kind of ['vector', 'complex']) {
    expect(() => validateFieldRef({ ...ok, kind })).toThrow();
  }
  expect(() => validateFieldRef({ ...ok, kind: 'scalar', derive: [{ op: 'phase' }] })).toThrow();
});

test('an empty derive chain is refused on every output', () => {
  for (const ref of [
    { kind: 'scalar', output: 'value' },
    { kind: 'scalar', output: 'velocity' },
    { kind: 'vector', output: 'velocity', meaning: 'velocity' },
    { kind: 'scalar', output: 'amplitude' },
    { kind: 'complex', output: 'amplitude' },
  ]) {
    expect(() => validateFieldRef({ ...ref, object: 'f', derive: [] })).toThrow();
  }
});

test('a ref still carrying a projection is refused', () => {
  const ref = { object: 'f', kind: 'scalar', output: 'velocity', derive: [{ op: 'curl' }] };
  expect(() => validateFieldRef(ref)).not.toThrow();
  expect(() => validateFieldRef({ ...ref, projection: { kind: 'curl' } })).toThrow();
});
