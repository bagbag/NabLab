import { afterEach, expect, test } from 'vite-plus/test';

import { gridCellAxes } from '../../model/grid-field';
import { tokamakSceneParts, tokamakView } from '../../model/tokamak-scene';
import { createViewTransform, viewWorldToCss } from '../../model/view-transform';
import { createFieldTokamak } from '../../runtime/field-tokamak';
import { readWords } from '../../runtime/read-words';
import { createTokamakAdapter } from '../../runtime/tokamak-grid';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

const world = { x: 0.5, y: 0.5, size: 1, rotation: 0 },
  [width, height] = [640, 360];
let context: WebGpuContext | undefined;
afterEach(() => context?.dispose());

test('started, the worker heats the ring, and its light shows in the divertor and leaves when it is cleared', async () => {
  context = await createWebGpuContext();
  const shared = context,
    { gpu } = shared.device,
    { grid } = tokamakSceneParts('fusion-reactor'),
    adapter = createTokamakAdapter(shared, grid),
    [nx, ny] = adapter.nodes,
    outputs = shared.device.createBuffer({
      size: 4 * nx * ny,
      usage: ['storage', 'copy_src', 'copy_dst'],
    }).gpu,
    view = createViewTransform(
      { x: 0.5, y: 0.5, zoom: 1 },
      { width, height, cssWidth: width, cssHeight: height },
    ),
    // GPUTextureUsage and GPUBufferUsage values as numbers: the globals are not in this build's types.
    picture = gpu.createTexture({ size: [width, height], format: 'rgba16float', usage: 0x10 | 0x01 }),
    kept = gpu.createBuffer({ size: 8 * width * height, usage: 0x08 | 0x04 | 0x80 });
  gpu.pushErrorScope('validation');
  const art = await createFieldTokamak(shared),
    /** The red of the middle of the divertor, as bits of a 16-bit number: more is brighter. */
    divertor = async () => {
      const encoder = gpu.createCommandEncoder();
      art.prepare(
        encoder,
        { ...adapter.tokamak!, ...gridCellAxes(grid, world), nodes: adapter.nodes, shown: 'field' },
        view,
      );
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: picture.createView(), loadOp: 'clear', storeOp: 'store' }],
      });
      art.draw(pass);
      pass.end();
      encoder.copyTextureToBuffer({ texture: picture }, { buffer: kept, bytesPerRow: 8 * width }, [
        width,
        height,
      ]);
      gpu.queue.submit([encoder.finish()]);
      const words = new Uint16Array(
          (await readWords(shared, kept, [{ word: 0, count: 2 * width * height }])).buffer,
        ),
        css = viewWorldToCss(view, {
          x: 0.5 + (5.2 - tokamakView.x) / tokamakView.unit,
          y: 0.5 - (-3.7 - tokamakView.y) / tokamakView.unit,
        });
      return words[4 * (Math.round(css.y) * width + Math.round(css.x))];
    };
  adapter.advance(1 / 60, outputs, 0);
  const dark = await divertor();
  expect(adapter.tokamak!.moment.phase).toBe('cold');
  adapter.trigger!('ignite');
  await expect
    .poll(
      () => {
        adapter.advance(0.5, outputs, 0);
        return adapter.tokamak!.moment.hottest;
      },
      { timeout: 10000 },
    )
    .toBeGreaterThan(60);
  // 0.4 as a 16-bit number.
  expect(await divertor()).toBeGreaterThan(0x3666);
  adapter.restart(0);
  adapter.advance(1 / 60, outputs, 0);
  expect(Math.abs((await divertor()) - dark)).toBeLessThan(0x100);
  expect(await gpu.popErrorScope()).toBeNull();
  art.dispose();
  adapter.dispose();
});
