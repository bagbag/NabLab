import { expect, test } from 'vite-plus/test';

import { cloudBase, growBolt } from '../model/bolt';
import { cloudFrom, cloudStrike, groundStrike, nearest } from '../model/strike';
import { landHeight, landOutline, listenerPlace, rockDepth } from '../model/thunder-scene';

const mountains = [
  { x: -1650, size: 1 },
  { x: 1560, size: 1.15 },
];
const bolts = [1, 2, 3].map(growBolt);

test('a click on the land gets a bolt from the cloud through it down to the land', () => {
  for (const [x, y] of [
    [-100, 600],
    [900, 40],
    [1500, 900],
    [-1700, 100],
  ] as const) {
    const { pieces } = groundStrike(bolts, [x, y], mountains, 760, 1),
      main = pieces.filter(({ way, inside }) => !way && !inside),
      foot = main.at(-1)!;
    main.slice(1).forEach(({ from }, k) => expect(from).toEqual(main[k].to));
    expect(main[0].from[1]).toBeGreaterThanOrEqual(cloudBase);
    // It ends where its last piece goes into the land.
    expect(foot.from[1]).toBeGreaterThan(landHeight(mountains, foot.from[0]));
    expect(rockDepth(mountains, ...foot.to)).toBeGreaterThan(-15);
    // Inside the rock there is no point to pass through.
    if (y > landHeight(mountains, x)) {
      expect(Math.min(...main.map(({ to }) => Math.hypot(to[0] - x, to[1] - y)))).toBeLessThan(15);
    }
    expect(Math.min(...main.map(({ to }) => Math.abs(to[0] - 760) + to[1]))).toBeGreaterThan(nearest / 2);
  }
});

test('a click in the clouds gets a flash that never comes down', () => {
  const { pieces } = cloudStrike(bolts, [300, 1700], 1),
    xs = pieces.map(({ from }) => from[0]);
  expect(pieces.every(({ from, to }) => Math.min(from[1], to[1]) > cloudFrom)).toBe(true);
  expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(1500);
});

test('the outline is the land, and the microphone hangs over it', () => {
  const land = landOutline(mountains);
  expect(listenerPlace(mountains)).toEqual([760, 6]);
  expect(listenerPlace(mountains, { x: 0.5, y: 0.6 })).toEqual([0, 600]);
  // Not in the rock.
  expect(listenerPlace(mountains, { x: 0.5 + 1560 / 2000, y: 0.8 })[1]).toBeGreaterThan(900);
  for (const [x, y] of land) {
    expect(y).toBe(landHeight(mountains, x));
    expect(rockDepth(mountains, x, y + 1.5)).toBeLessThanOrEqual(0);
  }
  expect(Math.max(...land.map(([, y]) => y))).toBeGreaterThan(900);
});
