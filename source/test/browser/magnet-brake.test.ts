// The magnetic brake on the real GPU, against the exact drag of a magnet between two endless plates that do not feel each
// other's currents: 0.270 beside copper of conductivity 9 and 0.429 beside aluminium, in table units a second.
import { afterEach, expect, test } from 'vite-plus/test';

import { identityCompositionFrame } from '../../composition';
import type { GridFieldObject } from '../../model/field-document';
import { brakeTrack, magnetTable } from '../../model/magnet-scenes';
import { createGridAdapter, type GridAdapter } from '../../runtime/grid-webgpu';
import {
  dropMagnets,
  magnetPieces,
  packMagnetTable,
  type MagnetFall,
  type MagnetPiece,
} from '../../runtime/magnet-table';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext | undefined, grid: GridAdapter | undefined;
afterEach(() => {
  grid?.dispose();
  context?.dispose();
});

const { objects, grid: node } = magnetTable('magnet-brake'),
  ids = ['magnet-a', 'magnet-b', 'magnet-c'];

/** The scene's own fall at 60 frames a second: each magnet's speed half way down, whether it swings, and its watch. */
async function fall(conductivity: number, strength: number, seconds: number, only = ids) {
  const own: GridFieldObject = {
      ...node,
      grid: { ...node.grid, params: { ...node.grid.params, conductivity } },
    },
    frames = new Map(
      objects.flatMap((object) =>
        [object, ...(object.kind === 'group' ? object.children : [])].map(
          ({ id, frame }) => [id, frame] as const,
        ),
      ),
    ),
    root = { ...objects[1], id: 'root', children: objects } as Parameters<typeof magnetPieces>[0]['root'];
  let halted = false;
  grid = await createGridAdapter(context!, own, 0, () => (halted = true));
  const n = grid.nodes.reduce((product, count) => product * (count - 2 * grid!.band), 1),
    target = context!.device.createBuffer({ size: 7 * n * 4, usage: ['storage', 'copy_src'] }),
    pieces: MagnetPiece[] = magnetPieces({ root } as Parameters<typeof magnetPieces>[0], own, frames)
      .filter(({ id, kind }) => kind !== 'magnet' || only.includes(id))
      .map((piece) => (piece.kind === 'magnet' ? { ...piece, strength } : piece)),
    falls = new Map<string, MagnetFall>(),
    speeds = ids.map(() => [] as number[]);
  const step = async () => {
    const before = pieces.map(({ y }) => y);
    dropMagnets(pieces, falls, [], grid!.pushes, 1 / 60);
    grid!.advance(1 / 60, target.gpu, 0, {
      roles: [],
      params: new Uint32Array(4),
      inputs: undefined,
      world: identityCompositionFrame,
      magnets: packMagnetTable(pieces),
    });
    await context!.device.gpu.queue.onSubmittedWorkDone();
    return before;
  };
  const down = () => falls.size > 0 && [...falls.values()].every(({ landed }) => landed);
  for (let k = 0; k < seconds * 60 && !down(); k++) {
    const before = await step();
    ids.forEach((id, i) => {
      const at = pieces.findIndex((piece) => piece.id === id);
      if (at < 0) {
        return;
      }
      const { y } = pieces[at];
      if (y > 0.15 && y < 0.42) {
        speeds[i].push((y - before[at]) * 60);
      }
    });
  }
  target.destroy();
  expect(halted).toBe(false);
  return {
    speed: speeds.map((list) => list.reduce((sum, v) => sum + v, 0) / list.length),
    spread: speeds.map((list) => Math.max(...list) - Math.min(...list)),
    watch: ids.map((id) => falls.get(id)),
  };
}

test('a magnet falls freely beside plastic and at the known steady speed beside metal', async () => {
  context = await createWebGpuContext();
  const alone = async (id: string, seconds: number) => {
    const { speed, spread, watch } = await fall(9, 1, seconds, [id]);
    grid!.dispose();
    grid = undefined;
    const k = ids.indexOf(id);
    return { speed: speed[k], spread: spread[k], watch: watch[k]! };
  };
  const height = brakeTrack.floor - 0.13 - brakeTrack.start;
  const plastic = await alone('magnet-a', 1.5);
  expect(plastic.watch.landed).toBe(true);
  expect(plastic.watch.seconds).toBeCloseTo(Math.sqrt(height / 2), 1);
  for (const [id, known] of [
    ['magnet-b', 0.429],
    ['magnet-c', 0.27],
  ] as const) {
    const { speed, spread, watch } = await alone(id, 6);
    expect(watch.landed).toBe(true);
    expect(Math.abs(speed / known - 1)).toBeLessThan(0.05);
    expect(spread).toBeLessThan(0.02);
  }
});

test('stays steady at the ends of its sliders, all three magnets falling', async () => {
  context = await createWebGpuContext();
  for (const [conductivity, strength, seconds] of [
    [18, 1.5, 15],
    [18, 0.5, 3],
    [2.25, 1.5, 3],
    [2.25, 0.5, 3],
  ]) {
    const { speed, spread } = await fall(conductivity, strength, seconds);
    grid!.dispose();
    grid = undefined;
    expect(speed[2]).toBeLessThan(speed[1]);
    expect(speed[1]).toBeLessThan(speed[0]);
    // Weak magnets beside poor metal reach the floor before their steady speed.
    if (conductivity * strength ** 2 > 1) {
      expect(spread[2]).toBeLessThan(0.15 * speed[2]);
    }
  }
});
