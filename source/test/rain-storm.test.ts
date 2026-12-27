import { expect, test } from 'vite-plus/test';

import { rainReach, slantedKm, slantedPlace } from '../model/rain';
import { rainScene } from '../model/rain-scene';
import {
  boltAt,
  coverAt,
  coverHolds,
  coverTakes,
  coverWord,
  drawStorm,
  firstStorm,
  hailWord,
  houseKinds,
  stormAt,
  stormFoot,
  stormPace,
  stormPast,
  stormTown,
  stormVerdict,
  townHouses,
  townSize,
  type StormKind,
} from '../model/rain-storm';

/** How near the middle of a storm's hail, or of its rain, comes to the town's middle, in km. */
const nearest = (kind: StormKind, hail: boolean) => {
  let least = Infinity;
  for (let gone = 0; gone < 100; gone += 0.5) {
    for (const cell of stormAt({ ...firstStorm, kind }, gone).cells) {
      if (cell.hail > 0 === hail) {
        least = Math.min(least, Math.hypot(cell.east - stormTown.east, cell.south - stormTown.south));
      }
    }
  }
  return least;
};

test('a place in the slanted view leads back to where it lies on the land', () => {
  const frame = { x: 0.4, y: 0.7, size: 2 },
    km = { x: 33, y: -24 },
    place = slantedPlace(frame, km),
    back = slantedKm(frame, place);
  expect(back.x).toBeCloseTo(km.x);
  expect(back.y).toBeCloseTo(km.y);
  // The town lies north of the radar, to the right, and east of it, nearer to us.
  expect(place.x).toBeGreaterThan(frame.x);
  expect(place.y).toBeGreaterThan(frame.y);
});

test('hail comes to the town, passes it by, or there is none', () => {
  expect(nearest('hail', true)).toBeLessThan(5);
  expect(nearest('passes', true)).toBeGreaterThan(15);
  // Its rain comes nonetheless, so one has to look which part goes where.
  expect(nearest('passes', false)).toBeLessThan(5);
  expect(nearest('rain', true)).toBe(Infinity);
});

test('nothing but its hail tells one storm from another', () => {
  const look = (kind: StormKind) => {
    const { cells, clouds } = stormAt({ ...firstStorm, kind }, 20);
    return { cells: cells.map((cell) => ({ ...cell, hail: 0 })), clouds };
  };
  expect(look('rain')).toEqual(look('hail'));
  expect(look('passes')).toEqual(look('hail'));
});

test('a storm starts where the radar hears it and ends once it is past the town', () => {
  for (const kind of ['hail', 'rain', 'passes'] as const) {
    const storm = { ...firstStorm, kind },
      { x, y } = stormFoot(storm, 0);
    expect(Math.hypot(x, y)).toBeLessThan(rainReach);
    expect(stormPast(storm, 50)).toBe(false);
    expect(stormPast(storm, 95)).toBe(true);
  }
});

test('three storms bring each kind once, in an order that chance sets', () => {
  const values = [0.9, 0.5, 0.5, 0.1, 0.5, 0.5, 0, 0.5, 0.5, 0.4, 0.5, 0.5];
  let bag: readonly StormKind[] = [];
  const kinds = Array.from({ length: 4 }, () => {
    const next = drawStorm(bag, () => values.shift()!);
    ({ bag } = next);
    return next.storm.kind;
  });
  expect(kinds).toEqual(['passes', 'hail', 'rain', 'rain']);
});

test('cover takes its time, holds, and ends', () => {
  expect(coverAt(0)).toBe(0);
  expect(coverAt(coverTakes / 2)).toBeCloseTo(0.5);
  expect(coverAt(coverTakes)).toBe(1);
  expect(coverAt(coverTakes + coverHolds)).toBe(1);
  expect(coverAt(coverTakes + coverHolds + 4)).toBe(0);
  // A town just warned is not one that has opened again.
  expect(coverWord(0)).toMatch(/close/);
  expect(coverWord(coverTakes)).toMatch(/under cover/);
  expect(coverWord(coverTakes + coverHolds + 1)).toMatch(/opened/);
});

test('the line at the end says what the warning was worth', () => {
  const hail = { kind: 'hail', hail: true } as const,
    none = { hit: 0, ready: 0 };
  expect(stormVerdict({ hit: 11, ready: 11, first: 64 }, 40, hail)).toMatch(/11 houses.*All/);
  expect(stormVerdict({ hit: 11, ready: 4, first: 64 }, 60, hail)).toMatch(/4 were ready.*late/);
  expect(stormVerdict({ hit: 11, ready: 0, first: 97 }, 2, hail)).toMatch(/none was ready.*early/);
  expect(stormVerdict({ hit: 11, ready: 0, first: 64 }, undefined, hail)).toMatch(/Nobody had warned/);
  expect(stormVerdict(none, 40, { kind: 'rain', hail: true })).toMatch(/only rain.*for nothing/);
  expect(stormVerdict(none, undefined, { kind: 'passes', hail: true })).toMatch(/passed by.*Well read/);
  // Without hail in the settings none can have passed.
  expect(stormVerdict(none, undefined, { kind: 'passes', hail: false })).toMatch(/only rain/);
});

test('while hail falls the words tell shut houses from broken ones', () => {
  expect(hailWord({ hit: 5, ready: 5 })).toMatch(/all whole/);
  expect(hailWord({ hit: 7, ready: 3 })).toMatch(/4 houses/);
});

test('bolts are seconds apart and there is none as a storm sets off', () => {
  let [strikes, last, lit] = [0, -Infinity, false];
  for (let t = 0; t < 120; t += 0.05) {
    const now = boltAt(t).light > 0;
    if (now && !lit) {
      strikes++;
      expect(t - last).toBeGreaterThan(2);
      last = t;
      expect(t).toBeGreaterThan(5);
    }
    lit = now;
  }
  expect(strikes).toBeGreaterThan(10);
});

test('houses stand in the town, the front ones first, and no two in one place', () => {
  const houses = Array.from({ length: townSize }, (_, k) => townHouses.slice(8 * k, 8 * k + 8));
  houses.forEach(([north, east, , , kind], k) => {
    expect(Math.hypot(north / 11.5, east / 9)).toBeLessThan(1);
    expect(houseKinds[kind]).toBeDefined();
    expect(east).toBeLessThanOrEqual(k ? houses[k - 1][1] : Infinity);
    for (const [other, row] of houses.slice(k + 1)) {
      expect(Math.hypot(north - other, east - row)).toBeGreaterThan(1.5);
    }
  });
});

test('the scene starts with no shower of its own and drifts showers with the storm', () => {
  const { others, grid } = rainScene('weather-storm'),
    [group] = others;
  if (group?.kind !== 'group' || group.motion.mode !== 'drift') {
    throw Error('No drifting group');
  }
  expect(group.children).toEqual([]);
  const { x, y } = group.initialVelocity!,
    from = slantedKm(grid.frame, grid.frame),
    to = slantedKm(grid.frame, { x: grid.frame.x + x, y: grid.frame.y + y }),
    [start, later] = [0, stormPace * grid.grid.params.wind].map((gone) => stormFoot(firstStorm, gone));
  expect(to.x - from.x).toBeCloseTo(later.x - start.x);
  expect(to.y - from.y).toBeCloseTo(later.y - start.y);
});
