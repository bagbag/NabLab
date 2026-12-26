// The currents that glow in the magnetic brake's strips, on the real GPU: they hold a falling magnet as hard as the race
// (runtime/magnet-table.ts) says, however long the frames take, so the picture shows what slows it.
import { afterEach, expect, test } from 'vite-plus/test';

import { identityCompositionFrame } from '../../composition';
import type { GridFieldObject } from '../../model/field-document';
import { magnetTable } from '../../model/magnet-scenes';
import { createGridAdapter, type GridAdapter } from '../../runtime/grid-webgpu';
import { barMagnetField } from '../../runtime/magnet-forces';
import { dropMagnets, magnetPieces, packMagnetTable, type MagnetFall } from '../../runtime/magnet-table';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext | undefined, grid: GridAdapter | undefined;
afterEach(() => {
  grid?.dispose();
  grid = undefined;
  context?.dispose();
});

const { objects, grid: node } = magnetTable('magnet-brake'),
  /** What holds a magnet of Strength 1 up. */
  weight = 3.18e-3;

/** Lets one magnet fall alone, as magnets pull on each other, to half way down; the push of its currents by weight. */
async function carried(
  id: string,
  lengths: readonly number[],
  conductivity = 9,
  strength = 1,
): Promise<number> {
  const own: GridFieldObject = {
      ...node,
      grid: { ...node.grid, params: { ...node.grid.params, conductivity } },
    },
    frames = new Map(
      objects.flatMap((object) =>
        [object, ...(object.kind === 'group' ? object.children : [])].map(
          (item) => [item.id, item.frame] as const,
        ),
      ),
    ),
    root = { ...objects[1], id: 'root', children: objects } as Parameters<typeof magnetPieces>[0]['root'];
  let halted = false;
  grid = await createGridAdapter(context!, own, 0, () => (halted = true));
  const [nx, ny] = grid.nodes.map((count) => count - 2 * grid!.band),
    n = nx * ny,
    target = context!.device.createBuffer({ size: 7 * n * 4, usage: ['storage', 'copy_src'] }),
    pieces = magnetPieces({ root } as Parameters<typeof magnetPieces>[0], own, frames)
      .filter((piece) => piece.kind !== 'magnet' || piece.id === id)
      .map((piece) => (piece.kind === 'magnet' ? { ...piece, strength } : piece)),
    magnet = pieces.find((piece) => piece.id === id)!,
    falls = new Map<string, MagnetFall>();
  for (let k = 0; magnet.y < 0.25; k++) {
    const seconds = lengths[k % lengths.length];
    dropMagnets(pieces, falls, [], seconds);
    grid.advance(seconds, target.gpu, 0, {
      roles: [],
      params: new Uint32Array(4),
      inputs: undefined,
      world: identityCompositionFrame,
      magnets: packMagnetTable(pieces),
    });
  }
  const staging = context!.device.createBuffer({ size: target.gpu.size, usage: ['copy_dst', 'copy_src'] }),
    encoder = context!.device.gpu.createCommandEncoder();
  encoder.copyBufferToBuffer(target.gpu, 0, staging.gpu, 0, target.gpu.size);
  context!.device.gpu.queue.submit([encoder.finish()]);
  const words = new Float32Array(await staging.read(target.gpu.size)),
    cell = 2 / ny;
  staging.destroy();
  target.destroy();
  grid.dispose();
  grid = undefined;
  expect(halted).toBe(false);
  let push = 0;
  for (let k = 0; k < n; k++) {
    const current = words[6 * n + k];
    if (current) {
      const x = cell * ((k % nx) - (nx - 1) / 2),
        y = cell * (Math.floor(k / nx) - (ny - 1) / 2);
      push += current * cell * cell * barMagnetField(magnet, x, y)[0];
    }
  }
  return push / weight;
}

test('the currents beside a steadily falling magnet carry its weight at every frame rate', async () => {
  context = await createWebGpuContext();
  const shares: Record<string, number> = {};
  for (const [name, lengths] of [
    ['30', [1 / 30]],
    ['60', [1 / 60]],
    ['120', [1 / 120]],
    ['240', [1 / 240]],
    ['uneven', [1 / 240, 1 / 30, 1 / 60, 1 / 25, 1 / 200]],
  ] as const) {
    shares[`copper ${name}`] = await carried('magnet-c', lengths);
    shares[`aluminium ${name}`] = await carried('magnet-b', lengths);
  }
  shares['best copper, strong magnet'] = await carried('magnet-c', [1 / 60], 18, 1.5);
  for (const [name, share] of Object.entries(shares)) {
    expect(Math.abs(share - 1), name).toBeLessThan(0.05);
  }
});
