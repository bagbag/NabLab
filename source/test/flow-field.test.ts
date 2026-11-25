import { expect, expectTypeOf, test } from 'vite-plus/test';

import type { VectorVelocityDefinition } from '../fields/vector-field';
import { copyFlowDefinition, validateFlowDefinition, type FlowDefinition } from '../model/flow-field';

const velocity = (): VectorVelocityDefinition => ({
  kind: 'velocity',
  kernel: 'vortex',
  strength: 0.8,
  scale: 1,
  seed: 2187,
});
const imported = (value: unknown): FlowDefinition => value as FlowDefinition;

test('authored family contains only velocity, with no sample cap or spatial ownership', () => {
  expectTypeOf<keyof FlowDefinition>().toEqualTypeOf<'producer'>();
  expectTypeOf<FlowDefinition['producer']>().toEqualTypeOf<VectorVelocityDefinition>();
  const field: FlowDefinition = { producer: velocity() };
  expect(copyFlowDefinition(field)).toEqual(field);
  // Foreign runtime observation preferences are discarded, never interpreted as authored family settings.
  expect(
    copyFlowDefinition({ ...field, observation: { samples: NaN }, samples: 1024 } as FlowDefinition),
  ).toEqual(field);
});

test('canonical copy detaches nested values, strips foreign fields and preserves exact velocity numbers', () => {
  const producer = { ...velocity(), strength: 0.123456789123, foreign: { device: 'not family data' } };
  const input = { producer, frame: { x: 9 }, clock: 2 };
  const copy = copyFlowDefinition(input);
  expect(copy).toEqual({ producer: { ...velocity(), strength: 0.123456789123 } });
  expect(copy.producer).not.toBe(producer);
  producer.strength = 2;
  producer.seed = 1;
  expect(copy.producer.strength).toBe(0.123456789123);
  expect(copy.producer.seed).toBe(2187);
  expect(copyFlowDefinition(copy)).toEqual(copy);
});

test('missing/malformed family rejects before copying', () => {
  for (const value of [null, undefined, {}, [], { producer: null }]) {
    expect(() => validateFlowDefinition(imported(value))).toThrow();
    expect(() => copyFlowDefinition(imported(value))).toThrow();
  }
});

test('all accepted velocity kernels reuse the existing vector owner and reject invalid imported values', () => {
  for (const kernel of ['uniform', 'vortex', 'dipole', 'curl'] as const) {
    const producer = { ...velocity(), kernel, strength: 3, scale: 0.25, seed: 0xffffffff };
    expect(copyFlowDefinition({ producer }).producer).toEqual(producer);
  }
  expect(() => validateFlowDefinition(imported({ producer: { ...velocity(), seed: -1 } }))).toThrow();
});
