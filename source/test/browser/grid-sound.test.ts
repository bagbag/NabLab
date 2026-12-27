// Thunder on the real GPU: what a cliff sends back is what would arrive behind it, at the place mirrored in its face, and
// the first front comes when the nearest channel's sound is due.
import { afterEach, expect, test } from 'vite-plus/test';

import type { GridDefinition } from '../../model/grid-field';
import type { StrikePiece } from '../../model/strike';
import { carve, thunderMetres, thunderScene, thunderSoundSpeed } from '../../model/thunder-scene';
import { createGridAdapter, type GridAdapter } from '../../runtime/grid-webgpu';
import { strikeItems } from '../../runtime/storm-grid';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext | undefined, grid: GridAdapter | undefined;
afterEach(() => {
  grid?.dispose();
  context?.dispose();
});

/** A straight channel 600 m left of the picture's middle; a grown bolt would reach past the cliff. */
const channel = -600,
  pole: StrikePiece[] = Array.from({ length: 100 }, (_, k) => ({
    from: [channel, 1400 - 14 * k],
    to: [channel, 1386 - 14 * k],
    energy: 1,
    born: 0,
    way: 0,
    after: 0,
    inside: false,
  }));

const most = (values: Iterable<number>) => Math.max(...Array.from(values, Math.abs));

test('a cliff echoes as a mirror would, on time, and the open sky keeps still', async () => {
  context = await createWebGpuContext();
  const scene = thunderScene().grid,
    size = 500,
    metres = thunderMetres / size,
    params: GridDefinition['params'] = {
      ...scene.grid.params,
      dropWidth: 2 * scene.grid.params.dropWidth,
    },
    node = { ...scene, grid: { ...scene.grid, size, params, inputs: {} } };
  const device = context.device,
    frame = 1 / 60,
    frames = 60 * 16;
  /** The pressure in two cells after every frame, over land that is `face` cells wide before a cliff, if any. */
  const record = async (face: number | undefined, cells: readonly (readonly [number, number])[]) => {
    grid?.dispose();
    // What lies under the storm, whose bolts grow by chance.
    grid = Object.getPrototypeOf(await createGridAdapter(context!, node, 0)) as GridAdapter;
    const [nx, ny] = grid.nodes,
      band = grid.band,
      target = device.createBuffer({ size: 13 * (nx - 2 * band) * (ny - 2 * band) * 4, usage: ['storage'] });
    grid.advance(0, target.gpu, 0);
    const land = Float32Array.from({ length: nx * ny }, (_, k) => {
      const i = k % nx,
        j = Math.floor(k / nx),
        x = (i - nx / 2 + 0.5) * metres,
        up = params.ground * thunderMetres - (j - ny / 2 + 0.5) * metres,
        depth = Math.max(-up, face === undefined ? -1e4 : (i - face + 0.5) * metres);
      return (depth + carve(x, up)) / thunderMetres;
    });
    device.gpu.queue.writeBuffer(grid.inspect().medium, 0, land);
    grid.poke([{ x: 0, y: 0, amplitude: 1, items: strikeItems(pole, 0, 'flashes') }], {
      x: 0,
      y: 0,
      size: 1,
      rotation: 0,
    });
    const kept = device.createBuffer({ size: 4 * cells.length * frames, usage: ['copy_dst', 'copy_src'] });
    for (let k = 0; k < frames; k++) {
      grid.advance(frame, target.gpu, 0);
      const encoder = device.gpu.createCommandEncoder();
      cells.forEach(([i, j], at) =>
        encoder.copyBufferToBuffer(
          grid!.inspect().current,
          4 * (j * nx + i),
          kept.gpu,
          4 * (at * frames + k),
          4,
        ),
      );
      device.gpu.queue.submit([encoder.finish()]);
    }
    const words = new Float32Array(await kept.read(kept.gpu.size));
    kept.destroy();
    target.destroy();
    return cells.map((__, at) => words.subarray(at * frames, (at + 1) * frames));
  };
  const probe = await createGridAdapter(context, node, 0),
    [nx, ny] = probe.nodes;
  probe.dispose();
  const column = (x: number) => Math.round(x / metres + nx / 2 - 0.5),
    ground = Math.floor((params.ground * thunderMetres) / metres + ny / 2 - 0.5),
    ear = column(400),
    face = column(1000),
    mirrored = 2 * face - 1 - ear;
  const [open, behind] = await record(undefined, [
      [ear, ground],
      [mirrored, ground],
    ]),
    [echoed] = await record(face, [[ear, ground]]);
  const peak = most(behind);
  expect(peak).toBeGreaterThan(0.05);
  expect(most(echoed.map((value, k) => value - open[k] - behind[k])) / peak).toBeLessThan(0.02);

  // The strongest swing comes within the pulse's own length of its time.
  const due = ((ear - nx / 2 + 0.5) * metres - channel) / thunderSoundSpeed / frame,
    first = open.findIndex((value) => Math.abs(value) > 0.5 * most(open));
  expect(Math.abs(first - due) * frame).toBeLessThan(0.06);

  // Seven seconds after the last front has left, a plane's own wake is all that stays.
  expect(most(open.subarray(-30)) / most(open)).toBeLessThan(0.01);
});

test('the air takes no slices before a strike and rests again long after it', async () => {
  context = await createWebGpuContext();
  const scene = thunderScene().grid,
    node = { ...scene, grid: { ...scene.grid, size: 200, inputs: {} } };
  grid = Object.getPrototypeOf(await createGridAdapter(context, node, 0)) as GridAdapter;
  const [nx, ny] = grid.nodes,
    target = context.device.createBuffer({ size: 13 * nx * ny * 4, usage: ['storage'] }),
    start = grid.time,
    run = (seconds: number) => {
      for (let k = 0; k < 10 * seconds; k++) {
        grid!.advance(0.1, target.gpu, 0);
      }
    };
  run(2);
  expect(grid.time).toBe(start);
  expect(grid.published).toBe(1);
  grid.poke([{ x: 0, y: 0, amplitude: 1, items: strikeItems(pole, 0, 'flashes') }], {
    x: 0,
    y: 0,
    size: 1,
    rotation: 0,
  });
  run(39);
  expect(grid.time - start).toBeGreaterThan(38);
  run(3);
  const rested = grid.time,
    kept = context.device.createBuffer({ size: 4 * nx * ny, usage: ['copy_dst', 'copy_src'] }),
    encoder = context.device.gpu.createCommandEncoder();
  run(2);
  expect(grid.time).toBe(rested);
  encoder.copyBufferToBuffer(grid.inspect().current, 0, kept.gpu, 0, 4 * nx * ny);
  context.device.gpu.queue.submit([encoder.finish()]);
  expect(new Float32Array(await kept.read(kept.gpu.size)).some(Boolean)).toBe(false);
  kept.destroy();
  target.destroy();
});
