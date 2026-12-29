import { afterEach, expect, test } from 'vite-plus/test';

import {
  cutCells,
  looseCells,
  nextTurn,
  runCrack,
  tears,
  tipLoads,
  tipOf,
  type Crack,
} from '../../model/plastic-crack';
import { compilePlasticSolver, loadPlane } from '../../runtime/plastic-solve';
import { readWords } from '../../runtime/read-words';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

const poisson = 0.46,
  /** For each step of a crack, as the scene needs. */
  rounds = 28;
let context: WebGpuContext | undefined;
afterEach(() => context?.dispose());

/** A plate pulled evenly at both ends, with a crack in it. Its lower corners are held just enough to keep it in place. */
async function plate(nx: number, ny: number, crack: Crack) {
  const made = (context = await createWebGpuContext()),
    solver = (await compilePlasticSolver(made, nx, ny, poisson))(),
    { gpu } = made.device,
    cells = new Float32Array(4 * nx * ny),
    loads = new Float32Array(4 * solver.nodes);
  let shift: Float32Array;
  for (let e = 0; e < nx * ny; e++) {
    cells[4 * e] = 1;
  }
  cells[1] = cells[3] = cells[4 * (nx - 1) + 3] = 1;
  for (const j of [0, ny]) {
    for (let i = 0; i <= nx; i++) {
      loads[4 * (j * (nx + 1) + i) + 1] = (j ? 1 : -1) * (i % nx ? 1 : 0.5);
    }
  }
  gpu.queue.writeBuffer(solver.outer, 16 * loadPlane * solver.nodes, loads);
  const settle = async () => {
    gpu.queue.writeBuffer(solver.cells, 0, cells);
    const encoder = gpu.createCommandEncoder(),
      pass = encoder.beginComputePass();
    solver.setup(pass);
    solver.resume(pass);
    for (let k = 0; k < rounds; k++) {
      solver.round(pass);
    }
    pass.end();
    made.submit(encoder);
    shift = await readWords(made, solver.outer, [{ word: 0, count: 4 * solver.nodes }]);
  };
  const lab = {
    cells,
    depth: (x: number, y: number) => Math.min(x, nx - x, y, ny - y),
    load: (at: Crack) =>
      tipLoads({ values: shift, x: 0, y: 0, wide: nx + 1 }, cells, nx, tipOf(at), at.turn, poisson)[0],
    /** One step on under a pull just strong enough. */
    async run(from: Crack) {
      const now = lab.load(from),
        pull = (1.01 * tears.tip) / nextTurn(now).load,
        next = runCrack(from, { open: pull * now.open, slide: pull * now.slide }, lab.depth);
      await lab.cut(next);
      return next;
    },
    async cut(next: Crack) {
      cutCells(cells, nx, next.path);
      if (!next.through) {
        await settle();
      }
    },
  };
  await lab.cut(crack);
  return lab;
}
const slit = (x: number, y: number, turn: number, length: number): Crack => ({
  path: [
    { x: x - 4 * Math.cos(turn), y: y - 4 * Math.sin(turn) },
    { x: x + length * Math.cos(turn), y: y + length * Math.sin(turn) },
  ],
  turn,
  through: false,
});

test('the load at the tip follows the handbook while a crack runs straight through a plate', async () => {
  const [nx, ny] = [64, 128];
  let crack = slit(0, ny / 2, 0, 16);
  const lab = await plate(nx, ny, crack);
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
    crack = await lab.run(crack);
  }
  expect(crack.path.every(({ y }) => Math.abs(y - ny / 2) < 1)).toBe(true);
});

test('under a pull that does not give way a crack runs through, faster and faster', async () => {
  const [nx, ny] = [64, 128];
  let crack = slit(0, ny / 2, 0, 16);
  const lab = await plate(nx, ny, crack),
    pull = (1.1 * tears.tip) / nextTurn(lab.load(crack)).load,
    loads: number[] = [];
  while (!crack.through && loads.length < 20) {
    const { open, slide } = lab.load(crack),
      load = { open: pull * open, slide: pull * slide };
    loads.push(nextTurn(load).load / tears.tip);
    crack = runCrack(crack, load, lab.depth);
    await lab.cut(crack);
  }
  expect(crack.through).toBe(true);
  expect(loads.length).toBeGreaterThan(2);
  expect(loads).toEqual(loads.toSorted((a, b) => a - b));
});

test('a slanted crack turns across the pull and runs on in one line', async () => {
  const [nx, ny] = [64, 128];
  let crack = slit(0, 48, (40 * Math.PI) / 180, 20);
  const lab = await plate(nx, ny, crack),
    turns: number[] = [];
  while (!crack.through) {
    crack = await lab.run(crack);
    turns.push(crack.turn);
  }
  expect(turns.length).toBeGreaterThan(3);
  expect(Math.max(...turns.map(Math.abs))).toBeLessThan((6 * Math.PI) / 180);
  // The upper part hangs on nothing now. A shape in the scene never touches the picture's sides.
  for (let e = nx; e < nx * ny; e++) {
    if (e % nx === 0 || e % nx === nx - 1) {
      lab.cells[4 * e] = 0;
    }
  }
  const loose = looseCells(lab.cells, nx);
  expect(loose.length / (nx * ny)).toBeGreaterThan(0.4);
  expect(loose.length / (nx * ny)).toBeLessThan(0.6);
});
