import type { Buffer, Texture } from 'vgpu/core';
import { afterEach, expect, test } from 'vite-plus/test';

import { sourceFormulas } from '../../field';
import { createLook, passLook } from '../../looks';
import {
  validateFieldDocument,
  type FieldDocument,
  type FieldGroupDefinition,
  type FieldObjectDefinition,
  type ScalarFieldObject,
} from '../../model/field-document';
import { squareLattice } from '../../model/lattice';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { createViewTransform, viewCssToWorld } from '../../model/view-transform';
import { fieldPalette } from '../../palettes';
import {
  createOrderedFieldProgram,
  prepareFieldProgram,
  prepareFieldScalarDiagnostics,
} from '../../runtime/field-plan';
import { createFieldWebGpu, type FieldWebGpu } from '../../runtime/field-webgpu';
import { createFieldWebGpuInputs, describeFieldInputs } from '../../runtime/field-webgpu-inputs';
import {
  createFieldWebGpuView,
  type FieldViewRequest,
  type FieldWebGpuView,
} from '../../runtime/field-webgpu-view';
import { prepareFieldDisplayWgsl, prepareFieldWgsl } from '../../runtime/field-wgsl';
import { createSpatialState } from '../../runtime/spatial-state';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

/** The renderer's input for the Source colors preset; tests override `shading` and what they draw. */
const plainLook = passLook(createLook('source-colors'), { object: 'plain', output: 'value' }).look;

let context: WebGpuContext | undefined,
  renderer: FieldWebGpuView | undefined,
  evaluator: FieldWebGpu | undefined,
  disposeInputs: (() => void) | undefined;
const owned: (Buffer | Texture)[] = [];
afterEach(() => {
  renderer?.dispose();
  evaluator?.dispose();
  owned.splice(0).forEach((resource) => resource.destroy());
  disposeInputs?.();
  context?.dispose();
  context = renderer = evaluator = disposeInputs = undefined;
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
    producer: { kind: 'influence', formula: shape.formula, softness: shape.softness },
  }) as ScalarFieldObject;
const blobValue = (cx: number, x: number, y: number) =>
  Math.exp(-(((x - cx) / blobSize) ** 2 + ((y - 0.5) / blobSize) ** 2));

async function setup(
  method: 'sum' | 'min',
  centers: readonly number[],
  shape = blobShape,
  extra: readonly ScalarFieldObject[] = [],
) {
  context = await createWebGpuContext();
  renderer = await createFieldWebGpuView(context);
  evaluator = createFieldWebGpu(context);
  const sources = [...centers.map((x, i) => blob(`blob${i}`, x, shape)), ...extra];
  const group = (id: string, children: readonly FieldObjectDefinition[], aggregate: boolean) =>
    ({
      ...base(id),
      kind: 'group',
      children,
      memberMotion: { mode: 'still' },
      aggregate: aggregate ? { kind: 'scalar', units: 'dimensionless', method, gain: 1, offset: 0 } : null,
    }) as FieldGroupDefinition;
  const document: FieldDocument = {
    format: 'nablab',
    version: 3,
    root: group('document', [group('aggregate', sources, true)], false),
  };
  const index = validateFieldDocument(document);
  const ref = { object: 'aggregate', output: 'value' } as const;
  const program = createOrderedFieldProgram(document, index, [{ ref, lattice: squareLattice(2) }]);
  const prepared = prepareFieldProgram(program, document, createSpatialState(document.root), []);
  await evaluator.evaluate(prepareFieldWgsl(prepared));
  const root = evaluator.output(0);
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
    look: { ...plainLook, shading: 'shadingNone', ...overrides },
    colorBounds: { min: 0, max: 1 },
    scalarPolicy: { output: ref, threshold, bounds: { min: 0, max: 1 }, ambiguity: 'center' },
    camera: { x: 0.5, y: 0.5, zoom: 1 },
    raster: { cssWidth: size, cssHeight: size, width: size, height: size },
    analyticDisplay: { root, preparation, parameters: evaluator!.parameters(), sources },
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
  const heat = s.request(0.5, { shading: 'heatmap' });
  const input = {
    ...heat,
    look: { ...heat.look, fieldScale: { ...heat.look.fieldScale, palette: 'viridis', boost: 0 } },
    camera: { x: 0.5, y: 0.5, zoom: 0.5 },
  };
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
    overlays: { ...plainLook.overlays, contour: true },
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
    overlays: { ...plainLook.overlays, contour: true },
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
  // Bounds 0 to 1 with three levels: 0.25, 0.5 and 0.75, and the threshold at 0.5 owns that spot. Walk the row
  // through the center, away from x = 64.
  const row = 64;
  const background = read(0, 0);
  const lit: number[] = [];
  for (let x = 65; x < size; x++) {
    if (read(x, row)[2] > background[2] + 60) {
      lit.push(x);
    }
  }
  const crossingOf = (level: number) => 0.5 + blobSize * Math.sqrt(-Math.log(level));
  for (const level of [0.25, 0.75]) {
    expect(lit.some((x) => Math.abs(worldOf(input, x, row).x - crossingOf(level)) < 2 / size)).toBe(true);
  }
  expect(lit.some((x) => Math.abs(worldOf(input, x, row).x - crossingOf(0.5)) < 4 / size)).toBe(false);
  // Two crossings, each at most a few pixels wide; nothing else lights up.
  expect(lit.length).toBeLessThanOrEqual(8);

  await s.renderer.render(s.root, s.request(0.5, { ...levels, coloredLevels: true }), () => s.texture.gpu);
  const colored = await pixels(s.texture);
  const { rgba } = fieldPalette(input.look.lineScale.palette);
  const onLevel = lit.find((x) => Math.abs(worldOf(input, x, row).x - crossingOf(0.25)) < 1 / size)!;
  // Boost 0 places level 0.25 between LUT entries 63 and 64. The line is the palette color at the style's
  // opacity over the background, so it is neither the plain white line nor the background.
  const paletteLinear = [0, 1, 2].map((i) =>
    decode((rgba[63 * 4 + i] * 0.25 + rgba[64 * 4 + i] * 0.75) / 255),
  );
  const lineLinear = [0, 1, 2].map((i) => decode(colored(onLevel, row)[i] / 255));
  const backgroundLinear = [0, 1, 2].map((i) => decode(background[i] / 255));
  const opacity = [0, 1, 2].map(
    (i) => (lineLinear[i] - backgroundLinear[i]) / (paletteLinear[i] - backgroundLinear[i]),
  );
  // One opacity explains all three channels, so the hue is the palette's.
  expect(Math.max(...opacity) - Math.min(...opacity)).toBeLessThan(0.25);
  expect(opacity[1]).toBeGreaterThan(0.2);
});

const contourOverlay = { overlays: { ...plainLook.overlays, contour: true } };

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

test('palette tables stay resident until a draw changes the selected palette', async () => {
  const s = await setup('sum', [0.5]);
  const base = s.request(0.5, { shading: 'heatmap' });
  const alternate = {
    ...base,
    look: { ...base.look, fieldScale: { ...base.look.fieldScale, palette: 'berlin' } },
  };
  const render = (input: FieldViewRequest) => s.renderer.render(s.root, input, () => s.texture.gpu);
  const colors = async () => {
    const read = await pixels(s.texture);
    return [read(30, 64), read(50, 70), read(64, 64)];
  };
  await render(base);
  const first = await colors();
  await render({ ...base, colorBounds: { min: 0, max: 2 } });
  expect(s.renderer.stats.paletteUploads).toBe(1);
  await render(alternate);
  expect(s.renderer.stats.paletteUploads).toBe(2);
  expect(await colors()).not.toEqual(first);
  await render(base);
  expect(s.renderer.stats.paletteUploads).toBe(3);
  expect(await colors()).toEqual(first);
});

const fillBackground = decode(23 / 255);
const fillFull = fillBackground + (decode(188 / 255) - fillBackground) * (155 / 255);
const fillCoverage = (color: readonly number[]) =>
  (decode(color[1] / 255) - fillBackground) / (fillFull - fillBackground);
const ridgeValue = blobValue(0.3, 0.5, 0.5);

test.each([0.008, 0.004])('the fill stays off where a min seam peaks %f under the threshold', async (gap) => {
  const s = await setup('min', [0.3, 0.7]);
  const input = s.request(ridgeValue + gap, { shading: 'solid' });
  await s.renderer.render(s.root, input, () => s.texture.gpu);
  const read = await pixels(s.texture);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      expect(fillCoverage(read(x, y))).toBeLessThan(0.02);
    }
  }
});

test('the fill edge stays soft at a real crossing, and hard away from it', async () => {
  const s = await setup('sum', [0.5]);
  const threshold = 0.5;
  const input = s.request(threshold, { shading: 'solid' });
  await s.renderer.render(s.root, input, () => s.texture.gpu);
  const read = await pixels(s.texture);
  const pixelWorld = 1 / size;
  let soft = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const world = worldOf(input, x, y),
        value = blobValue(0.5, world.x, world.y),
        radius = Math.hypot(world.x - 0.5, world.y - 0.5),
        slope = ((2 * radius) / blobSize ** 2) * value * pixelWorld;
      if (radius < 0.01) {
        continue;
      }
      const signed = (value - threshold) / slope,
        coverage = fillCoverage(read(x, y));
      if (Math.abs(signed) < 0.3) {
        expect(Math.abs(coverage - (signed + 0.5))).toBeLessThan(0.15);
        soft++;
      } else if (Math.abs(signed) > 1) {
        expect(Math.abs(coverage - (signed > 0 ? 1 : 0))).toBeLessThan(0.02);
      }
    }
  }
  expect(soft).toBeGreaterThan(20);
});

const plainLevels = { levels: true, coloredLevels: false } as const;

test('no level line where a min seam peaks just under the level', async () => {
  const s = await setup('min', [0.3, 0.7]);
  const level = ridgeValue + 0.008;
  // Bounds place the two levels at half the level and at the level, counted out from a threshold of zero.
  const input = {
    ...s.request(0, { ...plainLevels, levelCount: 2 }),
    colorBounds: { min: 0, max: 1.5 * level },
  };
  await s.renderer.render(s.root, input, () => s.texture.gpu);
  const read = await pixels(s.texture);
  const background = read(0, 0);
  for (let y = 56; y <= 72; y++) {
    for (let x = 58; x <= 70; x++) {
      expect(read(x, y)[1]).toBeLessThanOrEqual(background[1] + 2);
    }
  }
});

test('no level line where a plateau beside a slope stays just under the level', async () => {
  // A blob this wide reads 0.5 over the frame, flat to well under a level gap.
  const flat = blob('flat', 0.5, { ...blobShape, size: 1000, gain: 0.5 });
  const s = await setup('min', [0.5], blobShape, [flat]);
  // The blob falls below 0.5 at a kink, so slope is steep right beside a plateau at 0.5. Levels: 0.254 and 0.508.
  const input = {
    ...s.request(0, { ...plainLevels, levelCount: 2 }),
    colorBounds: { min: 0, max: 0.762 },
  };
  await s.renderer.render(s.root, input, () => s.texture.gpu);
  const read = await pixels(s.texture);
  const background = read(0, 0);
  const kink = blobSize * Math.sqrt(Math.LN2);
  const heat = { ...input, look: { ...input.look, shading: 'heatmap', levels: false } } as FieldViewRequest;
  await s.renderer.render(s.root, heat, () => s.texture.gpu);
  const heated = await pixels(s.texture);
  const { rgba } = fieldPalette(heat.look.fieldScale.palette);
  const plateauEntry = Math.round((0.5 / 0.762) * 255);
  // The plateau exists: it reads 0.5, flat across its center, rather than the empty field.
  expect(heated(64, 64)).toEqual(heated(64 + 20, 64));
  for (const channel of [0, 1, 2]) {
    expect(Math.abs(heated(64, 64)[channel] - rgba[plateauEntry * 4 + channel])).toBeLessThanOrEqual(3);
  }
  let inspected = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const world = worldOf(input, x, y);
      if (Math.hypot(world.x - 0.5, world.y - 0.5) < kink + 3 / size) {
        expect(read(x, y)[1]).toBeLessThanOrEqual(background[1] + 2);
        inspected++;
      }
    }
  }
  expect(inspected).toBeGreaterThan(100);
});

test('level lines closer than their own width fade instead of tinting the slope', async () => {
  const s = await setup('sum', [0.5]);
  const zoom = 0.25;
  const input = {
    ...s.request(0, { ...plainLevels, levelCount: 16 }),
    camera: { x: 0.5, y: 0.5, zoom },
  };
  await s.renderer.render(s.root, input, () => s.texture.gpu);
  const read = await pixels(s.texture);
  const background = read(0, 0);
  // Steepest ring of the blob, where 16 levels sit under a device pixel apart.
  const steep = 64 + Math.round((blobSize / Math.SQRT2) * size * zoom);
  for (const x of [steep - 1, steep, steep + 1]) {
    for (const y of [63, 64, 65]) {
      expect(read(x, y)[1]).toBeLessThanOrEqual(background[1] + 2);
    }
  }
});

test('a threshold line fades as the slope nears the Float32 floor', async () => {
  const shape = { ...blobShape, size: 0.2 };
  const s = await setup('sum', [0.5], shape);
  const input = { ...s.request(1e-29, contourOverlay), camera: { x: 0.5, y: 0.5, zoom: 0.25 } };
  await s.renderer.render(s.root, input, () => s.texture.gpu);
  const read = await pixels(s.texture);
  const background = read(0, 0);
  let partial = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const color = read(x, y);
      expect(isContour(color)).toBe(false);
      if (color[1] > background[1] + 10) {
        partial++;
      }
    }
  }
  expect(partial).toBeGreaterThan(0);
});

test('a level line fades as the slope nears the Float32 floor', async () => {
  const shape = { ...blobShape, size: 0.2 };
  const s = await setup('sum', [0.5], shape);
  const level = 1e-29,
    spacing = 1e-27;
  // One level on the far tail, and spaced widely enough that the merge fade leaves it alone. The threshold sits
  // at the bottom of the range, so the levels count out from there.
  const input = {
    ...s.request(level - spacing, { ...plainLevels, levelCount: 2 }),
    camera: { x: 0.5, y: 0.5, zoom: 0.25 },
    colorBounds: { min: level - spacing, max: level + 2 * spacing },
  };
  await s.renderer.render(s.root, input, () => s.texture.gpu);
  const read = await pixels(s.texture);
  const background = read(0, 0);
  const fullLine = Math.round(
    encode(decode(background[1] / 255) + (decode(245 / 255) - decode(background[1] / 255)) * 0.6) * 255,
  );
  let partial = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const green = read(x, y)[1];
      expect(green).toBeLessThan(fullLine - 5);
      if (green > background[1] + 10) {
        partial++;
      }
    }
  }
  expect(partial).toBeGreaterThan(0);
});

type ArtSetup = Awaited<ReturnType<typeof setup>>;
const levelRow = 64;
// Where level lines cross the row through the sources: one value per lit run of pixels, read off the field.
async function ringValues(s: ArtSetup, input: FieldViewRequest, value: (x: number) => number) {
  await s.renderer.render(s.root, input, () => s.texture.gpu);
  const read = await pixels(s.texture);
  const background = read(0, 0)[2];
  const found: number[] = [];
  let run: number[] = [];
  for (let x = 0; x <= size; x++) {
    if (x < size && read(x, levelRow)[2] > background + 30) {
      run.push(x);
    } else if (run.length) {
      found.push(value(worldOf(input, run.reduce((a, b) => a + b) / run.length, levelRow).x));
      run = [];
    }
  }
  return found.sort((a, b) => a - b);
}
// Each level shows once per crossing in the frame, and nothing else shows.
function expectRingsAt(
  found: readonly number[],
  levels: readonly number[],
  value: (x: number) => number,
  input: FieldViewRequest,
) {
  const along = Array.from({ length: size }, (_, x) => value(worldOf(input, x, levelRow).x));
  const expected = levels
    .flatMap((level) => along.filter((v, i) => i > 0 && along[i - 1] < level !== v < level).map(() => level))
    .sort((a, b) => a - b);
  expect(found).toHaveLength(expected.length);
  found.forEach((v, i) => expect(Math.abs(v - expected[i])).toBeLessThan(0.03));
  return expected.length;
}
const signed = (x: number) =>
  Math.exp(-(((x - 0.3) / blobSize) ** 2)) - Math.exp(-(((x - 0.7) / blobSize) ** 2));
const signedSetup = () => setup('sum', [0.3], blobShape, [blob('negative', 0.7, { ...blobShape, gain: -1 })]);
const one = (x: number) => blobValue(0.5, x, 0.5);

test('From threshold counts levels out from zero on a signed field and leaves the threshold to its line', async () => {
  const s = await signedSetup();
  const input = {
    ...s.request(0, { levels: true, levelCount: 7, coloredLevels: false }),
    colorBounds: { min: -1, max: 1 },
  };
  const found = await ringValues(s, input, signed);
  // Gap 0.25: matching rings at plus and minus each multiple, none within half a gap of zero.
  const levels = [-0.75, -0.5, -0.25, 0.25, 0.5, 0.75];
  expect(expectRingsAt(found, levels, signed, input)).toBeGreaterThanOrEqual(8);
  expect(found.every((v) => Math.abs(v) > 0.125)).toBe(true);
});

test('From threshold counts levels out from a threshold that is not zero', async () => {
  const s = await setup('sum', [0.5]);
  const input = s.request(0.3, { levels: true, levelCount: 7, coloredLevels: false });
  const found = await ringValues(s, input, one);
  // Gap 1/8 from 0.3: nothing within half a gap of it.
  const levels = [0.05, 0.175, 0.425, 0.55, 0.675, 0.8, 0.925];
  expect(expectRingsAt(found, levels, one, input)).toBeGreaterThanOrEqual(5);
  expect(found.every((v) => Math.abs(v - 0.3) > 1 / 16)).toBe(true);
});

test('Logarithmic levels halve toward zero on both sides, and share the count on one side', async () => {
  const s = await signedSetup();
  const input = {
    ...s.request(0, { levels: true, levelCount: 4, coloredLevels: false, levelSpacing: 'log' }),
    colorBounds: { min: -1, max: 1 },
  };
  const found = await ringValues(s, input, signed);
  expect(expectRingsAt(found, [-0.8, -0.4, 0.4, 0.8], signed, input)).toBeGreaterThanOrEqual(8);

  const single = await setup('sum', [0.5]);
  const unsigned = single.request(0, {
    levels: true,
    levelCount: 4,
    coloredLevels: false,
    levelSpacing: 'log',
  });
  expectRingsAt(await ringValues(single, unsigned, one), [0.1, 0.2, 0.4, 0.8], one, unsigned);
});

test('line styles change opacity and width as specified', async () => {
  const s = await setup('sum', [0.5]);
  // Gap 1/8 counted from zero; the ring at 0.875 is near the blob's centre and the ring at 0.125 near its edge.
  const strengthOf = async (levelStyle: 'contrast' | 'strength' | 'thicker') => {
    const input = s.request(0, { levels: true, levelCount: 7, coloredLevels: false, levelStyle });
    await s.renderer.render(s.root, input, () => s.texture.gpu);
    const read = await pixels(s.texture);
    const background = decode(read(0, 0)[2] / 255);
    const ring = (level: number) => {
      const center = Math.round(0.5 * size + blobSize * size * Math.sqrt(-Math.log(level)) - 0.5);
      let total = 0;
      for (let x = center - 3; x <= center + 3; x++) {
        total += decode(read(x, levelRow)[2] / 255) - background;
      }
      return total;
    };
    return ring(0.875) / ring(0.125);
  };
  // Even contrast draws every line alike over one background; the others grow toward the centre. Rings sit at
  // fixed pixels, so comparing against Even contrast cancels how pixel centres happen to fall on a thin line.
  const even = await strengthOf('contrast');
  expect(Math.abs(even - 1)).toBeLessThan(0.2);
  // Width 0.6 + 1.8 × size: about 2.6 times as wide at the centre ring as at the edge ring.
  expect((await strengthOf('thicker')) / even).toBeGreaterThan(1.8);
  expect((await strengthOf('strength')) / even).toBeGreaterThan(4);
});

test('on Color heatmap level lines stay visible', async () => {
  const s = await setup('sum', [0.5]);
  // `passLook` turns palette-coloured levels off on the heatmap's own quantity (layer-quantities.test.ts).
  const heat = { shading: 'heatmap', levels: true, levelCount: 3, coloredLevels: false } as const;
  const input = s.request(0.5, heat);
  await s.renderer.render(s.root, input, () => s.texture.gpu);
  const read = await pixels(s.texture);
  const crossing = Math.round(0.5 * size + blobSize * size * Math.sqrt(-Math.log(0.25)) - 0.5);
  const away = [read(crossing - 5, levelRow), read(crossing + 5, levelRow)];
  const onLine = [crossing - 1, crossing, crossing + 1].map((x) => read(x, levelRow));
  // A crossing differs clearly from the field a few pixels away on either side.
  expect(
    onLine.some((color) =>
      away.every((other) => Math.max(...color.map((channel, i) => Math.abs(channel - other[i]))) > 40),
    ),
  ).toBe(true);
});

async function setupPainted(values: readonly number[]) {
  context = await createWebGpuContext();
  renderer = await createFieldWebGpuView(context);
  evaluator = createFieldWebGpu(context);
  const fieldInputs = createFieldWebGpuInputs(context);
  disposeInputs = () => fieldInputs.dispose();
  const paint: ScalarFieldObject = {
    ...base('paint'),
    kind: 'field',
    gain: 1,
    offset: 0,
    frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
    producer: { kind: 'painted', samples: Math.sqrt(values.length), values: [...values] },
  };
  const group = (id: string, children: readonly FieldObjectDefinition[], aggregate: boolean) =>
    ({
      ...base(id),
      kind: 'group',
      children,
      memberMotion: { mode: 'still' },
      aggregate: aggregate
        ? { kind: 'scalar', units: 'dimensionless', method: 'sum', gain: 1, offset: 0 }
        : null,
    }) as FieldGroupDefinition;
  const document: FieldDocument = {
    format: 'nablab',
    version: 3,
    root: group('document', [group('aggregate', [paint], true)], false),
  };
  const index = validateFieldDocument(document);
  const ref = { object: 'aggregate', output: 'value' } as const;
  const program = createOrderedFieldProgram(document, index, [{ ref, lattice: squareLattice(2) }]);
  const layout = describeFieldInputs(program, index);
  fieldInputs.upload(layout);
  const prepared = prepareFieldProgram(program, document, createSpatialState(document.root), layout.bindings);
  await evaluator.evaluate(prepareFieldWgsl(prepared), fieldInputs.buffer());
  const root = evaluator.output(0);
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
  const request = (threshold: number): FieldViewRequest => ({
    output: ref,
    look: { ...plainLook, shading: 'shadingNone', ...contourOverlay },
    colorBounds: { min: 0, max: 1 },
    scalarPolicy: { output: ref, threshold, bounds: { min: 0, max: 1 }, ambiguity: 'center' },
    camera: { x: 0.5, y: 0.5, zoom: 0.5 },
    raster: { cssWidth: size, cssHeight: size, width: size, height: size },
    analyticDisplay: {
      root,
      preparation,
      parameters: evaluator!.parameters(),
      ...(fieldInputs.buffer() ? { inputs: fieldInputs.buffer()! } : {}),
      sources: [paint],
    },
  });
  return { root, request, texture, renderer };
}

test('smoke and fire leave the backdrop untouched at and below zero, and brighten with the value above it', async () => {
  // -1 along the top edge to 1 along the bottom one.
  const s = await setupPainted([-1, -1, 1, 1]);
  const draw = async (shading: FieldViewRequest['look']['shading'], relief = false) => {
    const input = withoutOverlay(s.request(0));
    await s.renderer.render(
      s.root,
      { ...input, look: { ...input.look, shading, relief } },
      () => s.texture.gpu,
    );
    return pixels(s.texture);
  };
  const plain = await draw('shadingNone');
  for (const read of [await draw('smoke'), await draw('smoke', true), await draw('fire')]) {
    const light = (y: number) => read(64, y).reduce((sum, channel) => sum + channel, 0);
    for (const y of [40, 50, 60]) {
      expect(read(64, y)).toEqual(plain(64, y));
    }
    expect(light(74)).toBeGreaterThan(light(60) + 20);
    expect(light(90)).toBeGreaterThan(light(74) + 20);
  }
});

test('an upright knife edge lights one side of a warm column and shades the other, a level one neither', async () => {
  // Warmest down the middle.
  const s = await setupPainted([0, 1, 0, 0, 1, 0, 0, 1, 0]);
  const draw = async (angle: number, filter = 1) => {
    const input = withoutOverlay(s.request(0));
    await s.renderer.render(
      s.root,
      { ...input, look: { ...input.look, shading: 'schlieren', schlieren: { angle, filter } } },
      () => s.texture.gpu,
    );
    return pixels(s.texture);
  };
  // Air bends light to its cooler side, and the knife stands on the right.
  const upright = await draw(0);
  expect(upright(50, 64)[0]).toBeGreaterThan(136);
  expect(upright(78, 64)[0]).toBeLessThan(120);
  const level = await draw(90);
  expect(Math.abs(level(50, 64)[0] - level(78, 64)[0])).toBeLessThanOrEqual(1);
  expect(Math.abs(level(50, 64)[0] - 128)).toBeLessThanOrEqual(2);
  const plain = await draw(0, 0);
  expect(plain(50, 64)).toEqual(plain(78, 64));
});

/** Pixels whose fine-derivative quad holds both inside and outside the paint frame. */
function inValidityStrip(input: FieldViewRequest, x: number, y: number) {
  const inside = (px: number, py: number) => {
    const world = worldOf(input, px, py);
    return world.x >= 0 && world.x <= 1 && world.y >= 0 && world.y <= 1;
  };
  const left = x & ~1,
    top = y & ~1;
  const states = [inside(left, top), inside(left + 1, top), inside(left, top + 1), inside(left + 1, top + 1)];
  return states.includes(true) && states.includes(false);
}
const withoutOverlay = (input: FieldViewRequest): FieldViewRequest => ({
  ...input,
  look: { ...input.look, overlays: { ...input.look.overlays, contour: false } },
});

test('no line, not even partial, along a paint edge that no value crosses', async () => {
  const s = await setupPainted([0.3, 0.3, 0.1, 0.1]);
  const input = s.request(0.1);
  await s.renderer.render(s.root, withoutOverlay(input), () => s.texture.gpu);
  const plain = await pixels(s.texture);
  await s.renderer.render(s.root, input, () => s.texture.gpu);
  const read = await pixels(s.texture);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      expect(read(x, y)).toEqual(plain(x, y));
    }
  }
});

test('a line stops short of a pixel quad that straddles the paint edge, whose slope is unknown', async () => {
  // At threshold 0 the line meets the frame where its values, and so the zeros beyond the frame, match the
  // threshold: the quad's slope points along the edge and both gate samples stay inside.
  const s = await setupPainted([-1, -1, 1, 1]);
  const input = s.request(0);
  await s.renderer.render(s.root, withoutOverlay(input), () => s.texture.gpu);
  const plain = await pixels(s.texture);
  await s.renderer.render(s.root, input, () => s.texture.gpu);
  const read = await pixels(s.texture);
  let strip = 0,
    lineBesideStrip = 0;
  for (let y = 2; y < size - 3; y++) {
    for (let x = 2; x < size - 3; x++) {
      if (!inValidityStrip(input, x, y)) {
        continue;
      }
      strip++;
      expect(read(x, y)).toEqual(plain(x, y));
      for (const [nx, ny] of [
        [x - 2, y],
        [x, y - 2],
      ]) {
        if (!inValidityStrip(input, nx, ny) && isContour(read(nx, ny))) {
          lineBesideStrip++;
        }
      }
    }
  }
  expect(strip).toBeGreaterThan(100);
  expect(lineBesideStrip).toBeGreaterThan(0);
});

test('a painted saddle draws its threshold lines only on the real crossings', async () => {
  const s = await setupPainted([0, 1, 1, 0]);
  const input = s.request(0.5);
  await s.renderer.render(s.root, input, () => s.texture.gpu);
  const read = await pixels(s.texture);
  let lit = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (isContour(read(x, y))) {
        const world = worldOf(input, x, y);
        // Bilinear [0, 1, 1, 0] is 0.5 exactly on x = 0.5 and y = 0.5; a fully covered pixel sits within half a width.
        const nearest = Math.min(Math.abs(world.x - 0.5), Math.abs(world.y - 0.5));
        expect(nearest * size * 0.5).toBeLessThanOrEqual(2);
        lit++;
      }
    }
  }
  expect(lit).toBeGreaterThan(20);
});
