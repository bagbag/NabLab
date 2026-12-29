import { expect, test } from 'vite-plus/test';

import {
  crackGap,
  crackStep,
  nextTurn,
  openCrack,
  runCrack,
  tears,
  tipOf,
  type Crack,
  type TipLoad,
} from '../model/plastic-crack';

const far = () => 50;
const degrees = (load: TipLoad) => (nextTurn(load).turn * 180) / Math.PI;
const slit = (x: number, y: number, turn: number, length: number): Crack => ({
  path: [
    { x: x - 4 * Math.cos(turn), y: y - 4 * Math.sin(turn) },
    { x: x + length * Math.cos(turn), y: y + length * Math.sin(turn) },
  ],
  turn,
  through: false,
});

test('a crack turns as far as its loads say, and waits below what the plastic bears', () => {
  // A slanted crack in a wide plate: 53.1 degrees at 45, 70.5 where it only slides (Erdogan and Sih, 1963).
  expect(degrees({ open: 1, slide: 1 })).toBeCloseTo(-53.13, 1);
  expect(degrees({ open: 0, slide: 1 })).toBeCloseTo(-70.53, 1);
  const crack = slit(0, 50, 0, 20);
  expect(runCrack(crack, { open: 0.99 * tears.tip, slide: 0 }, far)).toBe(crack);
  expect(tipOf(runCrack(crack, { open: tears.tip, slide: 0 }, far)).x).toBeCloseTo(20 + crackStep + crackGap);
});

const right = (x: number) => x - 10;
test('a new crack starts at the edge and runs into the plastic, or both ways from inside', () => {
  for (const x of [8, 12]) {
    const [crack, none] = openCrack({ x, y: 30 }, Math.PI / 2, right);
    expect(none).toBeUndefined();
    expect(tipOf(crack).x).toBeCloseTo(10 + crackStep, 0);
    expect(crack.path[0].x).toBeLessThan(10);
  }
  expect(
    openCrack({ x: 60, y: 30 }, Math.PI / 2, right).map(({ turn }) => Math.round(Math.cos(turn))),
  ).toEqual(expect.arrayContaining([1, -1]));
});
