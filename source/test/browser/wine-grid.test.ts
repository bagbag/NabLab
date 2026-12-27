import { afterEach, expect, test } from 'vite-plus/test';

import type { GridFieldObject } from '../../model/field-document';
import { cutBowl } from '../../model/wine-glass-break';
import { onPicture, wineSceneParts, wineView } from '../../model/wine-scene';
import type { GridAdapter } from '../../runtime/grid-webgpu';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';
import { createWineAdapter } from '../../runtime/wine-grid';

let context: WebGpuContext, glass: GridAdapter | undefined;
afterEach(() => {
  glass?.dispose();
  glass = undefined;
  context?.dispose();
});

const { grid: node } = wineSceneParts('wine-glass'),
  withParams = (params: Readonly<Record<string, number>>): GridFieldObject => ({
    ...node,
    grid: { ...node.grid, params: { ...node.grid.params, ...params } },
  });

async function open(params: Readonly<Record<string, number>> = {}) {
  context = await createWebGpuContext();
  const adapter = await createWineAdapter(context, withParams(params)),
    [nx, ny] = adapter.nodes,
    { gpu } = context.device,
    outputs = context.device.createBuffer({ size: 4 * nx * ny, usage: ['storage', 'copy_dst'] }).gpu;
  glass = adapter;
  const floats = async (from: GPUBuffer) => {
    const staging = context.device.createBuffer({ size: from.size, usage: ['copy_dst', 'copy_src'] }),
      encoder = gpu.createCommandEncoder();
    encoder.copyBufferToBuffer(from, 0, staging.gpu, 0, from.size);
    gpu.queue.submit([encoder.finish()]);
    const read = new Float32Array(await staging.read(from.size));
    staging.destroy();
    return read;
  };
  const reading = () => adapter.wine!.reading;
  return {
    adapter,
    reading,
    use: (next: Readonly<Record<string, number>>) => adapter.update(withParams(next)),
    async run(seconds: number, until: () => boolean = () => false) {
      for (let k = 0; k * 0.02 < seconds && !until(); k++) {
        adapter.advance(0.02, outputs, 0);
        await gpu.queue.onSubmittedWorkDone();
      }
    },
    floats,
    /** Joules of the cells' motion, and how far the one that went furthest is, in metres. */
    async cells() {
      const read = await floats(adapter.inspect().current),
        { count, masses } = cutBowl();
      let motion = 0,
        far = 0;
      for (let i = 0; i < count; i++) {
        far = Math.max(far, Math.hypot(...read.subarray(16 * i, 16 * i + 3)));
        motion += (masses[i] / 2) * Math.hypot(...read.subarray(16 * i + 4, 16 * i + 7)) ** 2;
      }
      return { motion, far };
    },
  };
}

test('it is still and silent until a tap, which rings and tells its tone', async () => {
  const { adapter, run, reading } = await open();
  await run(1);
  expect(reading()).toMatchObject({ state: 'whole', swing: 0, tone: undefined, speaker: undefined });
  expect(adapter.wine!.sounds).toHaveLength(0);
  expect(adapter.wine!.steady.every(({ level }) => level === 0)).toBe(true);
  // A click beside it does nothing, one on the bowl taps it.
  const bowl = onPicture(0, 0, 120),
    world = { x: 0.5, y: 0.5, size: 1, rotation: 0 },
    click = (x: number, y: number) =>
      adapter.poke([{ x: 0.5 + x / wineView.width, y: 0.5 - y / wineView.width, amplitude: 1 }], world);
  click(bowl.x - 80, bowl.y);
  await run(0.1);
  expect(reading().swing).toBe(0);
  click(bowl.x, bowl.y);
  await run(0.1);
  expect(reading().swing).toBeGreaterThan(0.2);
  expect(reading().tone).toBeGreaterThan(600);
  expect(adapter.wine!.sounds).toHaveLength(1);
});

test('a loud tone at its own pitch breaks it, without energy from nowhere, and a new glass is whole and silent', async () => {
  const { adapter, run, reading, cells, floats } = await open({ follow: 1, loud: 138, bears: 120 });
  adapter.trigger?.('on');
  await run(30, () => reading().state !== 'whole');
  expect(reading().state).toBe('breaks');
  const { motion } = await cells();
  await run(20, () => reading().state === 'broken');
  expect(reading().state).toBe('broken');
  expect(reading().pieces).toBeGreaterThan(5);
  expect(reading().speaker).toBeUndefined();
  expect((await cells()).motion).toBeLessThan(motion);
  // Between two forks a crack runs smooth: it hardly turns from one corner to the next, where the cells turn by 60 degrees.
  const spots = await floats(adapter.wine!.spots),
    bonds = await floats(adapter.wine!.bonds),
    turns = cutBowl()
      .corners.flatMap(({ links, edge }, i) => {
        const torn = links.filter(({ joint }) => bonds[12 * joint + 3] >= 1);
        if (edge || torn.length !== 2) {
          return [];
        }
        const [a, b] = torn.map(({ to }) => [0, 1, 2].map((d) => spots[8 * to + d] - spots[8 * i + d])),
          along = a.reduce((sum, v, d) => sum - v * b[d], 0) / (Math.hypot(...a) * Math.hypot(...b));
        return Number.isFinite(along) ? [(180 / Math.PI) * Math.acos(Math.min(1, Math.max(-1, along)))] : [];
      })
      .toSorted((a, b) => a - b);
  expect(turns.length).toBeGreaterThan(300);
  expect(turns[Math.floor(turns.length / 2)]).toBeLessThan(8);
  expect(turns[Math.floor(0.9 * turns.length)]).toBeLessThan(25);
  await run(12);
  expect((await cells()).far).toBeGreaterThan(0.03);
  adapter.restart(1);
  expect(reading()).toMatchObject({ state: 'whole', swing: 0, speaker: undefined });
  expect((await cells()).far).toBe(0);
});

test('beside its tone it holds, and so does one with water', async () => {
  const { adapter, run, reading, use } = await open({ follow: 0, pitch: 660, loud: 145, bears: 120 });
  adapter.trigger?.('on');
  await run(10);
  expect(reading()).toMatchObject({ state: 'whole', spared: false });
  use({ follow: 1, water: 50, loud: 145, bears: 120 });
  await run(20);
  expect(reading()).toMatchObject({ state: 'whole', spared: true, speaker: undefined });
});
