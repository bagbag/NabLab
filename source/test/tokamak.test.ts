import { expect, it } from 'vite-plus/test';

import { createFluxSolve, createTokamak, density, ringFlux, stepSeconds } from '../model/tokamak';
import { createTokamakRun } from '../model/tokamak-run';
import { driveFor, machine, ringCurrent, spark, steer } from '../model/tokamak-scene';

const mu0 = 4e-7 * Math.PI,
  column = 129,
  nodes = 65 * column;

it('gives back an exact Solovev flux from its source and edge', () => {
  const box = { left: 3.5, right: 8.8, bottom: -4.8, top: 4.8 },
    grid = createFluxSolve(box),
    exact = (r: number, z: number) =>
      r ** 4 / 8 + r * r * Math.log(r) - z * z + 0.02 * (r ** 4 - 4 * r * r * z * z),
    flux = new Float64Array(nodes),
    source = new Float64Array(nodes);
  let worst = 0,
    most = 0;
  for (const check of [false, true]) {
    for (let i = 0; i <= 64; i++) {
      for (let j = 0; j < column; j++) {
        const k = i * column + j,
          r = grid.radius(i),
          value = exact(r, grid.height(j));
        source[k] = r * r;
        if (check) {
          worst = Math.max(worst, Math.abs(flux[k] - value));
        } else if (i % 64 === 0 || j % 128 === 0) {
          flux[k] = value;
        }
        most = Math.max(most, Math.abs(value));
      }
    }
    if (!check) {
      grid.solve(source, flux);
    }
  }
  expect(worst / most).toBeLessThan(1e-8);
});

const shell = { r: 10, wide: 1.4, sheet: 1.33e-5 },
  round = (radius: number, count: number) =>
    Array.from({ length: count }, (_, k) => ({
      r: shell.r + radius * Math.cos((2 * Math.PI * k) / count),
      z: radius * Math.sin((2 * Math.PI * k) / count),
    })),
  amps = 2e6;
/** A thin round ring in a round shell, in a field across it that changes outwards as r to the power -`index`. */
function thinRing(index: number) {
  const build = (field: number) => {
    const tokamak = createTokamak({
      box: { left: 8.7, right: 11.3, bottom: -1.3, top: 1.3 },
      wall: round(1, 60),
      vessel: round(shell.wide, 48).map((one) => ({ ...one, sheet: shell.sheet })),
      coils: [],
      round: 50,
      given: (r, z) =>
        -field *
        (((1 + index / 2) * r * r) / 2 - (index / 2) * ((r ** 4 - 4 * r * r * z * z) / (4 * shell.r ** 2))),
    });
    return { tokamak, state: tokamak.start({ r: shell.r, z: 0 }, amps, [], 0.3) };
  };
  // The field that leaves nothing for the help to hold it.
  let field = 0.07,
    { tokamak, state } = build(field);
  for (let round = 0; round < 3; round++) {
    field -= state.seen.missing[0];
    ({ tokamak, state } = build(field));
  }
  return { field, tokamak, state };
}

it('needs the field across the ring that Shafranov found', () => {
  const { field, state } = thinRing(0.3),
    { beta, inductance } = state.seen,
    known = ((mu0 * amps) / (4 * Math.PI * shell.r)) * (Math.log(8 * shell.r) + beta + inductance / 2 - 1.5);
  expect(Math.abs(field / known - 1)).toBeLessThan(0.03);
});

it.each([0.3, -0.25, -0.45])('drifts in a shell as a wire does, field index %f', (index) => {
  const { field, tokamak, state } = thinRing(index);
  state.linked = state.linked.map((value, k) => value + 0.03 * Math.sin((2 * Math.PI * k) / 48));
  const heights: number[] = [];
  for (let n = 0; n < 48; n++) {
    tokamak.step(state, { coils: [], watts: 0, frozen: true });
    heights.push(state.z);
  }
  // What pushes it off against what the shell pushes back: from that, how fast it goes while the shell's current dies out.
  const share = (-index * field * 2 * Math.PI * shell.wide ** 2) / (mu0 * amps * shell.r),
    known = share / (1 - share) / ((mu0 * shell.wide) / (2 * shell.sheet)),
    found = Math.log(heights[47] / heights[23]) / (24 * stepSeconds);
  expect(Math.abs(found / known - 1)).toBeLessThan(0.12);
});

/** A run of the scene's machine, held by its own steering or by nobody. */
function run(seconds: number, held: boolean) {
  const tokamak = createTokamak(machine),
    controls = { current: ringCurrent.least, watts: 1e8, out: 0, up: 0 },
    state = tokamak.start(
      spark.place,
      ringCurrent.least,
      driveFor(controls, ringCurrent.least).coils,
      spark.warmth,
    );
  const places = Array.from({ length: 7 }, () => ({ r: state.r, z: state.z }));
  let hottest = 0,
    most = 0,
    push = 0,
    time = 0;
  while (time < seconds && !state.seen.out) {
    const before = places.shift()!,
      moves = {
        r: (state.r - before.r) / (7 * stepSeconds),
        z: (state.z - before.z) / (7 * stepSeconds),
      };
    places.push({ r: state.r, z: state.z });
    tokamak.step(
      state,
      driveFor({ ...controls, ...(held ? steer(state, moves, state.current) : {}) }, state.current),
    );
    hottest = Math.max(hottest, state.heat[0]);
    most = Math.max(most, state.seen.energy);
    push = Math.max(push, Math.abs(state.seen.push));
    time += stepSeconds;
  }
  return { state, hottest, most, push, time };
}

it('keeps a held ring hot, as well as real ones do', () => {
  const { state } = run(6, true),
    { seen, r, current } = state,
    height = seen.tall,
    half = Math.sqrt(seen.volume / (2 * Math.PI ** 2 * r * height)),
    // The ITER scaling IPB98(y,2), for deuterium and tritium.
    known =
      0.0562 *
      (current / 1e6) ** 0.93 *
      (machine.round / r) ** 0.15 *
      100 ** -0.69 *
      (density / 1e19) ** 0.41 *
      2.5 ** 0.19 *
      r ** 1.97 *
      (half / r) ** 0.58 *
      height ** 0.78,
    found = seen.energy / 1e8;
  expect(seen.crossing).toBeDefined();
  expect(state.heat[0] * 11.6).toBeGreaterThan(90);
  // Without the edge barrier that the scaling is for, real rings reach about half to all of it.
  expect(found / known).toBeGreaterThan(0.5);
  expect(found / known).toBeLessThan(1);
});

it('loses a ring that nobody holds: it drifts to the wall, cools and goes out', () => {
  const { state, hottest, most, push, time } = run(20, false);
  expect(state.seen.out).toBe(true);
  expect(time).toBeGreaterThan(4);
  expect(hottest * 11.6).toBeGreaterThan(90);
  expect(state.seen.energy).toBeLessThan(0.1 * most);
  expect(push).toBeGreaterThan(5e6);
});

it('gives a ring alone in space the flux of the wires it is made of', () => {
  const tokamak = createTokamak(machine),
    cells = new Float64Array(nodes),
    own = new Float64Array(nodes),
    wires = [
      [30, 60, 1e6],
      [35, 70, 2e6],
    ];
  for (const [i, j, current] of wires) {
    // Each a small blob, so that the grid can carry it.
    for (let a = -4; a <= 4; a++) {
      for (let b = -4; b <= 4; b++) {
        cells[(i + a) * column + j + b] += (current * Math.exp(-(a * a + b * b) / 4)) / 12.57;
      }
    }
  }
  tokamak.solveOwn(cells, own);
  const { grid } = tokamak;
  for (const [i, j] of [
    [0, 64],
    [64, 40],
    [32, 0],
    [50, 100],
  ]) {
    let sum = 0;
    for (let k = 0; k < nodes; k++) {
      if (!cells[k]) {
        continue;
      }
      sum +=
        cells[k] *
        ringFlux(
          grid.radius(i),
          grid.height(j),
          grid.radius(Math.floor(k / column)),
          grid.height(k % column),
        );
    }
    expect(Math.abs(own[i * column + j] / sum - 1)).toBeLessThan(0.003);
  }
});

it('runs as the scene asks: cold until started, a hand still in time holds it, and it says how long it lasted', () => {
  const machineRun = createTokamakRun(),
    wish = { current: 9e6, watts: 1e8, steers: false };
  machineRun.advance(1, wish);
  expect(machineRun.moment()).toMatchObject({ phase: 'cold', held: 0, hottest: 0 });
  machineRun.start();
  machineRun.advance(3, { ...wish, hand: { r: 0, z: 0 } });
  const { phase, held, hottest, z, tiles, flux } = machineRun.moment();
  expect(phase).toBe('burning');
  expect(held).toBeCloseTo(3, 1);
  expect(hottest).toBeGreaterThan(60);
  expect(Math.abs(z - spark.place.z)).toBeLessThan(0.3);
  expect(Math.max(...tiles)).toBeGreaterThan(105);
  expect(flux).toHaveLength(nodes);
  machineRun.advance(0.5, { ...wish, steers: true });
  expect(machineRun.moment().longest).toBe(held);
  machineRun.clear();
  expect(machineRun.moment()).toMatchObject({ phase: 'cold', held: 0 });
  expect(machineRun.moment().longest).toBe(held);
});
