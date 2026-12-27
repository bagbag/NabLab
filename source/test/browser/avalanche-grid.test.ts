import { afterEach, expect, test } from 'vite-plus/test';

import { avalancheSceneParts } from '../../model/avalanche-scene';
import type { GridFieldObject } from '../../model/field-document';
import { onSlope, snowSetupOf, snowView, type SnowParams } from '../../model/snowslide';
import { createAvalancheAdapter } from '../../runtime/avalanche-grid';
import type { GridAdapter } from '../../runtime/grid-webgpu';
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
    /** On the middle of the weak layer. */
    hand(holds: boolean) {
      const [x, y] = onSlope(setup, (from + to) / 2, old + weak / 2);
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
    restart: () => adapter.restart(0),
  };
}

test('the slab rests until it is cut, then the slide takes the hut, and the snow can be laid again', async () => {
  const t = await open();
  await t.run(never, 60);
  expect(t.reading()).toMatchObject({ released: false, moves: false, hut: true, trees: 6 });
  t.hand(true);
  await t.run(() => t.reading().released, 20);
  t.hand(false);
  expect(t.reading()).toMatchObject({ released: true, slow: true });
  await t.run(() => !t.reading().hut, 1500);
  expect(t.reading().hut).toBe(false);
  expect(t.reading().trees).toBeLessThan(3);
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
