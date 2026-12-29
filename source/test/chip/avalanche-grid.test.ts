import { afterEach, expect, test } from 'vite-plus/test';

import coreWgsl from '../../fields/avalanche.wgsl?raw';
import hashWgsl from '../../fields/hash.wgsl?raw';
import noiseWgsl from '../../fields/noise.wgsl?raw';
import { avalancheSceneParts } from '../../model/avalanche-scene';
import type { GridFieldObject } from '../../model/field-document';
import { onSlope, snowSetupOf, snowView, type SnowParams } from '../../model/snowslide';
import { avalancheConstantsWgsl } from '../../runtime/avalanche-data';
import { createAvalancheAdapter } from '../../runtime/avalanche-grid';
import type { GridAdapter } from '../../runtime/grid-webgpu';
import { readWords } from '../../runtime/read-words';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext, grid: GridAdapter | undefined;
afterEach(() => {
  grid?.dispose();
  grid = undefined;
  context?.dispose();
});

const { grid: node } = avalancheSceneParts('avalanche'),
  world = { x: 0.5, y: 0.5, size: 1, rotation: 0 };
const never = () => false;
async function open(params: Readonly<Record<string, number>> = {}) {
  context = await createWebGpuContext();
  const own: GridFieldObject = {
      ...node,
      grid: { ...node.grid, params: { ...node.grid.params, ...params } },
    },
    adapter = await createAvalancheAdapter(context, own),
    [nx, ny] = adapter.nodes,
    { gpu } = context.device,
    outputs = context.device.createBuffer({ size: 4 * nx * ny, usage: ['storage', 'copy_src'] }).gpu,
    setup = snowSetupOf(own.grid.params as unknown as SnowParams),
    { from, to, old, weak } = setup.slab;
  grid = adapter;
  return {
    reading: () => adapter.avalanche!.reading,
    /** On the weak layer, at a share of its length. */
    hand(holds: boolean, share = 0.5) {
      const [x, y] = onSlope(setup, from + share * (to - from), old + weak / 2);
      adapter.poke(
        [
          {
            x: 0.5 + (x - snowView.width / 2) / snowView.width,
            y: 0.5 - (y - snowView.height / 2) / snowView.width,
            amplitude: 1,
            holds,
          },
        ],
        world,
      );
    },
    async run(until: () => boolean, frames: number) {
      for (let k = 0; k < frames && !until(); k++) {
        adapter.advance(1 / 60, outputs, 0);
        await gpu.queue.onSubmittedWorkDone();
        // The readings come with the map of a buffer.
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    },
    /** The share of the weak layer that has broken, and where the laid snow is on average, in metres. */
    async snow() {
      const { current } = adapter.inspect(),
        f = await readWords(context, current, [{ word: 0, count: current.size / 4 }]),
        whole = new Uint32Array(f.buffer);
      let weak = 0,
        broken = 0,
        x = 0,
        y = 0,
        count = 0;
      for (let n = 0; n < f.length; n += 16) {
        // Snow that has yet to fall waits.
        if (whole[n + 15] === 2) {
          continue;
        }
        count++;
        x += f[n];
        y += f[n + 1];
        if (whole[n + 14] === 1) {
          weak++;
          broken += whole[n + 15];
        }
      }
      return { broken: broken / weak, x: x / count, y: y / count };
    },
    restart: () => adapter.restart(0),
  };
}

test('any stress comes back to the edge of what snow bears', async () => {
  context = await createWebGpuContext();
  const { gpu } = context.device,
    [cohesion, friction, hard] = [0.2, 1, 12_000],
    tried = [
      [-9000, 0, hard],
      [2000, 30_000, hard],
      [40_000, 5000, hard],
      [1000, 1000, hard],
      [1000, 1000, 0],
    ],
    results = gpu.createBuffer({ size: 8 * tried.length, usage: 0x84 }),
    module = context.device.createShader(`${avalancheConstantsWgsl}
${hashWgsl}
${noiseWgsl}
${coreWgsl}
@group(1) @binding(0) var<storage, read_write> results: array<vec2f>;
@compute @workgroup_size(1)
fn try_all() {
  let tried = array(${tried.map((all) => `vec3f(${all.join(', ')})`).join(', ')});
  for (var k = 0u; k < ${tried.length}u; k++) {
    results[k] = yield_to(tried[k].xy, tried[k].z, ${cohesion}, ${friction}, 8e5, 4e5);
  }
}`).gpu,
    pipeline = gpu.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'try_all' } }),
    encoder = gpu.createCommandEncoder(),
    pass = encoder.beginComputePass();
  pass.setPipeline(pipeline);
  pass.setBindGroup(
    1,
    gpu.createBindGroup({
      layout: pipeline.getBindGroupLayout(1),
      entries: [{ binding: 0, resource: { buffer: results } }],
    }),
  );
  pass.dispatchWorkgroups(1);
  pass.end();
  gpu.queue.submit([encoder.finish()]);
  const found = await readWords(context, results, [{ word: 0, count: 2 * tried.length }]),
    edge = (friction * hard * (1 + cohesion)) ** 2 / 4;
  for (const [k, [, q]] of tried.slice(0, 3).entries()) {
    const [p1, q1] = found.slice(2 * k),
      over = (1 + 2 * cohesion) * q1 * q1 + friction ** 2 * (p1 + cohesion * hard) * (p1 - hard);
    expect(Math.abs(over / edge)).toBeLessThan(1e-3);
    expect(Math.sign(q1)).toBe(Math.sign(q));
  }
  // What it bears stays, and loose snow bears nothing.
  expect(Array.from(found.slice(6))).toEqual([1000, 1000, 0, 0]);
});

test('on a gentle slope a layer that is cut through falls in under the slab, but nothing slides', async () => {
  const t = await open({ angle: 15 });
  await t.run(never, 60);
  const before = await t.snow();
  expect(before.broken).toBe(0);
  for (let share = 0; share <= 1; share += 0.02) {
    t.hand(true, share);
    await t.run(never, 1);
  }
  t.hand(false);
  await t.run(never, 200);
  const { broken, x, y } = await t.snow();
  expect(broken).toBeGreaterThan(0.95);
  expect(before.y - y).toBeGreaterThan(0.05);
  expect(before.x - x).toBeLessThan(0.15);
});

test('the slab rests until it is cut, then the slide takes the hut, and the snow can be laid again', async () => {
  const t = await open();
  await t.run(never, 60);
  expect(t.reading()).toMatchObject({ released: false, moves: false, hut: true, trees: 6 });
  const rest = await t.snow();
  await t.run(never, 12);
  expect(await t.snow()).toEqual(rest);
  t.hand(true);
  await t.run(() => t.reading().released, 20);
  t.hand(false);
  expect(t.reading()).toMatchObject({ released: true, slow: true });
  await t.run(() => !t.reading().hut, 1500);
  expect(t.reading().hut).toBe(false);
  expect(t.reading().trees).toBeLessThan(3);
  const slid = await t.snow();
  expect(slid.broken).toBeGreaterThan(0.95);
  expect(rest.x - slid.x).toBeGreaterThan(1);
  t.restart();
  await t.run(never, 60);
  expect(t.reading()).toMatchObject({ released: false, moves: false, hut: true, trees: 6 });
}, 60_000);

test.each([
  { place: 23, saves: true },
  { place: 26, saves: true },
  { place: 30, saves: false },
])(
  'a wall at $place m saves hut and wood: $saves',
  async ({ place, saves }) => {
    const t = await open({ barrier: 1, place });
    await t.run(never, 60);
    t.hand(true);
    await t.run(() => t.reading().released, 20);
    t.hand(false);
    await t.run(never, 900);
    expect(t.reading()).toMatchObject({ released: true, hut: saves });
    expect(t.reading().trees === 6).toBe(saves);
  },
  60_000,
);
