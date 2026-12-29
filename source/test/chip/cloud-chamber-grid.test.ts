import { afterEach, expect, test } from 'vite-plus/test';

import { cloudChamberSceneParts } from '../../model/cloud-chamber-scene';
import {
  alcohol,
  chamberCells,
  chamberLevels,
  chamberSize,
  chamberStep,
  mostRise,
  alphaShare,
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
  /** Bare ions along x through the ready layer, `z` up from the floor, straight into the list's first places; returns the radii of theirs in µm. */
  const line = (
    ions: Readonly<{ from: number; to: number; y: number; z?: number; perCm: number; weight: number }>,
    first = 0,
  ) => {
    const { from, to, y, z = 1.6, perCm, weight } = ions,
      count = Math.round((to - from) * perCm),
      words = new Float32Array(8 * count);
    for (let n = 0; n < count; n++) {
      words.set([from + (n + 0.5) / perCm, y, z, 0, weight, 0, 0, 0], 8 * n);
    }
    gpu.queue.writeBuffer(adapter.cloudChamber!.drops, 32 * first, words);
    return async () => {
      const data = await read(adapter.cloudChamber!.drops, 32 * (first + count));
      return Array.from({ length: count }, (_, n) => 1e4 * data[8 * (first + n) + 3]).filter((r) => r > 0);
    };
  };
  const place = (holds = true) => adapter.poke([{ x: 0.5, y: 0.5, amplitude: 0, holds }], world);
  return { adapter, run, read, air, drops, line, place, gpu };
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

/** An alpha's trail and a muon's, in ion pairs per cm. */
const thick = { perCm: 45_000 / alphaShare, weight: alphaShare },
  thin = { perCm: 100, weight: 1 };

test('droplets on a thin trail grow by the square root of time, far larger than on an alpha’s', async () => {
  // The sky keeps the time going.
  const { run, line } = await open({ sky: 1 });
  await run(0.1);
  const lone = line({ ...thin, from: 8, to: 12, y: 8 }),
    crowd = line({ ...thick, from: 9, to: 11, y: 3 }, 400),
    mean = async (radii: () => Promise<number[]>) => {
      const all = await radii();
      expect(all.length).toBeGreaterThan(300);
      return all.reduce((sum, r) => sum + r, 0) / all.length;
    };
  await run(0.1);
  const early = await mean(lone);
  await run(0.2);
  const late = await mean(lone);
  expect(late / early).toBeGreaterThan(1.5);
  expect(late / early).toBeLessThan(1.85);
  // Maxwell's growth in vapour that nobody else draws on is the most there can be.
  const { rest, full } = chamberLevels(nz, chamberSize[2]),
    most = 1e4 * Math.sqrt((2 * alcohol.diffusion * (rest[6] - full[6]) * 0.3) / alcohol.density);
  expect(late).toBeLessThan(1.05 * most);
  expect(late).toBeGreaterThan(2.5 * (await mean(crowd)));
});

test('droplets hold what the vapour lost, within 5%', async () => {
  const { rest } = chamberLevels(nz, chamberSize[2]),
    /** Grams in the droplets and in the vapour after a trail, or after the same ions that stand for none. */
    grams = async (weight: number) => {
      const { adapter, run, line, air, drops, gpu } = await open({ sky: 1 });
      await run(0.1);
      // A little less than at rest, where some turns to mist by itself, which is not counted.
      gpu.queue.writeBuffer(
        adapter.inspect().current,
        0,
        Float32Array.from({ length: 4 * cells }, (_, n) =>
          n % 4 ? 0 : 0.95 * rest[Math.floor(n / 4 / layer)],
        ),
      );
      line({ ...thick, weight, from: 9, to: 11, y: 5 });
      await run(0.1);
      const { vapour } = await air(),
        liquid = (await drops()).reduce(
          (sum, drop) => sum + drop.weight * (4 / 3) * Math.PI * (drop.radius * 1e-4) ** 3 * alcohol.density,
          0,
        );
      adapter.dispose();
      context.dispose();
      return { vapour, liquid };
    };
  const [calm, crossed] = [await grams(0), await grams(alphaShare)],
    gained = crossed.liquid - calm.liquid;
  expect(gained).toBeGreaterThan(1e-7);
  expect((calm.vapour - crossed.vapour) / gained).toBeCloseTo(1, 1);
});

test('used up vapour shows no new trail until it has come down again', async () => {
  const { adapter, run, line, gpu } = await open({ sky: 1 }),
    { full } = chamberLevels(nz, chamberSize[2]),
    spent = new Float32Array(4 * cells);
  await run(0.1);
  // As after many alphas: the air holds what it can and no more.
  for (let i = 0; i < cells; i++) {
    spent[4 * i] = full[Math.floor(i / layer)];
  }
  gpu.queue.writeBuffer(adapter.inspect().current, 0, spent);
  const trail = async () => {
    const radii = line({ ...thin, from: 9, to: 11, y: 5 });
    await run(0.2);
    return (await radii()).filter((r) => r > 1).length;
  };
  expect(await trail()).toBeLessThan(50);
  // It takes the vapour some half a minute to sink through the 5 cm.
  await run(60);
  expect(await trail()).toBeGreaterThan(150);
});

test('the vapour that rain draws on stays near its rest, and ready for ions only near the floor', async () => {
  const { adapter, run, read } = await open({ sky: 1 }),
    { rest, full, onIons } = chamberLevels(nz, chamberSize[2]);
  await run(5);
  const data = await read(adapter.inspect().current, 16 * cells),
    mean = rest.map((_, k) => {
      let sum = 0;
      for (let i = k * layer; i < (k + 1) * layer; i++) {
        sum += data[4 * i] / layer;
      }
      return sum;
    }),
    ready = mean.map((vapour, k) => vapour > onIons[k] * full[k]);
  expect(ready.indexOf(true) * 0.25).toBeGreaterThan(0.2);
  expect(ready.lastIndexOf(true) * 0.25).toBeLessThan(3);
  expect(ready.filter(Boolean).length * 0.25).toBeGreaterThan(1);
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
