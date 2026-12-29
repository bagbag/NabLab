import { afterEach, expect, test } from 'vite-plus/test';

import type { GridFieldObject } from '../../model/field-document';
import { defaultGridDefinition } from '../../model/grid-field';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { createGridAdapter, type GridAdapter } from '../../runtime/grid-webgpu';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

// Two liquids on the real GPU. The oil's amount, a drop's inner pressure and what floats are what a jar shows.
let context: WebGpuContext | undefined;
const owned: { destroy(): void }[] = [];
const jars: GridAdapter[] = [];
afterEach(() => {
  jars.splice(0).forEach((jar) => jar.dispose());
  owned.splice(0).forEach((resource) => resource.destroy());
  context?.dispose();
  context = undefined;
});

async function fill(params: Record<string, number>, size = 128) {
  context ??= await createWebGpuContext();
  const base = defaultGridDefinition('two-liquids');
  const object: GridFieldObject = {
    ...scalarObjectDefaults('jar'),
    motion: { mode: 'still' },
    kind: 'grid',
    grid: { ...base, size, params: { ...base.params, ...params } },
  };
  const { gpu } = context.device;
  const jar = await createGridAdapter(context, object, 0);
  jars.push(jar);
  const count = size * size;
  const target = context.device.createBuffer({ size: count * 5 * 4, usage: ['storage', 'copy_src'] });
  owned.push(target);
  const read = async (source: GPUBuffer) => {
    const staging = context!.device.createBuffer({ size: source.size, usage: ['copy_dst', 'copy_src'] });
    owned.push(staging);
    const encoder = gpu.createCommandEncoder();
    encoder.copyBufferToBuffer(source, 0, staging.gpu, 0, source.size);
    gpu.queue.submit([encoder.finish()]);
    return new Float32Array(await staging.read(source.size));
  };
  return {
    jar,
    target: target.gpu,
    /** Runs frame by frame, as the app does, waiting now and then so the queue stays short. */
    async run(seconds: number, stir?: (time: number) => { x: number; y: number }) {
      for (let frame = 0; frame < Math.round(seconds * 60); frame++) {
        if (stir) {
          const at = stir(frame / 60),
            next = stir((frame + 1) / 60);
          jar.poke(
            [{ ...at, amplitude: 0, velocity: { x: (next.x - at.x) * 60, y: (next.y - at.y) * 60 } }],
            object.frame,
          );
        }
        jar.advance(1 / 60, target.gpu, 0);
        if (frame % 30 === 29) {
          await gpu.queue.onSubmittedWorkDone();
        }
      }
    },
    oil: async () => (await read(target.gpu)).slice(0, count),
    /** Sets the oil's share at each node of a jar at rest. */
    async place(share: (x: number, y: number) => number) {
      jar.advance(0, target.gpu, 0);
      await gpu.queue.onSubmittedWorkDone();
      const state = new Float32Array(4 * count);
      for (let k = 0; k < count; k++) {
        state[4 * k + 2] = share(((k % size) + 0.5) / size, (Math.floor(k / size) + 0.5) / size);
      }
      gpu.queue.writeBuffer(jar.inspect().current, 0, state);
    },
    pressure: async () => (await read(jar.inspect().meanSquare)).slice(0, count),
  };
}
const total = (values: Float32Array) => values.reduce((sum, value) => sum + value, 0);

test('stirring makes and loses no oil, and at rest it floats', async () => {
  const jar = await fill({ amount: 0.4, shake: 1.2 }, 256);
  jar.jar.advance(0, jar.target, 0);
  const before = total(await jar.oil());
  expect(before / 256 ** 2).toBeCloseTo(0.4, 2);
  await jar.run(3, (t) => ({ x: 0.5 + 0.3 * Math.sin(5 * t), y: 0.5 + 0.3 * Math.sin(7.3 * t) }));
  const stirred = await jar.oil();
  // The stir really broke the layer up.
  expect(total(stirred.slice(stirred.length / 2)) / before).toBeGreaterThan(0.05);
  await jar.run(10);
  const after = await jar.oil();
  expect(jar.jar.halted).toBe(false);
  expect(Math.abs(total(after) / before - 1)).toBeLessThan(1e-4);
  expect(total(after.slice(0, after.length / 2)) / before).toBeGreaterThan(0.97);
}, 10_000);

test('a resting drop holds the pressure its surface tension and radius ask for', async () => {
  const tension = 0.02,
    radius = 0.16;
  const jar = await fill({ tension, buoyancy: 0, thickness: 0.002 });
  await jar.place((x, y) => 0.5 + 0.5 * Math.tanh(((radius - Math.hypot(x - 0.503, y - 0.498)) * 128) / 2));
  await jar.run(1.5);
  const pressure = await jar.pressure();
  const size = 128;
  const at = (x: number, y: number) => pressure[Math.floor(y * size) * size + Math.floor(x * size)];
  // The solve holds pressure as the velocity it adds across a cell.
  const jump = (at(0.5, 0.5) - at(0.06, 0.06)) / (jar.jar.slice * size);
  expect(jump / (tension / radius)).toBeGreaterThan(0.96);
  expect(jump / (tension / radius)).toBeLessThan(1.04);
}, 10_000);
