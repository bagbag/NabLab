import { expect, test } from 'vite-plus/test';

import {
  crackGap,
  crackStep,
  cutCells,
  looseCells,
  nextTurn,
  openCrack,
  runCrack,
  tears,
  tipLoads,
  tipOf,
  type Crack,
  type TipLoad,
} from '../model/plastic-crack';
import { plasticRest } from './plastic-rest';

const poisson = 0.46,
  /** For each step of a crack, as the scene needs. */
  rounds = 28;

/** A plate pulled evenly at both ends, with a crack in it. Its lower corners are held just enough to keep it in place. */
function plate(nx: number, ny: number, crack: Crack) {
  const rest = plasticRest(nx, ny, poisson);
  for (let e = 0; e < nx * ny; e++) {
    rest.cells[4 * e] = 1;
  }
  rest.cells[1] = rest.cells[3] = rest.cells[4 * (nx - 1) + 3] = 1;
  for (const j of [0, ny]) {
    for (let i = 0; i <= nx; i++) {
      rest.load[4 * (j * (nx + 1) + i) + 1] = (j ? 1 : -1) * (i % nx ? 1 : 0.5);
    }
  }
  const settle = () => {
    rest.setup();
    rest.resume();
    for (let k = 0; k < rounds; k++) {
      rest.round();
    }
  };
  const load = (at: Crack) =>
    tipLoads(
      { values: rest.shift, x: 0, y: 0, wide: nx + 1 },
      rest.cells,
      nx,
      tipOf(at),
      at.turn,
      poisson,
    )[0];
  cutCells(rest.cells, nx, crack.path);
  settle();
  return {
    rest,
    load,
    depth: (x: number, y: number) => Math.min(x, nx - x, y, ny - y),
    /** One step on under a pull just strong enough. */
    run(from: Crack) {
      const now = load(from),
        pull = (1.01 * tears.tip) / nextTurn(now).load,
        next = runCrack(from, { open: pull * now.open, slide: pull * now.slide }, this.depth);
      this.cut(next);
      return next;
    },
    cut(next: Crack) {
      cutCells(rest.cells, nx, next.path);
      if (!next.through) {
        settle();
      }
    },
  };
}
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

test('the load at the tip follows the handbook while a crack runs straight through a plate', () => {
  const [nx, ny] = [64, 128];
  let crack = slit(0, ny / 2, 0, 16);
  const lab = plate(nx, ny, crack);
  while (!crack.through) {
    const { x } = tipOf(crack),
      a = (Math.PI * x) / (2 * nx),
      // Single edge crack under an even pull (Tada, Paris and Irwin, The Stress Analysis of Cracks Handbook).
      known =
        (Math.sqrt(Math.PI * x) *
          Math.sqrt(Math.tan(a) / a) *
          (0.752 + (2.02 * x) / nx + 0.37 * (1 - Math.sin(a)) ** 3)) /
        Math.cos(a);
    expect(Math.abs(lab.load(crack).open / known - 1)).toBeLessThan(0.02);
    crack = lab.run(crack);
  }
  expect(crack.path.every(({ y }) => Math.abs(y - ny / 2) < 1)).toBe(true);
});

test('under a pull that does not give way a crack runs through, faster and faster', () => {
  const [nx, ny] = [64, 128];
  let crack = slit(0, ny / 2, 0, 16);
  const lab = plate(nx, ny, crack),
    pull = (1.1 * tears.tip) / nextTurn(lab.load(crack)).load,
    loads: number[] = [];
  while (!crack.through && loads.length < 20) {
    const { open, slide } = lab.load(crack),
      load = { open: pull * open, slide: pull * slide };
    loads.push(nextTurn(load).load / tears.tip);
    crack = runCrack(crack, load, lab.depth);
    lab.cut(crack);
  }
  expect(crack.through).toBe(true);
  expect(loads.length).toBeGreaterThan(2);
  expect(loads).toEqual(loads.toSorted((a, b) => a - b));
});

test('a slanted crack turns across the pull and runs on in one line', () => {
  const [nx, ny] = [64, 128];
  let crack = slit(0, 48, (40 * Math.PI) / 180, 20);
  const lab = plate(nx, ny, crack),
    turns: number[] = [];
  while (!crack.through) {
    crack = lab.run(crack);
    turns.push(crack.turn);
  }
  expect(turns.length).toBeGreaterThan(3);
  expect(Math.max(...turns.map(Math.abs))).toBeLessThan((6 * Math.PI) / 180);
  // The upper part hangs on nothing now. A shape in the scene never touches the picture's sides.
  for (let e = nx; e < nx * ny; e++) {
    if (e % nx === 0 || e % nx === nx - 1) {
      lab.rest.cells[4 * e] = 0;
    }
  }
  const loose = looseCells(lab.rest.cells, nx);
  expect(loose.length / (nx * ny)).toBeGreaterThan(0.4);
  expect(loose.length / (nx * ny)).toBeLessThan(0.6);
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
