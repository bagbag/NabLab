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
  expect(() => validateFlowDefinition(field)).not.toThrow();
  expect(copyFlowDefinition(field)).toEqual(field);
  // Foreign runtime observation preferences are discarded, never interpreted as authored family settings.
  expect(
    copyFlowDefinition({ ...field, observation: { samples: NaN }, samples: 1024 } as FlowDefinition),
  ).toEqual(field);
});

test('dot tracer settings of old recipes, valid or not, are ignored and dropped', () => {
  for (const tracers of [
    { tracerCount: 1024, seed: 8128, lifetime: 12, boundary: 'wrap', substeps: 4 },
    { tracerCount: 0, boundary: 'bounce' },
    null,
  ]) {
    const old = imported({ producer: velocity(), tracers });
    expect(() => validateFlowDefinition(old)).not.toThrow();
    expect(copyFlowDefinition(old)).toEqual({ producer: velocity() });
  }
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
  expect(copyFlowDefinition(JSON.parse(JSON.stringify(copy)))).toEqual(copy);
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
  for (const [key, values] of Object.entries({
    kind: ['gradient'],
    kernel: ['unknown'],
    strength: [NaN, Infinity, -1, 4],
    scale: [0, 3],
    seed: [-1, 2 ** 32, 0.1],
  })) {
    for (const value of values) {
      expect(() => validateFlowDefinition(imported({ producer: { ...velocity(), [key]: value } }))).toThrow();
    }
  }
});
