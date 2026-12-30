import { afterAll, beforeAll, expect, test } from 'vite-plus/test';

import type { PetrolFlowAsks } from '../../model/petrol-gas';
import { engineShapes } from '../../model/petrol-parts';
import { createPetrolFlow, petrolFlow, petrolGrid } from '../../runtime/petrol-flow';
import type { WebGpuContext } from '../../runtime/webgpu-context';

let gpu: GPUDevice;
beforeAll(async () => {
  gpu = await (await navigator.gpu.requestAdapter())!.requestDevice();
});
afterAll(() => gpu.destroy());

const shape = engineShapes.small.petrol,
  grid_ = petrolGrid(shape),
  { cells, planes } = grid_,
  { half } = shape,
  still: PetrolFlowAsks = {
    seconds: 1 / 60, anew: false, crown: -0.4, liftIn: 0, liftOut: 0, plate: 1.52, comes: 0, passes: 0, draws: 0, goes: 0, onward: 0, swells: 0,
    radius: 0, burnt: false, heat: 400, outHeat: 1200, dense: 1, thin: 1, thinOut: 1, sprays: 0, idles: 0, pumps: 0, choke: 1.5,
    bang: 0, jet: { reach: 0, speed: 0, widens: 0, drives: 0 }, soot: 0,
  }; // prettier-ignore

async function open(of = shape) {
  const { cell, low, planes: at, size } = petrolGrid(of),
    [wide, high] = size,
    flow = await createPetrolFlow({ device: { gpu } } as unknown as WebGpuContext, of),
    read = async (buffer: GPUBuffer) => {
      const to = gpu.createBuffer({ size: buffer.size, usage: 9 }),
        encoder = gpu.createCommandEncoder();
      encoder.copyBufferToBuffer(buffer, 0, to, 0, buffer.size);
      gpu.queue.submit([encoder.finish()]);
      await to.mapAsync(1);
      const values = to.getMappedRange().slice(0);
      to.destroy();
      return values;
    };
  return {
    step(asks: PetrolFlowAsks) {
      const encoder = gpu.createCommandEncoder();
      flow.step(encoder, asks);
      gpu.queue.submit([encoder.finish()]);
    },
    /** dm²/s to the right through the upright line at x, in the pipes above the cylinder's rim. */
    async through(x: number) {
      const grid = new Float32Array(await read(flow.grid)),
        column = Math.round((x - low[0]) / cell);
      let sum = 0;
      for (let y = 0; y < high; y++) {
        const i = y * wide + column;
        sum += grid[at.open_x + i]! * grid[at.speed + i]! * cell;
      }
      return sum;
    },
    async petrol() {
      const grid = new Float32Array(await read(flow.grid));
      return grid.subarray(planes.petrol, planes.petrol + cells).reduce((sum, one) => sum + one, 0);
    },
    async dots() {
      const values = await read(flow.dots),
        numbers = new Float32Array(values),
        words = new Uint32Array(values);
      return Array.from({ length: petrolFlow.gases + petrolFlow.drops }, (_, k) => {
        const at = (k * petrolFlow.bytes) / 4;
        return { x: numbers[at]!, y: numbers[at + 1]!, state: words[at + 2]! };
      }).filter(({ state }) => state);
    },
    dispose: flow.dispose,
  };
}

test('what the engine draws in passes the whole intake into the cylinder, and what it pushes out the whole exhaust', async () => {
  const gas = await open();
  for (let k = 0; k < 20; k++) {
    gas.step({
      ...still,
      anew: !k,
      crown: -0.3 - 0.01 * k,
      liftIn: 0.09,
      comes: 1.2,
      passes: 1.2,
      draws: 1.2,
    });
  }
  for (const x of [-2.4, -1.72, -1.2, -0.8]) {
    expect(Math.abs((await gas.through(x)) - 1.2)).toBeLessThan(0.1);
  }
  expect(await gas.through(1)).toBeCloseTo(0, 1);
  for (let k = 0; k < 20; k++) {
    gas.step({ ...still, crown: -0.49 + 0.01 * k, liftOut: 0.09, goes: 1.2, onward: 1.2, burnt: true });
  }
  expect(Math.abs((await gas.through(0.7)) - 1.2)).toBeLessThan(0.1);
  expect(Math.abs((await gas.through(1.5)) - 1.2)).toBeLessThan(0.1);
  expect(await gas.through(-1.2)).toBeCloseTo(0, 1);
  gas.dispose();
});

test('behind the shut valve the pipe goes on filling: what passes the throttle is less before the valve', async () => {
  const gas = await open();
  for (let k = 0; k < 20; k++) {
    gas.step({ ...still, anew: !k, comes: 1.2, passes: 1 });
  }
  expect(Math.abs((await gas.through(-2.5)) - 1.2)).toBeLessThan(0.1);
  expect(Math.abs((await gas.through(-1.72)) - 1)).toBeLessThan(0.1);
  expect(await gas.through(-1.1)).toBeGreaterThan(0.2);
  expect(await gas.through(-1.1)).toBeLessThan(0.8);
  gas.dispose();
});

test('with both valves shut the cylinder keeps its gas and the pipes stand still, while the piston presses it together', async () => {
  const gas = await open(),
    inside = async () => (await gas.dots()).filter(({ x, y }) => Math.abs(x) < half && y < 0.02).length;
  for (let k = 0; k < 30; k++) {
    gas.step({ ...still, anew: !k, crown: -0.7 });
  }
  const before = await inside();
  for (let k = 0; k < 20; k++) {
    gas.step({ ...still, crown: -0.7 + 0.02 * k, dense: 0.8 / (0.8 - 0.02 * k) });
  }
  expect(Math.abs(await gas.through(-1.2))).toBeLessThan(0.05);
  expect(Math.abs(await gas.through(1))).toBeLessThan(0.05);
  expect((await inside()) / before).toBeGreaterThan(0.8);
  // The flame turns all of it into burnt gas.
  gas.step({ ...still, crown: -0.3, dense: 2, radius: 1.2 });
  const burnt = (await gas.dots()).filter(({ x, y }) => Math.abs(x) < half && y < 0);
  expect(burnt.length).toBeGreaterThan(0);
  expect(burnt.every(({ state }) => state === 2)).toBe(true);
  gas.dispose();
});

test('the injector’s drops dry into the air, and the flame leaves none of their petrol in the cylinder', async () => {
  const gas = await open();
  for (let k = 0; k < 40; k++) {
    gas.step({
      ...still,
      anew: !k,
      crown: -0.3 - 0.01 * k,
      liftIn: 0.09,
      comes: 1.2,
      passes: 1.2,
      draws: 1.2,
      sprays: k < 20 ? 900 : 0,
    });
  }
  const drawn = await gas.petrol();
  expect(drawn).toBeGreaterThan(100);
  gas.step({ ...still, crown: -0.7, radius: 1.2 });
  gas.step({ ...still, crown: -0.7, radius: 1.2 });
  expect(await gas.petrol()).toBeLessThan(0.6 * drawn);
  gas.dispose();
});

test('the big engine’s channels and long cylinder pass what it draws in and pushes out', async () => {
  const gas = await open(engineShapes.big.petrol);
  // Its piston goes far below the small one's grid.
  for (let k = 0; k < 90; k++) {
    gas.step({
      ...still,
      anew: !k,
      crown: -0.5 - 0.016 * k,
      liftIn: 0.07,
      comes: 1.2,
      passes: 1.2,
      draws: 1.2,
    });
  }
  for (const x of [-2.4, -1.72, -1.2, -0.8]) {
    expect(Math.abs((await gas.through(x)) - 1.2)).toBeLessThan(0.2);
  }
  expect((await gas.dots()).filter(({ y }) => y < -1.6).length).toBeGreaterThan(50);
  for (let k = 0; k < 90; k++) {
    gas.step({ ...still, crown: -1.95 + 0.016 * k, liftOut: 0.07, goes: 1.2, onward: 1.2, burnt: true });
  }
  // The solver's few rounds leave more over on the big grid's long cylinder.
  expect(Math.abs((await gas.through(0.7)) - 1.2)).toBeLessThan(0.25);
  expect(Math.abs((await gas.through(1.5)) - 1.2)).toBeLessThan(0.25);
  gas.dispose();
});
