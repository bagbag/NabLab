import { afterEach, expect, test } from 'vite-plus/test';

import { faultGround, faultProfile, faultStep, quakeSlip } from '../../model/fault';
import { faultLand, faultSceneParts } from '../../model/fault-scene';
import type { GridFieldObject } from '../../model/field-document';
import { createFaultAdapter } from '../../runtime/fault-grid';
import type { GridAdapter } from '../../runtime/grid-webgpu';
import { readWords } from '../../runtime/read-words';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext, fault: GridAdapter | undefined;
afterEach(() => {
  fault?.dispose();
  fault = undefined;
  context?.dispose();
});

const { grid: node } = faultSceneParts('quake-fault'),
  { columns, rows, cell } = faultLand,
  { lag, ahead } = faultProfile(rows, cell),
  world = { x: 0.5, y: 0.5, size: 1, rotation: 0 };
async function open(params: Readonly<Record<string, number>>) {
  const set: GridFieldObject = {
    ...node,
    grid: { ...node.grid, params: { ...node.grid.params, ...params } },
  };
  context = await createWebGpuContext();
  const adapter = await createFaultAdapter(context, set),
    outputs = context.device.createBuffer({ size: 4 * columns * rows, usage: ['storage', 'copy_src'] }).gpu;
  fault = adapter;
  return {
    adapter,
    async run(slices: number) {
      for (let left = slices; left > 0;) {
        const some = Math.min(32, left);
        left -= adapter.advance((some + 1e-3) * adapter.slice, outputs, 0);
        await context.device.gpu.queue.onSubmittedWorkDone();
      }
    },
    async read() {
      const { clock, stress, moved, speeds, spots } = adapter.fault!,
        whole = 4 * columns * rows,
        [head, shears, way, speed, all] = await Promise.all(
          [
            [clock, 8] as const,
            [stress, whole] as const,
            [moved, whole] as const,
            [speeds, whole] as const,
            [spots, 6 * columns] as const,
          ].map(([buffer, count]) => readWords(context, buffer, [{ word: 0, count }])),
        );
      return {
        load: head[4],
        offset: head[6],
        spots: all,
        /** Metres that a node has gone along the fault since the start. */
        gone: (k: number) => {
          const j = Math.floor(k / columns);
          return head[4] * lag[j] + way[4 * k] + (j > rows / 2 - 1 ? 1 : -1) * (head[4] * ahead + head[6]);
        },
        /** MPa on the fault at a column. */
        stress: (i: number) => shears[4 * ((rows / 2 - 1) * columns + i) + 2] + head[4],
        fastest: speed.reduce((most, one) => Math.max(most, Math.abs(one)), 0),
      };
    },
    spots: () => readWords(context, adapter.fault!.spots, [{ word: 0, count: 6 * columns }]),
  };
}

const at = (i: number) => (i + 1 - columns / 2) * cell;
type Fault = Awaited<ReturnType<typeof open>>;
type State = Awaited<ReturnType<Fault['read']>>;
/** Lays the plates with a fault that holds e^rough of the usual at each column, loaded by so many MPa. It creeps nowhere. */
async function lay({ adapter, run }: Fault, rough: (i: number) => number, load: number) {
  const { queue } = context.device.gpu,
    { spots, clock } = adapter.fault!;
  adapter.trigger!('push');
  await run(1);
  for (let i = 0; i < columns; i++) {
    queue.writeBuffer(spots, 24 * i, new Float32Array([rough(i), 1]));
  }
  queue.writeBuffer(clock, 16, new Float32Array([load]));
}

test('a break tears on more slowly than surface waves run', async () => {
  const { hold, moving, vs } = faultGround,
    load = hold / 3,
    fault = await open({ push: 0, rough: 1 }),
    near = columns / 2 - 1 + 24 / cell,
    far = near + 24 / cell,
    born: number[] = [];
  // A stretch of 10 km that is about to give way in a fault that holds three times the load.
  await lay(fault, (i) => (Math.abs(at(i)) < 5 ? Math.log((0.98 * load) / hold) : 0), moving + load);
  const every = 4;
  for (let slices = every; born[far] === undefined && slices * faultStep(cell) < 60; slices += every) {
    await fault.run(every);
    const spots = await fault.spots();
    for (const i of [near, far]) {
      if (spots[6 * i + 4] > quakeSlip) {
        born[i] ??= slices * faultStep(cell);
      }
    }
  }
  const share = 24 / (born[far] - born[near]) / vs;
  expect(share).toBeGreaterThan(0.65);
  expect(share).toBeLessThan(0.92);
});

test('a loose stretch slips as far as a crack of its length opens, and loads what is next to it', async () => {
  const { moving, shear } = faultGround,
    push = 35,
    fault = await open({ push, rough: 1 }),
    inside = Array.from({ length: columns }, (_, i) => i).filter((i) => Math.abs(at(i)) < 3);
  await lay(fault, (i) => (inside.includes(i) ? -20 : 20), moving);
  await fault.run(Math.round(20 / (fault.adapter.slice * faultLand.years)));
  const { load, stress, spots } = await fault.read(),
    // 2 (1 - ν') Δτ a / μ, with ν' = 0.2 for a thin plate of Poisson's ratio 0.25.
    crack = (1.6 * (load - moving) * ((inside.length * cell) / 2)) / shear;
  expect(Math.abs(spots[6 * (columns / 2 - 1) + 2] / crack - 1)).toBeLessThan(0.1);
  expect(stress(inside[0] - 1)).toBeGreaterThan(load + 0.5);
  expect(stress(inside.at(-1)! + 1)).toBeGreaterThan(load + 0.5);
});

test('a part of the load goes into the grid without a trace', async () => {
  const fault = await open({ push: 0, rough: 1 }),
    places = [1, 20, rows / 2 - 1, rows / 2, 200, rows - 2].map((j) => j * columns + 5);
  await lay(fault, () => 20, 41);
  const gone = (state: State) => places.map((k) => state.gone(k)),
    before = await fault.read();
  let after = before;
  for (let k = 0; k < 40 && after.load > 40; k++) {
    await fault.run(64);
    after = await fault.read();
  }
  await fault.run(400);
  after = await fault.read();
  expect(after.load).toBeCloseTo(11, 4);
  expect(after.stress(5)).toBeCloseTo(41, 3);
  gone(after).forEach((metres, k) => expect(metres).toBeCloseTo(gone(before)[k], 3));
  expect(after.fastest).toBeLessThan(1e-5);
});

test('water that soaks in over years sets off a fault that would hold for long', async () => {
  const first = async (water: number) => {
    const { adapter, run } = await open({ push: 35, water });
    adapter.trigger!('push');
    for (let k = 0; k < 400 && !adapter.fault!.reading.quakes.length; k++) {
      await run(64);
      await new Promise((resolve) => setTimeout(resolve));
    }
    const [{ year }] = adapter.fault!.reading.quakes;
    adapter.dispose();
    context.dispose();
    return year;
  };
  const [wet, dry] = [await first(0.5), await first(0)];
  expect(wet).toBeGreaterThan(0);
  expect(wet).toBeLessThan(dry / 2);
});

test('centuries of load leave the plates where the push took them', async () => {
  const push = 200,
    { adapter, run, read } = await open({ push }),
    { shear, thick, moving } = faultGround;
  adapter.trigger!('push');
  let load = 0,
    offset = 0;
  // Until a part of the load has gone into the grid, and some decades on.
  for (let k = 0; k < 60 && !(offset > 0 && load > 13); k++) {
    await run(960);
    const head = await readWords(context, adapter.fault!.clock, [{ word: 0, count: 8 }]);
    load = head[4];
    offset = head[6];
    const slices = new Uint32Array(head.buffer)[1],
      pushed = (shear * (push / 2000) * slices * adapter.slice * faultLand.years) / thick;
    expect((load + offset / ahead) / (moving + pushed)).toBeCloseTo(1, 3);
  }
  expect(offset).toBeCloseTo(30 * ahead, 2);
  // It still breaks and comes to rest, and the ground near the fault keeps up with the plates.
  const { quakes } = adapter.fault!.reading,
    stress = await readWords(context, adapter.fault!.stress, [{ word: 0, count: 4 * columns * rows }]);
  console.info(
    `${quakes.length} quakes, the last in year ${quakes.at(-1)!.year.toFixed(0)}, load ${load.toFixed(1)}`,
  );
  expect(quakes.at(-1)!.year).toBeGreaterThan(115);
  // They are of all sizes, at uneven times.
  const sizes = quakes.map(({ length }) => length),
    waits = quakes.slice(1).map(({ year }, k) => year - quakes[k].year),
    end = (rows / 2 - 1) * columns + 4,
    { gone } = await read(),
    // The end of the fault, which creeps along with the plates, in metres and in those that they went.
    creeps = (gone(end + columns) - gone(end)) / ((adapter.fault!.reading.year * push) / 1000);
  expect(sizes.filter((size) => size < 10).length).toBeGreaterThan(2);
  expect(Math.max(...sizes)).toBeGreaterThan(40);
  expect(Math.max(...waits)).toBeGreaterThan(3 * Math.min(...waits));
  expect(creeps).toBeCloseTo(1, 1);
  expect(Math.max(...quakes.map(({ slip }) => slip))).toBeLessThan(12);
  const fault = Array.from(
    { length: columns },
    (_, i) => stress[4 * ((rows / 2 - 1) * columns + i) + 2] + load,
  );
  expect(Math.max(...fault)).toBeLessThan(80);
  expect(Math.min(...fault)).toBeGreaterThan(-20);
}, 90_000);

test('nothing slips before a push, and a jolt alone runs out without one', async () => {
  const { adapter, run, spots } = await open({}),
    outputs = context.device.createBuffer({ size: 4 * columns * rows, usage: ['storage', 'copy_src'] }).gpu;
  expect(adapter.advance(1, outputs, 0)).toBe(0);
  expect(adapter.fault!.reading.shakes).toEqual([0, 0]);
  adapter.poke([{ x: 0.5, y: 0.5, amplitude: 1 }], world);
  await run(300);
  // The rumble is that of moving ground.
  await expect.poll(() => Math.max(...adapter.fault!.reading.shakes)).toBeGreaterThan(0);
  await run(300);
  await expect.poll(() => adapter.fault!.reading.year).toBe(0);
  const slipped = (await spots()).filter((_, k) => k % 6 === 5 && k > 0);
  expect(Math.max(...slipped.map(Math.abs))).toBeLessThan(0.5);
});
