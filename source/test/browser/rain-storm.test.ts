// The storm on the real GPU: what its hail does to the town comes from the same sheet of rain that the radar hears.
import { afterEach, expect, test, vi } from 'vite-plus/test';

import { rainScene } from '../../model/rain-scene';
import type { GridAdapter } from '../../runtime/grid-webgpu';
import { createRainAdapter } from '../../runtime/rain-grid';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext | undefined, rain: GridAdapter | undefined;
afterEach(() => {
  vi.restoreAllMocks();
  rain?.dispose();
  rain = undefined;
  context?.dispose();
  context = undefined;
});

/** Lets a storm pass, with a warning after so many seconds, and says how it ended. */
async function pass(adapter: GridAdapter, outputs: GPUBuffer, warn?: number) {
  const medium = {
    showers: [],
    world: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
  } as unknown as Parameters<GridAdapter['advance']>[3];
  for (let t = 0; t < 90; t += 0.5) {
    if (t === warn) {
      adapter.trigger!('warn');
    }
    adapter.advance(0.5, outputs, 0, medium);
    // Houses are counted a frame late, so frames have to go by.
    await new Promise((done) => setTimeout(done, 1));
  }
  await context!.device.gpu.queue.onSubmittedWorkDone();
  await expect.poll(() => adapter.rain!.storm!.reading.outcome).toBeDefined();
  return adapter.rain!.storm!.reading.outcome!;
}

test('hail breaks open houses, spares covered ones, and stays away where it should', async () => {
  context = await createWebGpuContext();
  const { grid } = rainScene('weather-storm'),
    adapter = (rain = await createRainAdapter(context, { ...grid, grid: { ...grid.grid, size: 32 } })),
    outputs = context.device.createBuffer({ size: 4 * 32 * 32, usage: ['storage'] }).gpu;
  adapter.trigger!('turn');
  const line = await pass(adapter, outputs);
  expect(line).toMatch(/Hail hit \d\d? houses. Nobody had warned them/);
  // What is over stays as it was.
  adapter.trigger!('warn');
  expect(adapter.rain!.storm!.reading.outcome).toBe(line);
  adapter.restart(0);
  adapter.trigger!('turn');
  expect(await pass(adapter, outputs, 22)).toMatch(/All were ready/);
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  adapter.trigger!('next');
  expect(await pass(adapter, outputs)).toMatch(/only rain/);
  adapter.trigger!('next');
  expect(await pass(adapter, outputs)).toMatch(/passed by/);
}, 90_000);
