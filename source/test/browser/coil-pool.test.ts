import { expect, test } from 'vite-plus/test';

import { sceneGrids } from '../../model/field-document';
import { createFieldScene } from '../../model/field-scenes';
import { heatPumpMachine, readHeatPump } from '../../model/heat-pump';
import { circuitInputs, runCircuit, settledCircuit } from '../../model/heat-pump-scene';
import { createCoilPool, drawnLarger, poolSize } from '../../runtime/coil-pool';
import { createWebGpuContext } from '../../runtime/webgpu-context';

type Params = Readonly<Record<string, number>>;
const pieces = heatPumpMachine.cells,
  opened = sceneGrids(createFieldScene('fridge-cycle').document).find(
    ({ node }) => node.grid.solver === 'heat-pump',
  )!.node.grid.params as Params;

/** The pool beside a circuit that runs with these settings, which may change while it runs. */
async function machine(first: Params = {}) {
  const context = await createWebGpuContext(),
    { gpu } = context.device;
  let params: Params = { ...opened, ...first };
  const circuit = settledCircuit(params),
    pool = await createCoilPool(context),
    reading = () => readHeatPump(circuit.pump, circuitInputs(params, circuit.litres)),
    evaporator = () => reading().evaporator,
    read = async (from: GPUBuffer) => {
      const to = gpu.createBuffer({ size: from.size, usage: 0x01 | 0x08 }),
        encoder = gpu.createCommandEncoder();
      encoder.copyBufferToBuffer(from, 0, to, 0, from.size);
      gpu.queue.submit([encoder.finish()]);
      await to.mapAsync(1);
      const copy = new Float32Array(to.getMappedRange().slice(0));
      to.destroy();
      return copy;
    };
  pool.fill(reading(), true);
  return {
    evaporator,
    set: (next: Params) => (params = { ...params, ...next }),
    async seconds(count: number) {
      for (let k = 0; k < 60 * count; k++) {
        runCircuit(circuit, params, 1 / 60);
        pool.run(reading(), 1 / 60);
        if (k % 60 === 59) {
          await gpu.queue.onSubmittedWorkDone();
        }
      }
    },
    /** From the valve on: g of liquid in each piece, and in the model's. */
    async look() {
      const { particles, more } = pool.inspect(),
        [parts, rest] = [await read(particles), await read(more)],
        now = evaporator(),
        mass =
          (now.liquidDensity * heatPumpMachine.volume) / 4 / drawnLarger(now) / poolSize[0] / poolSize[1],
        liquid = Array.from({ length: pieces }, () => 0);
      let wrong = 0;
      for (let k = 0; k < parts.length; k += 8) {
        if (parts[k + 7] < 0) {
          continue;
        }
        const [x, y] = [parts[k], parts[k + 1]];
        if (!(x > -0.6 && x < poolSize[0] && y > -0.6 && y < poolSize[1])) {
          wrong++;
          continue;
        }
        liquid[Math.floor(((x + 0.5) / poolSize[0]) * pieces)] += 1000 * mass;
      }
      let bubbles = 0;
      for (let k = 0; k < 256; k++) {
        bubbles += +(rest[12 * k + 6] > 0);
      }
      const model = Array.from({ length: pieces }, (_, k) => 1000 * now.stock.liquid[pieces - k]);
      return { liquid, model, wrong, bubbles };
    },
    close: () => {
      pool.dispose();
      context.dispose();
    },
  };
}

test('the pool keeps to the model’s liquid: boiling, switched off, and as a flooded machine starts', async () => {
  const pump = await machine(),
    sum = (values: readonly number[]) => values.reduce((all, value) => all + value, 0),
    /** Shares of the pieces that are gas, with the model's gas. */
    gasOf = (liquid: readonly number[]) => {
      const { gas } = pump.evaporator().stock;
      return liquid.map((mass, k) => (1000 * gas[pieces - k]) / (1000 * gas[pieces - k] + mass));
    };
  await pump.seconds(3);
  const liquid = Array.from({ length: pieces }, () => 0),
    looks = 15;
  for (let k = 0; k < looks; k++) {
    await pump.seconds(1);
    const now = await pump.look();
    now.liquid.forEach((mass, n) => (liquid[n] += mass / looks));
    expect(now.wrong).toBe(0);
    expect(now.bubbles).toBeGreaterThan(10);
  }
  const settled = await pump.look(),
    [has, should] = [gasOf(liquid), gasOf(settled.model)],
    dry = 1000 * sum(pump.evaporator().stock.gas.slice(1, 4)),
    late = sum(liquid.slice(-3)) / (sum(liquid.slice(-3)) + dry);
  has.forEach((share, k) => expect(Math.abs(share - should[k])).toBeLessThan(0.1));
  expect(late).toBeLessThan(0.05);
  expect(Math.abs(sum(liquid) / sum(settled.model) - 1)).toBeLessThan(0.05);

  pump.set({ speed: 0 });
  await pump.seconds(25);
  const off = await pump.look();
  expect(off.bubbles + off.wrong).toBe(0);
  expect(Math.abs(sum(off.liquid) / sum(off.model) - 1)).toBeLessThan(0.05);

  // Its liquid goes into the compressor and boils away, and what the valve brings takes its place.
  pump.set({ speed: 60 });
  for (const seconds of [3, 5, 22]) {
    await pump.seconds(seconds);
    const now = await pump.look();
    expect(now.wrong).toBe(0);
    expect(Math.abs(sum(now.liquid) - sum(now.model))).toBeLessThan(2 + 0.15 * sum(now.model));
  }
  expect((await pump.look()).bubbles).toBeGreaterThan(10);

  // Turned round, the pool is the upper coil's, once that has the lower pressure: the pressures meet after some 6 seconds.
  pump.set({ season: 1, cools: 1, outside: 32, waterIn: 23, waterOut: 18 });
  for (const seconds of [3, 6, 20]) {
    await pump.seconds(seconds);
    const now = await pump.look();
    expect(now.wrong).toBe(0);
    expect(Math.abs(sum(now.liquid) - sum(now.model))).toBeLessThan(2 + 0.15 * sum(now.model));
  }
  expect((await pump.look()).bubbles).toBeGreaterThan(10);
  pump.close();
}, 120_000);
