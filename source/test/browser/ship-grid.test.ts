import { afterEach, expect, test } from 'vite-plus/test';

import type { GridFieldObject } from '../../model/field-document';
import {
  block,
  createFloating,
  floatingBody,
  floatingSlice,
  slabsAlong,
  waterDensity,
  type FloatingBody,
} from '../../model/floating';
import { isCrate, shipHull, shipView } from '../../model/ship';
import { shipSceneParts } from '../../model/ship-scene';
import type { GridAdapter } from '../../runtime/grid-webgpu';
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

const cell = 1 / 64,
  columns = 128,
  rows = 72,
  level = 0.5,
  tank = (body: FloatingBody, air: (x: number, y: number) => boolean = () => false): ShipPlan => ({
    columns,
    rows,
    cell,
    bodies: [{ thing: 'hull', body }],
    water: (x, y) => y > level && !air(x, y),
    pace: 1,
    harbour: false,
  });
/** Heights and turns of the body, slice by slice, in the model and on the chip. */
async function both(make: () => FloatingBody, seconds: number, air?: (x: number, y: number) => boolean) {
  const body = make(),
    model = createFloating({ ...tank(body, air), turns: 3, bodies: [body] }),
    one: [number, number][] = [],
    two: [number, number][] = [];
  for (let k = 0; k < seconds / floatingSlice; k++) {
    model.step();
    one.push([body.y, body.turn]);
  }
  const { run } = await open(tank(make(), air));
  await run(seconds, ([{ y, turn }]) => two.push([y, turn]));
  return { model: one, chip: two, count: model.count };
}
const mean = (track: readonly [number, number][], what: 0 | 1, last: number) =>
  track.slice(-last).reduce((sum, item) => sum + item[what], 0) / last;
/** Seconds of a full swing, from the turn's changes of sign. */
function period(track: readonly [number, number][]) {
  const zeros = track.flatMap(([, turn], k) =>
    k && track[k - 1][1] * turn < 0 ? [(k - turn / (turn - track[k - 1][1])) * floatingSlice] : [],
  );
  return (2 * (zeros[Math.min(4, zeros.length - 1)] - zeros[0])) / Math.min(4, zeros.length - 1);
}
/** A bowl three cells thick, its middle of mass `low` below that of its walls. */
const bowl = (y: number, mass: number, low = 0, gap = 0) => {
  const deep = 0.36,
    wide = 0.4,
    slabs = [
      ...slabsAlong([[1 - wide, y - deep], [1 - wide, y], [1 - gap, y]], 3 * cell), // prettier-ignore
      ...slabsAlong([[1 + gap, y], [1 + wide, y], [1 + wide, y - deep]], 3 * cell), // prettier-ignore
    ],
    body = floatingBody(slabs, mass / floatingBody(slabs, 1).mass);
  return {
    ...body,
    y: body.y + low,
    slabs: body.slabs.map(([a, d, long, thick, turn]) => [a, d - low, long, thick, turn] as const),
  };
};

const dry = (x: number, y: number) => Math.abs(x - 1) < 0.4 && y < level + 0.2;

test('a block floats as deep as Archimedes says and as in the model', async () => {
  const share = 0.6,
    high = 0.25,
    { model, chip, count } = await both(() => block(1, level + 0.05, 0.6, high, share * waterDensity), 3),
    surface = rows * cell - ((count * cell * cell) / 4 + 0.6 * high * share) / (columns * cell),
    draught = (track: readonly [number, number][]) => mean(track, 0, 120) - surface + high / 2;
  expect(Math.abs(draught(chip) - share * high)).toBeLessThan(0.6 * cell);
  expect(Math.abs(draught(chip) - draught(model))).toBeLessThan(0.3 * cell);
});

test('a tilted block rolls with the beat of the model', async () => {
  const { model, chip } = await both(() => ({ ...block(1, level, 0.6, 0.2, 500), turn: 0.26 }), 4);
  expect(period(chip) / period(model)).toBeGreaterThan(0.93);
  expect(period(chip) / period(model)).toBeLessThan(1.07);
});

test('a bowl stays up with its weight low and turns over with it high', async () => {
  const fares = async (low: number) => {
    const { model, chip } = await both(() => ({ ...bowl(level + 0.2, 160, low), turn: 0.08 }), 2.5, dry);
    ship!.dispose();
    return [model, chip].map((track) => Math.max(...track.map(([, turn]) => Math.abs(turn))) > 1);
  };
  expect(await fares(0.08)).toEqual([false, false]);
  expect(await fares(-0.4)).toEqual([true, true]);
});

test('water comes through a hole as fast as in the model', async () => {
  const { model, chip } = await both(() => bowl(level + 0.2, 160, 0, 0.05), 1.5, dry),
    sinks = (track: readonly [number, number][]) => track[Math.round(1 / floatingSlice)][0] - track[0][0];
  expect(sinks(model)).toBeGreaterThan(0.03);
  expect(sinks(chip) / sinks(model)).toBeGreaterThan(0.75);
  expect(sinks(chip) / sinks(model)).toBeLessThan(1.3);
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
