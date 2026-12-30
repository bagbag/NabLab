import { afterAll, beforeAll, expect, test } from 'vite-plus/test';

import { locoSizes } from '../../model/loco-sizes';
import { steamNames } from '../../model/steam-scene';
import { stack } from '../../runtime/loco-chimney';
import { createLocoExhaust, placed } from '../../runtime/loco-exhaust';
import type { WebGpuContext } from '../../runtime/webgpu-context';

/** Smokebox and chimney on the real chip: what the nozzle and the tubes send comes over the rim, and passes to the air as it is. */
declare const Float16Array: new (buffer: ArrayBuffer) => ArrayLike<number>;
let gpu: GPUDevice;
beforeAll(async () => {
  gpu = await (await navigator.gpu.requestAdapter())!.requestDevice();
});
afterAll(() => gpu.destroy());

const { chimney } = locoSizes,
  { cells, under, fine, low } = stack,
  /** Of the row of faces at the rim. */
  rim = under[1] - 1,
  heavy = 1.28,
  /** m from the chimney's middle. */
  aside = (i: number, k: number) =>
    Math.hypot(low[0] + fine * (i + 0.5) - chimney.at, low[2] + fine * (k + 0.5));

async function read(texture: GPUTexture) {
  const size = [texture.width, texture.height, texture.depthOrArrayLayers],
    row = 256 * Math.ceil((8 * size[0]) / 256),
    staging = gpu.createBuffer({ size: row * size[1] * size[2], usage: 9 }),
    encoder = gpu.createCommandEncoder();
  encoder.copyTextureToBuffer(
    { texture },
    { buffer: staging, bytesPerRow: row, rowsPerImage: size[1] },
    size,
  );
  gpu.queue.submit([encoder.finish()]);
  await staging.mapAsync(1);
  const all = new Float16Array(staging.getMappedRange().slice(0));
  staging.destroy();
  return (i: number, j: number, k: number, part: number) => all[(k * size[1] + j) * (row / 2) + 4 * i + part];
}
/** Means over `looks` pictures after some seconds, one if not told, of so many kg/s of steam and of gas, by the weight that the flow gives them. */
async function blown(steam: number, gas: number, { looks = 6, first = 60, bar = 12 } = {}) {
  const shared = {
      device: { gpu, createShader: (code: string) => ({ gpu: gpu.createShaderModule({ code }) }) },
      deferCleanup: (clean: () => void) => clean(),
    } as unknown as WebGpuContext,
    exhaust = await createLocoExhaust(shared, [0.79, 0.27, 0.55]),
    [machine, ring] = [0, 1].map(() => gpu.createBuffer({ size: 4096, usage: 0x88 })),
    values = new Float32Array(1024),
    named = { draught: gas, smoke: 370, bar, fire: 1150, blast: 60 };
  for (const [name, value] of Object.entries(named)) {
    values[(steamNames as readonly string[]).indexOf(name)] = value;
  }
  gpu.queue.writeBuffer(machine, 0, values);
  gpu.queue.writeBuffer(
    ring,
    0,
    Float32Array.from({ length: 1024 }, (_, i) => [steam, 110, 0, 0][i % 4]),
  );
  const warm = (2 * steam * 110 + gas * 370) / (2 * steam + gas),
    fills = ((287 + (174 * steam) / (steam + gas)) * (273 + warm)) / 101325,
    /** kg/s that a flow of m³/s stands for. */
    kilos = heavy / Math.sqrt(heavy * fills),
    mean = { rim: 0, water: 0, over: 0, waterOver: 0, push: 0, fastest: 0 },
    /** Water in drops at each height of the chimney's cells. */
    drops = Array.from({ length: cells[1] }, () => 0);
  for (let n = 1; n <= first + 3 * looks; n++) {
    const encoder = gpu.createCommandEncoder();
    exhaust.step(encoder, machine, ring, n / 60 + 1e-3);
    gpu.queue.submit([encoder.finish()]);
    if (n % 20 === 0) {
      await gpu.queue.onSubmittedWorkDone();
    }
    if (n <= first || n % 3) {
      continue;
    }
    const [wind, load, airWind, air] = await Promise.all(
      [exhaust.chimney.wind, exhaust.chimney.smoke, exhaust.wind, exhaust.smokes[exhaust.now]].map(read),
    );
    let [flow, squares, faces] = [0, 0, 0];
    for (let i = 0; i < cells[0]; i++) {
      for (let k = 0; k < cells[2]; k++) {
        for (let j = 0; j < under[1]; j += 4) {
          mean.fastest = Math.max(mean.fastest, Math.abs(wind(i, j, k, 1)));
        }
        if (aside(i, k) < chimney.topRadius) {
          drops.forEach((_, j) => (drops[j] += load(i, j, k, 3) / looks));
          const up = wind(i, rim, k, 1);
          flow += up;
          squares += up * up;
          faces += 1;
          mean.rim += (up * load(i, rim - 1, k, 0) * fine ** 2 * kilos) / looks;
          mean.water += (up * load(i, rim - 1, k, 1) * fine ** 2 * kilos) / looks;
        }
      }
    }
    mean.push += (squares * faces) / flow ** 2 / looks;
    // The same through the wide cells' faces about half a metre over the rim.
    const width = (axis: number, i: number) => placed(axis, i + 1) - placed(axis, i),
      { width: wide, height: high, depthOrArrayLayers: deep } = exhaust.wind;
    let j = 0;
    while (j < high && placed(1, j) < 0.5) {
      j++;
    }
    for (let i = 0; i < wide; i++) {
      for (let k = 0; k < deep; k++) {
        const flows = (airWind(i, j, k, 1) * width(0, i) * width(2, k) * kilos) / looks / 8;
        for (let q = 0; q < 8; q++) {
          const at = [2 * i + (q & 1), 2 * j - (q >> 2), 2 * k + ((q >> 1) & 1)] as const;
          mean.over += flows * air(...at, 0);
          mean.waterOver += flows * air(...at, 1);
        }
      }
    }
  }
  exhaust.dispose();
  return { ...mean, drops };
}

test('what leaves the nozzle and the tubes comes over the rim, and none is lost or made where the air takes it over', async () => {
  const mean = await blown(3, 6);
  expect(Math.abs(mean.rim / 9 - 1)).toBeLessThan(0.05);
  // Some steam still whirls about the smokebox.
  expect(Math.abs(mean.water / 3 - 1)).toBeLessThan(0.15);
  expect(Math.abs(mean.over / mean.rim - 1)).toBeLessThan(0.1);
  expect(Math.abs(mean.waterOver / mean.water - 1)).toBeLessThan(0.1);
  // The jet has come to fill the chimney: a thin one would shoot up with twice the push.
  expect(mean.push).toBeLessThan(1.25);
}, 30_000);

test('nor at the hardest beat, that crosses the chimney within a step of the air', async () => {
  const mean = await blown(7, 11);
  // It whirls: from one moment to the next this differs by some hundredths, with twice as many steps too.
  expect(Math.abs(mean.rim / 18 - 1)).toBeLessThan(0.08);
  expect(Math.abs(mean.over / mean.rim - 1)).toBeLessThan(0.15);
  // 1.1 with twice as many steps; 1.7 where the jet stays thin.
  expect(mean.push).toBeLessThan(1.3);
  // m/s, about as fast as steam leaves a nozzle.
  expect(mean.fastest).toBeLessThan(700);
}, 30_000);

test('at rest only the draught of the warm chimney goes up', async () => {
  const mean = await blown(0, 0.07, { bar: 1 });
  expect(Math.abs(mean.rim / 0.07 - 1)).toBeLessThan(0.05);
  expect(mean.fastest).toBeLessThan(2);
}, 30_000);

test('what a standing engine lets go is clear in the chimney and turns white only in the air', async () => {
  const { drops } = await blown(0, 0.3, { looks: 2, first: 240 }),
    most = Math.max(...drops);
  expect(most).toBeGreaterThan(0);
  expect(Math.max(...drops.slice(0, rim - 10)) / most).toBeLessThan(0.1);
}, 30_000);
