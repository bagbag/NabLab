import type { Texture } from 'vgpu/core';
// Focused scalar-gradient renderer GPU acceptance cases.
import { afterEach, expect, test } from 'vite-plus/test';

import type { CompositionFrame } from '../../composition';
import { createLook } from '../../looks';
import {
  createFieldWebGpuView,
  fieldWebGpuViewWgsl,
  type FieldViewRequest,
  type FieldWebGpuView,
} from '../../runtime/field-webgpu-view';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';
import { createScene } from '../../scenes';
import { paintedScalar, readSamples, type AnalyticField } from '../fixtures/field-analytic-view';

let context: WebGpuContext | undefined, renderer: FieldWebGpuView | undefined;
const textures: Texture[] = [],
  fields: AnalyticField[] = [];
afterEach(() => {
  renderer?.dispose();
  renderer = undefined;
  for (const texture of textures.splice(0)) {
    texture.destroy();
  }
  for (const field of fields.splice(0)) {
    field.dispose();
  }
  context?.dispose();
  context = undefined;
});
async function setup() {
  context = await createWebGpuContext();
  const module = context.device.gpu.createShaderModule({ code: fieldWebGpuViewWgsl });
  const compilation = await module.getCompilationInfo();
  const errors = compilation.messages.filter((message) => message.type === 'error');
  if (errors.length > 0) {
    throw Error(errors.map(({ lineNum, linePos, message }) => `${lineNum}:${linePos} ${message}`).join('\n'));
  }
  renderer = await createFieldWebGpuView(context);
  return renderer;
}
function target(width: number, height = width): Texture {
  const texture = context!.device.createTexture({
    kind: '2d',
    size: [width, height],
    format: context!.capabilities.canvasFormat,
    usage: ['copy_dst', 'copy_src', 'render_attachment'],
  });
  textures.push(texture);
  return texture;
}
async function root(values: readonly number[], frame?: CompositionFrame): Promise<AnalyticField> {
  const field = await paintedScalar(context!, values, frame);
  fields.push(field);
  return field;
}
function request(field: AnalyticField, width: number, cssWidth = width): FieldViewRequest {
  return {
    output: field.ref,
    analyticDisplay: field.analyticDisplay,
    look: {
      ...createLook('color-field', createScene('droplets', 1)),
      shading: 'shadingNone',
      gradient: true,
    },
    scalarPolicy: {
      output: field.ref,
      threshold: 0,
      bounds: { min: -1, max: 1 },
      ambiguity: 'center',
    },
    numericBounds: { min: -1, max: 1 },
    colorBounds: { min: -1, max: 1 },
    camera: { x: 0.5, y: 0.5, zoom: 1 },
    raster: { cssWidth, cssHeight: cssWidth, width, height: width },
  };
}
async function brightPixels(
  texture: Texture,
  width: number,
  dpr: number,
  centerCss: number,
  radiusCss: number,
) {
  const bytes = await texture.read({ mipLevel: 0, region: 'all' });
  const center = Math.round(centerCss * dpr),
    radius = Math.ceil(radiusCss * dpr);
  const points: { x: number; y: number }[] = [];
  for (let y = Math.max(0, center - radius); y <= Math.min(width - 1, center + radius); y++) {
    for (let x = Math.max(0, center - radius); x <= Math.min(width - 1, center + radius); x++) {
      const offset = (y * width + x) * 4;
      if (bytes[offset] > 30 && bytes[offset + 1] > 40 && bytes[offset + 2] > 50) {
        points.push({ x, y });
      }
    }
  }
  return points;
}

test('rotated scalar lattice draws resident linear-gradient arrows in the covector world direction', async () => {
  const view = await setup(),
    texture = target(129),
    field = await root([0, 0.5, 0, 0.5], { x: 0.5, y: 0.5, size: 0.5, rotation: Math.PI / 2 }),
    span = field.root,
    before = await readSamples(context!, span, 4);
  await view.render(span, request(field, 129), () => texture.gpu);
  const points = await brightPixels(texture, 129, 1, 48, 12),
    width = Math.max(...points.map((point) => point.x)) - Math.min(...points.map((point) => point.x)),
    height = Math.max(...points.map((point) => point.y)) - Math.min(...points.map((point) => point.y));
  expect(points.length).toBeGreaterThan(0);
  expect(height).toBeGreaterThan(width);
  expect(await readSamples(context!, span, 4)).toEqual(before);
  expect(view.stats.fieldMaterializeCount).toBe(0);
  expect(view.stats.readbackBytes).toBe(0);
  expect(view.stats.nativeCpuSamples).toBe(0);
});

test('legacy weak-gradient cutoff suppresses arrows while a visible gradient remains gently faded', async () => {
  const view = await setup(),
    weakTexture = target(129),
    fadedTexture = target(129),
    visibleTexture = target(129),
    weak = await root([0, 0.01, 0, 0.01]),
    faded = await root([0, 0.35, 0, 0.35]),
    visible = await root([0, 0.5, 0, 0.5]);
  await view.render(weak.root, request(weak, 129), () => weakTexture.gpu);
  await view.render(faded.root, request(faded, 129), () => fadedTexture.gpu);
  await view.render(visible.root, request(visible, 129), () => visibleTexture.gpu);
  const weakPoints = await brightPixels(weakTexture, 129, 1, 48, 12),
    fadedPoints = await brightPixels(fadedTexture, 129, 1, 48, 12),
    visiblePoints = await brightPixels(visibleTexture, 129, 1, 48, 12);
  expect(weakPoints).toHaveLength(0);
  expect(fadedPoints.length).toBeGreaterThan(0);
  expect(visiblePoints.length).toBeGreaterThan(0);
  const fadedPixels = await fadedTexture.read({ mipLevel: 0, region: 'all' }),
    visiblePixels = await visibleTexture.read({ mipLevel: 0, region: 'all' }),
    maxRed = (pixels: Uint8Array, points: readonly { x: number; y: number }[]) =>
      Math.max(...points.map(({ x, y }) => pixels[(y * 129 + x) * 4]));
  expect(maxRed(fadedPixels, fadedPoints)).toBeLessThan(maxRed(visiblePixels, visiblePoints));
  expect(maxRed(fadedPixels, fadedPoints)).toBeGreaterThan(30);
});

test('gradient glyph geometry stays in CSS pixels across DPR', async () => {
  const view = await setup(),
    one = target(129),
    two = target(258),
    field = await root([0, 0.5, 0, 0.5]);
  await view.render(field.root, request(field, 129, 129), () => one.gpu);
  await view.render(field.root, request(field, 258, 129), () => two.gpu);
  const atOne = await brightPixels(one, 129, 1, 48, 12),
    atTwo = await brightPixels(two, 258, 2, 48, 12),
    cssWidth = (points: readonly { x: number }[], dpr: number) =>
      (Math.max(...points.map(({ x }) => x)) - Math.min(...points.map(({ x }) => x))) / dpr;
  expect(atOne.length).toBeGreaterThan(0);
  expect(atTwo.length).toBeGreaterThan(0);
  expect(Math.abs(cssWidth(atOne, 1) - cssWidth(atTwo, 2))).toBeLessThanOrEqual(1.5);
});
