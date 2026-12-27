import { expect, test } from 'vite-plus/test';

import { districtCharge, districtHouses, districtScene, districtSceneId } from '../model/district-scene';
import { createFieldScene } from '../model/field-scenes';
import { gridOutputBlockWords } from '../model/grid-field';

test('the three gauges stand in the open, equally far from the first charge, which waits for the user', () => {
  const { gauges } = districtScene();
  expect(gauges).toHaveLength(3);
  for (const { frame } of gauges) {
    expect(Math.hypot(frame.x - districtCharge.x, frame.y - districtCharge.y)).toBeCloseTo(0.4, 9);
    for (const { x, y } of Object.values(districtHouses)) {
      expect(frame.x > x[0] && frame.x < x[1] && frame.y > y[0] && frame.y < y[1]).toBe(false);
    }
  }
  const air = createFieldScene(districtSceneId).document.root.children.find(({ kind }) => kind === 'grid');
  expect(air?.kind === 'grid' && air.grid.waits).toBe(true);
});

test('only a gas that keeps its highest pressure publishes a plane for it', () => {
  const { grid } = districtScene().grid,
    plain = { ...grid, params: { ...grid.params, keeps: 0 } };
  expect(gridOutputBlockWords(grid, 100) - gridOutputBlockWords(plain, 100)).toBe(100);
});
