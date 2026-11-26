import { test, expect } from 'vite-plus/test';

import {
  validateVectorVelocity,
  vectorVelocityKernels,
  vectorVelocityStrengthRange,
} from '../fields/vector-field.ts';
import { CURL_GAIN, referenceVelocity, referenceNoise } from './fixtures/flow-reference.ts';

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

test('only the point vortex accepts signed strength, with the same bound owned by the editor contract', () => {
  expect(vectorVelocityStrengthRange('point-vortex')).toEqual({ min: -3, max: 3 });
  for (const kernel of vectorVelocityKernels.filter((value) => value !== 'point-vortex')) {
    expect(vectorVelocityStrengthRange(kernel)).toEqual({ min: 0, max: 3 });
    expect(() => validateVectorVelocity({ ...definition, kernel, strength: -0.1 })).toThrow();
  }
  expect(() => validateVectorVelocity({ ...definition, kernel: 'point-vortex', strength: -3 })).not.toThrow();
  expect(() => validateVectorVelocity({ ...definition, kernel: 'point-vortex', strength: -3.1 })).toThrow();
});

test('point vortex reverses circulation by sign, has a finite core, and has 1/r exterior speed', () => {
  const pointVortex = (x, y, strength) =>
    referenceVelocity(x, y, { ...definition, kernel: 'point-vortex', strength });
  const positive = pointVortex(1.5, 0, 0.7),
    negative = pointVortex(1.5, 0, -0.7);
  expect(negative.x).toBe(-positive.x);
  expect(negative.y).toBe(-positive.y);
  const near = pointVortex(2, 0, 1),
    far = pointVortex(4, 0, 1);
  expect(Math.hypot(near.x, near.y) / Math.hypot(far.x, far.y)).toBe(2);
  const center = pointVortex(0, 0, 1),
    coreEdge = pointVortex(1, 0, 1),
    outsideEdge = pointVortex(1 + 1e-8, 0, 1);
  expect(Math.hypot(center.x, center.y)).toBe(0);
  expect(coreEdge.y).toBe(1);
  expect(outsideEdge.y).toBeCloseTo(coreEdge.y, 7);
});

test('doublet matches the exact exterior, with finite continuous velocity at its core edge', () => {
  const doublet = (x, y) => referenceVelocity(x, y, { ...definition, kernel: 'doublet', strength: 0.7 });
  const exterior = doublet(2, 1),
    radiusSquared = 5;
  expect(exterior.x).toBeCloseTo((0.7 * (1 - 4)) / (radiusSquared * radiusSquared), 14);
  expect(exterior.y).toBeCloseTo((-2 * 0.7 * 2) / (radiusSquared * radiusSquared), 14);
  for (const [x, y] of [
    [0, 0],
    [1, 0],
    [Math.SQRT1_2, Math.SQRT1_2],
  ]) {
    const inside = doublet(x * (1 - 1e-8), y * (1 - 1e-8));
    const edge = doublet(x, y);
    expect(Number.isFinite(inside.x) && Number.isFinite(inside.y)).toBe(true);
    expect(inside.x).toBeCloseTo(edge.x, 7);
    expect(inside.y).toBeCloseTo(edge.y, 7);
  }
});

test('isotropic normalized x-right/y-down vectors preserve equal-radius vortex tangents on both axes', () => {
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

// Median |curl velocity| (strength 1, scale 1) over local [-1,1]^2 on a 64x64 grid, seeds below.
function medianCurlSpeed(offset = 0) {
  const speeds = [];
  for (const seed of [0, 2187, 12345, 0xffffffff]) {
    for (let j = 0; j < 64; j++) {
      for (let i = 0; i < 64; i++) {
        const v = referenceVelocity(-1 + (2 * i) / 63 + offset, -1 + (2 * j) / 63 + offset, {
          kernel: 'curl',
          strength: 1,
          scale: 1,
          seed,
        });
        speeds.push(Math.hypot(v.x, v.y));
      }
    }
  }
  return speeds.toSorted((a, b) => a - b)[speeds.length >> 1];
}

test('curl keeps the value-noise kernel median speed and no longer vanishes at lattice nodes', () => {
  // Median of the deleted value-noise kernel (gain 0.48) over the same samples: 0.43394.
  expect(CURL_GAIN).toBe(0.44);
  expect(Math.abs(medianCurlSpeed() / 0.43394 - 1)).toBeLessThan(0.03);
  const median = medianCurlSpeed();
  let nodes = 0;
  for (let cx = 0; cx < 8; cx++) {
    for (let cy = 0; cy < 8; cy++) {
      // Local chart point whose noise input (p*1.5 + (7.23, -3.17)) is the lattice node (cx, cy).
      const v = referenceVelocity((cx - 7.23) / 1.5, (cy + 3.17) / 1.5, {
        kernel: 'curl',
        strength: 1,
        scale: 1,
        seed: 12345,
      });
      nodes += Math.hypot(v.x, v.y) / median;
    }
  }
  expect(nodes / 64).toBeGreaterThan(0.5);
});
