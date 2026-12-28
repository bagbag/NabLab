import { afterEach, expect, test } from 'vite-plus/test';

import type { GridFieldObject } from '../../model/field-document';
import { gridCellAxes } from '../../model/grid-field';
import { fieldGrid, machineScale } from '../../model/motor-field';
import { motorSceneParts } from '../../model/motor-scene';
import { createViewTransform, viewWorldToCss } from '../../model/view-transform';
import { createFieldMotor } from '../../runtime/field-motor';
import { createMotorAdapter, loadMotorFields } from '../../runtime/motor-grid';
import { readWords } from '../../runtime/read-words';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

const world = { x: 0.5, y: 0.5, size: 1, rotation: 0 },
  [width, height] = [320, 200];
let context: WebGpuContext | undefined;
afterEach(() => context?.dispose());

/** A 16-bit number of the picture; none is below 0. */
const half = (bits: number) =>
  bits >= 0x7c00 ? NaN : bits < 0x400 ? bits / 2 ** 24 : 2 ** ((bits >> 10) - 25) * (0x400 + (bits & 0x3ff));

/** The picture's light at a place, in the machine's units from its middle, right and down. */
async function shown(shared: WebGpuContext, params: Readonly<Record<string, number>>, turn: number) {
  const { grid } = motorSceneParts('motor-lamps'),
    { gpu } = shared.device,
    node: GridFieldObject = { ...grid, grid: { ...grid.grid, params: { ...grid.grid.params, ...params } } },
    adapter = createMotorAdapter(shared, node, await loadMotorFields()),
    [nx, ny] = adapter.nodes,
    outputs = shared.device.createBuffer({
      size: 4 * nx * ny,
      usage: ['storage', 'copy_src', 'copy_dst'],
    }).gpu,
    hold = (angle: number) =>
      adapter.poke(
        [{ x: 0.5 + 0.1 * Math.cos(angle), y: 0.5 + 0.1 * Math.sin(angle), amplitude: 0, holds: true }],
        world,
      );
  hold(0);
  for (let k = 0; k < 60; k++) {
    hold((turn * k) / 60);
    adapter.advance(1 / 60, outputs, 0);
  }
  const art = await createFieldMotor(shared),
    view = createViewTransform(
      { x: 0.5, y: 0.5, zoom: 0.665 },
      { width, height, cssWidth: width, cssHeight: height },
    ),
    // GPUTextureUsage and GPUBufferUsage values as numbers: the globals are not in this build's types.
    picture = gpu.createTexture({ size: [width, height], format: 'rgba16float', usage: 0x10 | 0x01 }),
    kept = gpu.createBuffer({ size: 8 * width * height, usage: 0x08 | 0x04 | 0x80 }),
    encoder = gpu.createCommandEncoder(),
    { angle, glow } = adapter.motor!;
  art.prepare(
    { ...adapter.motor!, hand: undefined, ...gridCellAxes(node, world), nodes: adapter.nodes },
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
    perWorld = 1 / (node.grid.size * fieldGrid.cell),
    density = (await readWords(shared, outputs, [{ word: 0, count: nx * ny }])) as Float32Array;
  return {
    angle,
    glow,
    most: density.reduce((most, value) => Math.max(most, value), 0),
    at(x: number, y: number) {
      const css = viewWorldToCss(view, { x: 0.5 + x * perWorld, y: 0.5 + y * perWorld }),
        first = 4 * (Math.round(css.y) * width + Math.round(css.x));
      return Array.from(words.slice(first, first + 3), half);
    },
  };
}

test('the machine is drawn with its poles where the hand turned them, and lights the snow before its houses', async () => {
  context = await createWebGpuContext();
  const { gpu } = context.device;
  gpu.pushErrorScope('validation');
  const turned = await shown(context, { lines: 0, lamps: 1 }, 4),
    still = await shown(context, { lines: 0, lamps: 1 }, 0),
    pole = 7 / (machineScale * 1000),
    // Beside the letters.
    [north, south] = [0.75, 0.75 + Math.PI].map((aside) =>
      turned.at(pole * Math.cos(turned.angle + aside), pole * Math.sin(turned.angle + aside)),
    ),
    // The nearest houses on the left and right hang on the first and second coil, the next on the right is one too many.
    snow = (picture: typeof turned, x: number) => picture.at(x, 0.43)[0];
  expect(north[0]).toBeGreaterThan(2 * north[2]);
  expect(south[2]).toBeGreaterThan(2 * south[0]);
  expect(Math.min(...turned.glow)).toBeGreaterThan(0.2);
  expect(snow(turned, -1.05)).toBeGreaterThan(1.5 * snow(still, -1.05));
  expect(snow(turned, 1.07)).toBeGreaterThan(1.5 * snow(still, 1.07));
  expect(snow(turned, 1.57) / snow(still, 1.57)).toBeLessThan(1.2);
  // Tesla: the iron is close to full somewhere, and nowhere beyond what steel takes.
  expect(turned.most).toBeGreaterThan(1.2);
  expect(turned.most).toBeLessThan(2.6);
  // On the battery there is a fan with a hub of brass where the street was.
  const fed = await shown(context, { battery: 1 }, 1),
    hub = fed.at(1.44, 0.12);
  expect(hub[0]).toBeGreaterThan(1.5 * hub[2]);
  expect(await gpu.popErrorScope()).toBeNull();
});
