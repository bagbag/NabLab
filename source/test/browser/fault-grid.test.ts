import { afterEach, expect, test } from 'vite-plus/test';

import { createFault, faultGround, faultProfile, quakeCalm, quakeSlip } from '../../model/fault';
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
    spots: () => readWords(context, adapter.fault!.spots, [{ word: 0, count: 6 * columns }]),
  };
}

/** Km a second at which a break ran, from when each column began to slip: its length by the time until the last of it. */
function frontSpeed(born: readonly (number | undefined)[]) {
  const began = born.flatMap((at, i) => (at === undefined ? [] : [{ at, i }])),
    first = began.reduce((a, b) => (b.at < a.at ? b : a));
  const farthest = began.reduce((a, b) => (Math.abs(b.i - first.i) > Math.abs(a.i - first.i) ? b : a));
  return (Math.abs(farthest.i - first.i) * cell) / (farthest.at - first.at);
}

test('the first long break runs as in the model on the processor', async () => {
  const params = { push: 60, rough: 0.7, water: 0 },
    model = createFault(faultLand);
  model.state.push = params.push;
  const yearly = (model.dt / faultLand.pace) * faultLand.years,
    every = 4;
  let slices = 0,
    begun = 0,
    before = model.slip.slice(),
    born: (number | undefined)[] = [],
    length = 0,
    slip = 0;
  // The model up to the end of the first quake over more than 10 km.
  while (length < 10) {
    if (model.state.calm >= quakeCalm) {
      before = model.slip.slice();
      born = [];
      begun = slices;
    }
    model.step(yearly);
    slices++;
    if (model.state.calm < quakeCalm) {
      if (slices % every === 0) {
        model.speed.forEach((speed, i) => {
          if (speed > quakeSlip && model.sticks[i] === 1) {
            born[i] ??= slices * model.dt;
          }
        });
      }
    } else if (begun < slices - 1) {
      const slipped = model.slip.map((metres, i) => (model.sticks[i] === 1 ? metres - before[i] : 0)),
        broke = slipped.filter((metres) => metres > 0.02);
      length = broke.length * cell;
      slip = broke.reduce((sum, metres) => sum + metres, 0) / Math.max(1, broke.length);
    }
  }
  const chip = await open(params);
  chip.adapter.trigger!('push');
  const early = every * Math.floor((begun - 60) / every);
  await chip.run(early);
  const chipBorn: (number | undefined)[] = [];
  for (let at = early + every; at <= slices + 60; at += every) {
    await chip.run(every);
    const spots = await chip.spots();
    for (let i = 0; i < columns; i++) {
      if (spots[6 * i + 4] > quakeSlip && spots[6 * i + 1] === 1) {
        chipBorn[i] ??= at * model.dt;
      }
    }
  }
  await chip.run(120);
  await expect.poll(() => chip.adapter.fault!.reading.quakes.some((quake) => quake.length > 10)).toBe(true);
  const quake = chip.adapter.fault!.reading.quakes.find((one) => one.length > 10)!;
  console.info(
    `model ${length.toFixed(1)} km, ${slip.toFixed(2)} m, ${frontSpeed(born).toFixed(2)} km/s; chip ${quake.length.toFixed(1)} km, ${quake.slip.toFixed(2)} m, ${frontSpeed(chipBorn).toFixed(2)} km/s`,
  );
  expect(Math.abs(quake.length / length - 1)).toBeLessThan(0.1);
  expect(Math.abs(quake.slip / slip - 1)).toBeLessThan(0.1);
  expect(Math.abs(frontSpeed(chipBorn) / frontSpeed(born) - 1)).toBeLessThan(0.1);
}, 90_000);

test('centuries of load leave the plates where the push took them', async () => {
  const push = 200,
    { adapter, run } = await open({ push }),
    { ahead } = faultProfile(rows, cell),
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
