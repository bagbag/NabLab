import { expect, test } from 'vite-plus/test';

import { fixedStepsPerSecond, stepFraction, takeFixedSteps } from '../runtime/fixed-steps';
import { framePaces } from './fixtures/frame-paces';

function stepsPerFrame(paces: readonly number[]) {
  let owed = 0;
  return paces.map((seconds) => {
    owed += seconds * fixedStepsPerSecond;
    const steps = takeFixedSteps(owed);
    owed -= steps;
    return steps;
  });
}

test.each(Object.entries(framePaces))('%s takes the steps its simulated time owes', (_name, paces) => {
  const steps = stepsPerFrame(paces);
  const seconds = paces.reduce((sum, value) => sum + value, 0);
  expect(Math.abs(steps.reduce((sum, value) => sum + value, 0) - seconds * fixedStepsPerSecond)).toBeLessThan(
    1,
  );
  expect(Math.max(...steps)).toBeLessThanOrEqual(1);
});

test('a 60 Hz clock takes one step per frame, never the 0, 2, 1 cycle', () => {
  expect(new Set(stepsPerFrame(framePaces['60 Hz']))).toEqual(new Set([1]));
  expect(new Set(stepsPerFrame(framePaces['jittered 60 Hz']))).toEqual(new Set([1]));
});

test('a 120 Hz clock takes a step every other frame', () => {
  const steps = stepsPerFrame(framePaces['120 Hz']);
  expect(steps.every((value, frame) => value === (frame % 2 === 0 ? 0 : 1))).toBe(true);
});

test('the step fraction is the remainder after the steps taken, clamped to 0..1', () => {
  expect(stepFraction(0.5)).toBe(0.5);
  expect(stepFraction(-0.04)).toBe(0);
  expect(stepFraction(1.2)).toBe(1);
  const fractions: number[] = [];
  let owed = 0;
  for (const seconds of framePaces['120 Hz']) {
    owed += seconds * fixedStepsPerSecond;
    owed -= takeFixedSteps(owed);
    fractions.push(stepFraction(owed));
  }
  expect(Math.min(...fractions)).toBeGreaterThanOrEqual(0);
  expect(Math.max(...fractions)).toBeLessThan(1);
  expect(fractions.some((value) => Math.abs(value - 0.5) < 0.05)).toBe(true);
});
