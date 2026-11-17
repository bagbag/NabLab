import { expect, test } from 'vite-plus/test';

import { floor125, numberStep, typedStep } from '../app/number-step';

test('floor125 picks the largest 1, 2 or 5 times a power of ten that fits', () => {
  expect([0.0099, 0.01, 0.019, 0.02, 0.049, 0.05, 0.099, 1, 3.9, 50, 7e-7].map(floor125)).toEqual([
    0.005, 0.01, 0.01, 0.02, 0.02, 0.05, 0.05, 1, 2, 50, 5e-7,
  ]);
});

test('a bounded linear range steps by about a hundredth of it', () => {
  expect(numberStep({ min: 0, max: 1 }, 0.5).step).toBe(0.01);
  expect(numberStep({ min: 0.1, max: 2 }, 1).step).toBe(0.01);
  expect(numberStep({ min: -1000, max: 1000 }, 3).step).toBe(20);
  expect(numberStep({ min: 0, max: 4 }, 0.2)).toEqual({ step: 0.02, min: 0, max: 4 });
  // The step does not depend on the value, and the bounds stay the authored ones.
  expect(numberStep({ min: 0.5, max: 32 }, 1).step).toBe(numberStep({ min: 0.5, max: 32 }, 30).step);
});

test('integers step by a whole 1-2-5 step of about a hundredth of the range, at least 1', () => {
  const at = (min: number, max: number) => numberStep({ min, max, integer: true }, min + 1).step;
  expect(at(1, 200)).toBe(1);
  expect(at(2, 16)).toBe(1);
  expect(at(64, 2048)).toBe(10);
  expect(at(100, 200000)).toBe(1000);
  expect(numberStep({ integer: true }, 5)).toEqual({ step: 1, min: undefined, max: undefined });
  expect(numberStep({ min: 64, max: 2048, integer: true }, 512)).toEqual({ step: 10, min: 64, max: 2048 });
});

test('a tiny range keeps a tiny step', () => {
  expect(numberStep({ min: 0, max: 1e-5 }, 3e-6).step).toBe(1e-7);
});

test('wide-ratio and logarithmic ranges step by a few percent of the value, on a grid inside the bounds', () => {
  // Viscosity: 1e-6..0.1 is five decades.
  const at = (value: number) => numberStep({ min: 1e-6, max: 0.1 }, value);
  expect(at(2e-4)).toEqual({ step: 2e-5, min: 2e-5, max: 0.1 });
  expect(at(0.05)).toEqual({ step: 5e-3, min: 5e-3, max: 0.1 });
  // Down at the bottom of the range the step shrinks with the value, so the bound reaches the authored one.
  expect(at(1e-6)).toEqual({ step: 1e-7, min: 1e-6, max: 0.1 });
  for (const value of [1e-6, 3e-5, 2e-3, 0.1]) {
    const { step } = at(value);
    expect(step / value).toBeGreaterThan(0.04);
    expect(step / value).toBeLessThanOrEqual(0.1);
  }
  // A narrow range that is logarithmic by authoring.
  expect(numberStep({ min: 1, max: 4, logarithmic: true }, 2)).toEqual({ step: 0.2, min: 1, max: 4 });
  expect(numberStep({ min: 0.25, max: 32 }, 1)).toEqual({ step: 0.1, min: 0.3, max: 32 });
});

test('an unbounded or half-bounded box steps by a few percent of the value', () => {
  expect(numberStep({}, 40)).toEqual({ step: 2, min: undefined, max: undefined });
  expect(numberStep({}, -0.3).step).toBe(0.1);
  expect(numberStep({}, 0).step).toBe(0.1);
  expect(numberStep({ min: Number.MIN_VALUE }, 0.5)).toEqual({ step: 0.05, min: 0.05, max: undefined });
});

test('floor125 returns rounded steps', () => {
  for (const step of [5e-6, 5e-11, 5e-15, 5e-22, 2e-7]) {
    expect(floor125(step)).toBe(step);
    expect(floor125(step * 1.9)).toBe(step === 2e-7 ? 2e-7 : step);
  }
});

test('a range that reaches 0 or is unbounded below steps by at least 0.1, so 0.5 reaches 0 and goes negative', () => {
  let value = 0.5;
  const walk = [];
  for (let i = 0; i < 7; i++) {
    value = Number((value - numberStep({}, value).step).toPrecision(12));
    walk.push(value);
  }
  expect(walk).toEqual([0.4, 0.3, 0.2, 0.1, 0, -0.1, -0.2]);
  expect(numberStep({ min: 0 }, 0.03).step).toBe(0.1);
  expect(numberStep({ min: 0 }, 400).step).toBe(20);
  // A strictly positive range keeps its value-proportional step.
  expect(numberStep({ min: Number.MIN_VALUE }, 0.03).step).toBe(0.002);
});

test('a value too small for a step and bounds that cross fall back to the authored bounds', () => {
  expect(numberStep({ min: 1e-6, max: 0.1 }, Number.MIN_VALUE)).toEqual({
    step: 0.0005,
    min: 1e-6,
    max: 0.1,
  });
  expect(numberStep({ min: Number.MIN_VALUE }, Number.MIN_VALUE)).toEqual({
    step: 1,
    min: Number.MIN_VALUE,
    max: undefined,
  });
  expect(numberStep({ min: 1.01, max: 1.04, logarithmic: true }, 1.02)).toEqual({
    step: 0.0002,
    min: 1.01,
    max: 1.04,
  });
});

test('typedStep follows the typed number while it parses', () => {
  expect(typedStep({ min: 1e-6, max: 0.1 }, '0.003', 0.05).step).toBe(2e-4);
  expect(typedStep({ min: 1e-6, max: 0.1 }, '', 0.05).step).toBe(5e-3);
  expect(typedStep({ min: 1e-6, max: 0.1 }, '1e', 0.05).step).toBe(5e-3);
  expect(typedStep({}, '0', 7).step).toBe(0.1);
});
