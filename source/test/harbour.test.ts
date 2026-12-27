import { expect, test } from 'vite-plus/test';

import {
  createBay,
  fleet,
  groundAt,
  hullAt,
  inHarbour,
  moleHeads,
  stampBoat,
  stillMetal,
  touch,
  type BayPlace,
} from '../model/harbour';

const [own, ...others] = fleet.map(({ boat }) => boat),
  anchored = others.filter((_, k) => !fleet[k + 1].speed);
/** How far a place is from all that does not move. */
const clear = (x: number, y: number) =>
  Math.min(groundAt(x, y), ...anchored.map((boat) => hullAt(boat, x, y)));

test('every gap between two obstacles that a boat fits through is at least 8 waves wide', () => {
  // Obstacles on a grid of half waves, joined where not even a boat's width is between them.
  const fine = 2,
    left = -52,
    across = 104 * fine + 1,
    up = 58 * fine + 1,
    group = new Int32Array(across * up).fill(-1),
    inside: number[] = [];
  for (let k = 0; k < group.length; k++) {
    if (clear(left + (k % across) / fine, Math.floor(k / across) / fine) < 0.2) {
      inside.push(k);
    }
  }
  const nodes = inside.map((k) => [k % across, Math.floor(k / across)] as const),
    near = 2.5 * fine;
  let groups = 0;
  const member = new Map(inside.map((k, n) => [k, n]));
  for (const start of inside) {
    if (group[start] >= 0) {
      continue;
    }
    const queue = [start];
    group[start] = groups;
    for (let k = queue.pop(); k !== undefined; k = queue.pop()) {
      const [i, j] = nodes[member.get(k)!];
      for (let dj = -near; dj <= near; dj++) {
        for (let di = -near; di <= near; di++) {
          const to = (j + dj) * across + i + di;
          if (
            i + di >= 0 &&
            i + di < across &&
            member.has(to) &&
            group[to] < 0 &&
            Math.hypot(di, dj) <= near
          ) {
            group[to] = groups;
            queue.push(to);
          }
        }
      }
    }
    groups++;
  }
  let least = Infinity;
  // Only nodes at an edge count.
  const edges = inside.filter((k) => [1, -1, across, -across].some((by) => !member.has(k + by))),
    of = edges.map((k) => [...nodes[member.get(k)!], group[k]] as const);
  for (const [i, j, a] of of) {
    for (const [m, n, b] of of) {
      if (a < b) {
        least = Math.min(least, Math.hypot(i - m, j - n) / fine);
      }
    }
  }
  expect(groups).toBeGreaterThan(5);
  expect(least).toBeGreaterThanOrEqual(8);
});

test('a way 8 waves wide leads from the start into the harbour', () => {
  const seen = new Set<string>(),
    queue: BayPlace[] = [{ x: own.x, y: own.y }];
  let home = false;
  while (queue.length && !home) {
    const { x, y } = queue.pop()!,
      key = `${x} ${y}`;
    if (seen.has(key) || Math.abs(x) > 50 || y < 0 || y > 56 || clear(x, y) < 4) {
      continue;
    }
    seen.add(key);
    home = inHarbour({ x, y });
    queue.push({ x: x + 0.5, y }, { x: x - 0.5, y }, { x, y: y + 0.5 }, { x, y: y - 0.5 });
  }
  expect(home).toBe(true);
});

test('the boats sail their rounds clear of everything, also of a boat that waits at the start', () => {
  const bay = createBay();
  let least = Infinity;
  for (let k = 0; k < 1200; k++) {
    bay.step(0.25);
    const { boats, bump } = bay.state;
    expect(bump).toBeUndefined();
    boats.forEach((boat, n) => {
      if (n && fleet[n].speed) {
        expect(touch(boat, [boats[0], ...anchored])).toBeUndefined();
        least = Math.min(least, groundAt(boat.x, boat.y));
      }
    });
  }
  expect(least).toBeGreaterThan(2);
});

test('the boat goes where it is pulled and stops there', () => {
  const bay = createBay(),
    goal = { x: -25, y: 43 };
  bay.steer(goal);
  for (let k = 0; k < 40; k++) {
    bay.step(0.5);
  }
  const [boat] = bay.state.boats;
  expect(Math.hypot(boat.x - goal.x, boat.y - goal.y)).toBeLessThan(0.7);
  // Steps of the picture do not change the way.
  const other = createBay();
  other.steer(goal);
  for (let k = 0; k < 200; k++) {
    other.step(0.1);
  }
  expect(other.state.boats[0].x).toBeCloseTo(boat.x, 1);
});

test('a boat that runs onto a shoal shows where, then starts again at sea', () => {
  const bay = createBay();
  bay.steer({ x: -6, y: 28 });
  let waited = 0;
  while (!bay.state.bump && waited++ < 400) {
    bay.step(0.1);
  }
  const at = bay.state.bump!;
  expect(groundAt(at.x, at.y)).toBeLessThan(0);
  expect(Math.hypot(at.x + 6, at.y - 28)).toBeLessThan(5);
  bay.step(1);
  expect(bay.state.bump?.ago).toBeGreaterThan(0.9);
  bay.step(3);
  expect(bay.state).toMatchObject({ bump: undefined, goal: undefined, home: false });
  expect(bay.state.boats[0]).toEqual(own);
});

test('two boats that meet bump as well', () => {
  const [, second] = fleet;
  expect(touch(own, others)).toBeUndefined();
  expect(touch({ ...own, x: second.boat.x + 1, y: second.boat.y + 1.5, heading: 0.4 }, others)).toBeDefined();
});

test('between the moles the boat is home', () => {
  const bay = createBay(),
    { near, far } = moleHeads,
    mouth = { x: (near.x + far.x) / 2, y: (near.y + far.y) / 2 };
  expect(inHarbour(mouth)).toBe(false);
  // Outside the moles, on either side, one is not home.
  for (const [x, y] of [
    [16, 1],
    [17, 3],
    [20, 7],
    [32, 26],
    [44, 25.5],
  ]) {
    expect(inHarbour({ x, y })).toBe(false);
  }
  // Between the shoals, then in.
  for (const place of [{ x: 2, y: 38 }, { x: 5, y: 30 }, { x: 16, y: 29 }, mouth, { x: 28, y: 14 }]) {
    bay.steer(place);
    for (let k = 0; k < 300 && !bay.state.home; k++) {
      const [{ x, y }] = bay.state.boats;
      if (Math.hypot(x - place.x, y - place.y) < 1) {
        break;
      }
      bay.step(0.1);
    }
  }
  expect(bay.state.bump).toBeUndefined();
  expect(bay.state.home).toBe(true);
});

test('the waves meet metal where the boats and rocks are', () => {
  const grid = { across: 840, up: 490, fine: 8, x: 420, y: 470 },
    depth = stillMetal(grid),
    at = (x: number, y: number) =>
      depth[Math.round(grid.y - y * 8) * grid.across + Math.round(grid.x + x * 8)];
  expect(at(-6, 28)).toBeGreaterThan(0);
  expect(at(0, 0)).toBeLessThan(0);
  expect(at(0, -0.4)).toBeGreaterThan(0);
  expect(at(5, 30)).toBeLessThan(-8);
  stampBoat(depth, grid, { x: 5, y: 30, heading: 0, half: 2.6 });
  expect(at(5, 32)).toBeGreaterThan(0);
  expect(at(7, 30)).toBeLessThan(0);
});
