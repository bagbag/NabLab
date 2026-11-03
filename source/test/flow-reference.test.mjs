import { test, expect } from 'vite-plus/test';

import {
  validateVectorVelocity,
  vectorVelocityDomain,
  vectorVelocityKernels,
} from '../fields/vector-field.ts';
import { referenceVelocity, referenceRk4, referenceNoise } from './fixtures/flow-reference.ts';

const definition = { kind: 'velocity', kernel: 'vortex', strength: 0.8, scale: 1, seed: 2187 };

test('velocity descriptors admit the prototype controls and reject malformed imported parameters', () => {
  for (const kernel of vectorVelocityKernels) {
    for (const strength of [0, 3]) {
      for (const scale of [0.25, 2.5]) {
        expect(() => validateVectorVelocity({ ...definition, kernel, strength, scale })).not.toThrow();
      }
    }
  }
  for (const patch of [
    { kind: 'gradient' },
    { kernel: 'custom' },
    { strength: NaN },
    { strength: -0.1 },
    { strength: 3.1 },
    { scale: 0 },
    { scale: Infinity },
    { seed: -1 },
    { seed: 2 ** 32 },
    { seed: 1.5 },
  ]) {
    expect(() => validateVectorVelocity({ ...definition, ...patch })).toThrow();
  }
});

test('isotropic normalized x-right/y-down vectors preserve equal-radius vortex tangents on both axes', () => {
  expect(vectorVelocityDomain.axes).toBe('x-right-y-down');
  const horizontal = referenceVelocity(0.4, 0, definition),
    vertical = referenceVelocity(0, 0.4, definition);
  expect(horizontal.x / 2).toBeCloseTo(0, 14);
  expect(-horizontal.y / 2).toBeLessThan(0);
  expect(Math.hypot(horizontal.x / 2, horizontal.y / 2)).toBeCloseTo(
    Math.hypot(vertical.x / 2, vertical.y / 2),
    14,
  );
  const uniform = referenceVelocity(0, 0, {
    ...definition,
    kernel: 'uniform',
    strength: 1,
    scale: 0.25,
    seed: 0,
  });
  expect(uniform.x / 2).toBe(0.5);
  expect(uniform.y).toBe(0);
});

test('reference curl derivatives agree with finite differences and preserve near-zero divergence', () => {
  const epsilon = 1e-5;
  for (const scale of [0.25, 1, 2.5]) {
    for (const seed of [0, 2187, 0xffffffff]) {
      const config = { kernel: 'curl', strength: 3, scale, seed };
      for (const [x, y] of [
        [-0.9, 0.2],
        [0.3, -0.7],
        [0.9, 0.4],
      ]) {
        const left = referenceVelocity(x - epsilon, y, config),
          right = referenceVelocity(x + epsilon, y, config);
        const top = referenceVelocity(x, y - epsilon, config),
          bottom = referenceVelocity(x, y + epsilon, config);
        expect(Math.abs((right.x - left.x + bottom.y - top.y) / (2 * epsilon))).toBeLessThan(0.0001);
        const noise = referenceNoise(x, y, seed);
        const derivativeX =
          (referenceNoise(x + epsilon, y, seed).value - referenceNoise(x - epsilon, y, seed).value) /
          (2 * epsilon);
        const derivativeY =
          (referenceNoise(x, y + epsilon, seed).value - referenceNoise(x, y - epsilon, seed).value) /
          (2 * epsilon);
        expect(noise.dx).toBeCloseTo(derivativeX, 7);
        expect(noise.dy).toBeCloseTo(derivativeY, 7);
      }
    }
  }
});

test('eight RK4 substeps per 1/60 tick preserve circular vortex radius in the chosen integration range', () => {
  for (const scale of [0.25, 1, 2.5]) {
    for (const strength of [0.8, 3]) {
      const config = { ...definition, strength, scale };
      let p = { x: 0.4, y: 0 };
      for (let i = 0; i < 60 * 8; i++) {
        p = referenceRk4(p, 1 / 480, config);
      }
      expect(Math.abs(Math.hypot(p.x / 2, p.y / 2) - 0.2)).toBeLessThan(1e-8);
    }
  }
});
