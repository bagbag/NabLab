import { afterEach, expect, test } from 'vite-plus/test';

import type { GridFieldObject } from '../../model/field-document';
import { createMagnetGas } from '../../model/magnet-gas';
import { stillGas, usualWind, windSetup } from '../../model/solar-wind';
import { solarWindSceneParts, windSpace } from '../../model/solar-wind-scene';
import type { GridAdapter } from '../../runtime/grid-webgpu';
import { readWords } from '../../runtime/read-words';
import { createSolarWindAdapter } from '../../runtime/solar-wind-grid';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext, wind: GridAdapter | undefined;
afterEach(() => {
  wind?.dispose();
  wind = undefined;
  context?.dispose();
});

const { grid: node } = solarWindSceneParts('solar-wind'),
  wide = windSpace.right - windSpace.left,
  world = { x: 0.5, y: 0.5, size: 1, rotation: 0 };
/** The scene's grid on `cells` cells a unit. */
async function open(cells: number, params: Readonly<Record<string, number>> = {}) {
  const set: GridFieldObject = {
    ...node,
    grid: { ...node.grid, size: wide * cells, params: { ...node.grid.params, ...params } },
  };
  context = await createWebGpuContext();
  const adapter = await createSolarWindAdapter(context, set),
    [columns, rows] = adapter.nodes,
    outputs = context.device.createBuffer({ size: 4 * columns * rows, usage: ['storage', 'copy_src'] }).gpu;
  wind = adapter;
  return {
    adapter,
    columns,
    rows,
    /** Runs so many time units. */
    async run(units: number) {
      for (let left = Math.round(units / windSpace.pace / adapter.slice); left > 0;) {
        const some = Math.min(24, left);
        left -= adapter.advance((some + 1e-3) * adapter.slice, outputs, 0);
        await context.device.gpu.queue.onSubmittedWorkDone();
      }
    },
    /** ρ, ρu, ρv and E of every cell, the lowest row first. */
    gas: () => readWords(context, adapter.inspect().current, [{ word: 0, count: 4 * columns * rows }]),
    lights: async () => (await readWords(context, adapter.solarWind!.north, [{ word: 0, count: 1 }]))[0],
  };
}

test('the wind arrives as in the model on the processor', async () => {
  const cells = 8,
    { adapter, columns, rows, run, gas } = await open(cells),
    model = createMagnetGas(
      windSetup(cells, usualWind, windSpace.tilt, windSpace.right),
      () => [stillGas.density, 0, 0, stillGas.pressure],
      () => 0,
    );
  adapter.trigger!('wind');
  await run(3);
  model.run(3);
  const chip = await gas(),
    { rho, energy } = model.planes;
  let density = 0,
    power = 0;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < columns; i++) {
      density += Math.abs(chip[4 * (j * columns + i)] - rho[model.at(i, j)]);
      power += Math.abs(chip[4 * (j * columns + i) + 3] - energy[model.at(i, j)]);
    }
  }
  console.info(`mean difference: density ${density / columns / rows}, energy ${power / columns / rows}`);
  expect(density / columns / rows).toBeLessThan(0.01);
  expect(power / columns / rows).toBeLessThan(0.01);
}, 60_000);

test('nothing moves before the wind; a south field and then a storm bring the lights', async () => {
  const { adapter, columns, rows, run, gas, lights } = await open(16),
    outputs = context.device.createBuffer({ size: 4 * columns * rows, usage: ['storage', 'copy_src'] }).gpu;
  expect(adapter.advance(1, outputs, 0)).toBe(0);
  expect(adapter.solarWind!.streaks).toBe(0);
  adapter.trigger!('wind');
  await run(10);
  const calm = await lights();
  adapter.update({
    ...node,
    grid: { ...adapter.definition, params: { ...adapter.definition.params, field: -0.2 } },
  });
  await run(16);
  const south = await lights();
  adapter.trigger!('storm');
  expect(adapter.solarWind!.reading.storm).toBe(true);
  await run(12);
  const storm = await lights();
  await run(8);
  console.info(`lights: calm ${calm}, south ${south}, storm ${storm}`);
  expect(calm).toBeLessThan(0.1);
  expect(south).toBeGreaterThan(calm + 0.04);
  expect(storm).toBeGreaterThan(south + 0.2);
  expect(adapter.solarWind!.reading.storm).toBe(false);
  expect((await gas()).every(Number.isFinite)).toBe(true);
  adapter.restart(0);
  adapter.advance(0.01, outputs, 0);
  expect(await lights()).toBe(0);
  expect(adapter.solarWind!.reading).toEqual({ blows: false, storm: false, lights: 0, best: 0 });
}, 90_000);

test('the hand turns the magnet, and the gas stands it', async () => {
  const { adapter, run, gas } = await open(16, { field: -0.2, magnet: 1.4 });
  adapter.trigger!('wind');
  await run(6);
  const turned = () => Math.atan2(adapter.solarWind!.moment[1], adapter.solarWind!.moment[0]),
    earth = -windSpace.left / wide,
    hold = (angle: number, holds = true) =>
      adapter.poke(
        [
          {
            x: earth + 0.03 * Math.sin(angle),
            y: 0.5 - 0.03 * Math.cos(angle),
            amplitude: 0,
            holds,
          },
        ],
        world,
      );
  // From above the Earth a third of the way round, away from the sun.
  expect(turned()).toBeCloseTo(windSpace.tilt, 5);
  hold(0);
  hold(1);
  hold(2);
  hold(2, false);
  await run(6);
  expect(turned()).toBeCloseTo(windSpace.tilt + 2, 3);
  expect((await gas()).every(Number.isFinite)).toBe(true);
}, 60_000);
