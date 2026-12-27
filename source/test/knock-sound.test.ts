// What knocks on the magnet table and in the brake, the shock over the bubbles and the town that shakes.
import { expect, test } from 'vite-plus/test';

import { bubbleScene, createShockListener } from '../model/gas-bubble-scene';
import { createKnockListener, knockSound, type Knock } from '../model/knock-sound';
import { createShaking, createTownListener, rumbleSounds } from '../model/quake-sound';

const rate = 24000,
  loud = (ear: Float32Array) => Math.sqrt(ear.reduce((sum, v) => sum + v ** 2, 0)),
  knock = (change: Partial<Knock>) =>
    knockSound({ on: 'magnet', energy: 1, side: 0, seed: 1, ...change }, rate);

test('a harder knock is louder, is heard from its side and has died away at its end', () => {
  expect(loud(knock({ energy: 4 })[0])).toBeGreaterThan(1.4 * loud(knock({ energy: 0.5 })[0]));
  const [left, right] = knock({ side: 0.8 });
  expect(loud(right)).toBeGreaterThan(1.4 * loud(left));
  expect(loud(right.subarray(-1200))).toBeLessThan(0.02 * loud(right));
});

test('each knock is one sound, just after it happened, and a Restart forgets them', () => {
  const listen = createKnockListener(),
    hit = { at: 1, on: 'floor', energy: 1, side: 0 } as const;
  expect(listen(0.9, 0.9, [])).toHaveLength(0);
  const [sound] = listen(1.01, 1.01, [hit]);
  expect(sound.at).toBeGreaterThan(1.01);
  expect(sound.at).toBeLessThan(1.1);
  expect(listen(1.03, 1.03, [hit])).toEqual([sound]);
  expect(listen(0, 0, [])).toHaveLength(0);
});

test('a shock is heard once, when it gets to the middle, and a faster one sooner', () => {
  const { grid } = bubbleScene(),
    heard = (mach: number) => createShockListener()({ at: 5, mach }, grid);
  expect(createShockListener()(undefined, grid)).toHaveLength(0);
  expect(heard(1.5)).toHaveLength(1);
  // From 0.9 before the middle, at 0.3 a second.
  expect(heard(1.5)[0].at).toBeCloseTo(8, 1);
  expect(heard(2)[0].at).toBeLessThan(heard(1.5)[0].at);
  // Sent too soon, a second one runs into the first and has no front of its own.
  const listen = createShockListener(),
    first = listen({ at: 5, mach: 1.5 }, grid);
  expect(listen({ at: 6, mach: 1.5 }, grid)).toEqual(first);
  expect(listen({ at: 8, mach: 1.5 }, grid)).toHaveLength(2);
  expect(listen(undefined, grid)).toHaveLength(0);
});

test('in the town each thing breaks once, in its quarter, and still ground is silent', () => {
  const listen = createTownListener(),
    quarters = { house: 0, neighbour: 2, tower: 3 },
    felt = { house: 0, neighbour: 0, tower: 0, places: [0.2, 0.8], shaking: [], since: 0 };
  expect(listen(felt, quarters)).toHaveLength(0);
  const sounds = listen({ ...felt, tower: 0.4, since: 1 }, quarters);
  expect(sounds).toHaveLength(1);
  expect(listen({ ...felt, tower: 0.9, since: 2 }, quarters)).toEqual(sounds);
  // Put where the ground shook more, the house does not break as it lands there.
  const moved = { ...felt, house: 2, tower: 0.9, places: [0.4, 0.8], since: 3 };
  expect(listen(moved, quarters)).toEqual(sounds);
  expect(listen({ ...moved, since: 4 }, quarters)).toEqual(sounds);
  expect(listen(felt, quarters)).toHaveLength(0);
  expect(rumbleSounds([0, 0.01]).every(({ level }) => level === 0)).toBe(true);
  const shaking = createShaking();
  shaking(1, [1, 0]);
  expect(shaking(1.1, [0, 0])[0]).toBeGreaterThan(0.6);
  expect(shaking(3, [0, 0])[0]).toBeLessThan(0.02);
});
