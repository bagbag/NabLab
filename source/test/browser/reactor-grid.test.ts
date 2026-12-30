import { afterEach, expect, test } from 'vite-plus/test';

import { nuclearSceneParts } from '../../model/nuclear-scenes';
import { stateBoxes } from '../../model/reactor-state';
import type { GridAdapter } from '../../runtime/grid-webgpu';
import { createReactorAdapter } from '../../runtime/reactor-grid';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext, grid: GridAdapter | undefined;
afterEach(() => {
  grid?.dispose();
  grid = undefined;
  context?.dispose();
});

async function open(params: Readonly<Record<string, number>> = {}) {
  context = await createWebGpuContext();
  const { grid: node } = nuclearSceneParts('reactor-rods'),
    with_ = (more: Readonly<Record<string, number>>) => ({
      ...node,
      grid: { ...node.grid, params: { situation: 0, plant: 0, ...more } },
    }),
    adapter = await createReactorAdapter(context, with_(params)),
    [nx, ny] = adapter.nodes,
    outputs = context.device.createBuffer({ size: 4 * nx * ny, usage: ['storage', 'copy_dst', 'copy_src'] });
  grid = adapter;
  return {
    adapter,
    with: with_,
    nodes: nx * ny,
    outputs,
    moment: () => adapter.reactor!.moment,
    /** Plays at the pace of a screen, so that the worker is not overrun, until something holds. */
    async play(until: () => boolean) {
      while (!until()) {
        adapter.advance(1 / 60, outputs.gpu, 0);
        await new Promise((done) => setTimeout(done, 16));
      }
    },
  };
}
const mean = (values: Float32Array) => values.reduce((sum, one) => sum + one, 0) / values.length;

test('it opens with a whole core, moves only when played, answers the rods and starts over', async () => {
  const t = await open();
  const opened = t.moment();
  expect(t.adapter.reactor!.core.power).toHaveLength(stateBoxes);
  expect(mean(t.adapter.reactor!.core.power)).toBeCloseTo(0.5, 1);
  expect(t.adapter.advance(0, t.outputs.gpu, 0)).toBe(0);
  expect(t.adapter.time).toBe(0);
  // The Heat view's cut holds the cladding.
  const heat = new Float32Array(await t.outputs.read(4 * t.nodes));
  expect(Math.max(...heat)).toBeGreaterThan(300);
  t.adapter.trigger!('rods 0.2');
  await t.play(() => t.moment().depths[1] < opened.depths[1] - 0.02);
  await t.play(() => mean(t.adapter.reactor!.core.power) > 0.55);
  t.adapter.restart(0);
  expect(t.moment().depths).toEqual(opened.depths);
  expect(t.adapter.time).toBe(0);
  await t.play(() => t.adapter.time > 0.5);
  expect(t.moment().wanted).toEqual(opened.wanted);
});

test('another task is another game, and a drop shuts it down', async () => {
  const t = await open();
  t.adapter.update(t.with({ situation: 1 }));
  await t.play(() => t.moment().play === 'pumps');
  expect(t.moment().guarded).toBe(false);
  t.adapter.trigger!('drop');
  await t.play(() => t.moment().dropped === 'hand' && mean(t.adapter.reactor!.core.fission) < 0.1);
  // The fission products go on heating.
  expect(mean(t.adapter.reactor!.core.power)).toBeGreaterThan(0.02);
});
