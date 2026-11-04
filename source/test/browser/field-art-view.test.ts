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
import { createFieldWebGpuInputs, describeFieldInputs } from '../../runtime/field-webgpu-inputs';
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
  evaluator: FieldWebGpu | undefined,
  disposeInputs: (() => void) | undefined;
const owned: (Buffer | Texture)[] = [];
let scaledArt: number | undefined;
/** The same expectations hold for every Detail; names stay Direct's so the break table reads the same. */
const acrossDetails = (name: string, body: () => Promise<void>) => {
  test(name, body);
  test(`${name}, Scaled 50%`, async () => {
    scaledArt = 0.5;
    await body();
  });
};
afterEach(() => {
  scaledArt = undefined;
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
    producer: { kind: 'influence', formula: shape.formula, code: '', softness: shape.softness },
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
    ...(scaledArt === undefined ? {} : { scaledArt }),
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

acrossDetails('the threshold line follows the field across the window, without a compute pass', async () => {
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

acrossDetails('no line where a min seam comes close to the threshold without crossing it', async () => {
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

acrossDetails('a flat field draws no line even when the threshold equals its value', async () => {
  const s = await setup('sum', [0.5], { ...blobShape, gain: 0 });
  await s.renderer.render(s.root, s.request(0, contourOverlay), () => s.texture.gpu);
  const read = await pixels(s.texture);
  for (let y = 0; y < size; y += 3) {
    for (let x = 0; x < size; x += 3) {
      expect(isContour(read(x, y))).toBe(false);
    }
  }
});

for (const [name, shape, zoom] of [
  ['bat at low softness', { formula: 'bat', size: 0.35, softness: 0.02, gain: 1 }, 1],
  ['a small source at low zoom', { formula: 'blob', size: 0.08, softness: 0.12, gain: 1 }, 0.25],
] as const) {
  acrossDetails(`every line pixel has a real crossing within reach: ${name}`, async () => {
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
}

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

const fillBackground = decode(23 / 255);
const fillFull = fillBackground + (decode(188 / 255) - fillBackground) * (155 / 255);
const fillCoverage = (color: readonly number[]) =>
  (decode(color[1] / 255) - fillBackground) / (fillFull - fillBackground);
const ridgeValue = blobValue(0.3, 0.5, 0.5);

for (const gap of [0.008, 0.004]) {
  acrossDetails(`the fill stays off where a min seam peaks ${gap} under the threshold`, async () => {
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
}

acrossDetails('the fill edge stays soft at a real crossing, and hard away from it', async () => {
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

acrossDetails('no level line where a min seam peaks just under the level', async () => {
  const s = await setup('min', [0.3, 0.7]);
  const level = ridgeValue + 0.008;
  // Bounds place the two levels at half the level and at the level.
  const input = {
    ...s.request(0.5, { ...plainLevels, levelCount: 2 }),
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

acrossDetails('no level line where a plateau beside a slope stays just under the level', async () => {
  // A blob this wide reads 0.5 over the frame, flat to well under a level gap.
  const flat = blob('flat', 0.5, { ...blobShape, size: 1000, gain: 0.5 });
  const s = await setup('min', [0.5], blobShape, [flat]);
  // The blob falls below 0.5 at a kink, so slope is steep right beside a plateau at 0.5. Levels: 0.254 and 0.508.
  const input = {
    ...s.request(0.5, { ...plainLevels, levelCount: 2 }),
    colorBounds: { min: 0, max: 0.762 },
  };
  await s.renderer.render(s.root, input, () => s.texture.gpu);
  const read = await pixels(s.texture);
  const background = read(0, 0);
  const kink = blobSize * Math.sqrt(Math.LN2);
  const heat = { ...input, look: { ...input.look, shading: 'heatmap', levels: false } } as FieldViewRequest;
  await s.renderer.render(s.root, heat, () => s.texture.gpu);
  const heated = await pixels(s.texture);
  const { rgba } = fieldPalette(heat.look.palette);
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

acrossDetails('level lines closer than their own width fade instead of tinting the slope', async () => {
  const s = await setup('sum', [0.5]);
  const zoom = 0.25;
  const input = {
    ...s.request(0.5, { ...plainLevels, levelCount: 16 }),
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

// Direct only: on this small raster a few Scaled pixels still reach full coverage (2 of 702 at 50%, none on a
// 1000 px raster). The steep tail tests below hold Scaled to no false line on such a tail.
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

acrossDetails('a level line fades as the slope nears the Float32 floor', async () => {
  const shape = { ...blobShape, size: 0.2 };
  const s = await setup('sum', [0.5], shape);
  const level = 1e-29,
    spacing = 1e-27;
  // One level on the far tail, and spaced widely enough that the merge fade leaves it alone.
  const input = {
    ...s.request(0.5, { ...plainLevels, levelCount: 2 }),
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
    producer: { kind: 'painted', samples: 2, values: [...values] },
  };
  const group = (id: string, children: readonly FieldObjectDefinition[], aggregate: boolean) =>
    ({
      ...base(id),
      kind: 'group',
      children,
      memberMotion: { mode: 'still' },
      aggregate: aggregate
        ? { kind: 'scalar', units: 'legacy-value', method: 'sum', gain: 1, offset: 0 }
        : null,
    }) as FieldGroupDefinition;
  const document: FieldDocument = {
    format: 'field-explorer',
    version: 2,
    root: group(
      'document',
      [
        { ...paint, id: 'painted', producer: { kind: 'painted', samples: 2, values: [0, 0, 0, 0] } },
        group('living', [group('aggregate', [paint], true)], false),
      ],
      false,
    ),
  };
  const roles = { painted: 'painted', living: 'living', scalarAggregate: 'aggregate' };
  const index = validateFieldDocument(document, roles);
  const ref = { object: 'aggregate', kind: 'scalar', output: 'value' } as const;
  const frame = { x: 0.5, y: 0.5, size: 1, rotation: 0 };
  const program = createOrderedFieldProgram(document, index, roles, 'living', [{ ref, samples: 2, frame }], {
    samples: 2,
    frame,
  });
  const layout = describeFieldInputs(program, index);
  const token = await fieldInputs.stage(layout, []);
  const prepared = prepareFieldProgram(program, document, createSpatialState(document.root), layout.bindings);
  const buffer = fieldInputs.candidateBuffer(token);
  evaluator.accept(await evaluator.stage(prepareFieldWgsl(prepared), buffer));
  fieldInputs.accept(token);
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
  const request = (threshold: number): FieldViewRequest => ({
    output: ref,
    look: { ...createLook('source-colors'), shading: 'shadingNone', ...contourOverlay },
    colorBounds: { min: 0, max: 1 },
    numericBounds: { min: 0, max: 1 },
    scalarPolicy: { output: ref, threshold, bounds: { min: 0, max: 1 }, ambiguity: 'center' },
    camera: { x: 0.5, y: 0.5, zoom: 0.5 },
    raster: { cssWidth: size, cssHeight: size, width: size, height: size },
    analyticDisplay: {
      root,
      preparation,
      parameters: evaluator!.committedParameters(),
      ...(fieldInputs.committedBuffer() ? { inputs: fieldInputs.committedBuffer()! } : {}),
      sources: [paint],
    },
    ...(scaledArt === undefined ? {} : { scaledArt }),
  });
  return { root, request, texture, renderer };
}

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

acrossDetails('no line, not even partial, along a paint edge that no value crosses', async () => {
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

acrossDetails('a painted saddle draws its threshold lines only on the real crossings', async () => {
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

const bytesOf = async (texture: Texture) => Array.from(await texture.read({ mipLevel: 0, region: 'all' }));
const scaledLooks = {
  heatmap: { shading: 'heatmap', levels: false },
  'fill and threshold line': { shading: 'solid', ...contourOverlay },
  'level lines': { ...plainLevels, levelCount: 6 },
} as const;

for (const name of Object.keys(scaledLooks) as (keyof typeof scaledLooks)[]) {
  test(`Scaled 100% equals Direct exactly in value and slope: ${name}`, async () => {
    const s = await setup('sum', [0.35, 0.7]);
    const direct = s.request(0.5, scaledLooks[name]);
    await s.renderer.render(s.root, direct, () => s.texture.gpu);
    const expected = await bytesOf(s.texture);
    await s.renderer.render(s.root, { ...direct, scaledArt: 1 }, () => s.texture.gpu);
    expect(await bytesOf(s.texture)).toEqual(expected);
  });
}

test('Scaled 100% equals Direct on a painted field, up to the paint edge', async () => {
  const s = await setupPainted([0, 1, 1, 0]);
  const direct = withoutOverlay(s.request(0.5));
  const heatmap = { ...direct, look: { ...direct.look, shading: 'heatmap' as const } };
  await s.renderer.render(s.root, heatmap, () => s.texture.gpu);
  const expected = await bytesOf(s.texture);
  await s.renderer.render(s.root, { ...heatmap, scaledArt: 1 }, () => s.texture.gpu);
  expect(await bytesOf(s.texture)).toEqual(expected);
});

test('Scaled 100% keeps the slope and lines of Direct right up to the paint edge', async () => {
  const s = await setupPainted([-1, -1, 1, 1]);
  const direct = s.request(0);
  await s.renderer.render(s.root, direct, () => s.texture.gpu);
  const expected = await pixels(s.texture);
  await s.renderer.render(s.root, { ...direct, scaledArt: 1 }, () => s.texture.gpu);
  const read = await pixels(s.texture);
  let lines = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      expect(read(x, y)).toEqual(expected(x, y));
      lines += isContour(read(x, y)) ? 1 : 0;
    }
  }
  expect(lines).toBeGreaterThan(0);
});

test('Scaled 50% stays close to Direct on a smooth field', async () => {
  const s = await setup('sum', [0.35, 0.7]);
  const direct = s.request(0.5, { shading: 'heatmap' });
  await s.renderer.render(s.root, direct, () => s.texture.gpu);
  const expected = await bytesOf(s.texture);
  await s.renderer.render(s.root, { ...direct, scaledArt: 0.5 }, () => s.texture.gpu);
  const actual = await bytesOf(s.texture);
  expect(Math.max(...actual.map((byte, index) => Math.abs(byte - expected[index])))).toBeLessThanOrEqual(1);
});

// Two texels each side of the paint frame edge, at two device pixels per texel.
const nearPaintEdge = (px: number) => Math.abs(px - 32.25) < 3 || Math.abs(px - 96.75) < 3;

test('a stencil that touches unavailable texels draws no line, and unavailable stays background', async () => {
  const s = await setupPainted([-1, -1, 1, 1]);
  const input = { ...s.request(0), scaledArt: 0.5 };
  await s.renderer.render(s.root, withoutOverlay(input), () => s.texture.gpu);
  const plain = await pixels(s.texture);
  await s.renderer.render(s.root, input, () => s.texture.gpu);
  const read = await pixels(s.texture);
  let lines = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (nearPaintEdge(x + 0.5) || nearPaintEdge(y + 0.5)) {
        expect(read(x, y)).toEqual(plain(x, y));
      } else if (isContour(read(x, y))) {
        lines++;
      }
    }
  }
  expect(lines).toBeGreaterThan(0);
  expect(read(4, 4)).toEqual([16, 23, 37]);
});

test('a scale change neither allocates nor compiles', async () => {
  const s = await setup('sum', [0.5]);
  const input = { ...s.request(0.5, { shading: 'heatmap' }), scaledArt: 1 };
  await s.renderer.render(s.root, input, () => s.texture.gpu);
  const { compileCount, artFieldAllocations } = s.renderer.stats;
  expect(artFieldAllocations).toBe(1);
  await s.renderer.render(s.root, { ...input, scaledArt: 0.5 }, () => s.texture.gpu);
  await s.renderer.render(s.root, { ...input, scaledArt: 0.75 }, () => s.texture.gpu);
  expect(s.renderer.stats).toMatchObject({ compileCount, artFieldAllocations });
});

test.each(['mix', 'phase'] as const)('%s shading refuses Scaled art', async (shading) => {
  const s = await setup('sum', [0.5]);
  const input = { ...s.request(0.5, { shading }), scaledArt: 0.5 };
  await expect(s.renderer.render(s.root, input, () => s.texture.gpu)).rejects.toThrow(/^Scaled art/);
});

// Texels on a steep tail differ by far more than the 9x at which Catmull-Rom undershoot changes sign.
const steepTails = [
  {
    name: 'a small source at threshold 0',
    method: 'sum' as const,
    specs: [{ x: 0.5, y: 0.5, size: 0.08, gain: 1 }],
    zoom: 0.25,
    bounds: { min: 0, max: 1 },
  },
  {
    name: 'the Charge dance layout at threshold 0',
    method: 'sum' as const,
    specs: [
      { x: 0.72, y: 0.53, size: 0.14, gain: 1 },
      { x: 0.27, y: 0.47, size: 0.155, gain: -1 },
      { x: 0.4, y: 0.75, size: 0.16, gain: 1 },
      { x: 0.6, y: 0.28, size: 0.175, gain: -1 },
      { x: 0.33, y: 0.3, size: 0.15, gain: 1 },
      { x: 0.62, y: 0.7, size: 0.165, gain: -1 },
    ],
    zoom: 0.25,
    bounds: { min: -3, max: 3 },
  },
];
const filled = (color: readonly number[]) => fillCoverage(color) > 0.5;
for (const tail of steepTails) {
  for (const scale of [0.5, 0.25]) {
    test(`no false line or fill on a steep tail, Scaled ${scale * 100}%: ${tail.name}`, async () => {
      const extras = tail.specs.map((spec, i) => ({
        ...blob(`tail${i}`, spec.x, { ...blobShape, size: spec.size, gain: spec.gain }),
        frame: { x: spec.x, y: spec.y, size: spec.size, rotation: 0 },
      }));
      const s = await setup(tail.method, [], blobShape, extras);
      const overlaid = s.request(0, contourOverlay);
      const direct = {
        ...overlaid,
        look: { ...overlaid.look, shading: 'solid' as const },
        camera: { x: 0.5, y: 0.5, zoom: tail.zoom },
        scalarPolicy: { ...overlaid.scalarPolicy!, bounds: tail.bounds },
      };
      await s.renderer.render(s.root, direct, () => s.texture.gpu);
      const expected = await pixels(s.texture);
      await s.renderer.render(s.root, { ...direct, scaledArt: scale }, () => s.texture.gpu);
      const read = await pixels(s.texture);
      let falseLines = 0,
        falseFill = 0;
      // The clamp keeps a value within the four nearest texels, so a boundary may move by one texel plus the
      // line's own reach, in device pixels; a line or fill beyond that is false.
      const radius = Math.ceil(1 / scale) + 2;
      const within = (x: number, y: number, found: (color: readonly number[]) => boolean) => {
        for (let dy = -radius; dy <= radius; dy++) {
          for (let dx = -radius; dx <= radius; dx++) {
            const nx = x + dx,
              ny = y + dy;
            if (nx >= 0 && ny >= 0 && nx < size && ny < size && found(expected(nx, ny))) {
              return true;
            }
          }
        }
        return false;
      };
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const color = read(x, y);
          if (isContour(color) && !within(x, y, (other) => filled(other) !== filled(expected(x, y)))) {
            falseLines++;
          }
          if (!isContour(color) && !within(x, y, (other) => filled(other) === filled(color))) {
            falseFill++;
          }
        }
      }
      expect({ falseLines, falseFill }).toEqual({ falseLines: 0, falseFill: 0 });
    });
  }
}

test('Scaled keeps the margin a wide gate reach needs at a high device pixel ratio', async () => {
  const s = await setup('sum', [0.5]);
  const direct = {
    ...s.request(0.5, contourOverlay),
    raster: { cssWidth: 16, cssHeight: 16, width: size, height: size },
    // Puts the ring about 9 device pixels past the window edge, inside the wide reach of this pixel ratio of 8.
    camera: { x: 0.5, y: 0.5, zoom: 2.28 },
  };
  await s.renderer.render(s.root, direct, () => s.texture.gpu);
  const expected = await bytesOf(s.texture);
  await s.renderer.render(s.root, { ...direct, scaledArt: 1 }, () => s.texture.gpu);
  expect(await bytesOf(s.texture)).toEqual(expected);
  expect(expected.some((byte, index) => index % 4 === 1 && byte > 33)).toBe(true);
});

test('going back to Direct frees the art texture, and a later Scaled draw works', async () => {
  const s = await setup('sum', [0.5]);
  const direct = s.request(0.5, { shading: 'heatmap' });
  await s.renderer.render(s.root, { ...direct, scaledArt: 0.5 }, () => s.texture.gpu);
  const scaled = await bytesOf(s.texture);
  await s.renderer.render(s.root, direct, () => s.texture.gpu);
  expect(s.renderer.stats.artFieldAllocations).toBe(1);
  await s.renderer.render(s.root, { ...direct, scaledArt: 0.5 }, () => s.texture.gpu);
  expect(s.renderer.stats.artFieldAllocations).toBe(2);
  expect(await bytesOf(s.texture)).toEqual(scaled);
});
