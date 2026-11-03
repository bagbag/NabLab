import { expect, expectTypeOf, test } from 'vite-plus/test';

import type { VectorVelocityDefinition } from '../fields/vector-field';
import {
  copyFlowDefinition,
  copyFlowTracerDefinition,
  flowResetRequired,
  validateFlowDefinition,
  validateFlowTracerDefinition,
  type FlowDefinition,
  type FlowTracerDefinition,
  type FlowSampledDefinition,
  type FlowBoundary,
} from '../model/flow-field';
import type { FlowGpuDefinition, FlowBoundary as RuntimeBoundary } from '../runtime/flow-gpu';

type PreviousFlowGpuDefinition = Readonly<{
  velocity: VectorVelocityDefinition;
  samples: number;
  tracerCount: number;
  seed: number;
  lifetime: number;
  boundary: 'respawn' | 'wrap' | 'stop';
  substeps?: number;
}>;
const velocity = (): VectorVelocityDefinition => ({
  kind: 'velocity',
  kernel: 'vortex',
  strength: 0.8,
  scale: 1,
  seed: 2187,
});
const tracers = (): FlowTracerDefinition => ({
  tracerCount: 1024,
  seed: 8128,
  lifetime: 12,
  boundary: 'respawn',
});
const fixture = (): FlowDefinition => ({ producer: velocity(), tracers: tracers() });
const imported = (value: unknown): FlowDefinition => value as FlowDefinition;

test('legacy runtime payload keeps exact old assignability, readonly/optional shape and boundary exports', () => {
  expectTypeOf<FlowGpuDefinition>().toEqualTypeOf<PreviousFlowGpuDefinition>();
  expectTypeOf<PreviousFlowGpuDefinition>().toExtend<FlowGpuDefinition>();
  expectTypeOf<FlowGpuDefinition>().toExtend<PreviousFlowGpuDefinition>();
  expectTypeOf<FlowSampledDefinition>().toEqualTypeOf<FlowGpuDefinition>();
  expectTypeOf<RuntimeBoundary>().toEqualTypeOf<FlowBoundary>();
  expectTypeOf<FlowTracerDefinition>().toEqualTypeOf<
    Omit<PreviousFlowGpuDefinition, 'velocity' | 'samples'>
  >();
  const old: PreviousFlowGpuDefinition = { velocity: velocity(), samples: 512, ...tracers() };
  const current: FlowGpuDefinition = old;
  expect(current).toBe(old);
});

test('authored family contains only velocity and optional attached tracers, with no sample cap or spatial ownership', () => {
  expectTypeOf<keyof FlowDefinition>().toEqualTypeOf<'producer' | 'tracers'>();
  expectTypeOf<FlowDefinition['producer']>().toEqualTypeOf<VectorVelocityDefinition>();
  const field: FlowDefinition = { producer: velocity() };
  expect(() => validateFlowDefinition(field)).not.toThrow();
  expect(copyFlowDefinition(field)).toEqual(field);
  expect(copyFlowDefinition({ ...field, tracers: undefined })).not.toHaveProperty('tracers');
  // Foreign runtime observation preferences are discarded, never interpreted as authored family settings.
  expect(
    copyFlowDefinition({ ...field, observation: { samples: NaN }, samples: 1024 } as FlowDefinition),
  ).toEqual(field);
});

test('canonical copy detaches nested values, strips foreign fields and preserves exact velocity numbers', () => {
  const producer = { ...velocity(), strength: 0.123456789123, foreign: { device: 'not family data' } };
  const attached = { ...tracers(), foreign: [1] };
  const input = { producer, tracers: attached, frame: { x: 9 }, clock: 2 };
  const copy = copyFlowDefinition(input);
  expect(copy).toEqual({
    producer: { ...velocity(), strength: 0.123456789123 },
    tracers: { ...tracers(), substeps: 8 },
  });
  expect(copy.producer).not.toBe(producer);
  expect(copy.tracers).not.toBe(attached);
  producer.strength = 2;
  producer.seed = 1;
  attached.seed = 1;
  attached.foreign.push(2);
  expect(copy.producer.strength).toBe(0.123456789123);
  expect(copy.producer.seed).toBe(2187);
  expect(copy.tracers?.seed).toBe(8128);
  expect(copyFlowDefinition(JSON.parse(JSON.stringify(copy)))).toEqual(copy);
  expect(copyFlowDefinition(copy)).toEqual(copy);
  expect(copyFlowTracerDefinition(tracers())).toEqual({ ...tracers(), substeps: 8 });
});

test('missing/malformed family or optional attachment rejects before copying or reset comparison', () => {
  for (const value of [
    null,
    undefined,
    {},
    [],
    { producer: null },
    { producer: velocity(), tracers: null },
    { producer: velocity(), tracers: false },
    { producer: velocity(), tracers: {} },
  ]) {
    expect(() => validateFlowDefinition(imported(value))).toThrow();
    expect(() => copyFlowDefinition(imported(value))).toThrow();
    expect(() => flowResetRequired(imported(value), fixture())).toThrow();
    expect(() => flowResetRequired(fixture(), imported(value))).toThrow();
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

test('tracer validation retains accepted bounds and rejects explicit null substeps', () => {
  for (const [key, values] of Object.entries({
    tracerCount: [0, 16385, 0.5, NaN],
    seed: [-1, 2 ** 32, 0.5, Infinity],
    lifetime: [NaN, Infinity, 0, 31],
    boundary: ['bounce', null],
    substeps: [null, 0, 17, 0.5],
  })) {
    for (const value of values) {
      const attached = { ...tracers(), [key]: value } as FlowTracerDefinition;
      expect(() => validateFlowTracerDefinition(attached)).toThrow();
      expect(() => copyFlowTracerDefinition(attached)).toThrow();
      expect(() => copyFlowDefinition({ producer: velocity(), tracers: attached })).toThrow();
    }
  }
  for (const boundary of ['respawn', 'wrap', 'stop'] as const) {
    for (const substeps of [1, 16]) {
      expect(() =>
        validateFlowTracerDefinition({
          tracerCount: 16384,
          seed: 0xffffffff,
          lifetime: 30,
          boundary,
          substeps,
        }),
      ).not.toThrow();
    }
  }
  expect(() =>
    validateFlowTracerDefinition({ tracerCount: 1, seed: 0, lifetime: 1, boundary: 'stop' }),
  ).not.toThrow();
});

test('reset scope is attached tracer initialization, with omitted substeps equivalent to eight', () => {
  const base = fixture();
  expect(flowResetRequired(base, copyFlowDefinition(base))).toBe(false);
  expect(flowResetRequired(base, { producer: velocity(), tracers: { ...tracers(), substeps: 8 } })).toBe(
    false,
  );
  for (const [key, value] of Object.entries({
    tracerCount: 33,
    seed: 0,
    lifetime: 8,
    boundary: 'wrap',
    substeps: 4,
  })) {
    expect(flowResetRequired(base, { producer: velocity(), tracers: { ...tracers(), [key]: value } })).toBe(
      true,
    );
  }
  for (const producer of [
    { ...velocity(), kernel: 'curl' as const },
    { ...velocity(), strength: 1.7 },
    { ...velocity(), scale: 2 },
    { ...velocity(), seed: 99 },
  ]) {
    expect(flowResetRequired(base, { producer, tracers: tracers() })).toBe(false);
  }
  const unattached: FlowDefinition = { producer: velocity() };
  expect(flowResetRequired(unattached, { producer: { ...velocity(), seed: 99 } })).toBe(false);
  expect(flowResetRequired(unattached, base)).toBe(true);
  expect(flowResetRequired(base, unattached)).toBe(true);
});
