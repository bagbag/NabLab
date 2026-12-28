import { expect, test } from 'vite-plus/test';

import { flumeLoad } from '../model/flume';

const block = { x: 50, y: 60, halfWidth: 12, halfHeight: 8, rotation: 0 };
const weight = 9810;

test('still water lifts a drowned block by the weight it pushes aside, however it is turned', () => {
  for (const rotation of [0, 0.4, Math.PI / 2]) {
    const { push, faces } = flumeLoad({ ...block, rotation }, 0.01, (_, j) => weight * 0.01 * j);
    expect(Math.abs(push.x)).toBeLessThan(10);
    // The faces are read a cell outside, so the block counts as a cell larger all around.
    const lift = -push.y / (weight * 0.24 * 0.16);
    expect(lift).toBeGreaterThan(1);
    expect(lift).toBeLessThan(1.15);
    expect(faces).toHaveLength(24);
  }
});

test('water on one side pushes away from it, and air pulls at nothing', () => {
  const { push, faces } = flumeLoad(block, 0.01, (i) => (i < 50 - 12 ? 5000 : -100));
  expect(push.x).toBeCloseTo(5000 * 0.16, 6);
  expect(push.y).toBeCloseTo(0, 6);
  expect(faces.filter(({ pressure }) => pressure > 0).every(({ out }) => out.x < -0.99)).toBe(true);
});
