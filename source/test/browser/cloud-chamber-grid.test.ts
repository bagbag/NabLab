import { afterEach, expect, test } from 'vite-plus/test';

import { cloudChamberSceneParts } from '../../model/cloud-chamber-scene';
import {
  alcohol,
  chamberCells,
  chamberLevels,
  chamberSize,
  chamberStep,
  mostRise,
} from '../../model/cloud-chamber-vapour';
import { createCloudChamberAdapter } from '../../runtime/cloud-chamber-grid';
import type { GridAdapter } from '../../runtime/grid-webgpu';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext, chamber: GridAdapter | undefined;
afterEach(() => {
  chamber?.dispose();
  chamber = undefined;
  context?.dispose();
});

const [nx, ny, nz] = chamberCells,
  cells = nx * ny * nz,
  layer = nx * ny,
  world = { x: 0.5, y: 0.5, size: 1, rotation: 0 };

async function open(params: Readonly<Record<string, number>> = {}) {
  context = await createWebGpuContext();
  const { grid } = cloudChamberSceneParts('cloud-chamber'),
    adapter = await createCloudChamberAdapter(context, {
      ...grid,
      // The sky is shut out: each test says what flies.
      grid: { ...grid.grid, params: { ...grid.grid.params, sky: 0, ...params } },
    }),
    [across, down] = adapter.nodes,
    outputs = context.device.createBuffer({ size: 4 * across * down, usage: ['storage', 'copy_src'] }),
    { gpu } = context.device;
  chamber = adapter;
  const run = async (seconds: number) => {
    for (let k = Math.round(seconds / chamberStep); k > 0; k--) {
      adapter.advance(chamberStep, outputs.gpu, 0);
      if (k % 10 === 0) {
        await gpu.queue.onSubmittedWorkDone();
      }
    }
  };
  const read = async (from: GPUBuffer, size: number) => {
    const staging = context.device.createBuffer({ size, usage: ['copy_dst', 'copy_src'] }),
      encoder = gpu.createCommandEncoder();
    encoder.copyBufferToBuffer(from, 0, staging.gpu, 0, size);
    gpu.queue.submit([encoder.finish()]);
    const data = new Float32Array(await staging.read(size));
    staging.destroy();
    return data;
  };
  /** Vapour in g, the fastest rise over its level's mean, and the hottest warmth. */
  const air = async () => {
    const data = await read(adapter.inspect().current, 16 * cells),
      volume = (chamberSize[0] * chamberSize[1] * chamberSize[2]) / cells;
    let vapour = 0,
      fastest = 0,
      hottest = 0,
      least = Infinity;
    for (let k = 0; k < nz; k++) {
      let mean = 0;
      for (let i = k * layer; i < (k + 1) * layer; i++) {
        mean += data[4 * i + 2] / layer;
      }
      for (let i = k * layer; i < (k + 1) * layer; i++) {
        vapour += data[4 * i] * volume;
        least = Math.min(least, data[4 * i]);
        hottest = Math.max(hottest, Math.abs(data[4 * i + 1]));
        fastest = Math.max(fastest, Math.abs(data[4 * i + 2] - mean));
      }
    }
    return { vapour, fastest, hottest, least };
  };
  /** The droplets: height, radius in µm and how many ion pairs each stands for. */
  const drops = async () => {
    const { count } = adapter.cloudChamber!,
      data = await read(adapter.cloudChamber!.drops, 32 * count);
    return Array.from({ length: count }, (_, n) => ({
      z: data[8 * n + 2],
      radius: 1e4 * data[8 * n + 3],
      weight: data[8 * n + 4],
      rain: data[8 * n + 7],
    })).filter(({ radius, weight }) => radius > 0 && weight > 0);
  };
  const place = (holds = true) => adapter.poke([{ x: 0.5, y: 0.5, amplitude: 0, holds }], world);
  return { adapter, run, air, drops, place, gpu };
}

test('the chamber stands still with its fine rain until a source is put in', async () => {
  const { adapter, run, drops, place } = await open();
  await run(0.1);
  const before = await drops();
  expect(before.length).toBeGreaterThan(2000);
  expect(before.every(({ weight }) => weight === 1)).toBe(true);
  await run(0.3);
  expect(adapter.time).toBe(0);
  expect(await drops()).toEqual(before);
  place();
  await run(0.3);
  expect(adapter.cloudChamber!.reading.source!.x).toBeCloseTo(10, 0);
  // The first alpha at once: tens of thousands of droplets that stand for several ion pairs each.
  expect((await drops()).filter(({ weight }) => weight > 1).length).toBeGreaterThan(15_000);
  adapter.restart(0);
  await run(0.1);
  expect(adapter.time).toBe(0);
  expect(adapter.cloudChamber!.reading.source).toBeUndefined();
  expect((await drops()).every(({ weight }) => weight === 1)).toBe(true);
});

test('droplets grow as fast as the vapour around allows, and no faster', async () => {
  const { run, drops, place } = await open({ source: 1 });
  place();
  await run(1);
  const all = await drops(),
    { rest, full, inAir } = chamberLevels(nz, chamberSize[2]),
    over = Math.max(...rest.map((vapour, k) => Math.min(vapour, inAir[k] * full[k]) - full[k])),
    largest = Math.max(...all.map(({ radius }) => radius));
  expect(largest).toBeGreaterThan(8);
  // Maxwell's growth over the longest a droplet stays up.
  expect(largest).toBeLessThan(1e4 * Math.sqrt((2 * alcohol.diffusion * over * 4) / alcohol.density));
  expect(all.every(({ z }) => z > 0 && z < chamberSize[2])).toBe(true);
});

test('the air stays in bounds and calms down again, however hard it is stirred', async () => {
  const { adapter, run, air, place, gpu } = await open({ source: 2, plate: 3 });
  await run(0.1);
  // One half 40 °C too warm, the other as much too cold.
  const shoved = new Float32Array(4 * cells),
    { rest } = chamberLevels(nz, chamberSize[2]);
  for (let i = 0; i < cells; i++) {
    shoved[4 * i] = rest[Math.floor(i / layer)];
    shoved[4 * i + 1] = i % nx < nx / 2 ? 40 : -40;
  }
  gpu.queue.writeBuffer(adapter.inspect().current, 0, shoved);
  place();
  await run(0.5);
  const wild = await air();
  expect(wild.fastest).toBeGreaterThan(mostRise / 2);
  expect(wild.hottest).toBeLessThan(200);
  expect(wild.least).toBeGreaterThan(0);
  await run(8);
  const calm = await air();
  expect(calm.fastest).toBeLessThan(wild.fastest / 2);
  expect(calm.least).toBeGreaterThan(0);
});

test('time slows down after a hard photon, so that its trails stay for seconds, and speeds up again', async () => {
  const { adapter, run, drops } = await open({ field: 1.5 }),
    trails = async () => (await drops()).filter(({ rain }) => rain === 0).length;
  await run(0.1);
  adapter.trigger!('photon');
  await run(0.7);
  expect(await trails()).toBeGreaterThan(400);
  expect(adapter.cloudChamber!.reading.slow).toBe(true);
  await run(2.5);
  expect(await trails()).toBeGreaterThan(400);
  expect(adapter.time).toBeLessThan(1);
  await run(2);
  expect(adapter.cloudChamber!.reading.slow).toBe(false);
  const before = adapter.time;
  await run(1);
  expect(adapter.time - before).toBeCloseTo(1, 1);
});

test('an alpha source leaves trails for as long as it stands there', async () => {
  const { run, air, drops, place } = await open();
  place();
  await run(0.1);
  place(false);
  await run(12);
  let most = 0;
  for (let n = 0; n < 8; n++) {
    await run(0.5);
    most = Math.max(most, (await drops()).filter(({ weight, radius }) => weight > 1 && radius > 1).length);
  }
  expect(most).toBeGreaterThan(3000);
  expect((await air()).fastest).toBeLessThan(mostRise);
});
