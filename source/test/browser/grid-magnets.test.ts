// The magnet table on the real GPU: an iron disc beside a bar magnet has the field the circle theorem gives, a magnet
// alone has its formula's, and wood adds nothing.
import { afterEach, expect, test } from 'vite-plus/test';

import { identityCompositionFrame } from '../../composition';
import type { GridFieldObject } from '../../model/field-document';
import { defaultGridDefinition } from '../../model/grid-field';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { createGridAdapter, type GridAdapter } from '../../runtime/grid-webgpu';
import { barMagnetField } from '../../runtime/magnet-forces';
import { packMagnetTable, type MagnetPiece } from '../../runtime/magnet-table';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext | undefined, grid: GridAdapter | undefined;
afterEach(() => {
  grid?.dispose();
  context?.dispose();
});

const radius = 0.2,
  magnet: MagnetPiece = {
    id: 'magnet',
    kind: 'magnet',
    x: 0.75,
    y: 0.1,
    rotation: 0.4,
    halfX: 0.34,
    halfY: 0.085,
    strength: 1,
  },
  disc: MagnetPiece = {
    id: 'disc',
    kind: 'disc',
    x: 0,
    y: 0,
    rotation: 0,
    halfX: radius,
    halfY: radius,
    strength: 1,
  };

test('iron bends a magnet’s field as the circle theorem says, and wood leaves it alone', async () => {
  context = await createWebGpuContext();
  const definition = defaultGridDefinition('magnets');
  const node: GridFieldObject = {
    ...scalarObjectDefaults('table'),
    motion: { mode: 'still' },
    kind: 'grid',
    grid: { ...definition, size: 176, extent: { width: 2.16, height: 1.16 } },
  };
  grid = await createGridAdapter(context, node, 0);
  const [nx, ny] = grid.nodes.map((count) => count - 2 * grid!.band),
    n = nx * ny,
    target = context.device.createBuffer({ size: 6 * n * 4, usage: ['storage', 'copy_src'] });
  const settle = async (permeability: number) => {
    for (let k = 0; k < 40; k++) {
      grid!.advance(1 / 60, target.gpu, 0, {
        roles: [],
        params: new Uint32Array(4),
        inputs: undefined,
        world: identityCompositionFrame,
        magnets: packMagnetTable([magnet, disc], permeability),
      });
    }
    const staging = context!.device.createBuffer({ size: target.gpu.size, usage: ['copy_dst', 'copy_src'] }),
      encoder = context!.device.gpu.createCommandEncoder();
    encoder.copyBufferToBuffer(target.gpu, 0, staging.gpu, 0, target.gpu.size);
    context!.device.gpu.queue.submit([encoder.finish()]);
    const words = new Float32Array(await staging.read(target.gpu.size));
    staging.destroy();
    return words;
  };
  /** The worst error against `exact` over nodes 1.4 to 4 radii from the disc, as a share of the field at the disc. */
  const worst = (words: Float32Array, exact: (x: number, y: number) => readonly [number, number]) => {
    const scale = Math.hypot(...barMagnetField(magnet, 0, 0));
    let most = 0;
    for (let k = 0; k < n; k += 7) {
      const x = (2 / ny) * ((k % nx) - (nx - 1) / 2),
        y = (2 / ny) * (Math.floor(k / nx) - (ny - 1) / 2),
        r = Math.hypot(x, y) / radius;
      if (r > 1.4 && r < 4) {
        const [bx, by] = exact(x, y);
        most = Math.max(most, Math.hypot(words[n + 2 * k] - bx, words[n + 2 * k + 1] - by) / scale);
      }
    }
    return most;
  };
  const alone = (x: number, y: number) => barMagnetField(magnet, x, y),
    permeability = 100;
  const withIron = (x: number, y: number): readonly [number, number] => {
    // The disc adds the magnet's own potential, mirrored in the circle and times (mu - 1) / (mu + 1).
    const [bx, by] = alone(x, y),
      rr = x * x + y * y,
      s = (radius * radius) / rr,
      [mx, my] = alone(s * x, s * y),
      [gx, gy] = [-my, mx],
      along = (2 * (x * gx + y * gy)) / rr,
      c = (s * (permeability - 1)) / (permeability + 1);
    return [bx + c * (gy - along * y), by - c * (gx - along * x)];
  };
  const iron = await settle(permeability);
  expect(worst(iron, withIron)).toBeLessThan(0.04);
  // The iron does change what the magnet alone would give.
  expect(worst(iron, alone)).toBeGreaterThan(0.3);
  const wood = await settle(1);
  expect(worst(wood, alone)).toBeLessThan(1e-3);
  expect(wood.subarray(3 * n).every((value) => value === 0)).toBe(true);
  target.destroy();
});
