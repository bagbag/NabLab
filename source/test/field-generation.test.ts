import { expect, test } from 'vite-plus/test';

import { sameFieldGeneration, type FieldGeneration } from '../model/field-generation';
import { sameFieldGeneration as legacySameFieldGeneration } from '../runtime/scalar-session-protocol';

const generation: FieldGeneration = { session: 3, document: 5, tick: 8 };

test('generation equality requires each existing identity component and rejects an absent comparison', () => {
  expect(legacySameFieldGeneration).toBe(sameFieldGeneration);
  expect(sameFieldGeneration(generation, { ...generation })).toBe(true);
  expect(sameFieldGeneration(undefined, generation)).toBe(false);
  expect(sameFieldGeneration({ ...generation, session: generation.session + 1 }, generation)).toBe(false);
  expect(sameFieldGeneration({ ...generation, document: generation.document + 1 }, generation)).toBe(false);
  expect(sameFieldGeneration({ ...generation, tick: generation.tick + 1 }, generation)).toBe(false);
});
