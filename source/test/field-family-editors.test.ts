import { expect, test } from 'vite-plus/test';

import { alignedOrbitalOrientations } from '../app/field-family-editors';

const determinant = (axes: readonly (readonly number[])[]) => {
  const [a, b, c] = axes;
  return (
    a[0] * (b[1] * c[2] - b[2] * c[1]) -
    a[1] * (b[0] * c[2] - b[2] * c[0]) +
    a[2] * (b[0] * c[1] - b[1] * c[0])
  );
};

test('aligned orbital choices are the 24 distinct proper axis rotations', () => {
  expect(alignedOrbitalOrientations).toHaveLength(24);
  expect(new Set(alignedOrbitalOrientations.map((axes) => JSON.stringify(axes))).size).toBe(24);
  for (const axes of alignedOrbitalOrientations) {
    expect(determinant(axes)).toBe(1);
    for (const axis of axes) {
      expect(axis.reduce((sum, value) => sum + value * value, 0)).toBe(1);
    }
    for (let i = 0; i < 3; i++) {
      for (let j = i + 1; j < 3; j++) {
        expect(axes[i].reduce((sum, value, k) => sum + value * axes[j][k], 0)).toBe(0);
      }
    }
  }
});
