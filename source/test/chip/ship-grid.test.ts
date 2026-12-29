import { afterEach, expect, test } from 'vite-plus/test';

import type { GridFieldObject } from '../../model/field-document';
import {
  block,
  floatingBody,
  floatingGravity,
  floatingSlice,
  slabsAlong,
  waterDensity,
  type FloatingBody,
} from '../../model/floating';
import { crateSize, isCrate, shipHull, shipView } from '../../model/ship';
import { shipSceneParts } from '../../model/ship-scene';
import type { GridAdapter } from '../../runtime/grid-webgpu';
import { readWords } from '../../runtime/read-words';
import { createShipAdapter, type ShipPlan } from '../../runtime/ship-grid';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext, ship: GridAdapter | undefined;
afterEach(() => {
  ship?.dispose();
  ship = undefined;
  context?.dispose();
});

const { grid: node } = shipSceneParts('load-the-ship');
async function open(plan?: ShipPlan, params: Readonly<Record<string, number>> = {}) {
  context = await createWebGpuContext();
  const object: GridFieldObject = {
      ...node,
      grid: { ...node.grid, params: { ...node.grid.params, ...params } },
    },
    adapter = await createShipAdapter(context, object, undefined, plan),
    [columns, rows] = adapter.nodes,
    outputs = context.device.createBuffer({ size: 4 * columns * rows, usage: ['storage', 'copy_src'] }).gpu,
    { gpu } = context.device;
  ship = adapter;
  /** Runs for some seconds; `see` gets the bodies after each slice when it is asked for them, else after every tenth. */
  const run = async (
    seconds: number,
    see?: (places: ReturnType<typeof reading>['places'], time: number) => void,
  ) => {
    const { slice } = adapter,
      slices = Math.round(seconds / slice);
    for (let k = 1; k <= slices; k++) {
      adapter.advance(slice, outputs, 0);
      if (see || k % 10 === 0 || k === slices) {
        await gpu.queue.onSubmittedWorkDone();
        await new Promise((resolve) => setTimeout(resolve));
        see?.(reading().places, k * slice);
      }
    }
  };
  const reading = () => adapter.ship!.reading;
  return { adapter, run, reading };
}

/** A tank of 2 by 1.1 m, half full, with one body in it. */
const level = 0.5,
  tank = (cell: number, body: FloatingBody, air: (x: number, y: number) => boolean): ShipPlan => ({
    columns: Math.round(2 / cell),
    rows: Math.round(1.125 / cell),
    cell,
    bodies: [{ thing: 'hull', body }],
    water: (x, y) => y > level && !air(x, y),
    pace: 1,
    harbour: false,
  }),
  coarse = 1 / 32,
  usual = 1 / 64;
/** Heights and turns of the body, slice by slice, and the water: how much there is, and where in metres. */
async function float(
  body: FloatingBody,
  seconds: number,
  { cell = usual, air = () => false }: { cell?: number; air?: (x: number, y: number) => boolean } = {},
) {
  const track: { y: number; turn: number }[] = [],
    { adapter, run, reading } = await open(tank(cell, body, air));
  await run(seconds, ([{ y, turn }]) => track.push({ y, turn }));
  const { current } = adapter.inspect(),
    words = await readWords(context, current, [{ word: 0, count: current.size / 4 }]),
    water = Array.from({ length: words.length / 8 }, (_, k) => [
      words[8 * k] * cell,
      words[8 * k + 1] * cell,
    ]),
    [last] = reading().places;
  adapter.dispose();
  context.dispose();
  ship = undefined;
  return { track, water, last };
}
const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
/** Seconds of a full swing, from the changes of sign. */
function period(values: readonly number[], slice: number) {
  const zeros = values.flatMap((value, k) =>
      k && values[k - 1] * value < 0 ? [(k - value / (value - values[k - 1])) * slice] : [],
    ),
    halves = Math.min(4, zeros.length - 1);
  return (2 * (zeros[halves] - zeros[0])) / halves;
}
/** A bowl, its middle of mass `low` below that of its walls. */
const bowl = (y: number, mass: number, low = 0, gap = 0) => {
  const deep = 0.36,
    wide = 0.4,
    thick = 3 * usual,
    slabs = [
      ...slabsAlong([[1 - wide, y - deep], [1 - wide, y], [1 - gap, y]], thick), // prettier-ignore
      ...slabsAlong([[1 + gap, y], [1 + wide, y], [1 + wide, y - deep]], thick), // prettier-ignore
    ],
    body = floatingBody(slabs, mass / floatingBody(slabs, 1).mass);
  return {
    ...body,
    y: body.y + low,
    slabs: body.slabs.map(([a, d, long, thick, turn]) => [a, d - low, long, thick, turn] as const),
  };
};
const dry = (x: number, y: number) => Math.abs(x - 1) < 0.4 && y < level + 0.2;

test.each([100, 600, 900])(
  'a block of %d kg/m³ floats as deep as Archimedes says, without trembling',
  async (density) => {
    const share = density / waterDensity,
      high = 0.25,
      wide = 0.6,
      { track, water } = await float(block(1, level + (share - 0.5) * high, wide, high, density), 2),
      late = track.slice(-120).map(({ y }) => y),
      surface = 1.125 - ((water.length * usual ** 2) / 4 + wide * high * share) / 2,
      draught = mean(late) - surface + high / 2,
      pushes = late
        .slice(2)
        .map((y, k) => (y - 2 * late[k + 1] + late[k]) / floatingSlice ** 2 / floatingGravity);
    expect(Math.abs(draught - share * high)).toBeLessThan(0.6 * usual);
    expect(Math.sqrt(mean(pushes.map((push) => push ** 2)))).toBeLessThan(0.05);
  },
);

test('a tilted block rolls with the beat it has on a finer grid', async () => {
  const roll = async (cell: number) => {
      const { track } = await float({ ...block(1, level, 0.6, 0.2, 500), turn: 0.26 }, 3, { cell });
      return period(
        track.map(({ turn }) => turn),
        floatingSlice,
      );
    },
    [seen, fine] = [await roll(usual), await roll(usual / 2)];
  expect(seen / fine).toBeGreaterThan(0.93);
  expect(seen / fine).toBeLessThan(1.07);
});

test('a bowl stays up with its weight low and turns over with it high', async () => {
  const most = async (low: number) => {
    const { track } = await float({ ...bowl(level + 0.2, 160, low), turn: 0.08 }, 2.5, { air: dry });
    return Math.max(...track.map(({ turn }) => Math.abs(turn)));
  };
  expect(await most(0.08)).toBeLessThan(1);
  expect(await most(-0.4)).toBeGreaterThan(1);
});

test('water comes through a hole as fast as on a finer grid', async () => {
  const sinks = async (cell: number) => {
      const { track } = await float(bowl(level + 0.2, 160, 0, 0.05), 1.1, { cell, air: dry });
      return track[Math.round(1 / floatingSlice)].y - track[0].y;
    },
    [seen, fine] = [await sinks(usual), await sinks(usual / 2)];
  expect(fine).toBeGreaterThan(0.03);
  expect(seen / fine).toBeGreaterThan(0.75);
  expect(seen / fine).toBeLessThan(1.3);
});

/** A hull two coarse cells thick that weighs 200 kg; upside down it is a bell. */
const hull = (y: number, down: boolean) => {
  const slabs = slabsAlong(
    (down ? [0, -0.4, -0.4, 0] : [0, 0.4, 0.4, 0]).map(
      (dy, i) => [1 + (i < 2 ? -0.5 : 0.5), y + dy] as const,
    ),
    2 * coarse,
  );
  return floatingBody(slabs, 200 / floatingBody(slabs, 1).mass);
};

test('a hull two cells thick keeps the water out', async () => {
  const { water, last } = await float(hull(level - 0.18, false), 2, {
    cell: coarse,
    air: (x, y) => Math.abs(x - 1) < 0.5 && y < level + 0.21,
  });
  expect(water.filter(([x, y]) => Math.abs(x - last.x) < 0.45 && y < last.y).length).toBeLessThan(8);
});

test('a hull upside down floats on the air it traps', async () => {
  const { track } = await float(hull(level + 0.3, true), 2, {
    cell: coarse,
    air: (x, y) => Math.abs(x - 1) < 0.5 && y > level - 0.1 && y < level + 0.25,
  });
  // Without the air it lies on the floor, 0.4 m lower.
  expect(mean(track.slice(-120).map(({ y }) => y))).toBeLessThan(level + 0.2);
});

test('what hangs on the rope swings with the beat of its length', async () => {
  const [columns, rows] = [256, 128],
    { adapter, run, reading } = await open({
      columns,
      rows,
      cell: usual,
      bodies: [{ thing: 'light', body: block(2.5, 1.5, crateSize, crateSize, 500) }],
      water: (_, y) => y > 1.6,
      pace: 1,
      harbour: false,
    }),
    hand = (x: number, y: number) =>
      adapter.poke([{ x: x / 4, y: 0.5 + (y - 1) / 4, amplitude: 0, holds: true }], {
        x: 0.5,
        y: 0.5,
        size: 1,
        rotation: 0,
      });
  await run(1);
  const [{ x, y }] = reading().places;
  hand(x, y);
  await run(1.5);
  expect(reading().crane.holds).toBe(true);
  hand(x, 0.9);
  await run(2);
  hand(x + 0.15, 0.9);
  await run(1);
  const swings: number[] = [];
  await run(5, ([{ x: at }]) => swings.push(at - reading().crane.x));
  // A block on a rope tied to the middle of its lid: the slower of the two ways it swings.
  const { length } = reading().crane,
    half = crateSize / 2,
    turns = half ** 2 + crateSize ** 2 / 6,
    [a, b, c] = [
      length * (turns - half ** 2),
      -floatingGravity * (turns + length * half),
      floatingGravity ** 2 * half,
    ],
    beat = (2 * Math.PI) / Math.sqrt((-b - Math.sqrt(b * b - 4 * a * c)) / 2 / a);
  expect(period(swings, adapter.slice) / beat).toBeGreaterThan(0.93);
  expect(period(swings, adapter.slice) / beat).toBeLessThan(1.07);
});

test('the crane takes a crate, which swings, and sets it down in the hold', async () => {
  const { adapter, run, reading } = await open(),
    world = { x: 0.5, y: 0.5, size: 1, rotation: 0 },
    { width, height } = shipView,
    hand = (x: number, y: number, holds = true) =>
      adapter.poke([{ x: x / width, y: 0.5 + (y - height / 2) / width, amplitude: 0, holds }], world);
  await run(1);
  // The water carries what she weighs.
  expect(reading().lift.mass / reading().weight.mass).toBeCloseTo(1, 1);
  const top = reading().places.findLastIndex(isCrate),
    crate = reading().places[top],
    middle = shipHull.stern + shipHull.middle;
  hand(crate.x, crate.y);
  await run(0.8);
  expect(reading().crane.holds).toBe(true);
  hand(crate.x, 0.1);
  await run(1);
  hand(middle, 0.1);
  let most = 0;
  await run(3, (places) => (most = Math.max(most, Math.abs(places[top].x - reading().crane.x))));
  expect(most).toBeGreaterThan(0.05);
  hand(middle, 2.4);
  await run(2.5);
  // On the hook it is no load yet.
  expect(reading().load).toBe(0);
  hand(0, 0, false);
  await run(3);
  expect(reading()).toMatchObject({ load: crate.mass, state: 'floats' });
  expect(adapter.halted).toBe(false);
});

test('uneven and very short frames leave her afloat as she was', async () => {
  const { adapter, reading } = await open(),
    outputs = context.device.createBuffer({
      size: 4 * adapter.nodes[0] * adapter.nodes[1],
      usage: ['storage'],
    }).gpu,
    { gpu } = context.device,
    first = reading().places.find(({ thing }) => thing === 'hull')!.y,
    frames = [0.05, 0.0005, 0.001, 0.003, 0.0008, 0.017, 0.0005, 0.002];
  for (let time = 0, k = 0; time < 4; k++) {
    adapter.advance(frames[k % frames.length], outputs, 0);
    time += frames[k % frames.length];
    if (k % 8 === 7) {
      await gpu.queue.onSubmittedWorkDone();
      await new Promise((resolve) => setTimeout(resolve));
    }
  }
  const { places, lift, weight, lean } = reading();
  expect(Math.abs(places.find(({ thing }) => thing === 'hull')!.y - first)).toBeLessThan(0.02);
  expect(Math.abs(lift.mass / weight.mass - 1)).toBeLessThan(0.03);
  expect(Math.abs(lean)).toBeLessThan(0.5);
});

test('with a hole she goes down', async () => {
  const { run, reading } = await open(undefined, { hole: 1 });
  await run(1);
  expect(reading().state).toBe('floats');
  await run(29);
  const { state, flood, weight, draught } = reading();
  expect(state).not.toBe('floats');
  expect(flood).toBeGreaterThan(weight.mass);
  // From 1.2 m; all of her is under at 4.
  expect(draught).toBeGreaterThan(2.7);
});
