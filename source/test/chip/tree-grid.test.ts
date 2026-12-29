import { afterEach, expect, test } from 'vite-plus/test';

import type { GridFieldObject } from '../../model/field-document';
import { plateTilt } from '../../model/tree';
import { treeSceneParts, treeSite } from '../../model/tree-scene';
import type { GridAdapter } from '../../runtime/grid-webgpu';
import { treeAir } from '../../runtime/tree-air';
import { createTreeAdapter } from '../../runtime/tree-grid';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext, grid: GridAdapter | undefined;
afterEach(() => {
  grid?.dispose();
  grid = undefined;
  context?.dispose();
});

const { grid: node } = treeSceneParts('tree-storm'),
  withParams = (params: Readonly<Record<string, number>>): GridFieldObject => ({
    ...node,
    grid: { ...node.grid, params: { ...node.grid.params, ...params } },
  });

async function open(params: Readonly<Record<string, number>> = {}) {
  context = await createWebGpuContext();
  const adapter = await createTreeAdapter(context, withParams(params)),
    [nx, ny] = adapter.nodes,
    { gpu } = context.device,
    outputs = context.device.createBuffer({ size: 4 * nx * ny, usage: ['storage', 'copy_dst'] }).gpu;
  grid = adapter;
  return {
    adapter,
    picture: () => adapter.tree!,
    async run(seconds: number, until: () => boolean = () => false) {
      for (let k = Math.ceil(seconds * 60); k > 0 && !until(); k--) {
        adapter.advance(1 / 60, outputs, 0);
        if (k % 2 === 0) {
          await gpu.queue.onSubmittedWorkDone();
        }
      }
    },
    /** The air's mean speed along the wind over a box, in metres from the foot of the trunk. */
    async speed(x0: number, x1: number, y0: number, y1: number) {
      const { wind } = adapter.tree!,
        staging = context.device.createBuffer({ size: wind.size, usage: ['copy_dst', 'copy_src'] }),
        encoder = gpu.createCommandEncoder();
      encoder.copyBufferToBuffer(wind, 0, staging.gpu, 0, wind.size);
      gpu.queue.submit([encoder.finish()]);
      const read = new Float32Array(await staging.read(wind.size));
      staging.destroy();
      let sum = 0,
        cells = 0;
      const { left, cell, across } = treeAir;
      for (let j = Math.floor(y0 / cell); j < y1 / cell; j++) {
        for (let i = Math.floor((x0 - left) / cell); i < (x1 - left) / cell; i++) {
          sum += read[2 * (j * across + i)];
          cells++;
        }
      }
      return sum / cells;
    },
  };
}

const world = { x: 0.5, y: 0.5, size: 1, rotation: 0 },
  /** A hand on a place in metres from the foot of the trunk. */
  hand = (adapter: GridAdapter, x: number, y: number, holds: boolean) =>
    adapter.poke(
      [
        {
          x: 0.5 + (x + treeSite.trunk - treeSite.width / 2) / treeSite.width,
          y: 0.5 - (y + treeSite.ground - treeSite.height / 2) / treeSite.width,
          amplitude: 1,
          holds,
        },
      ],
      world,
    );

test('the crown slows the wind behind it, and no more than that', async () => {
  const t = await open({ ground: 1, wind: 60, gusts: 0 });
  t.adapter.trigger!('storm');
  await t.run(16);
  const before = await t.speed(-20, -15, 8, 16),
    behind = await t.speed(7, 12, 8, 16),
    above = (await t.speed(0, 5, 23, 28)) / (await t.speed(-20, -15, 23, 28));
  expect(before).toBeGreaterThan(14);
  expect(behind / before).toBeLessThan(0.98);
  expect(behind / before).toBeGreaterThan(0.7);
  // What does not go through goes over it.
  expect(above).toBeGreaterThan(1.005);
});

test('the first storm on firm ground tears the roots out, and the next storm finds a whole tree', async () => {
  const t = await open(),
    ends = () => t.picture().reading.ends;
  await t.run(2);
  expect(ends()).toHaveLength(0);
  t.adapter.trigger!('storm');
  await t.run(20, () => ends().length > 0);
  expect(ends()[0].what).toBe('roots');
  await t.run(4);
  expect(Math.abs(plateTilt(t.picture().tree))).toBeGreaterThan(30);
  t.adapter.trigger!('storm');
  expect(ends()).toHaveLength(0);
  expect(Math.abs(plateTilt(t.picture().tree))).toBeLessThan(1);
});

test('on deep roots a branch goes first, in more wind the trunk', async () => {
  const t = await open({ ground: 1 }),
    ends = () => t.picture().reading.ends.map(({ what }) => what),
    storm = async (wind: number) => {
      t.adapter.update(withParams({ ground: 1, wind }));
      t.adapter.restart(0);
      t.adapter.trigger!('storm');
      await t.run(16, () => ends().includes('trunk'));
      return ends();
    };
  expect(await storm(70)).toEqual([]);
  expect(await storm(90)).toEqual(['branch']);
  expect(await storm(105)).toContain('trunk');
  // A crown that broke off leaves a tree that stands, in the hand's reach.
  await storm(150);
  expect(ends()).toContain('crown');
  expect(t.picture().reading.down).toBe(false);
});

test('a hand breaks a branch', async () => {
  const t = await open(),
    { tree } = t.picture();
  let branch = 1;
  for (let i = 1; i < tree.wood; i++) {
    if (!tree.stem[i] && tree.thick[i] > 0.07 && tree.x[i] > tree.x[branch]) {
      branch = i;
    }
  }
  const { [branch]: x } = tree.x,
    { [branch]: y } = tree.y;
  hand(t.adapter, x, y, true);
  await t.run(0.5);
  expect(t.picture().reading.held).toBeDefined();
  hand(t.adapter, x + 3, y - 7, true);
  await t.run(3, () => t.picture().reading.ends.length > 0);
  expect(t.picture().reading.ends[0]).toMatchObject({ what: 'branch', pulled: true });
  hand(t.adapter, 0, 0, false);
  await t.run(0.1);
  expect(t.picture().reading.held).toBeUndefined();
});
