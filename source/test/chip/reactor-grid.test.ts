import { afterEach, expect, test } from 'vite-plus/test';

import { nuclearSceneParts } from '../../model/nuclear-scenes';
import { createReactor, openedReactor, reactorGrid } from '../../model/reactor';
import type { GridAdapter } from '../../runtime/grid-webgpu';
import { createReactorAdapter } from '../../runtime/reactor-grid';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext, grid: GridAdapter | undefined;
afterEach(() => {
  grid?.dispose();
  grid = undefined;
  context?.dispose();
});

async function open(late = 1) {
  context = await createWebGpuContext();
  const { grid: node } = nuclearSceneParts('reactor-rods'),
    adapter = await createReactorAdapter(context, { ...node, grid: { ...node.grid, params: { late } } }),
    outputs = context.device.createBuffer({
      size: 4 * reactorGrid.nx * reactorGrid.ny,
      usage: ['storage', 'copy_dst', 'copy_src'],
    });
  grid = adapter;
  return {
    adapter,
    outputs,
    reading: () => adapter.reactor!.reading,
    async run(seconds: number, until: () => boolean = () => false) {
      for (let k = Math.ceil(seconds * 60); k > 0 && !until(); k--) {
        adapter.advance(1 / 60, outputs.gpu, 0);
        if (k % 4 === 0) {
          await context.device.gpu.queue.onSubmittedWorkDone();
        }
      }
    },
  };
}

test('the core opens at a few percent and stays there', async () => {
  const t = await open();
  expect(t.adapter.nodes).toEqual([reactorGrid.nx, reactorGrid.ny]);
  await t.run(15);
  const { power } = openedReactor();
  expect(t.reading().power / power).toBeGreaterThan(0.5);
  expect(t.reading().power / power).toBeLessThan(1.8);
});

test('the chip follows the model: the same rods give the same power, and steam holds it', async () => {
  const t = await open(),
    model = createReactor();
  model.advance(40);
  t.adapter.trigger!('rods 0.4');
  model.move(0.4);
  await t.run(35);
  model.advance(35);
  expect(t.reading().power / model.power).toBeGreaterThan(0.85);
  expect(t.reading().power / model.power).toBeLessThan(1.15);
  // The heat of the cells is what the grid publishes.
  const heat = new Float32Array(await t.outputs.read(4 * reactorGrid.nx * reactorGrid.ny));
  expect(Math.max(...heat)).toBeGreaterThan(600);
  expect(Math.min(...heat)).toBeGreaterThan(270);
});

test('without late neutrons all rods out trips the limit, and one rod can be drawn alone after it', async () => {
  const t = await open(0);
  t.adapter.trigger!('rods 0');
  await t.run(20, () => t.reading().dropped);
  expect(t.reading().dropped).toBe(true);
  await t.run(3);
  expect(t.reading().power).toBeLessThan(0.3);
  t.adapter.trigger!('rods 0.5 2');
  await t.run(2);
  expect(t.reading().rods.map((depth) => Number(depth.toFixed(2)))).toEqual([1, 1, 0.5, 1, 1]);
  expect(t.reading().dropped).toBe(false);
  t.adapter.restart(0);
  expect(t.reading().rods[0]).toBeLessThan(1);
});
