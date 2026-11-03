import { expect, test } from 'vite-plus/test';

import { createGaussianDocument } from '../model/scalar-document.ts';
import { lowerScalarDocument, validateScalarGpuPlan } from '../runtime/scalar-plan.ts';
import { createScalarState } from '../runtime/scalar-state.ts';
import { sparseArray } from './fixtures/sparse-array.ts';

const limits = { maxGrid: 1024, maxInstructions: 64, maxInputs: 8 };
const constant = (id, value = 1) => ({ kind: 'constant', id, value, gain: 1, offset: 0 });
const input = (id, binding) => ({ kind: 'input', id, input: binding, gain: 1, offset: 0 });
const plan = (instructions, result = instructions.length - 1) => ({ instructions, result });
const holeAt = (values, index) => {
  delete values[index];
  return values;
};

test('the current lowerer produces a valid graphics-independent plan', () => {
  const document = createGaussianDocument();
  const lowered = lowerScalarDocument(document, createScalarState(document));
  expect(validateScalarGpuPlan(lowered.plan, document.samples, [], limits)).toEqual([]);
});

test('bindings preserve first-use order and deduplicate without requiring the last output', () => {
  const field = new Float32Array([1, 2, 3, 4]);
  const program = plan([input('a', 2), input('b', 0), input('c', 2)], 0);
  expect(validateScalarGpuPlan(program, 2, [field, undefined, field], limits)).toEqual([2, 0]);
});

test('invalid graph and Float32 inputs reject before a device compiles or uploads', () => {
  const sparse = sparseArray(2);
  sparse[1] = constant('last');
  const cases = [
    plan(sparse),
    plan([constant('same'), constant('same')]),
    plan([{ ...constant('a'), gain: Infinity }]),
    plan([{ ...constant('a'), offset: 1e100 }]),
    plan([{ ...constant('a'), kind: 'unknown' }]),
    plan([{ kind: 'gaussian', id: 'a', inverse: holeAt([1, 0, 0, 0, 1, 0], 2), gain: 1, offset: 0 }]),
    plan([{ kind: 'reduce', id: 'a', method: 'sum', operands: [0], gain: 1, offset: 0 }]),
    plan([constant('a')], 1),
  ];
  for (const program of cases) {
    expect(() => validateScalarGpuPlan(program, 2, [], limits)).toThrow();
  }
  const program = plan([input('a', 0)]);
  for (const samples of [
    new Float32Array(3),
    new Float32Array([1, NaN, 2, 3]),
    new Float32Array([1, Infinity, 2, 3]),
  ]) {
    expect(() => validateScalarGpuPlan(program, 2, [samples], limits)).toThrow();
  }
});

test('limits come from the actual device without changing ordered reduction semantics', () => {
  const nodes = [
    constant('a'),
    { kind: 'reduce', id: 'sum', method: 'sum', operands: [0, 0], gain: 1, offset: 0 },
  ];
  expect(validateScalarGpuPlan(plan(nodes), 2, [], limits)).toEqual([]);
  expect(() => validateScalarGpuPlan(plan(nodes), 2, [], { ...limits, maxInstructions: 1 })).toThrow();
  expect(() => validateScalarGpuPlan(plan(nodes), 1025, [], limits)).toThrow();
  expect(() =>
    validateScalarGpuPlan(
      plan([constant('a'), { ...nodes[1], operands: Array(1025).fill(0) }]),
      2,
      [],
      limits,
    ),
  ).toThrow();
});
