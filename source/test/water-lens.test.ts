import { expect, test } from 'vite-plus/test';

import { layerOf } from '../looks';
import { createFieldScene } from '../model/field-scenes';
import { activeView } from '../model/field-workspace';
import { landsAt, lightInSpot, waterHeight, waterLens } from '../model/water-lens';

const { document, workspace } = createFieldScene('caustics-lens'),
  { look } = activeView(workspace, 0)!,
  scene = waterLens(document.root, look)!;

test('the light under the hump rises to one sharp best depth within reach of the slider', () => {
  const light = (depth: number) => lightInSpot({ ...scene, depth });
  expect(scene.depth).toBe(layerOf(look, 'caustics')!.depth);
  expect(light(0.4)).toBeGreaterThan(40);
  expect(light(scene.depth)).toBeLessThan(light(0.4) / 5);
  expect(light(0.5)).toBeLessThan(light(0.4));
  // Flat water leaves sunlight as it is.
  expect(lightInSpot({ ...scene, bump: { ...scene.bump, gain: 0 } })).toBeCloseTo(1, 1);
});

test('rays near the middle meet where a round surface of water focuses', () => {
  const { gain, frame } = scene.bump,
    // The radius of the hump's top, and n R / (n - 1) under it.
    round = frame.size ** 2 / (2 * gain),
    depth = (scene.index / (scene.index - 1)) * round - waterHeight(scene, 0);
  expect(landsAt({ ...scene, depth }, 0.001) / 0.001).toBeCloseTo(0, 2);
});
