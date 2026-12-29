import { afterEach, expect, test } from 'vite-plus/test';

import type { GridFieldObject } from '../../model/field-document';
import { glass, glassPane, glassView, paneCells } from '../../model/glass-pane';
import { glassSceneParts } from '../../model/glass-scene';
import { createGlassAdapter } from '../../runtime/glass-grid';
import type { GridAdapter } from '../../runtime/grid-webgpu';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext, pane: GridAdapter | undefined;
afterEach(() => {
  pane?.dispose();
  pane = undefined;
  context?.dispose();
});

const { count, area, joints, x, y } = paneCells(),
  world = { x: 0.5, y: 0.5, size: 1, rotation: 0 },
  { grid: node } = glassSceneParts('glass-tension');
const withParams = (params: Readonly<Record<string, number>>): GridFieldObject => ({
  ...node,
  grid: { ...node.grid, params: { ...node.grid.params, toughened: 1, pace: 40, ...params } },
});

async function open(params: Readonly<Record<string, number>> = {}) {
  context = await createWebGpuContext();
  const adapter = await createGlassAdapter(context, withParams(params)),
    [nx, ny] = adapter.nodes,
    { gpu } = context.device,
    outputs = context.device.createBuffer({ size: 4 * nx * ny, usage: ['storage', 'copy_src'] }).gpu;
  pane = adapter;
  const floats = async (from: GPUBuffer) => {
    const staging = context.device.createBuffer({ size: from.size, usage: ['copy_dst', 'copy_src'] }),
      encoder = gpu.createCommandEncoder();
    encoder.copyBufferToBuffer(from, 0, staging.gpu, 0, from.size);
    gpu.queue.submit([encoder.finish()]);
    const read = new Float32Array(await staging.read(from.size));
    staging.destroy();
    return read;
  };
  return {
    adapter,
    use: (next: Readonly<Record<string, number>>) => adapter.update(withParams(next)),
    /** A blow at a place in millimetres from the pane's middle. */
    hit: (mmX: number, mmY: number) =>
      adapter.poke([{ x: 0.5 + mmX / glassView.width, y: 0.5 - mmY / glassView.width, amplitude: 1 }], world),
    /** Microseconds of the glass's clock. */
    async run(time: number) {
      for (let k = Math.ceil(time / 0.8); k > 0; k--) {
        adapter.advance(0.02, outputs, 0);
        if (k % 3 === 0) {
          await gpu.queue.onSubmittedWorkDone();
        }
      }
    },
    /** Joints broken and how far the last of them is from the pane's middle, the shares of the pane its pieces have, the largest first, and its energy of motion. */
    async state() {
      const [cells, bonds] = [
          await floats(adapter.inspect().current),
          await floats(adapter.inspect().previous),
        ],
        root = Int32Array.from({ length: count }, (_, i) => i),
        top = (i: number) => {
          while (root[i] !== i) {
            i = root[i] = root[root[i]];
          }
          return i;
        },
        // 6 floats a bond with its padding, two layers a joint; force, turns, then how far it is open.
        open = (k: number, layer: number) => bonds[6 * (2 * k + layer) + 4];
      let broken = 0,
        reach = 0;
      const pull = [0, 0];
      joints.forEach(({ a, b }, k) => {
        // A crack goes through both layers.
        if (open(k, 0) < 0 && open(k, 1) < 0) {
          broken++;
          reach = Math.max(reach, Math.hypot(x[a], y[a]));
        } else {
          root[top(a)] = top(b);
        }
        for (const layer of [0, 1]) {
          const at = 6 * (2 * k + layer);
          pull[layer] += (bonds[at] * (x[b] - x[a]) + bonds[at + 1] * (y[b] - y[a])) / 2;
        }
      });
      const shares = new Map<number, number>(),
        whole = 4 * glassPane.wide * glassPane.high;
      let motion = 0;
      for (let i = 0; i < count; i++) {
        shares.set(top(i), (shares.get(top(i)) ?? 0) + area[i] / whole);
        for (const [layer, thick] of [2 / 3, 1 / 3].entries()) {
          const at = 8 * (2 * i + layer);
          motion += (thick * area[i] * (cells[at + 2] ** 2 + cells[at + 3] ** 2)) / 2 / glass.stiff;
        }
      }
      return {
        broken,
        reach,
        pieces: [...shares.values()].toSorted((p, q) => q - p),
        // The mean stress of each layer.
        pull: pull.map((sum) => sum / whole),
        motion,
      };
    },
  };
}
const spots = [
  [3, 0],
  [-18, 9],
  [27, -14],
] as const;

test('at rest the pressed skin and the pulled core cancel, and nothing breaks by itself', async () => {
  const { hit, run, state } = await open();
  // A blow beside the pane: its clock runs, and any joint may break.
  hit(-50, 30);
  await run(60);
  const { broken, pieces, pull } = await state();
  expect(broken).toBe(0);
  expect(pieces).toHaveLength(1);
  // The core is twice as thick as the skin.
  expect(pull[0]).toBeGreaterThan(0.8 * glass.tension);
  expect(pull[1] / pull[0]).toBeCloseTo(-2, 1);
});

test('a blow that splits a plain pane leaves a toughened one whole', async () => {
  const { adapter, hit, use, run, state } = await open({ toughened: 0 });
  // How a crack runs hangs on the last digit of the arithmetic: at the last spot a blow a hundredth of a millimetre beside
  // another splits off anything from a twentieth to half of the pane. So it gets five blows, and the middle one counts.
  for (const [n, [mmX, mmY]] of spots.entries()) {
    const largest: number[] = [];
    for (const aside of n === 2 ? [-0.04, -0.02, 0, 0.02, 0.04] : [0]) {
      use({ toughened: 0 });
      adapter.restart(0);
      hit(mmX + aside, mmY);
      await run(70);
      largest.push((await state()).pieces[0]);
    }
    expect(largest.toSorted((p, q) => p - q)[largest.length >> 1]).toBeLessThan(0.9);
    use({ toughened: 1 });
    adapter.restart(0);
    hit(mmX, mmY);
    await run(70);
    expect((await state()).broken).toBe(0);
  }
});

test('a harder blow leaves large shards of a plain pane and only crumbs of a toughened one', async () => {
  const { adapter, hit, use, run, state } = await open({ toughened: 0, strength: 1.7 });
  hit(0, 0);
  await run(70);
  const plain = await state();
  use({ toughened: 1, strength: 1.7 });
  adapter.restart(0);
  hit(0, 0);
  await run(18);
  const early = await state();
  await run(6);
  const later = await state();
  await run(56);
  const toughened = await state();
  expect(plain.pieces.slice(0, 5).reduce((sum, share) => sum + share, 0)).toBeGreaterThan(0.8);
  // The front runs somewhat faster than one joint opens, since the next may start before, but far below sound.
  const speed = (later.reach - early.reach) / 6;
  expect(speed).toBeGreaterThan(0.5 * glass.crack);
  expect(speed).toBeLessThan(2 * glass.crack);
  expect(toughened.pieces[0]).toBeLessThan(0.01);
  // The same blow on a new pane does the same.
  adapter.restart(0);
  hit(0, 0);
  await run(18);
  expect((await state()).broken).toBe(early.broken);
});
