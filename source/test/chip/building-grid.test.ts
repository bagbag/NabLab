import { afterEach, expect, test } from 'vite-plus/test';

import { pieceMass, type BuildingPiece } from '../../model/building';
import { blockPieces, buildingPlaces } from '../../model/building-block';
import { buildingSceneParts } from '../../model/building-scene';
import { buildingBalls, streetBodies } from '../../model/building-street';
import { createBuildingAdapter, drawnCharges } from '../../runtime/building-grid';
import type { GridAdapter } from '../../runtime/grid-webgpu';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext | undefined, house: GridAdapter | undefined;
afterEach(() => {
  house?.dispose();
  house = undefined;
  context?.dispose();
  context = undefined;
});

type Vector = readonly [number, number, number];
const { grid: node } = buildingSceneParts('building-fall'),
  world = { x: 0.5, y: 0.5, size: 1, rotation: 0 },
  [, singlePlace] = buildingPlaces,
  singlePieces = blockPieces(singlePlace.houses).pieces,
  metres = 90,
  /** The way to the eye as the scene opens, about. */
  eye: Vector = [0.45, 0.74, 0.5],
  dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross = (a: Vector, b: Vector): Vector => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];

const street = streetBodies(singlePlace.things),
  /** In the lane, on the ground, where the first view sees it. */
  allFour: Vector = [-8, 1.5, 0];

async function open(
  strength: number,
  tool = 0,
  place = 1,
  pieces: readonly BuildingPiece[] = singlePieces,
  street = streetBodies(buildingPlaces[place].things),
) {
  const { device } = (context ??= await createWebGpuContext()),
    adapter = await createBuildingAdapter(context, {
      ...node,
      grid: { ...node.grid, params: { strength, pace: 1, tool, place } },
    }),
    [nx, ny] = adapter.nodes,
    { gpu } = device,
    outputs = device.createBuffer({ size: 4 * nx * ny, usage: ['storage', 'copy_dst'] }).gpu;
  house = adapter;
  const read = async (from: GPUBuffer) => {
    const staging = device.createBuffer({ size: from.size, usage: ['copy_dst', 'copy_src'] }),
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
    /** The charges that are drawn, the oldest first: where and when each went off. */
    async fires() {
      const f = await read(adapter.building!.fires),
        [count, first] = new Uint32Array(f.buffer);
      return Array.from({ length: count }, (_, k) => {
        const o = 4 + 8 * ((first + k) % drawnCharges);
        return { at: [...f.subarray(o, o + 3)], when: f[o + 4] };
      });
    },
    /** Where each piece is, how it lies and moves, and the energy of all: of motion, height, bent joints and pressed contacts. */
    async state() {
      const { pieces: all, bonds, pushes, sums } = adapter.building!,
        [f, joints, loads, sum] = await Promise.all([read(all), read(bonds), read(pushes), read(sums)]),
        broken = [0, 0, 0];
      let bars = 0;
      let energy = 0;
      for (let k = 0; k < joints.length / 32; k++) {
        if (joints[32 * k + 24] > 0) {
          energy += loads[12 * k + 3];
          bars += Number(joints[32 * k + 24] === 2);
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
      const place = (i: number, home: Vector = [0, 0, 0]) =>
        home.map((x, k) => x + f[16 * (pieces.length + i) + k]) as unknown as Vector;
      return {
        lie,
        energy,
        broken,
        /** Joints that only their steel still holds. */
        bars,
        f,
        /** The balls that were thrown, and where each box of the street is. */
        balls: Array.from({ length: buildingBalls }, (_, k) => k)
          .filter((k) => (f[16 * (pieces.length + k) + 3] & 7) === 5)
          .map((k) => place(k)),
        street: street.map(({ at }, k) => place(buildingBalls + k, at)),
      };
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
  // In some falls the heap still gives way for a few seconds.
  await run(7);
  was = await state();
  const all = loose(was),
    speeds = all.map(({ speed }) => speed);
  expect(all.filter(({ fell }) => fell > 1).length / all.length).toBeGreaterThan(0.9);
  expect(adapter.building!.standing).toBeLessThan(0.05);
  // Nearly all lies still; single pieces still roll.
  expect(part(speeds, 0.95)).toBeLessThan(0.05);
  // In one of eight falls a single piece still rolled on at over 1 m/s.
  expect(speeds.filter((speed) => speed > 1).length).toBeLessThanOrEqual(1);
  // In nine falls none to nine pairs of the 1,835 pieces ended 5 to 9 cm in each other, more than before the steel. Why is not known.
  const jammed = overlaps(was).filter((depth) => depth > 0.05);
  expect(jammed.length).toBeLessThan(0.01 * all.length);
  expect(jammed.every((depth) => depth < 0.135)).toBe(true);
  // Neighbours, trunks and posts are in the way: the middle of nothing is in them.
  const inside = all.filter(({ at }) =>
    street.some(
      ({ at: mid, half, parked }) => !parked && at.every((x, k) => Math.abs(x - mid[k]) < half[k] - 0.02),
    ),
  );
  expect(inside).toHaveLength(0);
  const under = all.map(({ at, axes, piece: { half } }) => {
    const round = 0.49 * Math.min(...half);
    return round + half.reduce((sum, h, k) => sum + (0.98 * h - round) * Math.abs(axes[k][2]), 0) - at[2];
  });
  // Steel can press a piece it still holds a little deeper than loose ones lie: in 28 falls, here and in a browser, the
  // deepest lay 1.4 to 3.2 cm in the ground.
  expect(under.filter((deep) => deep > 0.03).length).toBeLessThanOrEqual(1);
  expect(Math.max(...under)).toBeLessThan(0.04);
  const { totals } = adapter.building!.heard!;
  const sum = (first: number) => totals.filter((_, k) => k % 6 === first).reduce((all, own) => all + own, 0);
  expect(sum(0)).toBeGreaterThan(300);
  expect(sum(1)).toBeGreaterThan(0);

  adapter.restart(0);
  await run(0.1);
  expect((await state()).f).toEqual(before.f);
  expect(adapter.building!.standing).toBe(1);

  // Opened again, it is the same house: it does not come to rest anew.
  adapter.dispose();
  const again = await open(1);
  await again.run(0.1);
  expect((await again.state()).f).toEqual(before.f);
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

test('charges in quick succession each keep their place and time, and the first pushes to its end', async () => {
  const { adapter, click, run, state, fires } = await open(0.4),
    burst = ({ lie }: State) => lie.flatMap((piece, i) => (piece.burst ? [i] : [])),
    spots: readonly Vector[] = [
      [2, 4.6, 13],
      [-4, 4.6, 13],
      [4, 4.6, 7],
      [-2, 4.6, 4],
    ];
  click(spots[0]);
  await run(2);
  const alone = burst(await state()),
    [lonely] = await fires();
  adapter.restart(0);
  await run(0.1);
  expect(await fires()).toEqual([]);
  spots.forEach(click);
  await run(2);
  const all = await fires();
  expect(all).toHaveLength(4);
  expect(all[0]).toEqual(lonely);
  all.forEach(({ at, when }, k) => {
    expect(at[0]).toBeCloseTo(spots[k][0] - (eye[0] * (spots[k][2] - at[2])) / eye[2], 1);
    // They go off one after the other, not at once.
    expect(when).toBeGreaterThan(k ? all[k - 1].when + 0.15 : -1);
  });
  const after = new Set(burst(await state()));
  expect(alone.length).toBeGreaterThan(10);
  expect(alone.filter((i) => !after.has(i))).toEqual([]);

  // Past the most that are drawn, the oldest gives way.
  for (let k = 4; k <= drawnCharges; k++) {
    click(spots[0]);
  }
  await run(2.5);
  const full = await fires();
  expect(full).toHaveLength(drawnCharges);
  expect(full[0]).toEqual(all[1]);
});

test('a push that is still on its way reaches its end, though the next charge has gone off', async () => {
  const { adapter, click, run, state } = await open(1.4),
    burst = ({ lie }: State) => lie.flatMap((piece, i) => (piece.burst ? [i] : []));
  // So far off that its front needs a quarter of a second, longer than the next one waits.
  click([0, 85, 0]);
  await run(1);
  const alone = burst(await state());
  expect(alone.length).toBeGreaterThan(10);
  adapter.restart(0);
  await run(0.1);
  click([0, 85, 0]);
  // Too far off to break anything.
  click([0, 400, 0]);
  await run(1);
  const after = new Set(burst(await state()));
  expect(alone.filter((i) => !after.has(i))).toEqual([]);
});

test('a thrown ball goes where the click was, breaks a hole, pushes a car, and is gone after Replay', async () => {
  // Small enough for a hole and no more, 0.8 m in radius.
  const { adapter, click, run, state } = await open(0.7, 1);
  // A free throw of 0.6 s: just before it is over, the ball is close to the place.
  click([-1, 4.6, 10]);
  await run(0.55);
  const [ball] = (await state()).balls;
  expect(Math.hypot(ball[0] + 1, ball[1] - 4.6, ball[2] - 10)).toBeLessThan(2.5);
  await run(1.5);
  const hole = await state();
  expect(hole.broken[1]).toBeGreaterThan(50);
  expect(adapter.building!.standing).toBeGreaterThan(0.8);
  // No bang is heard.
  expect(adapter.building!.charges).toHaveLength(0);

  // It stays outside of what never moves, and does not bounce off the street like rubber.
  const parts = ({ balls }: State) =>
    street
      .filter(({ parked }) => !parked)
      .map(({ at, half }) =>
        Math.hypot(...balls[0].map((x, k) => Math.max(0, Math.abs(x - at[k]) - half[k]))),
      );
  await run(2);
  const later = await state();
  expect(Math.min(...parts(later))).toBeGreaterThan(0.6);
  expect(later.balls[0][2]).toBeLessThan(3);

  // The parked car nearest to the corner.
  const parked = street.findIndex(({ at, joined }) => !joined && Math.hypot(at[0] - 5, at[1] - 18) < 0.1),
    away = ({ street: now }: State) => Math.hypot(now[parked][0] - 5, now[parked][1] - 18);
  expect(away(hole)).toBeLessThan(0.05);
  click([5, 18.87, 0.7]);
  await run(1.5);
  const pushed = await state();
  expect(away(pushed)).toBeGreaterThan(0.5);
  // Its cabin stays on it.
  expect(Math.hypot(...pushed.street[parked + 1].map((x, k) => x - pushed.street[parked][k]))).toBeCloseTo(
    Math.hypot(...street[parked + 1].at.map((x, k) => x - street[parked].at[k])),
    1,
  );
  adapter.restart(0);
  await run(0.1);
  const anew = await state();
  expect(anew.balls).toHaveLength(0);
  expect(away(anew)).toBeLessThan(0.01);
});

test('Throw it brings the house down and takes no parked car along', async () => {
  const { adapter, run, state } = await open(1, 1);
  adapter.trigger!('charge');
  // The ball is through the front, and nothing has fallen yet.
  await run(0.8);
  const { street: now } = await state();
  street.forEach(({ at, parked }, k) => {
    if (parked) {
      expect(Math.hypot(...at.map((x, n) => x - now[k][n]))).toBeLessThan(0.1);
    }
  });
  await run(3);
  expect(adapter.building!.standing).toBeLessThan(0.1);
});

test('one charge in the lane by the tower brings down three houses, and the tower falls against the fourth', async () => {
  const [{ houses }] = buildingPlaces,
    { pieces } = blockPieces(houses),
    { adapter, click, run, state } = await open(1.4, 0, 0, pieces);
  // Nothing is worked on, and nothing moves, before the first click.
  await run(1);
  expect(adapter.time).toBe(0);
  expect(adapter.building!.each).toEqual([1, 1, 1, 1]);
  click(allFour);
  let was = await state(),
    rise = 0,
    hung = 0;
  const highest = was.energy;
  while (adapter.time < 14) {
    await run(0.5);
    const now = await state();
    // The push itself is over within 0.15 s.
    if (adapter.time > 1) {
      rise = Math.max(rise, now.energy - was.energy);
    }
    hung = Math.max(hung, now.bars);
    was = now;
  }
  expect(rise).toBeLessThan(0.0001 * highest);
  expect(hung).toBeGreaterThan(100);
  const [tower, flats, ...brick] = adapter.building!.each;
  expect(Math.max(tower, ...brick)).toBeLessThan(0.1);
  // The flats go down as well in about half of such falls, so only the hit is certain.
  expect(flats).toBeLessThan(0.9);
  adapter.restart(0);
  await run(0.1);
  expect(adapter.building!.each).toEqual([1, 1, 1, 1]);
});

test('a smaller charge at the foot of the tower brings down that alone', async () => {
  const { adapter, click, run } = await open(0.85, 0, 0);
  click([-9.5, -6, 1.3]);
  await run(12);
  const [tower, ...others] = adapter.building!.each;
  expect(tower).toBeLessThan(0.1);
  expect(Math.min(...others)).toBeGreaterThan(0.9);
});

test('Set it off brings down the tower as the scene opens', async () => {
  const { adapter, run } = await open(1, 0, 0);
  adapter.trigger!('charge');
  await run(6);
  expect(adapter.building!.each[0]).toBeLessThan(0.1);
});
