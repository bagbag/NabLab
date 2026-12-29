import type { Texture } from 'vgpu/core';
import { afterEach, expect, test } from 'vite-plus/test';

import { createLook, passLook, type PassLook } from '../../looks';
import type { FieldRef, ScalarSelection } from '../../model/field-output';
import {
  createFieldWebGpuView,
  type FieldViewRequest,
  type FieldWebGpuView,
} from '../../runtime/field-webgpu-view';
import {
  configureOutput,
  createWebGpuContext,
  resolveOutput,
  type OutputConfig,
  type WebGpuContext,
} from '../../runtime/webgpu-context';
import { createScene } from '../../scenes';
import { paintedScalar, uniformVector, type AnalyticField } from '../fixtures/field-analytic-view';

/** `look` with the Field's and the lines' scales on `palette`. */
const withPalette = (look: PassLook, palette: string): PassLook => ({
  ...look,
  fieldScale: { ...look.fieldScale, palette },
  lineScale: { ...look.lineScale, palette },
});

let context: WebGpuContext | undefined,
  renderer: FieldWebGpuView | undefined,
  other: FieldWebGpuView | undefined;
const textures: Texture[] = [],
  fields: AnalyticField<FieldRef>[] = [];
afterEach(() => {
  renderer?.dispose();
  other?.dispose();
  for (const texture of textures.splice(0)) {
    texture.destroy();
  }
  for (const field of fields.splice(0)) {
    field.dispose();
  }
  context?.dispose();
  context = renderer = other = undefined;
});

const size = 129;
async function hash(texture: Texture) {
  const bytes = await texture.read({ mipLevel: 0, region: 'all' }),
    digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
async function draw(
  field: AnalyticField<FieldRef>,
  change: (base: FieldViewRequest) => FieldViewRequest,
  view = renderer!,
  format = context!.capabilities.canvasFormat,
) {
  const base: FieldViewRequest = {
    output: field.ref,
    analyticDisplay: field.analyticDisplay,
    look: withPalette(
      passLook(createLook('color-field', createScene('droplets', 1)), field.ref).look,
      'inferno',
    ),
    scalarPolicy: {
      output: field.ref as FieldRef<ScalarSelection>,
      threshold: 0,
      bounds: { min: -1, max: 1 },
      ambiguity: 'high',
    },
    colorBounds: { min: -1, max: 1 },
    camera: { x: 0.5, y: 0.5, zoom: 1 },
    raster: { cssWidth: size, cssHeight: size, width: size, height: size },
  };
  const texture = context!.device.createTexture({
    kind: '2d',
    size: [size, size],
    format,
    usage: ['copy_dst', 'copy_src', 'render_attachment'],
  });
  textures.push(texture);
  await view.render(field.root, change(base), () => texture.gpu);
  return hash(texture);
}

const cases = (scalar: AnalyticField<FieldRef>, vector: AnalyticField<FieldRef>) =>
  ({
    plain: [scalar, (r: FieldViewRequest) => r],
    dither: [scalar, (r: FieldViewRequest) => ({ ...r, dither: true })],
    bloomBefore: [
      scalar,
      (r: FieldViewRequest) => ({
        ...r,
        look: { ...r.look, bloom: true, brightness: 0.8, brightnessAt: 'before' as const },
      }),
    ],
    bloomDither: [
      scalar,
      (r: FieldViewRequest) => ({
        ...r,
        dither: true,
        look: { ...r.look, bloom: true, levels: true, overlays: { ...r.look.overlays, contour: true } },
      }),
    ],
    overlays: [
      scalar,
      (r: FieldViewRequest) => ({
        ...r,
        look: { ...r.look, overlays: { ...r.look.overlays, grid: true, points: true } },
      }),
    ],
    flowArrows: [
      vector,
      (r: FieldViewRequest) => ({
        ...r,
        scalarPolicy: undefined,
        look: { ...r.look, shading: 'shadingNone' as const },
        flow: {
          appearance: {
            arrows: true,
            arrowDensity: 3,
            arrowColor: '#ff0000',
          },
        },
      }),
    ],
  }) as const;
async function drawAll(
  all: ReturnType<typeof cases>,
  view: FieldWebGpuView,
  format?: GPUTextureFormat,
  headroom?: number,
) {
  const hashes: Record<string, string> = {};
  for (const [name, [field, change]] of Object.entries(all)) {
    hashes[name] = await draw(
      field,
      (r) => ({ ...change(r), ...(headroom ? { headroom } : {}) }),
      view,
      format,
    );
  }
  return hashes;
}

test('SDR configures the 8-bit sRGB canvas with standard tone mapping and no P3 path', async () => {
  context = await createWebGpuContext();
  const sdr = resolveOutput(false, context.capabilities.canvasFormat, true, {
    wideGamut: true,
    highDynamicRange: true,
  });
  expect(sdr).toEqual({
    requested: 'sdr',
    format: context.capabilities.canvasFormat,
    colorSpace: 'srgb',
    toneMapping: 'standard',
  });
  // The canvas is configured with only the keys it always was, so nothing of HDR or P3 reaches it.
  let configuration: GPUCanvasConfiguration | undefined;
  configureOutput(
    { configure: (value: GPUCanvasConfiguration) => (configuration = value) } as never,
    context.device.gpu,
    sdr,
  );
  expect(configuration).toEqual({
    device: context.device.gpu,
    format: context.capabilities.canvasFormat,
    alphaMode: 'opaque',
    usage: 0x10,
  });
});

test('SDR pixels are identical whether or not HDR was ever toggled', async () => {
  context = await createWebGpuContext();
  renderer = await createFieldWebGpuView(context);
  const scalar = await paintedScalar(context, [-0.9, 0.2, 0.7, -0.4]),
    vector = await uniformVector(context, { x: 0.5, y: 0.5, size: 1, rotation: 0.3 }, 0.8);
  fields.push(scalar, vector);
  const all = cases(scalar, vector),
    before = await drawAll(all, renderer);
  if (context.capabilities.float16Canvas) {
    // HDR on: a float16 view with Display P3 and headroom draws every case, then goes away.
    const hdr: OutputConfig = { format: 'rgba16float', colorSpace: 'display-p3', toneMapping: 'extended' };
    other = await createFieldWebGpuView(context, hdr);
    const drawn = await drawAll(all, other, 'rgba16float', 3);
    expect(Object.keys(drawn)).toEqual(Object.keys(before));
    other.dispose();
    other = undefined;
  }
  // HDR off again: the same view, and a fresh one, draw exactly what they did.
  expect(await drawAll(all, renderer)).toEqual(before);
  other = await createFieldWebGpuView(context);
  expect(await drawAll(all, other)).toEqual(before);
});
