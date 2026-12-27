import { expect, test } from 'vite-plus/test';

import { buildingLinks, buildingView } from '../model/building';
import { blockHouses, blockKinds, blockPieces, buildingPlaces } from '../model/building-block';
import { streetBodies } from '../model/building-street';
import { packBuilding } from '../runtime/building-grid';

const [place] = buildingPlaces,
  { pieces, joints, house } = blockPieces(),
  bodies = streetBodies(place.things);

test('every piece of the block holds on to its own house, none to more than the solver has room for', () => {
  const holds = pieces.map(() => 0);
  joints.forEach(({ a, b }) => {
    expect(house[a]).toBe(house[b]);
    holds[a]++;
    holds[b]++;
  });
  expect(pieces).toHaveLength(4008);
  expect(joints).toHaveLength(7354 - bodies.filter(({ joined }) => joined).length);
  expect(Math.min(...holds.filter((_, i) => pieces[i].storey >= 0))).toBeGreaterThan(0);
  expect(Math.max(...holds)).toBeLessThanOrEqual(buildingLinks);
  // The picture and the solver take all pieces from the first pane on as glass.
  const panes = pieces.findIndex(({ kind }) => kind === 2);
  expect(pieces.every(({ kind }, i) => (kind === 2) === i >= panes)).toBe(true);
});

test('lanes part the houses, and they stand clear of the street and within the picture', () => {
  const reach = blockHouses.map(({ kind, at }) => {
    const { long, deep } = blockKinds[kind];
    return { at, half: [long / 2, deep / 2] };
  });
  reach.forEach((a, i) => {
    expect(Math.abs(a.at[0]) + a.half[0]).toBeLessThan(buildingView.width / 2);
    expect(Math.abs(a.at[1]) + a.half[1]).toBeLessThan(buildingView.height / 2);
    for (const b of reach.slice(i + 1)) {
      expect(
        Math.max(...[0, 1].map((k) => Math.abs(a.at[k] - b.at[k]) - a.half[k] - b.half[k])),
      ).toBeGreaterThan(3.9);
    }
    for (const { at, half } of bodies) {
      expect(Math.max(...[0, 1].map((k) => Math.abs(at[k] - a.at[k]) - half[k] - a.half[k]))).toBeGreaterThan(
        1,
      );
    }
  });
});

test('nothing fixed of the street is within reach of what lies on the plot', () => {
  // The largest piece from its middle to its corner, and how far the solver looks beyond it.
  const reach = 0.75 + 0.4 + 0.75;
  for (const { plot, things } of buildingPlaces) {
    for (const { at, half, parked } of streetBodies(things)) {
      expect(parked || [0, 1].some((k) => Math.abs(at[k]) - half[k] > plot[k] + reach)).toBe(true);
    }
  }
});

test('the solver learns of each piece which house it is of, and of each joint of concrete what its steel bears', () => {
  const { count, built, bonds, steel, joints: all } = packBuilding(place);
  expect(count).toBe(pieces.length + 6 + bodies.length);
  pieces.forEach((_, i) => expect(built[12 * i + 11]).toBe(house[i]));
  // Joints with steel come first. A floor's bears 2.75 N/mm² over concrete's density, a column's more than twice as much.
  const bears = all.map((_, k) => new Float32Array(bonds, 128 * k + 12, 1)[0]);
  expect(Math.min(...bears.slice(0, steel))).toBeCloseTo(1146, 0);
  expect(Math.max(...bears.slice(0, steel))).toBeCloseTo(2708, 0);
  expect(Math.max(...bears.slice(steel))).toBe(0);
  // A ball and a car sleep each on their own.
  for (let i = pieces.length; i < count; i++) {
    expect(built[12 * i + 11]).toBe(i);
  }
});
