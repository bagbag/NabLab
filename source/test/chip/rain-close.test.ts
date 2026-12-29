// Single drops on the wave grid. How strongly two drops answer, how two cancel and that many flicker is written nowhere:
// a drop only drives the grid with all of its water.
import { afterEach, expect, test } from 'vite-plus/test';

import { nearDrops, type NearDrop } from '../../model/rain-close';
import { createRainClose } from '../../runtime/rain-close';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext | undefined, close: Awaited<ReturnType<typeof createRainClose>> | undefined;
afterEach(() => {
  close?.dispose();
  context?.dispose();
  context = undefined;
});

/** The echoes kept over some scene seconds, in the units of the map (mm⁶/m³). */
async function hear(near: (seconds: number) => readonly NearDrop[], seconds: number, mm = 32) {
  const { device } = (context ??= await createWebGpuContext());
  close?.dispose();
  close = await createRainClose(context);
  for (let k = 0; k < 60 * seconds; k++) {
    const encoder = device.gpu.createCommandEncoder();
    close.advance(encoder, 1 / 60, mm, near(k / 60));
    device.gpu.queue.submit([encoder.finish()]);
  }
  const size = 4 * 244,
    staging = device.createBuffer({ size, usage: ['copy_dst', 'copy_src'] }),
    encoder = device.gpu.createCommandEncoder();
  encoder.copyBufferToBuffer(close.heard, 0, staging.gpu, 0, size);
  device.gpu.queue.submit([encoder.finish()]);
  const words = [...new Float32Array(await staging.read(size))];
  staging.destroy();
  return words.slice(5, 4 + Math.floor((70 * seconds) / 9));
}
const drop = (x: number, width: number, y = 96): NearDrop => ({ x, y, width, share: 1 }),
  steady = async (drops: readonly NearDrop[]) => (await hear(() => drops, 14)).at(-1)!;

test('a drop twice as wide answers 64 times as strongly, and two cancel or help each other', async () => {
  const one = await steady([drop(120, 1)]);
  expect((await steady([drop(120, 2)])) / one).toBeCloseTo(64, 0);
  // Half a wave there and back apart, then a whole one.
  expect((await steady([drop(120, 1), drop(128, 1)])) / one).toBeLessThan(0.1);
  const both = (await steady([drop(120, 1), drop(136, 1)])) / one;
  expect(both).toBeGreaterThan(3.6);
  expect(both).toBeLessThan(4.4);
});

test('one drop of 1 mm reads as its share of the air, and the echo of falling rain flickers', async () => {
  // Its sixth power over 0.0088 m³, on average over the beam's height; it also hears a little beside the picture.
  let one = 0;
  for (let k = -1; k < 9; k++) {
    one += (await steady([drop(120, 1, 24 * k + 12)])) / 8;
  }
  expect(one).toBeGreaterThan(0.85 / 0.0088);
  expect(one).toBeLessThan(1.15 / 0.0088);
  const rain = (await hear((seconds) => nearDrops({ amount: 40, wide: 1 }, seconds), 31)).slice(60),
    mean = rain.reduce((sum, echo) => sum + echo, 0) / rain.length,
    spread = Math.sqrt(rain.reduce((sum, echo) => sum + (echo - mean) ** 2, 0) / rain.length);
  expect(spread / mean).toBeGreaterThan(0.4);
});
