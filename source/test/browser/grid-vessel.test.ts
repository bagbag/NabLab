import { afterEach, expect, test } from 'vite-plus/test';

import type { GridFieldObject } from '../../model/field-document';
import { defaultGridDefinition } from '../../model/grid-field';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { bowlRadius } from '../../runtime/grid-solvers/vessel';
import { createGridAdapter, type GridAdapter } from '../../runtime/grid-webgpu';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

const syrup = 0.175,
  water = 8.7e-5,
  size = 128,
  points = 6000,
  drops = 6;
let context: WebGpuContext, bowl: GridAdapter | undefined;
afterEach(() => {
  bowl?.dispose();
  bowl = undefined;
  context?.dispose();
});

const vessel = (params: Readonly<Record<string, number>>): GridFieldObject => {
  const base = defaultGridDefinition('vessel');
  return {
    ...scalarObjectDefaults('bowl'),
    motion: { mode: 'still' },
    kind: 'grid',
    grid: { ...base, size, extent: { width: 1, height: 1 }, params: { ...base.params, points, ...params } },
  };
};
async function read(source: GPUBuffer): Promise<Float32Array> {
  const staging = context.device.createBuffer({ size: source.size, usage: ['copy_dst', 'copy_src'] }),
    encoder = context.device.gpu.createCommandEncoder();
  encoder.copyBufferToBuffer(source, 0, staging.gpu, 0, source.size);
  context.device.gpu.queue.submit([encoder.finish()]);
  const words = new Float32Array(await staging.read(source.size));
  staging.destroy();
  return words;
}

/** A bowl, and a hand on its crank: `turn` moves it to `to` turns in `seconds`, 60 pictures a second, and lets it rest. */
async function stirred(params: Readonly<Record<string, number>>) {
  context = await createWebGpuContext();
  const adapter = await createGridAdapter(context, vessel(params), 0),
    outputs = context.device.createBuffer({ size: size * size * 3 * 4, usage: ['storage', 'copy_src'] }).gpu;
  bowl = adapter;
  let turns = 0;
  const frames = (seconds: number, at: (share: number) => number) => {
    const count = Math.round(seconds * 60);
    for (let k = 1; k <= count; k++) {
      turns = at(k / count);
      adapter.update(vessel({ ...params, turns }));
      adapter.advance(1 / 60, outputs, 0);
    }
  };
  const turn = (to: number, seconds: number, rest = 1) => {
    const from = turns;
    frames(seconds, (share) => from + (to - from) * share);
    frames(rest, () => to);
  };
  adapter.advance(0, outputs, 0);
  const dye = async () => {
    const words = await read(adapter.inspect().particles!);
    return Array.from({ length: points }, (_, k) => [words[8 * k], words[8 * k + 1]] as const);
  };
  /** The share of the dye within 1.25 drop radii of the middle of the drop it started in. */
  const start = await dye(),
    middles = Array.from({ length: drops }, (_, drop) => {
      const own = start.filter((_, k) => k % drops === drop);
      return [0, 1].map((axis) => own.reduce((sum, at) => sum + at[axis], 0) / own.length);
    }),
    reach = 1.25 * 0.1 * bowlRadius(adapter.definition) * size;
  const home = async () =>
    (await dye()).filter(([x, y], k) => {
      const [mx, my] = middles[k % drops];
      return Math.hypot(x - mx, y - my) < reach;
    }).length / points;
  return { adapter, outputs, turn, frames, home };
}

test('a cylinder turning in the middle drags the liquid round as the formula says', async () => {
  const params = { viscosity: syrup, rodRadius: 0.35, rodArm: 0 },
    { adapter, outputs, frames } = await stirred(params),
    speed = 0.5;
  frames(2, (share) => 2 * speed * share);
  const flow = await read(outputs),
    outer = bowlRadius(adapter.definition),
    inner = params.rodRadius * outer,
    omega = 2 * Math.PI * speed,
    // v = a r + b / r, with the cylinder's speed on it and none at the bowl's wall.
    a = (-omega * inner ** 2) / (outer ** 2 - inner ** 2),
    b = -a * outer ** 2,
    errors: number[] = [];
  for (let k = 0; k < size * size; k++) {
    const x = ((k % size) - (size - 1) / 2) / size,
      y = (Math.floor(k / size) - (size - 1) / 2) / size,
      r = Math.hypot(x, y);
    if (r > inner + 1 / size && r < outer - 1 / size) {
      const around = (flow[2 * k + 1] * x - flow[2 * k] * y) / r;
      errors.push(Math.abs(around - (a * r + b / r)) / (omega * inner));
    }
  }
  const mean = errors.reduce((sum, error) => sum + error, 0) / errors.length;
  expect(mean).toBeLessThan(0.01);
  expect(Math.max(...errors)).toBeLessThan(0.03);
});

test('syrup turned back takes its drops apart again, and water does not', async () => {
  const thick = await stirred({ viscosity: syrup });
  thick.turn(1, 4);
  expect(await thick.home()).toBeLessThan(0.3);
  thick.turn(0, 4);
  expect(await thick.home()).toBeGreaterThan(0.95);
  thick.adapter.dispose();
  context.dispose();
  const thin = await stirred({ viscosity: water });
  thin.turn(1, 4);
  thin.turn(0, 4);
  expect(await thin.home()).toBeLessThan(0.2);
});

test('a hand faster than the rod leaves it behind, and new drops start from 0 where the rod stands', async () => {
  const { adapter, outputs, turn, home } = await stirred({ viscosity: water });
  // Three turns in half a second, there and back.
  turn(3, 0.5, 0);
  expect(adapter.crank!.turns).toBeLessThan(0.6);
  turn(3, 1, 6);
  expect(adapter.crank!.turns).toBeCloseTo(3, 3);
  turn(0.3, 0.5, 6);
  await read(outputs);
  expect(adapter.halted).toBe(false);
  adapter.update(vessel({ viscosity: water, turns: 0, drops: 1 }));
  adapter.advance(0, outputs, 0);
  expect(adapter.crank).toMatchObject({ turns: 0 });
  expect(await home()).toBe(1);
});
