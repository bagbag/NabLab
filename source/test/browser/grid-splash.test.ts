import { afterEach, expect, test } from 'vite-plus/test';

import type { GridFieldObject } from '../../model/field-document';
import { flumeMetres } from '../../model/flume';
import { defaultGridDefinition, type GridDefinition } from '../../model/grid-field';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { createFlumeGauge, type FlumeReading } from '../../runtime/flume-gauge';
import { createGridAdapter, type GridAdapter, type GridMedium } from '../../runtime/grid-webgpu';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

// Splashing water on the real GPU, in a bare tank whose walls and water are written straight into the medium.
const size = 128;
let context: WebGpuContext | undefined;
const owned: { destroy(): void }[] = [];
const tanks: GridAdapter[] = [];
afterEach(() => {
  tanks.splice(0).forEach((tank) => tank.dispose());
  owned.splice(0).forEach((resource) => resource.destroy());
  context?.dispose();
  context = undefined;
});

type Region = (x: number, y: number) => number;
/** Signed depth inside a box, as a box shape gives it. */
const box =
  (left: number, right: number, top: number, bottom: number): Region =>
  (x, y) =>
    Math.min(x - left, right - x, y - top, bottom - y);
const nowhere: Region = () => -1;

async function fill(
  regions: Readonly<{ walls?: Region; water?: Region; tap?: Region }>,
  definition: Partial<GridDefinition> = {},
  params: Record<string, number> = {},
) {
  context ??= await createWebGpuContext();
  const base = defaultGridDefinition('splash');
  const object: GridFieldObject = {
    ...scalarObjectDefaults('tank'),
    motion: { mode: 'still' },
    kind: 'grid',
    grid: { ...base, size, params: { ...base.params, ...params }, ...definition },
  };
  const { gpu } = context.device;
  const tank = await createGridAdapter(context, object, 0);
  tanks.push(tank);
  const [nx, ny] = tank.nodes;
  const cells = object.grid.size;
  const target = context.device.createBuffer({ size: nx * ny * 5 * 4, usage: ['storage', 'copy_src'] });
  owned.push(target);
  const place = (plane: number, region: Region) =>
    gpu.queue.writeBuffer(
      tank.inspect().medium,
      plane * nx * ny * 4,
      Float32Array.from({ length: nx * ny }, (_, k) => region((k % nx) / cells, Math.floor(k / nx) / cells)),
    );
  place(0, regions.walls ?? nowhere);
  place(1, regions.water ?? nowhere);
  place(2, regions.tap ?? nowhere);
  const read = async (source: GPUBuffer) => {
    const staging = context!.device.createBuffer({ size: source.size, usage: ['copy_dst', 'copy_src'] });
    owned.push(staging);
    const encoder = gpu.createCommandEncoder();
    encoder.copyBufferToBuffer(source, 0, staging.gpu, 0, source.size);
    gpu.queue.submit([encoder.finish()]);
    return new Float32Array(await staging.read(source.size));
  };
  return {
    tank,
    outputs: target.gpu,
    nx,
    ny,
    walls: (region: Region) => place(0, region),
    tap: (region: Region) => place(2, region),
    /** Runs frame by frame, as the app does. */
    run(seconds: number, body?: GridMedium['body']) {
      for (let frame = 0; frame < Math.round(seconds * 120); frame++) {
        tank.advance(1 / 120, target.gpu, 0, {
          roles: [undefined, undefined, undefined],
          params: new Uint32Array(),
          inputs: undefined,
          world: object.frame,
          body,
        });
      }
    },
    /** Where the ball is: the first read may date from long ago, as frames here do not wait for the GPU. */
    async ball(body: GridMedium['body']) {
      for (let k = 0; k < 2; k++) {
        await gpu.queue.onSubmittedWorkDone();
        await new Promise((resolve) => setTimeout(resolve, 20));
        this.run(1 / 120, body);
      }
      await gpu.queue.onSubmittedWorkDone();
      await new Promise((resolve) => setTimeout(resolve, 20));
      return tank.body(object.frame, 0)!;
    },
    planes: async () => {
      const all = await read(target.gpu);
      const n = nx * ny;
      return {
        cover: all.slice(0, n),
        velocity: all.slice(n, 3 * n),
        above: all.slice(3 * n, 4 * n),
        foam: all.slice(4 * n),
      };
    },
    /** Where the water's particles are in world units, with their speeds. */
    water: async () => {
      const data = await read(tank.inspect().particles!);
      const found: { x: number; y: number; vx: number; speed: number }[] = [];
      for (let i = 0; i < data.length; i += 8) {
        if (data[i + 7] >= 0) {
          found.push({
            x: data[i] / size,
            y: data[i + 1] / size,
            vx: data[i + 2] / size,
            speed: Math.hypot(data[i + 2], data[i + 3]) / size,
          });
        }
      }
      return found;
    },
  };
}
const area = (cover: Float32Array, cells = size) =>
  cover.reduce((sum, value) => sum + (value >= 0.5 ? 1 : 0), 0) / cells ** 2;
/** The water's height over the floor in each column, in cells. */
const depths = (cover: Float32Array, nx: number) =>
  Array.from({ length: nx }, (_, i) =>
    cover.reduce((sum, value, k) => sum + (k % nx === i ? Math.min(1, Math.max(0, value)) : 0), 0),
  );

test('a collapsing column runs out as Martin and Moyce measured', async () => {
  // Their square column (1952, table 1, base 2 1/4 in, mean): the time, in sqrt(base / gravity), at which the front
  // has run to so many bases. Their clock is set by hand at 1.44, so ours is too.
  const measured = [
    [1.89, 1.14],
    [2.33, 1.45],
    [3, 1.93],
    [3.67, 2.4],
  ];
  const base = 0.2;
  const { tank, nx, ny, run, planes } = await fill(
    { water: box(-1, base, 0.5 - base, 2) },
    { extent: { width: 1.8, height: 0.5 } },
  );
  run(1 / 120);
  const passed = (fronts: readonly (readonly number[])[], at: number) => {
    const k = fronts.findIndex(([, z]) => z >= at);
    const [[t0, z0], [t1, z1]] = [fronts[k - 1], fronts[k]];
    return t0 + ((at - z0) / (z1 - z0)) * (t1 - t0);
  };
  const fronts: number[][] = [[0, 1]];
  for (let k = 1; k < 48; k++) {
    run(1 / 60);
    const { cover } = await planes();
    const row = cover.subarray((ny - 2) * nx, (ny - 1) * nx);
    const last = row.findIndex((value) => value < 0.5) - 1;
    const front = last + 0.5 + (row[last] - 0.5) / (row[last] - row[last + 1]);
    fronts.push([(k / 60) * Math.sqrt(3 / base), front / size / base]);
  }
  const offset = 0.8 - passed(fronts, 1.44);
  for (const [z, t] of measured) {
    expect(Math.abs(passed(fronts, z) + offset - t) / t).toBeLessThan(0.04);
  }
  expect(tank.halted).toBe(false);
}, 60_000);

test('disturbed water settles level at its own volume', async () => {
  const { nx, run, planes } = await fill(
    { water: (x, y) => y - 0.6 - 0.1 * Math.sin(7 * x) },
    { extent: { width: 1, height: 1 } },
    { splash: 0.5 },
  );
  run(1 / 120);
  const volume = area((await planes()).cover);
  run(20);
  const { cover } = await planes();
  const each = depths(cover, nx);
  expect(Math.max(...each) - Math.min(...each)).toBeLessThan(2);
  expect(Math.abs(area(cover) / volume - 1)).toBeLessThan(0.03);
}, 60_000);

test('the gauges of a flume read the depth of still water, and the weight that a drowned block pushes aside', async () => {
  const { tank, outputs, run } = await fill(
    { walls: box(0.4, 0.6, 0.65, 0.8), water: box(-1, 3, 0.4, 2) },
    { extent: { width: 1, height: 1 } },
    { splash: 0.5 },
  );
  run(8);
  const gauge = createFlumeGauge(context!),
    block = { x: 0.5 * size, y: 0.725 * size, halfWidth: 0.1 * size, halfHeight: 0.075 * size, rotation: 0 };
  let read: FlumeReading | undefined;
  for (let k = 0; k < 30; k++) {
    read = gauge(tank, outputs, 0, block);
    run(0.05);
    await context!.device.gpu.queue.onSubmittedWorkDone();
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  for (const level of read!.levels) {
    expect(Math.abs(level / (0.6 * flumeMetres) - 1)).toBeLessThan(0.04);
  }
  const weight = 9810 * 0.2 * 0.15 * flumeMetres ** 2;
  // The pressure is read a cell off the block, which is a tenth of its height here.
  expect(-read!.load!.push.y / weight).toBeGreaterThan(0.9);
  expect(-read!.load!.push.y / weight).toBeLessThan(1.2);
  expect(Math.abs(read!.load!.push.x) / weight).toBeLessThan(0.1);
}, 60_000);

test('a block flung through the water neither traps, loses nor blows it up, and a restart starts over', async () => {
  const block = (x: number, y: number) => box(x - 0.1, x + 0.1, y - 0.1, y + 0.1);
  const wide = await fill(
    { walls: block(0.8, 0.5), water: box(-1, 3, 0.6, 2) },
    { extent: { width: 1.6, height: 1 } },
  );
  wide.run(0.5);
  const before = await wide.water();
  const volume = area((await wide.planes()).cover);
  for (let k = 0; k < 120; k++) {
    // Up to nine units a second.
    const at = block(0.8 + 0.6 * Math.sin(k * 0.12), 0.65 + 0.25 * Math.cos(k * 0.17));
    wide.walls(at);
    wide.run(1 / 120);
    if (k % 30 === 29) {
      const water = await wide.water();
      expect(water).toHaveLength(before.length);
      expect(water.filter(({ x, y }) => at(x, y) > 1.5 / size)).toEqual([]);
      expect(water.every(({ x, y }) => x > -0.01 && x < 1.6 && y > -0.01 && y < 1)).toBe(true);
    }
  }
  wide.walls(block(0.8, 0.3));
  wide.run(4);
  const after = area((await wide.planes()).cover);
  expect(wide.tank.halted).toBe(false);
  expect(Math.abs(after / volume - 1)).toBeLessThan(0.05);

  wide.walls(block(0.8, 0.5));
  wide.tank.restart(0);
  wide.run(0.5);
  const again = await wide.water();
  expect(again).toHaveLength(before.length);
  // As calm as after the first start: the splashing is gone.
  const mean = (particles: readonly { speed: number }[]) =>
    particles.reduce((sum, { speed }) => sum + speed, 0) / particles.length;
  expect(Math.abs(mean(again) - mean(before))).toBeLessThan(0.01);
}, 60_000);

test('a ball floats up and rides on the water, follows the hand and is thrown', async () => {
  const pool = await fill({ water: box(-1, 3, 0.5, 2) }, { extent: { width: 1, height: 1 } });
  const { tank, run, water, planes } = pool;
  const radius = 0.07;
  const still = { x: 0, y: 0 };
  // Drowned at the start; the water it pushes aside has to go up.
  run(1 / 120, { x: 0.5, y: 0.85, velocity: still, radius, order: 'placed' });
  const count = (await water()).length;
  const afloat = { x: 0, y: 0, velocity: still, radius };
  run(6, afloat);
  let above = 0;
  for (let k = 0; k < 6; k++) {
    const resting = await pool.ball(afloat);
    above += (1 - depths((await planes()).cover, size)[8] / size - resting.y) / radius / 6;
    expect(Math.hypot(resting.velocity.x, resting.velocity.y)).toBeLessThan(0.15);
    run(0.4, afloat);
  }
  // A fifth of it is under water: the surface passes about half a radius below its middle.
  expect(Math.abs(above - 0.49)).toBeLessThan(0.2);
  // In the hand it goes where the hand goes, water or not.
  const hand = { x: 0.3, y: 0.7, velocity: still, radius, order: 'held' } as const;
  run(0.1, hand);
  expect(await pool.ball(hand)).toMatchObject({ x: expect.closeTo(0.3, 2), y: expect.closeTo(0.7, 2) });
  run(1 / 120, { x: 0.3, y: 0.3, velocity: { x: 1, y: -0.5 }, radius, order: 'placed' });
  run(0.2, afloat);
  const flying = await pool.ball(afloat);
  // Free fall for the 24 slices of the flight and the two that read it.
  const seconds = 26 / 120;
  expect(flying.x).toBeCloseTo(0.3 + seconds, 1);
  expect(flying.velocity.x).toBeCloseTo(1, 2);
  expect(flying.velocity.y).toBeCloseTo(-0.5 + 3 * seconds, 2);
  run(3, afloat);
  expect(await water()).toHaveLength(count);
  expect(tank.halted).toBe(false);
}, 60_000);

test('a tap fills a glass to the brim, what comes after runs over, and nothing seeps through', async () => {
  const glass: Region = (x, y) =>
    Math.max(
      box(0.33, 0.35, 0.46, 0.85)(x, y),
      box(0.65, 0.67, 0.46, 0.85)(x, y),
      box(0.33, 0.67, 0.83, 0.86)(x, y),
    );
  const { run, water, tap } = await fill(
    { walls: glass, tap: box(0.48, 0.52, 0.3, 0.32) },
    { edges: 'open', extent: { width: 1, height: 1 } },
    { flow: 0.4 },
  );
  const share = async () => {
    const all = await water();
    const inside = all.filter(({ x, y }) => x > 0.34 && x < 0.66 && y > 0.46 && y < 0.84);
    const outside = all.filter(({ x, y }) => y > 0.46 && (x < 0.33 || x > 0.67 || y > 0.86));
    return [inside.length / 4 / size ** 2, outside.length / 4 / size ** 2];
  };
  run(3);
  // The set flow through the tap's five columns of cells, within what its own cells hold.
  expect((await water()).length / 4 / size ** 2 / (3 * 0.4 * (5 / size))).toBeCloseTo(1, 1);
  const early = await share();
  expect(early[0]).toBeGreaterThan(0.02);
  // A few drops may splash over the rim; a leak would be far more.
  expect(early[1]).toBeLessThan(0.0002);
  run(11);
  const full = await share();
  expect(full[0]).toBeGreaterThan(0.95 * 0.3 * 0.37);
  expect(full[1]).toBeGreaterThan(0);
  tap(nowhere);
  run(4);
  const shut = await share();
  // Shut, what stood over the rim runs off; then the glass keeps its water.
  run(4);
  const kept = await share();
  expect(kept[0]).toBeGreaterThan(0.88 * 0.3 * 0.37);
  expect(Math.abs(kept[0] / shut[0] - 1)).toBeLessThan(0.01);
  expect(kept[1]).toBeLessThan(0.002);
}, 60_000);

test('a hand drags the water along at its speed or the fastest it can, makes none and loses none', async () => {
  const pool = await fill(
    { water: box(-1, 3, 0.5, 2) },
    { extent: { width: 1, height: 1 } },
    { splash: 0.5 },
  );
  const { tank, run, water } = pool;
  const { frame } = scalarObjectDefaults('tank');
  run(3);
  const count = (await water()).length;
  const drag = (x: number, y: number, speed: number, frames: number) => {
    for (let k = 0; k < frames; k++) {
      tank.poke([{ x: x + (k * speed) / 120, y, amplitude: 0, velocity: { x: speed, y: 0 } }], frame);
      run(1 / 120);
    }
  };
  const mean = async (inside: (x: number, y: number) => boolean) => {
    const found = (await water()).filter(({ x, y }) => inside(x, y));
    return found.reduce((sum, { vx }) => sum + vx, 0) / found.length;
  };
  // In the air above the water the hand takes hold of nothing.
  drag(0.3, 0.15, 1, 24);
  expect(Math.abs(await mean(() => true))).toBeLessThan(0.02);
  drag(0.3, 0.75, 1, 24);
  const along = await mean((x, y) => Math.hypot(x - 0.49, y - 0.75) < 0.04);
  expect(along).toBeGreaterThan(0.5);
  expect(along).toBeLessThan(1.3);
  // However fast the hand, the water takes half of what a particle may move, 4 cells a slice, and a little from the
  // pressure.
  drag(0.5, 0.75, 1e4, 1);
  expect(Math.max(...(await water()).map(({ speed }) => speed))).toBeLessThan((5 * 120) / size);
  run(15);
  const after = await water();
  expect(after).toHaveLength(count);
  expect(after.reduce((sum, { speed }) => sum + speed, 0) / count).toBeLessThan(0.05);
  expect(tank.halted).toBe(false);
}, 60_000);
