import { expect, test } from 'vite-plus/test';

import { createFieldScene } from '../model/field-scenes';
import { followGridBodies } from '../runtime/grid-body';
import type { GridAdapter } from '../runtime/grid-webgpu';
import { createSpatialState } from '../runtime/spatial-state';

test('a ball floats at the pose its grid reports, unless the hand or a restart says where it is', () => {
  const { document } = createFieldScene('splash-dam-break');
  const state = createSpatialState(document.root);
  const afloat = { x: 0.4, y: 0.6, velocity: { x: 0.2, y: -0.1 } };
  const grids = new Map([['splash-dam-break-grid', { body: () => afloat } as unknown as GridAdapter]]);
  const follow = (order?: 'held' | 'placed') => {
    const { state: next, bodies } = followGridBodies(document, state, grids, 1 / 60, () => order);
    return { pose: next.poses.ball, told: bodies.get('splash-dam-break-grid') };
  };

  const free = follow();
  expect(free.pose).toMatchObject({ frame: { x: 0.4, y: 0.6, size: 0.07 }, velocity: afloat.velocity });
  expect(free.told).toEqual({ ...afloat, radius: 0.07 });
  for (const order of ['held', 'placed'] as const) {
    const { pose, told } = follow(order);
    expect(pose).toBe(state.poses.ball);
    expect(told).toMatchObject({ x: pose.frame.x, y: pose.frame.y, order });
  }
});
