// The cylinder on the real GPU against its twin on the processor (model/piston.ts): energy, pressure, liquid and heat.
import { afterEach, expect, test } from 'vite-plus/test';

import type { GridFieldObject } from '../../model/field-document';
import { pistonWeight } from '../../model/piston';
import { pistonAsked, pistonRoom, pistonSceneParts, pistonStroke } from '../../model/piston-scene';
import { createGridAdapter, type GridAdapter } from '../../runtime/grid-webgpu';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext | undefined, cylinder: GridAdapter | undefined;
afterEach(() => {
  cylinder?.dispose();
  context?.dispose();
  cylinder = context = undefined;
});

async function filled(params: Readonly<Record<string, number>>, length?: number) {
  const { grid: node } = pistonSceneParts('piston-boiling'),
    // Held, except where a test lets go.
    start: Readonly<Record<string, number>> = {
      held: 1,
      ...(length !== undefined && { stroke: pistonStroke(node.grid, length) }),
    },
    withParams = (patch: Readonly<Record<string, number>>): GridFieldObject => ({
      ...node,
      grid: { ...node.grid, params: { ...node.grid.params, ...start, ...params, ...patch } },
    });
  const made = await createWebGpuContext(),
    adapter = await createGridAdapter(made, withParams({}), 0),
    outputs = made.device.createBuffer({
      size: adapter.nodes[0] * adapter.nodes[1] * 4,
      usage: ['storage', 'copy_src'],
    });
  context = made;
  cylinder = adapter;
  const { pace } = adapter.definition.params;
  return {
    adapter,
    set: (patch: Readonly<Record<string, number>>) => adapter.update(withParams(patch)),
    /** `time` in τ, a picture at a time, with the means of what the chip told over it. */
    async run(time: number) {
      const sum = { pressure: 0, temperature: 0, liquid: 0 };
      let count = 0;
      for (let k = 0; k < (60 * time) / pace; k++) {
        adapter.advance(1 / 60, outputs.gpu, 0);
        await made.device.gpu.queue.onSubmittedWorkDone();
        const { shown } = adapter.piston!;
        if (shown) {
          sum.pressure += shown.pressure;
          sum.temperature += shown.temperature;
          sum.liquid += shown.liquid;
          count++;
        }
      }
      return {
        pressure: sum.pressure / count,
        temperature: sum.temperature / count,
        liquid: sum.liquid / count,
        heat: adapter.piston!.shown!.heat,
      };
    },
    /** Kinetic, shifted Lennard-Jones and height energy per atom, worked out here from where the atoms are. */
    async energy() {
      const source = adapter.inspect().particles!,
        staging = made.device.createBuffer({ size: source.size, usage: ['copy_dst', 'copy_src'] }),
        encoder = made.device.gpu.createCommandEncoder();
      encoder.copyBufferToBuffer(source, 0, staging.gpu, 0, source.size);
      made.device.gpu.queue.submit([encoder.finish()]);
      const atoms = new Float32Array(await staging.read(source.size)),
        { sigma } = pistonRoom(adapter.definition),
        pair = (r: number) => 4 * (r ** -12 - r ** -6),
        slope = 24 * (2.5 ** -7 - 2 * 2.5 ** -13);
      staging.destroy();
      let sum = 0;
      for (let i = 0; i < atoms.length; i += 8) {
        sum += (atoms[i + 2] ** 2 + atoms[i + 3] ** 2) / 2 - (pistonWeight * atoms[i + 1]) / sigma;
        for (let j = 0; j < i; j += 8) {
          const r = Math.hypot(atoms[i] - atoms[j], atoms[i + 1] - atoms[j + 1]) / sigma;
          sum += r < 2.5 ? pair(r) - pair(2.5) - (r - 2.5) * slope : 0;
        }
      }
      return sum / (atoms.length / 8);
    },
  };
}
const within = (value: number, wanted: number, share: number) => {
  expect(value).toBeGreaterThan(wanted * (1 - share));
  expect(value).toBeLessThan(wanted * (1 + share));
};

test('without heat exchange the atoms keep their energy', async () => {
  const box = await filled({ exchange: 0 });
  await box.run(60);
  const before = await box.energy();
  const { heat } = await box.run(240);
  expect(Math.abs((await box.energy()) - before)).toBeLessThan(0.005);
  expect(heat).toBe(0);
});

test('warm gas presses as in the model', async () => {
  const box = await filled({ temperature: 0.5 }, 70);
  expect(pistonAsked(box.adapter.definition)).toBeCloseTo(70, 1);
  await box.run(200);
  const { pressure, temperature, liquid } = await box.run(300);
  within(pressure, 0.0358, 0.08);
  within(temperature, 0.501, 0.03);
  expect(Math.abs(liquid - 0.06)).toBeLessThan(0.03);
});

// The model's means over four starts of the same cylinder; the bounds are about twice what those starts differ by.
test('liquid and vapour last side by side, and a push condenses and gives off heat as in the model', async () => {
  const box = await filled({ temperature: 0.39 }, 52);
  await box.run(200);
  const rest = await box.run(300);
  within(rest.pressure, 0.0152, 0.2);
  expect(Math.abs(rest.liquid - 0.582)).toBeLessThan(0.05);
  box.set({ stroke: pistonStroke(box.adapter.definition, 27) });
  await box.run(310);
  const pushed = await box.run(100);
  expect(box.adapter.piston!.length).toBeCloseTo(27, 1);
  within(pushed.pressure, 0.0337, 0.2);
  expect(Math.abs(pushed.liquid - 0.719)).toBeLessThan(0.05);
  within(rest.heat - pushed.heat, 0.75, 0.3);
});

test('a steady push stops where the atoms push back too hard', async () => {
  const box = await filled({ temperature: 0.56, exchange: 0 }, 60);
  await box.run(100);
  box.set({ stroke: 0 });
  await box.run(400);
  const { pressure } = await box.run(100);
  expect(pressure).toBeLessThan(0.15);
  expect(box.adapter.halted).toBe(false);
});

test('over the heater the vapour pushes the free piston out, and over the cooler the air pushes it back', async () => {
  const box = await filled({ held: 0 });
  await box.run(240);
  expect(Math.abs(box.adapter.piston!.length - pistonAsked(box.adapter.definition))).toBeLessThan(18);
  box.set({ heater: 40 });
  await box.run(300);
  const out = box.adapter.piston!;
  expect(out.length).toBeGreaterThan(100);
  expect(out.shown!.liquid).toBeLessThan(0.2);
  box.set({ heater: 150, cooler: 40 });
  await box.run(400);
  expect(box.adapter.piston!.length).toBeLessThan(out.length - 20);
  expect(box.adapter.piston!.shown!.liquid).toBeGreaterThan(0.25);
});
