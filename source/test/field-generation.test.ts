import { expect, test } from 'vite-plus/test';

import { sameFieldGeneration, type FieldGeneration } from '../model/field-generation';

const generation: FieldGeneration = { session: 3, document: 5, update: 8 };

test('generation equality requires each existing identity component and rejects an absent comparison', () => {
  expect(sameFieldGeneration(generation, { ...generation })).toBe(true);
  expect(sameFieldGeneration(undefined, generation)).toBe(false);
  expect(sameFieldGeneration({ ...generation, session: generation.session + 1 }, generation)).toBe(false);
  expect(sameFieldGeneration({ ...generation, document: generation.document + 1 }, generation)).toBe(false);
  expect(sameFieldGeneration({ ...generation, update: generation.update + 1 }, generation)).toBe(false);
});
