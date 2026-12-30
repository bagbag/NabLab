import { afterAll, beforeAll, expect, test } from 'vite-plus/test';

import { steamNames } from '../../model/steam-scene';
import { createLocoExhaust, placed } from '../../runtime/loco-exhaust';
import type { WebGpuContext } from '../../runtime/webgpu-context';

/** The exhaust's shaders on the real chip: what the chimney sends is what the air holds, and it goes where it should. */
declare const Float16Array: new (buffer: ArrayBuffer) => ArrayLike<number>;
let gpu: GPUDevice;
beforeAll(async () => {
  gpu = await (await navigator.gpu.requestAdapter())!.requestDevice();
});
afterAll(() => gpu.destroy());

/** m/s, and kg/s of steam and of flue gas. */
type Now = Readonly<{ speed: number; steam: number; gas: number; valves?: number }>;
async function blown() {
  const shared = {
      device: { gpu, createShader: (code: string) => ({ gpu: gpu.createShaderModule({ code }) }) },
      deferCleanup: (clean: () => void) => clean(),
    } as unknown as WebGpuContext,
    exhaust = await createLocoExhaust(shared, [0.79, 0.27, 0.55]),
    [machine, ring] = [0, 1].map(() => gpu.createBuffer({ size: 4096, usage: 0x88 })),
    values = new Float32Array(1024),
    { width, height, depthOrArrayLayers } = exhaust.smokes[0],
    cells = [width, height, depthOrArrayLayers],
    ends = cells.map((side, axis) => Array.from({ length: side + 1 }, (_, i) => placed(axis, i / 2)));
  let time = 0,
    sent = 0,
    /** What a kg in the flow stands for, by the exhaust's own weight (`by_weight`). */
    heavy = 1;
  return {
    async run(seconds: number, { speed, steam, gas, valves = 0 }: Now, pictures = 60) {
      const named = {
        speed,
        draught: gas,
        smoke: 370,
        bar: steam ? 12 : 1,
        fire: 1150,
        blast: 60,
        safety: valves,
      };
      for (const [name, value] of Object.entries(named)) {
        values[(steamNames as readonly string[]).indexOf(name)] = value;
      }
      gpu.queue.writeBuffer(machine, 0, values);
      gpu.queue.writeBuffer(
        ring,
        0,
        Float32Array.from({ length: 1024 }, (_, i) => [steam, 110, 0, 0][i % 4]),
      );
      for (let k = 0; k < seconds * pictures; k++) {
        time += 1 / pictures;
        const encoder = gpu.createCommandEncoder();
        exhaust.step(encoder, machine, ring, time + 1e-3);
        gpu.queue.submit([encoder.finish()]);
        if (k % 20 === 0) {
          await gpu.queue.onSubmittedWorkDone();
        }
      }
      sent += seconds * (steam + gas);
      if (steam) {
        const warm = (2 * steam * 110 + gas * 370) / (2 * steam + gas),
          fills = ((287 + (174 * steam) / (steam + gas)) * (273 + warm)) / 101325;
        heavy = 1 / Math.sqrt(1.28 * fills);
      }
    },
    sent: () => sent,
    /** Of the exhaust outside the chimney, where `within` (m from the rim): kg, its middle, and the highest share of the air. */
    async look() {
      const row = 8 * cells[0],
        staging = gpu.createBuffer({ size: row * cells[1] * cells[2], usage: 9 }),
        encoder = gpu.createCommandEncoder();
      encoder.copyTextureToBuffer(
        { texture: exhaust.smokes[exhaust.now] },
        { buffer: staging, bytesPerRow: row, rowsPerImage: cells[1] },
        cells,
      );
      gpu.queue.submit([encoder.finish()]);
      await staging.mapAsync(1);
      const load = new Float16Array(staging.getMappedRange().slice(0));
      staging.destroy();
      return (within: (x: number, y: number) => boolean) => {
        let [kg, x, y, most] = [0, 0, 0, 0];
        for (let i = 0; i < cells[0]; i++) {
          for (let j = 0; j < cells[1]; j++) {
            const [at, up] = [(ends[0][i] + ends[0][i + 1]) / 2, (ends[1][j] + ends[1][j + 1]) / 2];
            if (!within(at, up)) {
              continue;
            }
            let sum = 0;
            for (let k = 0; k < cells[2]; k++) {
              const share = load[4 * ((k * cells[1] + j) * cells[0] + i)];
              most = Math.max(most, share);
              sum += share * (ends[2][k + 1] - ends[2][k]);
            }
            sum *= 1.28 * heavy * (ends[0][i + 1] - ends[0][i]) * (ends[1][j + 1] - ends[1][j]);
            kg += sum;
            x += sum * at;
            y += sum * up;
          }
        }
        return { kg, x: x / kg, y: y / kg, most };
      };
    },
    /** The fastest air anywhere, m/s. */
    async fastest() {
      const { width: wide, height: high, depthOrArrayLayers: deep } = exhaust.wind,
        row = 8 * wide,
        staging = gpu.createBuffer({ size: row * high * deep, usage: 9 }),
        encoder = gpu.createCommandEncoder();
      encoder.copyTextureToBuffer(
        { texture: exhaust.wind },
        { buffer: staging, bytesPerRow: row, rowsPerImage: high },
        [wide, high, deep],
      );
      gpu.queue.submit([encoder.finish()]);
      await staging.mapAsync(1);
      const speeds = new Float16Array(staging.getMappedRange());
      let most = 0;
      for (let k = 0; k < speeds.length; k++) {
        most = Math.max(most, Math.abs(speeds[k]));
      }
      staging.destroy();
      return most;
    },
    end: () => exhaust.dispose(),
  };
}
const all = () => true;

test('standing, it goes straight up, and none is lost or made, not after the steam is shut either', async () => {
  const it = await blown();
  await it.run(3, { speed: 0, steam: 1, gas: 2 });
  let look = await it.look();
  expect(look(all).kg / it.sent()).toBeGreaterThan(0.87);
  expect(look(all).kg / it.sent()).toBeLessThan(1.1);
  expect(Math.abs(look((_, y) => Math.abs(y - 4) < 1).x)).toBeLessThan(0.3);
  const before = look(all);
  // Shut: what is up rises, and no more comes of it than the 0.07 kg a second of a chimney at rest.
  await it.run(8, { speed: 0, steam: 0, gas: 0 }, 15);
  look = await it.look();
  expect((look(all).kg - 8 * 0.07) / before.kg).toBeLessThan(1.1);
  expect(look(all).y).toBeGreaterThan(before.y + 5);
  it.end();
}, 30_000);

test('under way it stays where it was sent up, clear of the train, and goes on rising at a stop', async () => {
  const it = await blown();
  await it.run(4, { speed: 5, steam: 3, gas: 6 });
  let look = await it.look();
  expect(look(all).kg / it.sent()).toBeGreaterThan(0.85);
  // About 1.14, however short the chimney's steps are.
  expect(look(all).kg / it.sent()).toBeLessThan(1.18);
  // A few wisps come down to the train, never a part that counts.
  expect(look((x, y) => x < -4 && x > -12 && y < 2).kg / it.sent()).toBeLessThan(0.01);
  const before = look((x) => x < -3);
  await it.run(2, { speed: 0, steam: 0, gas: 0 });
  look = await it.look();
  const after = look((x) => x < -3);
  expect(after.y).toBeGreaterThan(before.y + 0.5);
  expect(Math.abs(after.x - before.x)).toBeLessThan(2);
  it.end();
}, 30_000);

test('comes to rest once the safety valves have blown: the open edges send in still air, not ever faster air', async () => {
  const it = await blown();
  await it.run(2, { speed: 0, steam: 0, gas: 0, valves: 5 });
  expect(await it.fastest()).toBeGreaterThan(20);
  await it.run(4, { speed: 0, steam: 0, gas: 0 }, 15);
  expect(await it.fastest()).toBeLessThan(8);
  it.end();
}, 30_000);

test('is the same flow however often it is drawn', async () => {
  const [often, seldom] = await Promise.all(
    [120, 20].map(async (pictures) => {
      const it = await blown();
      // Both begin with a picture at the same moment: one that began later would hold less.
      await it.run(1 / 20, { speed: 5, steam: 3, gas: 6 }, 20);
      await it.run(1.45, { speed: 5, steam: 3, gas: 6 }, pictures);
      const { kg, x, y } = (await it.look())(all);
      it.end();
      return [kg, x, y];
    }),
  );
  often.forEach((value, k) => expect(Math.abs(seldom[k] / value - 1)).toBeLessThan(0.01));
}, 30_000);
