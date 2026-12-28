import { expect, test } from 'vite-plus/test';

import { tornadoDamage, undamaged } from '../model/tornado-damage';
import { layLand, pieceKinds } from '../model/tornado-land';

const land = layLand(),
  { pieces, buildings } = land,
  none = { uprooted: 0, snapped: 0 },
  house = buildings.find(({ kind }) => kind === 'house')!,
  of = (kind: number, { from, to } = house) =>
    pieces.flatMap((piece, k) => (k >= from && k < to && piece[3] === kind ? [k] : [])),
  after = (gone: readonly number[], trees = none) => tornadoDamage(land, (k) => gone.includes(k), trees);

test('a whole country has no rating', () => {
  expect(undamaged(land)).toEqual({ buildings: 0, of: buildings.length, trees: 0 });
});

test('the rating follows the worst damage, by the published winds', () => {
  const roof = of(pieceKinds.panel),
    walls = of(pieceKinds.wall),
    barn = of(pieceKinds.sheet, buildings[0]);
  // 74 mph for a barn roof torn open, 97, 122, 132 and 170 mph for a house.
  expect(after(barn.slice(0, 1)).rating).toMatchObject({ ef: 0 });
  expect(after(roof.slice(0, 1)).rating).toMatchObject({ ef: 1 });
  expect(after(roof).rating).toMatchObject({ ef: 2 });
  expect(after([...roof, walls[0]]).rating).toMatchObject({ ef: 2, by: 'a house with walls down' });
  const all = after([...barn, ...roof, ...walls]);
  expect(all).toMatchObject({ buildings: 2, rating: { ef: 4, by: 'a house without walls' } });
  // 166 to 200 mph.
  expect(all.rating!.winds.map((wind) => Math.round(wind ?? 0))).toEqual([74, 89]);
});

test('trees and the power line count where no building stands, fields and vehicles do not', () => {
  const only = (kind: number) => pieces.flatMap((piece, k) => (piece[3] === kind ? [k] : []));
  expect(after([], { uprooted: 40, snapped: 0 })).toMatchObject({ trees: 40, rating: { ef: 1 } });
  expect(after(only(pieceKinds.frame).slice(0, 1)).rating?.ef).toBe(2);
  expect(after([...only(pieceKinds.straw), ...only(pieceKinds.bale), ...only(pieceKinds.car)]).rating).toBe(
    undefined,
  );
});
