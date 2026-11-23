import type { Texture } from 'vgpu/core';
import { afterEach, expect, test } from 'vite-plus/test';

import { createLook, passLook, type PassScale } from '../../looks';
import { paletteIndexer } from '../../palettes';
import { createFieldWebGpuView, type FieldWebGpuView } from '../../runtime/field-webgpu-view';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';
import { createScene } from '../../scenes';
import { paintedScalar, expectPaletteBlend, type AnalyticField } from '../fixtures/field-analytic-view';

let context: WebGpuContext | undefined,
  renderer: FieldWebGpuView | undefined,
  field: AnalyticField | undefined;
const textures: Texture[] = [];
afterEach(() => {
  renderer?.dispose();
  renderer = undefined;
  field?.dispose();
  field = undefined;
  for (const texture of textures.splice(0)) {
    texture.destroy();
  }
  context?.dispose();
  context = undefined;
});

// Each case: the scale, a uniform field value and where the value sits on the palette (0 to 255) by the scale's rule.
const range = { min: 0.01, max: 10 };
const cases: readonly (readonly [string, Partial<PassScale>, number, number])[] = [
  ['linear', {}, 1, (255 * (1 - 0.01)) / (10 - 0.01)],
  // Log between positive ends: 0.1 is a third of the three decades.
  ['log', { mapping: 'log' }, 0.1, 255 / 3],
  ['log', { mapping: 'log' }, 1, (2 * 255) / 3],
  ['gamma', { mapping: 'gamma', gamma: 0.5 }, 2.5, 255 * Math.sqrt((2.5 - 0.01) / (10 - 0.01))],
  ['reversed', { reversed: true }, 1, 255 * (1 - (1 - 0.01) / (10 - 0.01))],
  ['reversed log', { mapping: 'log', reversed: true }, 0.1, 255 * (2 / 3)],
];

test('log, gamma and reverse colour the picture where the legend puts them', async () => {
  context = await createWebGpuContext();
  renderer = await createFieldWebGpuView(context);
  const target = context.device.createTexture({
    kind: '2d',
    size: [33, 33],
    format: context.capabilities.canvasFormat,
    usage: ['copy_dst', 'copy_src', 'render_attachment'],
  });
  textures.push(target);
  for (const [name, scale, value, position] of cases) {
    field?.dispose();
    field = await paintedScalar(context, [value, value, value, value]);
    const look = passLook(createLook('color-field', createScene('droplets', 1)), field.ref).look,
      fieldScale: PassScale = {
        ...look.fieldScale,
        palette: 'viridis',
        boost: 0,
        colorRange: 'fixed',
        fixedBounds: range,
        ...scale,
      };
    await renderer.render(
      field.root,
      {
        output: field.ref,
        analyticDisplay: field.analyticDisplay,
        look: { ...look, fieldScale, lineScale: fieldScale, levels: false },
        scalarPolicy: { output: field.ref, threshold: 0, bounds: range, ambiguity: 'high' },
        colorBounds: range,
        camera: { x: 0.5, y: 0.5, zoom: 1 },
        raster: { cssWidth: 33, cssHeight: 33, width: 33, height: 33 },
      },
      () => target.gpu,
    );
    const pixel = Array.from(
      (await target.read({ mipLevel: 0, region: { origin: [16, 16, 0], size: [1, 1, 1] } })).slice(0, 4),
    );
    // The shader's colour, then the legend's palette entry for the same value.
    expectPaletteBlend(pixel, 'viridis', position);
    const legend = paletteIndexer(range.min, range.max, 'viridis', 0, fieldScale)(value);
    expect(Math.abs(legend - position), name).toBeLessThanOrEqual(0.5);
  }
});
