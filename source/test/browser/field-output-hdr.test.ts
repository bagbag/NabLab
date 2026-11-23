import type { Texture } from 'vgpu/core';
import { afterEach, expect, test } from 'vite-plus/test';

import { createLook, passLook, type PassLook } from '../../looks';
import type { FieldRef, ScalarSelection } from '../../model/field-output';
import {
  createFieldWebGpuView,
  type FieldViewRequest,
  type FieldWebGpuView,
} from '../../runtime/field-webgpu-view';
import { createWebGpuContext, type OutputConfig, type WebGpuContext } from '../../runtime/webgpu-context';
import { createScene } from '../../scenes';
import { paintedScalar, uniformVector, type AnalyticField } from '../fixtures/field-analytic-view';

/** `look` with the Field's and the lines' scales on `palette`. */
const withPalette = (look: PassLook, palette: string): PassLook => ({
  ...look,
  fieldScale: { ...look.fieldScale, palette },
  lineScale: { ...look.lineScale, palette },
});

let context: WebGpuContext | undefined;
const renderers: FieldWebGpuView[] = [],
  textures: Texture[] = [],
  fields: AnalyticField<FieldRef>[] = [];
afterEach(() => {
  renderers.splice(0).forEach((renderer) => renderer.dispose());
  textures.splice(0).forEach((texture) => texture.destroy());
  fields.splice(0).forEach((field) => field.dispose());
  context?.dispose();
  context = undefined;
});

const size = 64;
const sdr = (): OutputConfig => ({
  format: context!.capabilities.canvasFormat,
  colorSpace: 'srgb',
  toneMapping: 'standard',
});
async function frame(
  output: OutputConfig,
  field: AnalyticField<FieldRef>,
  change: (base: FieldViewRequest) => FieldViewRequest = (base) => base,
) {
  const renderer = await createFieldWebGpuView(context!, output);
  renderers.push(renderer);
  const request: FieldViewRequest = {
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
    format: output.format,
    usage: ['copy_dst', 'copy_src', 'render_attachment'],
  });
  textures.push(texture);
  await renderer.render(field.root, change(request), () => texture.gpu);
  return new Uint8Array(await texture.read({ mipLevel: 0, region: 'all' }));
}
function half(bits: number) {
  const sign = bits & 0x8000 ? -1 : 1,
    exponent = (bits >> 10) & 0x1f,
    fraction = bits & 0x3ff;
  return exponent === 0
    ? sign * 2 ** -14 * (fraction / 1024)
    : sign * 2 ** (exponent - 15) * (1 + fraction / 1024);
}
const decode = (encoded: number) =>
  encoded <= 0.04045 ? encoded / 12.92 : ((encoded + 0.055) / 1.055) ** 2.4;
const encode = (linear: number) =>
  linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055;
const toP3 = [
  [0.8224621, 0.177538, 0],
  [0.0331941, 0.9668058, 0],
  [0.0170827, 0.0723974, 0.9105199],
];
/** The rgb of a float16 frame, as bytes would hold it. */
function floats(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    out: number[] = [];
  for (let at = 0; at < bytes.length; at += 8) {
    for (let channel = 0; channel < 3; channel++) {
      out.push(half(view.getUint16(at + channel * 2, true)) * 255);
    }
  }
  return out;
}
function rgb(bytes: Uint8Array) {
  return Array.from(bytes).filter((_, i) => i % 4 !== 3);
}

test('a float16 canvas takes the same encoded values the 8-bit canvas does, and Display P3 converts them', async () => {
  context = await createWebGpuContext();
  if (!context.capabilities.float16Canvas) {
    // Firefox rejects a float16 canvas (bug 1834395): the app keeps the 8-bit canvas and says HDR is unavailable.
    expect(/Firefox\//.test(navigator.userAgent)).toBe(true);
    return;
  }
  const field = await paintedScalar(context, [-0.9, 0.2, 0.7, -0.4]);
  fields.push(field);
  const eight = rgb(await frame(sdr(), field)),
    srgb = floats(await frame({ format: 'rgba16float', colorSpace: 'srgb', toneMapping: 'standard' }, field)),
    p3 = floats(
      await frame({ format: 'rgba16float', colorSpace: 'display-p3', toneMapping: 'extended' }, field),
    );
  expect(eight.length).toBe(srgb.length);
  let moved = 0;
  for (let i = 0; i < eight.length; i += 3) {
    const linear = [0, 1, 2].map((c) => decode(eight[i + c] / 255));
    for (let c = 0; c < 3; c++) {
      // An 8-bit value is a half step off the exact one.
      expect(Math.abs(srgb[i + c] - eight[i + c])).toBeLessThanOrEqual(0.8);
      const expected = 255 * encode(toP3[c][0] * linear[0] + toP3[c][1] * linear[1] + toP3[c][2] * linear[2]);
      expect(Math.abs(p3[i + c] - expected)).toBeLessThanOrEqual(1.5);
      moved += Math.abs(p3[i + c] - srgb[i + c]) > 2 ? 1 : 0;
    }
  }
  // The conversion does something: saturated palette entries differ by more than rounding.
  expect(moved).toBeGreaterThan(0);
});

const hdr = (colorSpace: OutputConfig['colorSpace'] = 'srgb'): OutputConfig => ({
  format: 'rgba16float',
  colorSpace,
  toneMapping: 'extended',
});

test('in HDR, bloom adds and brightness runs over white, and headroom caps how far', async () => {
  context = await createWebGpuContext();
  if (!context.capabilities.float16Canvas) {
    return;
  }
  const field = await paintedScalar(context, [0.9, 0.9, 0.9, 0.9]);
  fields.push(field);
  const bright = (headroom: number) => (base: FieldViewRequest) => ({
    ...base,
    headroom,
    look: { ...withPalette(base.look, 'inferno'), brightness: 3, bloom: true, bloomField: 2 },
  });
  const peak = async (headroom: number) =>
    Math.max(...floats(await frame(hdr(), field, bright(headroom)))) / 255;
  // Inferno's top is near white, so 3x brightness is far over it. Encoded 1 is white; encoded 2x is 1.37.
  expect(await peak(1)).toBeLessThanOrEqual(1.002);
  const two = await peak(2);
  expect(two).toBeGreaterThan(1.2);
  expect(two).toBeLessThanOrEqual(encode(2) + 0.004);
  expect(await peak(4)).toBeGreaterThan(two);
});

test('overlays are converted to Display P3 on a P3 canvas, so a red arrow is not oversaturated', async () => {
  context = await createWebGpuContext();
  if (!context.capabilities.float16Canvas) {
    return;
  }
  const vector = await uniformVector(context, { x: 0.5, y: 0.5, size: 1, rotation: 0 }, 0.8);
  fields.push(vector);
  const arrows = (base: FieldViewRequest): FieldViewRequest => ({
    ...base,
    scalarPolicy: undefined,
    look: { ...base.look, shading: 'shadingNone' },
    flow: {
      appearance: {
        arrows: true,
        arrowDensity: 3,
        arrowColor: '#ff0000',
      },
    },
  });
  const srgb = floats(await frame(hdr(), vector, arrows)),
    p3 = floats(await frame(hdr('display-p3'), vector, arrows));
  // A pixel the arrow covers fully shows exactly its color.
  let at = -1;
  for (let i = 0; i < srgb.length; i += 3) {
    if (srgb[i] > 254 && srgb[i + 1] < 1 && srgb[i + 2] < 1) {
      at = i;
      break;
    }
  }
  expect(at).toBeGreaterThanOrEqual(0);
  [0, 1, 2].forEach((c) => expect(Math.abs(p3[at + c] - 255 * encode(toP3[c][0]))).toBeLessThanOrEqual(1));
});
