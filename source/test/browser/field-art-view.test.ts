import type { Buffer, Texture } from 'vgpu/core';
import { afterEach, expect, test } from 'vite-plus/test';

import { sourceFormulas } from '../../field';
import { createLook } from '../../looks';
import {
  validateFieldDocument,
  type FieldDocument,
  type FieldGroupDefinition,
  type FieldObjectDefinition,
  type ScalarFieldObject,
} from '../../model/field-document';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { createViewTransform, viewCssToWorld } from '../../model/view-transform';
import { fieldPalette } from '../../palettes';
import {
  createOrderedFieldProgram,
  prepareFieldProgram,
  prepareFieldScalarDiagnostics,
} from '../../runtime/field-plan';
import { createFieldWebGpu, type FieldWebGpu } from '../../runtime/field-webgpu';
import {
  createFieldWebGpuView,
  type FieldViewRequest,
  type FieldWebGpuView,
} from '../../runtime/field-webgpu-view';
import { prepareFieldDisplayWgsl, prepareFieldWgsl } from '../../runtime/field-wgsl';
import { createSpatialState } from '../../runtime/spatial-state';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext | undefined,
  renderer: FieldWebGpuView | undefined,
  evaluator: FieldWebGpu | undefined;
const owned: (Buffer | Texture)[] = [];
afterEach(() => {
  renderer?.dispose();
  evaluator?.dispose();
  owned.splice(0).forEach((resource) => resource.destroy());
  context?.dispose();
  context = renderer = evaluator = undefined;
});

const base = (id: string) => ({ ...scalarObjectDefaults(id), motion: { mode: 'still' as const } });
const size = 129;
const blobSize = 0.3;
type Shape = Readonly<{ formula: string; size: number; softness: number; gain: number }>;
const blobShape: Shape = { formula: 'blob', size: blobSize, softness: 0.12, gain: 1 };
const blob = (id: string, x: number, shape: Shape): ScalarFieldObject =>
  ({
    ...base(id),
    frame: { x, y: 0.5, size: shape.size, rotation: 0 },
    kind: 'field',
    gain: shape.gain,
    offset: 0,
    color: '#ff8a65',
    producer: { kind: 'influence', formula: shape.formula, code: '', softness: shape.softness },
  }) as ScalarFieldObject;
const blobValue = (cx: number, x: number, y: number) =>
  Math.exp(-(((x - cx) / blobSize) ** 2 + ((y - 0.5) / blobSize) ** 2));

async function setup(method: 'sum' | 'min', centers: readonly number[], shape = blobShape) {
  context = await createWebGpuContext();
  renderer = await createFieldWebGpuView(context);
  evaluator = createFieldWebGpu(context);
  const sources = centers.map((x, i) => blob(`blob${i}`, x, shape));
  const group = (id: string, children: readonly FieldObjectDefinition[], aggregate: boolean) =>
    ({
      ...base(id),
      kind: 'group',
      children,
      memberMotion: { mode: 'still' },
      aggregate: aggregate ? { kind: 'scalar', units: 'legacy-value', method, gain: 1, offset: 0 } : null,
    }) as FieldGroupDefinition;
  const painted: ScalarFieldObject = {
    ...base('painted'),
    kind: 'field',
    gain: 1,
    offset: 0,
    producer: { kind: 'painted', samples: 2, values: [0, 0, 0, 0] },
  };
  const document: FieldDocument = {
    format: 'field-explorer',
    version: 2,
    root: group('document', [painted, group('living', [group('aggregate', sources, true)], false)], false),
  };
  const roles = { painted: 'painted', living: 'living', scalarAggregate: 'aggregate' };
  const index = validateFieldDocument(document, roles);
  const ref = { object: 'aggregate', kind: 'scalar', output: 'value' } as const;
  const frame = { x: 0.5, y: 0.5, size: 1, rotation: 0 };
  const program = createOrderedFieldProgram(document, index, roles, 'living', [{ ref, samples: 2, frame }], {
    samples: 2,
    frame,
  });
  const prepared = prepareFieldProgram(program, document, createSpatialState(document.root), []);
  evaluator.accept(await evaluator.stage(prepareFieldWgsl(prepared)));
  const root = evaluator.committedOutput(0);
  const preparation = prepareFieldDisplayWgsl(
    prepared,
    0,
    prepareFieldScalarDiagnostics(document, index, program, 0),
  );
  const texture = context.device.createTexture({
    kind: '2d',
    size: [size, size],
    format: context.capabilities.canvasFormat,
    usage: ['copy_dst', 'copy_src', 'render_attachment'],
  });
  owned.push(texture);
  const request = (threshold: number, overrides: Partial<FieldViewRequest['look']>): FieldViewRequest => ({
    output: ref,
    look: { ...createLook('source-colors'), shading: 'shadingNone', ...overrides },
    colorBounds: { min: 0, max: 1 },
    numericBounds: { min: 0, max: 1 },
    scalarPolicy: { output: ref, threshold, bounds: { min: 0, max: 1 }, ambiguity: 'center' },
    camera: { x: 0.5, y: 0.5, zoom: 1 },
    raster: { cssWidth: size, cssHeight: size, width: size, height: size },
    analyticDisplay: { root, preparation, parameters: evaluator!.committedParameters(), sources },
  });
  return { root, request, texture, renderer };
}

async function pixels(texture: Texture) {
  const bytes = await texture.read({ mipLevel: 0, region: 'all' });
  return (x: number, y: number) => Array.from(bytes.slice((y * size + x) * 4, (y * size + x) * 4 + 3));
}
const worldOf = (request: FieldViewRequest, x: number, y: number) =>
  viewCssToWorld(createViewTransform(request.camera, request.raster), { x: x + 0.5, y: y + 0.5 });
const contourColor = [117, 241, 209];
const isContour = (color: readonly number[]) =>
  color.every((channel, i) => Math.abs(channel - contourColor[i]) <= 1);

function decode(encoded: number) {
  return encoded <= 0.04045 ? encoded / 12.92 : ((encoded + 0.055) / 1.055) ** 2.4;
}
function encode(linear: number) {
  return linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055;
}

test('heatmap art interpolates the palette at the CPU value, also outside the unit square', async () => {
  const s = await setup('sum', [0.5]);
  const look = { shading: 'heatmap', palette: 'viridis', colorBoost: 0 } as const;
  const input = { ...s.request(0.5, look), camera: { x: 0.5, y: 0.5, zoom: 0.5 } };
  await s.renderer.render(s.root, input, () => s.texture.gpu);
  const read = await pixels(s.texture);
  const { rgba } = fieldPalette('viridis');
  for (const [x, y] of [
    [64, 64],
    [50, 70],
    [80, 40],
    [20, 64],
    [5, 5],
  ]) {
    const world = worldOf(input, x, y);
    const position = Math.min(1, blobValue(0.5, world.x, world.y)) * 255;
    const low = Math.floor(position),
      high = Math.min(255, low + 1),
      fraction = position - low;
    const expected = [0, 1, 2].map(
      (channel) =>
        255 *
        encode(
          decode(rgba[low * 4 + channel] / 255) * (1 - fraction) +
            decode(rgba[high * 4 + channel] / 255) * fraction,
        ),
    );
    read(x, y).forEach((channel, i) => expect(Math.abs(channel - expected[i])).toBeLessThanOrEqual(2));
  }
});

test('the threshold line follows the field across the window, without a compute pass', async () => {
  const s = await setup('sum', [0.5]);
  const threshold = 0.5;
  const input = s.request(threshold, {
    overlays: { ...createLook('source-colors').overlays, contour: true },
  });
  await s.renderer.render(s.root, input, () => s.texture.gpu);
  const read = await pixels(s.texture);
  const pixelWorld = 1 / size;
  let onLine = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const world = worldOf(input, x, y),
        value = blobValue(0.5, world.x, world.y),
        radius = Math.hypot(world.x - 0.5, world.y - 0.5),
        slope = ((2 * radius) / blobSize ** 2) * value * pixelWorld;
      if (radius < 0.01 || slope <= 0) {
        continue;
      }
      const distance = Math.abs(value - threshold) / slope;
      // Line half width is 1.25 device px here, with one pixel of smoothstep.
      if (distance < 0.5) {
        expect(isContour(read(x, y))).toBe(true);
        onLine++;
      } else if (distance > 2.25) {
        expect(isContour(read(x, y))).toBe(false);
      }
    }
  }
  expect(onLine).toBeGreaterThan(100);
  expect(s.renderer.stats.contourComputeCount).toBe(0);
});

test('no line where a min seam comes close to the threshold without crossing it', async () => {
  const s = await setup('min', [0.3, 0.7]);
  // The ridge along x = 0.5 peaks just below the threshold, so slope alone would read it as near a line.
  const ridge = blobValue(0.3, 0.5, 0.5);
  const input = s.request(Math.min(1, ridge + 0.008), {
    overlays: { ...createLook('source-colors').overlays, contour: true },
  });
  await s.renderer.render(s.root, input, () => s.texture.gpu);
  const read = await pixels(s.texture);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      expect(isContour(read(x, y))).toBe(false);
    }
  }
});

test('level lines sit at the shared level positions and take the palette when asked', async () => {
  const s = await setup('sum', [0.5]);
  const levels = { levels: true, levelCount: 3, coloredLevels: false } as const;
  const input = s.request(0.5, levels);
  await s.renderer.render(s.root, input, () => s.texture.gpu);
  const read = await pixels(s.texture);
  // Bounds 0 to 1 with three levels: 0.25, 0.5 and 0.75. Walk the row through the center, away from x = 64.
  const row = 64;
  const background = read(0, 0);
  const lit: number[] = [];
  for (let x = 65; x < size; x++) {
    if (read(x, row)[2] > background[2] + 80) {
      lit.push(x);
    }
  }
  for (const level of [0.25, 0.5, 0.75]) {
    const crossing = 0.5 + blobSize * Math.sqrt(-Math.log(level));
    expect(lit.some((x) => Math.abs(worldOf(input, x, row).x - crossing) < 2 / size)).toBe(true);
  }
  // Three crossings, each at most a few pixels wide; nothing else lights up.
  expect(lit.length).toBeLessThanOrEqual(12);

  await s.renderer.render(s.root, s.request(0.5, { ...levels, coloredLevels: true }), () => s.texture.gpu);
  const colored = await pixels(s.texture);
  const { rgba } = fieldPalette(input.look.palette);
  const onLevel = lit.find(
    (x) => Math.abs(worldOf(input, x, row).x - (0.5 + blobSize * Math.sqrt(-Math.log(0.5)))) < 1 / size,
  )!;
  // Boost 0 places level 0.5 at the middle of the LUT, between entries 127 and 128.
  colored(onLevel, row).forEach((channel, i) =>
    expect(Math.abs(channel - (rgba[127 * 4 + i] + rgba[128 * 4 + i]) / 2)).toBeLessThanOrEqual(6),
  );
});

const contourOverlay = { overlays: { ...createLook('source-colors').overlays, contour: true } };

test('a flat field draws no line even when the threshold equals its value', async () => {
  const s = await setup('sum', [0.5], { ...blobShape, gain: 0 });
  await s.renderer.render(s.root, s.request(0, contourOverlay), () => s.texture.gpu);
  const read = await pixels(s.texture);
  for (let y = 0; y < size; y += 3) {
    for (let x = 0; x < size; x += 3) {
      expect(isContour(read(x, y))).toBe(false);
    }
  }
});

test.each([
  ['bat at low softness', { formula: 'bat', size: 0.35, softness: 0.02, gain: 1 }, 1],
  ['a small source at low zoom', { formula: 'blob', size: 0.08, softness: 0.12, gain: 1 }, 0.25],
])('every line pixel has a real crossing within reach: %s', async (_name, shape, zoom) => {
  const s = await setup('sum', [0.5], shape);
  const threshold = 0.5;
  const evaluate = sourceFormulas.find(({ id }) => id === shape.formula)!.evaluate;
  const value = (x: number, y: number) =>
    evaluate((x - 0.5) / shape.size, (y - 0.5) / shape.size, 0, shape.softness);
  const input = { ...s.request(threshold, contourOverlay), camera: { x: 0.5, y: 0.5, zoom } };
  await s.renderer.render(s.root, input, () => s.texture.gpu);
  const read = await pixels(s.texture);
  const worldPerPixel = 1 / (size * zoom);
  let lit = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!isContour(read(x, y))) {
        continue;
      }
      lit++;
      const world = worldOf(input, x, y);
      let low = Infinity,
        high = -Infinity;
      // Reach is 2.75 device px; the box adds a pixel for the CPU sampling grid.
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          const sample = value(world.x + dx * worldPerPixel, world.y + dy * worldPerPixel);
          low = Math.min(low, sample);
          high = Math.max(high, sample);
        }
      }
      expect(low).toBeLessThanOrEqual(threshold);
      expect(high).toBeGreaterThanOrEqual(threshold);
    }
  }
  expect(lit).toBeGreaterThan(0);
});

test('switching between art variants reuses compiled pipelines', async () => {
  const s = await setup('sum', [0.5]);
  const heatmap = s.request(0.5, { shading: 'heatmap' }),
    mix = s.request(0.5, { shading: 'mix' });
  await s.renderer.render(s.root, heatmap, () => s.texture.gpu);
  await s.renderer.render(s.root, mix, () => s.texture.gpu);
  const compiled = s.renderer.stats.compileCount;
  await s.renderer.render(s.root, heatmap, () => s.texture.gpu);
  await s.renderer.render(s.root, mix, () => s.texture.gpu);
  expect(s.renderer.stats.compileCount).toBe(compiled);
});
