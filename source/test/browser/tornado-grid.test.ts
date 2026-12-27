import { afterEach, expect, test } from 'vite-plus/test';

import { landToWorld } from '../../model/tornado';
import { layLand, pieceKinds, thingFloats } from '../../model/tornado-land';
import { tornadoSceneParts } from '../../model/tornado-scene';
import type { GridAdapter } from '../../runtime/grid-webgpu';
import { createTornadoAdapter } from '../../runtime/tornado-grid';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext, grid: GridAdapter | undefined;
afterEach(() => {
  grid?.dispose();
  grid = undefined;
  context?.dispose();
});

const world = { x: 0.5, y: 0.5, size: 1, rotation: 0 };

async function open() {
  context = await createWebGpuContext();
  const adapter = await createTornadoAdapter(context, tornadoSceneParts('tornado').grid),
    [nx, ny] = adapter.nodes,
    { gpu } = context.device,
    outputs = context.device.createBuffer({ size: 4 * nx * ny, usage: ['storage', 'copy_dst'] }).gpu;
  grid = adapter;
  return {
    adapter,
    reading: () => adapter.tornado!.reading,
    async run(seconds: number) {
      for (let k = Math.round(seconds * 60); k > 0; k--) {
        adapter.advance(1 / 60, outputs, 0);
        if (k % 4 === 0) {
          await gpu.queue.onSubmittedWorkDone();
        }
      }
      // The last reading comes a moment later.
      await new Promise((done) => setTimeout(done, 50));
    },
    hand(x: number, y: number, holds?: boolean) {
      adapter.poke(
        [{ ...landToWorld({ x, y }), amplitude: 1, ...(holds !== undefined && { holds }) }],
        world,
      );
    },
    /** How many sheets of the barn's roof are no longer on it. */
    async sheetsGone() {
      const { flights, count } = adapter.tornado!.air,
        size = 4 * thingFloats * count,
        staging = context.device.createBuffer({ size, usage: ['copy_dst', 'copy_src'] }),
        encoder = gpu.createCommandEncoder();
      encoder.copyBufferToBuffer(flights, 0, staging.gpu, 0, size);
      gpu.queue.submit([encoder.finish()]);
      const read = new Float32Array(await staging.read(size));
      staging.destroy();
      return layLand().pieces.filter(
        ([, , , kind], k) => kind === pieceKinds.sheet && read[thingFloats * k + 3] > 0,
      ).length;
    },
  };
}

test('the storm waits, then the funnel comes down and takes the roof of the barn it is led over', async () => {
  const t = await open();
  await t.run(1);
  expect(t.adapter.time).toBe(0);
  t.adapter.trigger!('rise');
  await t.run(5.5);
  // The same rules on a processor gave 77 to 87 m/s, 64 hPa and a funnel that is down after 5 s.
  const { wind, drop, foot } = t.reading();
  expect(wind).toBeGreaterThan(60);
  expect(wind).toBeLessThan(105);
  expect(drop).toBeGreaterThan(40);
  expect(drop).toBeLessThan(90);
  expect(foot).toBeLessThan(60);
  expect(await t.sheetsGone()).toBe(0);
  t.hand(0.05, -0.4, true);
  await t.run(3);
  expect(t.reading().place.y).toBeLessThan(-0.28);
  expect(t.reading().wind).toBeGreaterThan(50);
  expect(await t.sheetsGone()).toBeGreaterThan(20);
}, 60_000);

test('cold air under the funnel lifts it off the ground', async () => {
  const t = await open();
  t.adapter.trigger!('rise');
  await t.run(5.6);
  expect(t.reading().foot).toBeLessThan(60);
  t.hand(-0.05, -0.05);
  await t.run(2.6);
  expect(t.reading().foot).toBeGreaterThan(120);
}, 60_000);
