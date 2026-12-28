import { afterEach, expect, test } from 'vite-plus/test';

import { gridCellAxes } from '../../model/grid-field';
import { stirlingSceneParts, stirlingView } from '../../model/stirling-scene';
import { createViewTransform, viewWorldToCss } from '../../model/view-transform';
import { createFieldStirling } from '../../runtime/field-stirling';
import { readWords } from '../../runtime/read-words';
import { createStirlingAdapter } from '../../runtime/stirling-grid';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

const world = { x: 0.5, y: 0.5, size: 1, rotation: 0 },
  [width, height] = [640, 360];
let context: WebGpuContext | undefined;
afterEach(() => context?.dispose());

/** A 16-bit number of the picture; none is below 0. */
const half = (bits: number) =>
  bits >= 0x7c00 ? NaN : bits < 0x400 ? bits / 2 ** 24 : 2 ** ((bits >> 10) - 25) * (0x400 + (bits & 0x3ff));

/** The mean light round a place, in millimetres from the inside of the hot end, after some seconds in air, flame or ice. */
async function shown(shared: WebGpuContext, under: number) {
  const { grid } = stirlingSceneParts('stirling-engine'),
    { gpu } = shared.device,
    node = { ...grid, grid: { ...grid.grid, params: { ...grid.grid.params, under } } },
    adapter = createStirlingAdapter(shared, node),
    [nx, ny] = adapter.nodes,
    outputs = shared.device.createBuffer({
      size: 4 * nx * ny,
      usage: ['storage', 'copy_src', 'copy_dst'],
    }).gpu;
  for (let k = 0; k < 8; k++) {
    adapter.advance(1, outputs, 0);
  }
  const art = await createFieldStirling(shared),
    view = createViewTransform(
      { x: 0.5, y: 0.5, zoom: 1 },
      { width, height, cssWidth: width, cssHeight: height },
    ),
    // GPUTextureUsage and GPUBufferUsage values as numbers: the globals are not in this build's types.
    picture = gpu.createTexture({ size: [width, height], format: 'rgba16float', usage: 0x10 | 0x01 }),
    kept = gpu.createBuffer({ size: 8 * width * height, usage: 0x08 | 0x04 | 0x80 }),
    encoder = gpu.createCommandEncoder();
  art.prepare(encoder, { ...adapter.stirling!, ...gridCellAxes(node, world), nodes: adapter.nodes }, view);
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
  );
  return (x: number, y: number) => {
    const css = viewWorldToCss(view, {
        x: 0.5 + (x - stirlingView.x) / stirlingView.unit,
        y: 0.5 + (y - stirlingView.y) / stirlingView.unit,
      }),
      sum = [0, 0, 0];
    for (let j = -3; j <= 3; j++) {
      for (let i = -3; i <= 3; i++) {
        const first = 4 * ((Math.round(css.y) + j) * width + Math.round(css.x) + i);
        sum.forEach((_, k) => (sum[k] += half(words[first + k]) / 49));
      }
    }
    return sum;
  };
}

test('the air in the left end is red over the flame and blue in ice', async () => {
  context = await createWebGpuContext();
  const { gpu } = context.device;
  gpu.pushErrorScope('validation');
  const [flame, ice] = [await shown(context, 1), await shown(context, 2)],
    // In the hot space, which the resting displacer leaves 30 mm wide.
    [red, , little] = flame(14, -12),
    [less, , blue] = ice(14, -12);
  expect(red).toBeGreaterThan(3 * little);
  expect(blue).toBeGreaterThan(3 * less);
  // The flame itself, under the end.
  expect(flame(24, 52)[0]).toBeGreaterThan(3 * ice(24, -80)[0]);
  expect(await gpu.popErrorScope()).toBeNull();
});
