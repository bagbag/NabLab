import { afterEach, expect, test } from 'vite-plus/test';

import { buildingPieces, pieceMass } from '../../model/building';
import { buildingSceneParts } from '../../model/building-scene';
import { createBuildingAdapter } from '../../runtime/building-grid';
import type { GridAdapter } from '../../runtime/grid-webgpu';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext, house: GridAdapter | undefined;
afterEach(() => {
  house?.dispose();
  house = undefined;
  context?.dispose();
});

type Vector = readonly [number, number, number];
const { grid: node } = buildingSceneParts('building-fall'),
  world = { x: 0.5, y: 0.5, size: 1, rotation: 0 },
  pieces = buildingPieces(),
  metres = 90,
  /** The way to the eye as the scene opens, about. */
  eye: Vector = [0.45, 0.74, 0.5],
  dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross = (a: Vector, b: Vector): Vector => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];

async function open(strength: number) {
  context = await createWebGpuContext();
  const adapter = await createBuildingAdapter(context, {
      ...node,
      grid: { ...node.grid, params: { strength, pace: 1 } },
    }),
    [nx, ny] = adapter.nodes,
    { gpu } = context.device,
    outputs = context.device.createBuffer({ size: 4 * nx * ny, usage: ['storage', 'copy_dst'] }).gpu;
  house = adapter;
  const read = async (from: GPUBuffer) => {
    const staging = context.device.createBuffer({ size: from.size, usage: ['copy_dst', 'copy_src'] }),
      encoder = gpu.createCommandEncoder();
    encoder.copyBufferToBuffer(from, 0, staging.gpu, 0, from.size);
    gpu.queue.submit([encoder.finish()]);
    const words = new Float32Array(await staging.read(from.size));
    staging.destroy();
    return words;
  };
  return {
    adapter,
    /** A click on a place of the house as the eye sees it: the ray through it meets the ground behind. */
    click: ([x, y, z]: Vector) =>
      adapter.poke(
        [
          {
            x: 0.5 + (x - (eye[0] * z) / eye[2]) / metres,
            y: 0.5 + (y - (eye[1] * z) / eye[2]) / metres,
            amplitude: 1,
            eye,
          },
        ],
        world,
      ),
    async run(seconds: number) {
      for (let k = Math.round(seconds / 0.05); k > 0; k--) {
        adapter.advance(0.05, outputs, 0);
        if (k % 2 === 0) {
          await gpu.queue.onSubmittedWorkDone();
        }
      }
    },
    charge: async () => [...(await read(adapter.building!.charge)).subarray(0, 3)],
    /** Where each piece is, how it lies and moves, and the energy of all: of motion, height, bent joints and pressed contacts. */
    async state() {
      const { pieces: all, bonds, pushes, sums } = adapter.building!,
        [f, joints, loads, sum] = await Promise.all([read(all), read(bonds), read(pushes), read(sums)]),
        broken = [0, 0, 0];
      let energy = 0;
      for (let k = 0; k < joints.length / 32; k++) {
        if (joints[32 * k + 24] > 0) {
          energy += loads[12 * k + 3];
        } else {
          broken[joints[32 * k + 3]]++;
        }
      }
      const lie = pieces.map((piece, i) => {
        const o = 16 * i,
          [x, y, z, w] = f.subarray(o + 4, o + 8),
          at = piece.at.map((home, k) => home + f[o + k]) as unknown as Vector,
          axes: readonly Vector[] = [
            [1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y)],
            [2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)],
            [2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y)],
          ],
          speed: Vector = [f[o + 8], f[o + 9], f[o + 10]],
          spin: Vector = [f[o + 12], f[o + 13], f[o + 14]],
          burst = (f[o + 3] & 7) === 3,
          mass = pieceMass(piece),
          [hx, hy, hz] = piece.half.map((h) => h * h);
        if (piece.storey >= 0 && !burst) {
          const turns = [hy + hz, hx + hz, hx + hy].reduce(
            (whole, inertia, k) => whole + inertia * dot(axes[k], spin) ** 2,
            0,
          );
          energy += mass * (0.5 * dot(speed, speed) + turns / 6 + 9.81 * at[2]) + sum[20 * i + 7];
        }
        return {
          piece,
          at,
          axes,
          burst,
          speed: Math.hypot(...speed),
          fell: -f[o + 2],
          fixed: piece.storey < 0,
        };
      });
      return { lie, energy, broken, f };
    },
  };
}
type State = Awaited<ReturnType<Awaited<ReturnType<typeof open>>['state']>>;

/** How deep each two loose pieces with their rounded corners stand in each other, by separating axes. */
function overlaps({ lie }: State) {
  const loose = lie.filter(({ burst, fixed }) => !burst && !fixed),
    found: number[] = [],
    reach = ({ piece: { half }, axes }: (typeof lie)[number], along: Vector) => {
      const round = 0.49 * Math.min(...half);
      return round + half.reduce((sum, h, k) => sum + (0.98 * h - round) * Math.abs(dot(axes[k], along)), 0);
    };
  loose.forEach((a, i) => {
    for (const b of loose.slice(i + 1)) {
      const way = b.at.map((x, k) => x - a.at[k]) as unknown as Vector;
      if (dot(way, way) > 2.9) {
        continue;
      }
      let least = Infinity;
      for (const axis of [...a.axes, ...b.axes, ...a.axes.flatMap((u) => b.axes.map((v) => cross(u, v)))]) {
        const long = Math.hypot(...axis);
        if (long > 1e-3) {
          const along = axis.map((x) => x / long) as unknown as Vector;
          least = Math.min(least, reach(a, along) + reach(b, along) - Math.abs(dot(way, along)));
        }
      }
      found.push(least);
    }
  });
  return found.filter((deep) => deep > 0).sort((a, b) => b - a);
}

const loose = ({ lie }: State) => lie.filter(({ burst, fixed }) => !burst && !fixed),
  part = (values: readonly number[], share: number) =>
    [...values].sort((a, b) => a - b)[Math.floor(share * (values.length - 1))];

test('it stands still until something happens, sways after a far charge and loses the sway', async () => {
  // So far away that no concrete or brick breaks.
  const { adapter, click, run, state } = await open(0.8),
    before = await state();
  await run(1);
  expect(adapter.time).toBe(0);
  click([0, 40, 0]);
  await run(2);
  // How far the roof is from its place across the front, every 0.05 s.
  const roof = ({ lie }: State) => {
      const top = lie.filter(({ piece }) => piece.kind === 0 && piece.storey === 6);
      return top.reduce((sum, { at, piece }) => sum + at[1] - piece.at[1], 0) / top.length;
    },
    still = roof(before),
    swings: number[] = [];
  let after = await state();
  for (let k = 0; k < 120; k++) {
    await run(0.05);
    swings.push(Math.abs(roof((after = await state())) - still));
  }
  expect(after.broken.slice(0, 2)).toEqual([0, 0]);
  expect(after.broken[2]).toBeGreaterThan(20);
  expect(adapter.building!.standing).toBe(1);
  // A swing takes 1.5 s: four of them leave between a tenth and two thirds of it, as a few percent of damping do.
  const [first, last] = [Math.max(...swings.slice(0, 30)), Math.max(...swings.slice(90))];
  expect(first).toBeGreaterThan(0.005);
  expect(last / first).toBeGreaterThan(0.1);
  expect(last / first).toBeLessThan(0.67);
});

test('the opening charge brings it down by forces alone, and Replay builds it anew', async () => {
  const { adapter, click, run, state, charge } = await open(1),
    before = await state();
  await run(0.1);
  click([-1, 4.6, 1.3]);
  await run(0.2);
  // On the ray through the click, a metre behind what it meets: a pane stands up to 0.3 m back from the front.
  const way = (await charge()).map((x, k) => [-1, 4.6, 1.3][k] - x) as unknown as Vector,
    behind = Math.hypot(...way);
  expect(behind).toBeGreaterThan(0.99);
  expect(behind).toBeLessThan(1.31);
  expect(dot(way, eye) / behind / Math.hypot(...eye)).toBeCloseTo(1, 3);
  let was = await state(),
    rise = 0;
  const highest = was.energy;
  while (adapter.time < 20) {
    await run(0.2);
    const now = await state();
    rise = Math.max(rise, now.energy - was.energy);
    was = now;
  }
  // Nothing pushes any more, so no energy comes in: 0.4 of 46,500 is what the steps make.
  expect(rise).toBeLessThan(0.0001 * highest);
  const all = loose(was),
    speeds = all.map(({ speed }) => speed);
  expect(all.filter(({ fell }) => fell > 1).length / all.length).toBeGreaterThan(0.9);
  expect(adapter.building!.standing).toBeLessThan(0.05);
  // Nearly all lies still; single pieces still roll.
  expect(part(speeds, 0.95)).toBeLessThan(0.05);
  expect(part(speeds, 1)).toBeLessThan(1);
  // No two falls are alike: in about half of them a pair gets stuck in each other, up to half a metre deep, seldom three.
  expect(overlaps(was).filter((depth) => depth > 0.05).length).toBeLessThanOrEqual(4);
  const under = all.map(({ at, axes, piece: { half } }) => {
    const round = 0.49 * Math.min(...half);
    return round + half.reduce((sum, h, k) => sum + (0.98 * h - round) * Math.abs(axes[k][2]), 0) - at[2];
  });
  expect(Math.max(...under)).toBeLessThan(0.02);
  const { totals } = adapter.building!.heard!;
  const sum = (first: number) => totals.filter((_, k) => k % 6 === first).reduce((all, own) => all + own, 0);
  expect(sum(0)).toBeGreaterThan(300);
  expect(sum(1)).toBeGreaterThan(0);

  adapter.restart(0);
  await run(0.1);
  expect((await state()).f).toEqual(before.f);
  expect(adapter.building!.standing).toBe(1);
});

test('a small charge high up blows panes out and leaves the house standing, and the next one goes on from there', async () => {
  const { adapter, click, run, state } = await open(0.4);
  click([2, 4.6, 13]);
  await run(2);
  const first = await state(),
    burst = ({ lie }: State) => lie.filter((piece) => piece.burst).length;
  expect(burst(first)).toBeGreaterThan(10);
  expect(adapter.building!.standing).toBeGreaterThan(0.95);
  click([-4, 4.6, 13]);
  await run(1);
  const second = await state();
  expect(burst(second)).toBeGreaterThan(burst(first) + 3);
  // What burst before has not come back.
  expect(first.lie.every(({ burst: gone }, i) => !gone || second.lie[i].burst)).toBe(true);
});
