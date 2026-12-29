import { afterAll, beforeAll, expect, test } from 'vite-plus/test';

import { steamNames, type SteamName } from '../../model/steam-scene';
import { createLocoExhaust } from '../../runtime/loco-exhaust';
import { createLocoLow, lowPuffs } from '../../runtime/loco-low';
import type { WebGpuContext } from '../../runtime/webgpu-context';

/** The low steam's puffs on the real chip, in the exhaust's own wind and told by it what the outlets blow. */
let gpu: GPUDevice;
beforeAll(async () => {
  gpu = await (await navigator.gpu.requestAdapter())!.requestDevice();
});
afterAll(() => gpu.destroy());

async function low(speed: number, pictures: number) {
  const shared = {
      device: { gpu, createShader: (code: string) => ({ gpu: gpu.createShaderModule({ code }) }) },
      deferCleanup: (clean: () => void) => clean(),
      assertAlive() {},
    } as unknown as WebGpuContext,
    exhaust = await createLocoExhaust(shared, [0.79, 0.27, 0.55]),
    steam = await createLocoLow(shared, exhaust),
    [machine, ring] = [0, 1].map(() => gpu.createBuffer({ size: 4096, usage: 0x88 }));
  let time = 0;
  return {
    /** `blows`: kg/s out of the far cock at the rear cylinder's head. */
    async run(seconds: number, blows: number) {
      const values = new Float32Array(1024),
        tell = (name: SteamName, value: number) => (values[steamNames.indexOf(name)] = value);
      tell('speed', speed);
      tell('rear_far_head_blows', blows);
      gpu.queue.writeBuffer(machine, 0, values);
      for (let k = 0; k < Math.round(seconds * pictures); k++) {
        time += 1 / pictures;
        const encoder = gpu.createCommandEncoder();
        exhaust.step(encoder, machine, ring, time);
        steam.step(encoder, machine, time);
        gpu.queue.submit([encoder.finish()]);
        if (k % 20 === 0) {
          await gpu.queue.onSubmittedWorkDone();
        }
      }
    },
    /** kg let out, kg of it that are drops, these ones' middle, and the most that is drops of any puff near its end. */
    async holds() {
      const size = steam.count * lowPuffs.bytes,
        staging = gpu.createBuffer({ size, usage: 9 }),
        encoder = gpu.createCommandEncoder();
      encoder.copyBufferToBuffer(steam.puffs, 0, staging, 0, size);
      gpu.queue.submit([encoder.finish()]);
      await staging.mapAsync(1);
      const all = new Float32Array(staging.getMappedRange().slice(0));
      staging.destroy();
      const out = { kg: 0, drops: 0, x: 0, y: 0, z: 0, old: 0 };
      for (let i = 0; i < all.length; i += lowPuffs.bytes / 4) {
        const [kg, share, age] = [all[i + 11], all[i + 12], all[i + 13]],
          drops = kg * share;
        out.kg += kg;
        out.drops += drops;
        out.x += drops * all[i];
        out.y += drops * all[i + 1];
        out.z += drops * all[i + 2];
        out.old = age > 0.7 * lowPuffs.life ? Math.max(out.old, share) : out.old;
      }
      return { ...out, x: out.x / out.drops, y: out.y / out.drops, z: out.z / out.drops };
    },
    end() {
      exhaust.dispose();
      steam.dispose();
    },
  };
}

test('what a cock blows is all in the air, turns white, and has dried before its puffs are used again', async () => {
  const it = await low(0, 60);
  await it.run(0.1, 0);
  await it.run(1, 0.1);
  const some = await it.holds();
  expect(some.kg).toBeGreaterThan(0.098);
  expect(some.kg).toBeLessThan(0.102);
  expect(some.drops).toBeGreaterThan(0.01);
  expect(some.z).toBeLessThan(-1);
  await it.run(lowPuffs.life - 0.9, 0);
  const rest = await it.holds();
  expect(rest.old).toBe(0);
  it.end();
}, 30_000);

test('under way it stays behind where it was let out, the same however often it is drawn', async () => {
  const [often, seldom] = await Promise.all(
    [120, 20].map(async (pictures) => {
      const it = await low(3, pictures);
      await it.run(0.1, 0);
      await it.run(0.5, 0.1);
      await it.run(0.5, 0);
      const found = await it.holds();
      it.end();
      return found;
    }),
  );
  // The jet blows ahead: at rest its white steam hangs at 10.5 m. Most of what is still white here is half a second old.
  expect(often.x).toBeLessThan(9.1);
  expect(Math.abs(seldom.kg / often.kg - 1)).toBeLessThan(0.02);
  expect(Math.abs(seldom.drops / often.drops - 1)).toBeLessThan(0.1);
  expect(Math.abs(seldom.x - often.x)).toBeLessThan(0.1);
  expect(Math.abs(seldom.y - often.y)).toBeLessThan(0.1);
}, 30_000);
