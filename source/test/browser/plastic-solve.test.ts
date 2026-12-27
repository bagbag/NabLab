import { afterEach, expect, test } from 'vite-plus/test';

import { compilePlasticSolver, loadPlane } from '../../runtime/plastic-solve';
import { readWords } from '../../runtime/read-words';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

const poisson = 0.38;
let context: WebGpuContext | undefined;
afterEach(() => context?.dispose());

type At = (x: number, y: number) => number;
/**
 * A body of cells at rest under a load: `inside` says where it is, `load` what pulls at a node (right, up). Returns
 * the stress in a cell: along x, along y and across.
 */
async function rest(
  nx: number,
  ny: number,
  inside: (x: number, y: number) => boolean,
  load: (i: number, j: number) => readonly [number, number] | undefined,
) {
  context = await createWebGpuContext();
  const solver = (await compilePlasticSolver(context, nx, ny, poisson))(),
    { gpu } = context.device,
    cells = new Float32Array(4 * nx * ny),
    loads = new Float32Array(4 * solver.nodes);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      let part = 0;
      for (let s = 0; s < 64; s++) {
        part += inside(i + ((s % 8) + 0.5) / 8, j + ((s >> 3) + 0.5) / 8) ? 1 / 64 : 0;
      }
      cells[4 * (j * nx + i)] = part && Math.max(0.02, part);
    }
  }
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      loads.set(load(i, j) ?? [0, 0], 4 * (j * (nx + 1) + i));
    }
  }
  gpu.queue.writeBuffer(solver.cells, 0, cells);
  gpu.queue.writeBuffer(solver.outer, 16 * loadPlane * solver.nodes, loads);
  const encoder = gpu.createCommandEncoder(),
    pass = encoder.beginComputePass();
  solver.setup(pass);
  solver.resume(pass);
  for (let k = 0; k < 16; k++) {
    solver.round(pass);
  }
  pass.end();
  context.submit(encoder);
  const shift = await readWords(context, solver.outer, [{ word: 0, count: 4 * solver.nodes }]);
  solver.dispose();
  return (i: number, j: number) => {
    const at = (di: number, dj: number, axis: number) => shift[4 * ((j + dj) * (nx + 1) + i + di) + axis],
      along = (axis: number) => (at(1, 0, axis) + at(1, 1, axis) - at(0, 0, axis) - at(0, 1, axis)) / 2,
      up = (axis: number) => (at(0, 1, axis) + at(1, 1, axis) - at(0, 0, axis) - at(1, 0, axis)) / 2,
      c = 1 / (1 - poisson ** 2);
    return {
      x: c * (along(0) + poisson * up(1)),
      y: c * (up(1) + poisson * along(0)),
      across: ((c * (1 - poisson)) / 2) * (up(0) + along(1)),
    };
  };
}
const difference = ({ x, y, across }: Readonly<{ x: number; y: number; across: number }>) =>
  Math.hypot(x - y, 2 * across);
/** The weight of a node on a straight edge from 0 to `n`. */
const edge = (i: number, n: number) => (i === 0 || i === n ? 0.5 : 1);

test('beside a round hole the pull is three times as strong', async () => {
  const n = 512,
    r = 0.05 * n,
    stress = await rest(
      n,
      1.5 * n,
      (x, y) => Math.hypot(x - n / 2, y - 0.75 * n) > r,
      (i, j) => (j === 0 ? [0, -edge(i, n)] : j === 1.5 * n ? [0, edge(i, n)] : undefined),
    ),
    // On to the rim from the first whole cells beside it.
    from = Math.ceil(n / 2 + r),
    [a, b, c] = [0, 1, 2].map((k) => stress(from + k, 0.75 * n).y),
    away = from + 0.5 - (n / 2 + r),
    rim = a - (b - a) * away + ((c - 2 * b + a) * away * (away + 1)) / 2,
    // A plate ten times as wide as its hole (Heywood).
    known = (2 + 0.9 ** 3) / 0.9;
  expect(rim / known).toBeGreaterThan(0.98);
  expect(rim / known).toBeLessThan(1.02);
  // Far from it the plate carries what pulls on it, and above and below the hole it carries next to nothing.
  expect(stress(20, 60).y).toBeCloseTo(1, 1);
  expect(Math.abs(stress(n / 2, Math.ceil(0.75 * n + r) + 1).y)).toBeLessThan(0.15);
});

test('a bent bar has evenly spaced stripes', async () => {
  const [n, h] = [512, 128],
    turn: At = (_, j) => ((j - h / 2) / (h / 2)) * edge(j, h),
    stress = await rest(
      n,
      h,
      () => true,
      (i, j) => (i === 0 ? [-turn(i, j), 0] : i === n ? [turn(i, j), 0] : undefined),
    );
  for (let j = 4; j < h; j += 17) {
    const known = Math.abs((j + 0.5 - h / 2) / (h / 2));
    expect(Math.abs(difference(stress(n / 2, j)) / known - 1)).toBeLessThan(0.004);
  }
});

test('a squeezed disc carries what the formula says', async () => {
  const n = 512,
    r = 0.45 * n,
    width = 0.02 * n,
    weight = (i: number) => Math.exp(-(((i - n / 2) / width) ** 2) / 2) / (width * Math.sqrt(2 * Math.PI)),
    [low, high] = [-1, 1].map((side) => Math.round(n / 2 + side * 0.985 * r)),
    stress = await rest(
      n,
      n,
      (x, y) => Math.hypot(x - n / 2, y - n / 2) < r,
      (i, j) =>
        Math.abs(i - n / 2) > 4 * width || (j !== low && j !== high)
          ? undefined
          : [0, (j === low ? 1 : -1) * weight(i)],
    ),
    unit = 2 / (Math.PI * 2 * r);
  for (const share of [0, 0.2, 0.4, 0.6]) {
    const i = Math.round(n / 2 + share * r),
      x2 = ((i + 0.5 - n / 2) / r) ** 2,
      known = unit * (((1 - x2) / (1 + x2)) ** 2 - 1 + 4 / (1 + x2) ** 2);
    expect(Math.abs(difference(stress(i, n / 2)) / known - 1)).toBeLessThan(0.02);
  }
});
