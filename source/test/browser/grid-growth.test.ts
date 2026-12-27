// The growth grid on the real GPU: a bolt from the cloud reaches a grounded rod, moving the rod moves the strike, and
// Restart (what Replay does) clears it.
import { afterEach, expect, test } from 'vite-plus/test';

import type { GridFieldObject } from '../../model/field-document';
import { defaultGridDefinition } from '../../model/grid-field';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { createGridAdapter, type GridAdapter } from '../../runtime/grid-webgpu';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext | undefined;
const owned: { destroy(): void }[] = [];
let grid: GridAdapter | undefined;
afterEach(() => {
  grid?.dispose();
  owned.splice(0).forEach((item) => item.destroy());
  context?.dispose();
  context = undefined;
});

const size = 128;
const floor = 120;

test('a bolt strikes the rod wherever it stands, and Restart clears it', async () => {
  context = await createWebGpuContext();
  const gpu = context.device.gpu;
  const node: GridFieldObject = {
    ...scalarObjectDefaults('growth'),
    motion: { mode: 'still' },
    kind: 'grid',
    grid: { ...defaultGridDefinition('growth'), size },
  };
  grid = await createGridAdapter(context, node, 0);
  const target = context.device.createBuffer({ size: size * size * 6 * 4, usage: ['storage', 'copy_src'] });
  owned.push(target);
  // The cloud is the top four rows; a rod three cells wide stands on the ground, 40 cells tall.
  const stand = (rod: number) => {
    const { medium, mediumStride } = grid!.inspect();
    const plane = (inside: (x: number, y: number) => boolean) =>
      Float32Array.from({ length: size * size }, (_, k) => (inside(k % size, Math.floor(k / size)) ? 1 : 0));
    gpu.queue.writeBuffer(
      medium,
      2 * mediumStride,
      plane((_, y) => y < 4),
    );
    gpu.queue.writeBuffer(
      medium,
      3 * mediumStride,
      plane((x, y) => y >= floor || (Math.abs(x - rod) <= 1 && y >= floor - 40)),
    );
  };
  /** The grown cells, and the ground cell among them. */
  const read = async () => {
    const staging = context!.device.createBuffer({ size: size * size * 16, usage: ['copy_dst', 'copy_src'] });
    owned.push(staging);
    const encoder = gpu.createCommandEncoder();
    encoder.copyBufferToBuffer(grid!.inspect().meanSquare, 0, staging.gpu, 0, size * size * 16);
    gpu.queue.submit([encoder.finish()]);
    const words = new Float32Array(await staging.read(size * size * 16));
    const strike = words[12] - 1;
    return {
      grown: words.subarray(size * size, 2 * size * size).filter((tick) => tick > 0).length,
      strike: strike < 0 ? undefined : { x: strike % size, y: Math.floor(strike / size) },
    };
  };
  const bolt = async (rod: number) => {
    stand(rod);
    for (let k = 0; k < 40; k++) {
      grid!.advance(10 * grid!.slice, target.gpu, 0);
      const now = await read();
      if (now.strike) {
        return now;
      }
    }
    throw Error('The bolt never reached the ground');
  };

  for (const rod of [36, 92]) {
    const { grown, strike } = await bolt(rod);
    expect(grown).toBeGreaterThan(60);
    expect(Math.abs(strike!.x - rod)).toBeLessThanOrEqual(1);
    expect(strike!.y).toBeLessThan(floor);
    // The first bolt after a Restart flashes twice.
    const light = [0];
    for (let k = 0; k < 30; k++) {
      grid.advance(4 * grid.slice, target.gpu, 0);
      const staging = context.device.createBuffer({ size: 4, usage: ['copy_dst', 'copy_src'] });
      owned.push(staging);
      const encoder = gpu.createCommandEncoder();
      encoder.copyBufferToBuffer(target.gpu, 4 * (strike!.y * size + strike!.x), staging.gpu, 0, 4);
      gpu.queue.submit([encoder.finish()]);
      light.push(new Float32Array(await staging.read(4))[0]);
    }
    expect(light.filter((now, k) => k && now > light[k - 1] && !(light[k + 1] > now)).length).toBe(2);
    grid.restart(0);
    grid.advance(0, target.gpu, 0);
    expect(await read()).toEqual({ grown: 0, strike: undefined });
  }
  // Without a storm nothing grows until it is asked for, and then once.
  grid.update({ ...node, grid: { ...node.grid, params: { ...node.grid.params, storm: 0, pause: 1 } } });
  const run = async (seconds: number) => {
    for (let k = 0; k < 24 * seconds; k++) {
      grid!.advance(5 * grid!.slice, target.gpu, 0);
    }
    return read();
  };
  expect(await run(1)).toEqual({ grown: 0, strike: undefined });
  grid.trigger!('strike');
  const first = await bolt(92);
  expect(await run(6)).toEqual(first);
  grid.trigger!('strike');
  await run(0.3);
  expect((await bolt(92)).grown).not.toBe(first.grown);
  expect(grid.halted).toBe(false);
});
