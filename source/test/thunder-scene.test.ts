import { expect, test } from 'vite-plus/test';

import { thunderBolt } from '../model/thunder-bolt';
import { landHeight, landOutline, rockDepth, thunderPlaces } from '../model/thunder-scene';

const mountains = [
  { x: -1650, size: 1 },
  { x: 1560, size: 1.15 },
];

test('the bolt runs from the cloud to its foot in one piece', () => {
  const main = thunderBolt.filter(([, , , , energy]) => energy === 1);
  main.slice(1).forEach(([x, y], k) => expect([x, y]).toEqual(main[k].slice(2, 4)));
  expect(main.at(-1)!.slice(2, 4)).toEqual([0, 0]);
  expect(main[0][1]).toBeGreaterThan(1400);
});

test('the places give the outline that the land has', () => {
  const land = landOutline(mountains);
  expect(thunderPlaces(-100, mountains, 760).listener).toEqual([760, 6]);
  for (const [x, y] of land) {
    expect(y).toBe(landHeight(mountains, x));
    expect(rockDepth(mountains, x, y + 1.5)).toBeLessThanOrEqual(0);
  }
  expect(Math.max(...land.map(([, y]) => y))).toBeGreaterThan(900);
});
