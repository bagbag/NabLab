import type { Texture } from 'vgpu/core';
import { afterEach, expect, test } from 'vite-plus/test';

import { influenceSizeGain, sourceFormulas } from '../../field';
import { createLook, passLook, patchLook, type PassLook } from '../../looks';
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
import { createOrderedFieldProgram, prepareFieldProgram } from '../../runtime/field-plan';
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
const owned: Texture[] = [];
afterEach(() => {
  renderer?.dispose();
  evaluator?.dispose();
  owned.splice(0).forEach((texture) => texture.destroy());
  context?.dispose();
  context = renderer = evaluator = undefined;
});

const base = (id: string) => ({ ...scalarObjectDefaults(id), motion: { mode: 'still' as const } });
const blobSize = 1.5,
  blobGain = 0.3;
const vortexSize = 0.3,
  vortexGain = 0.3;
// Two unequal wells, so falling ribbons swing around them rather than only plunge through one.
const wells = [
  { x: 0.42, y: 0.5, size: 0.15, gain: -1 },
  { x: 0.6, y: 0.53, size: 0.1, gain: -0.6 },
] as const;
const wellValue = (u: number, v: number) =>
  wells.reduce(
    (sum, well) =>
      sum + well.gain * Math.exp(-(((u - well.x) / well.size) ** 2 + ((v - well.y) / well.size) ** 2)),
    0,
  );
// One mass well as Falling wells draws it: size 0.1, softness 0.4, so its core is 0.04 world.
const massWell = { x: 0.5, y: 0.5, size: 0.1, softness: 0.4 } as const;
type Wells = 'none' | 'gaussian' | 'mass';
function document(vortex = false, welled: Wells = 'none'): FieldDocument {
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
  const painted: ScalarFieldObject = {
    ...base('painted'),
    kind: 'field',
    gain: 1,
    offset: 0,
    producer: { kind: 'painted', samples: 2, values: [0, 0, 0, 0] },
  };
  const blob = {
    ...base('blob'),
    frame: { x: 0.5, y: 0.5, size: blobSize, rotation: 0 },
    kind: 'field',
    gain: blobGain,
    offset: 0,
    producer: { kind: 'influence', formula: 'blob', code: '', softness: 0.12 },
  } as ScalarFieldObject;
  const swirler = {
    ...base('vortex'),
    frame: { x: 0.5, y: 0.5, size: vortexSize, rotation: 0 },
    kind: 'field',
    gain: vortexGain,
    offset: 0,
    producer: { kind: 'influence', formula: 'vortex', code: '', softness: 0.12 },
  } as ScalarFieldObject;
  return {
    format: 'nablab',
    version: 2,
    root: group(
      'document',
      [
        painted,
        group(
          'living',
          [
            group(
              'aggregate',
              welled === 'mass'
                ? [
                    {
                      ...blob,
                      id: 'mass-well',
                      frame: { x: massWell.x, y: massWell.y, size: massWell.size, rotation: 0 },
                      gain: 1,
                      producer: { kind: 'influence', formula: 'well', code: '', softness: massWell.softness },
                    } as ScalarFieldObject,
                  ]
                : welled === 'gaussian'
                  ? wells.map(
                      (well, at) =>
                        ({
                          ...blob,
                          id: `well-${at}`,
                          frame: { x: well.x, y: well.y, size: well.size, rotation: 0 },
                          gain: well.gain,
                        }) as ScalarFieldObject,
                    )
                  : vortex
                    ? [blob, swirler]
                    : [blob],
              true,
            ),
          ],
          false,
        ),
      ],
      false,
    ),
  };
}
const value = (u: number, v: number) =>
  blobGain * Math.exp(-(((u - 0.5) / blobSize) ** 2 + ((v - 0.5) / blobSize) ** 2));
const decode = (encoded: number) =>
  encoded <= 0.04045 ? encoded / 12.92 : ((encoded + 0.055) / 1.055) ** 2.4;
const encode = (linear: number) =>
  linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055;
function viridis(at: number, channel: number) {
  const position = Math.min(1, Math.max(0, at)) * 255,
    low = Math.min(254, Math.floor(position)),
    { rgba } = fieldPalette('viridis');
  return (
    255 *
    encode(
      decode(rgba[low * 4 + channel] / 255) * (low + 1 - position) +
        decode(rgba[(low + 1) * 4 + channel] / 255) * (position - low),
    )
  );
}

const size = 256;
async function setup(nodes = 9, vortex = false, welled: Wells = 'none') {
  context = await createWebGpuContext();
  renderer = await createFieldWebGpuView(context);
  evaluator = createFieldWebGpu(context);
  const fields = document(vortex, welled),
    roles = { painted: 'painted', living: 'living', scalarAggregate: 'aggregate' },
    index = validateFieldDocument(fields, roles),
    ref = { object: 'aggregate', output: 'value' } as const,
    program = createOrderedFieldProgram(fields, index, roles, 'living', [
      { ref, lattice: squareLattice(nodes) },
    ]),
    prepared = prepareFieldProgram(program, fields, createSpatialState(fields.root), []);
  await evaluator.evaluate(prepareFieldWgsl(prepared));
  const root = evaluator.output(0),
    preparation = prepareFieldDisplayWgsl(prepared, 0);
  const look = passLook(createLook('color-field'), ref).look;
  const request = (dither: boolean, raster = size, grid = false): FieldViewRequest => ({
    output: ref,
    look: {
      ...look,
      shading: 'heatmap',
      fieldScale: { ...look.fieldScale, palette: 'viridis', boost: 0 },
      lineScale: { ...look.lineScale, palette: 'viridis', boost: 0 },
      overlays: { ...look.overlays, grid, points: false, contour: false },
    },
    colorBounds: { min: 0, max: 1 },
    camera: { x: 0.5, y: 0.5, zoom: 1 },
    raster: { cssWidth: raster, cssHeight: raster, width: raster, height: raster },
    dither,
    analyticDisplay: { root, preparation, parameters: evaluator!.parameters(), sources: [] },
  });
  const draw = async (input: FieldViewRequest) => {
    const texture = context!.device.createTexture({
      kind: '2d',
      size: [input.raster.width, input.raster.height],
      format: context!.capabilities.canvasFormat,
      usage: ['copy_dst', 'copy_src', 'render_attachment'],
    });
    owned.push(texture);
    await renderer!.render(root, input, () => texture.gpu);
    return new Uint8Array(await texture.read({ mipLevel: 0, region: 'all' }));
  };
  return { request, draw, ref };
}

test('dither brings a slow ramp close to its true value on average, and repeats exactly', async () => {
  const { request, draw } = await setup();
  const transform = createViewTransform(request(false).camera, request(false).raster);
  const blockError = (bytes: Uint8Array) => {
    let worst = 0;
    for (let by = 0; by + 16 <= size; by += 16) {
      for (let bx = 0; bx + 16 <= size; bx += 16) {
        for (let channel = 0; channel < 3; channel++) {
          let sum = 0;
          for (let y = by; y < by + 16; y++) {
            for (let x = bx; x < bx + 16; x++) {
              const world = viewCssToWorld(transform, { x: x + 0.5, y: y + 0.5 });
              sum += bytes[(y * size + x) * 4 + channel] - viridis(value(world.x, world.y), channel);
            }
          }
          worst = Math.max(worst, Math.abs(sum / 256));
        }
      }
    }
    return worst;
  };
  const plain = await draw(request(false)),
    dithered = await draw(request(true)),
    again = await draw(request(true));
  expect(blockError(plain)).toBeGreaterThan(0.3);
  expect(blockError(dithered)).toBeLessThan(0.2);
  expect(dithered).toEqual(again);
  // Never more than a step from the undithered picture.
  plain.forEach((byte, i) => expect(Math.abs(byte - dithered[i])).toBeLessThanOrEqual(1));
});

test('a plain look shows the palette at the field value within its dither, and Bloom on would not', async () => {
  const { request, draw, ref } = await setup();
  const span = 0.3,
    plain = (bloom?: boolean): FieldViewRequest => {
      const input = request(true);
      return {
        ...input,
        colorBounds: { min: 0, max: span },
        look: { ...passLook(createLook('color-field'), ref).look, ...(bloom === undefined ? {} : { bloom }) },
      };
    };
  const transform = createViewTransform(plain().camera, plain().raster);
  // The largest gap, over every pixel and channel, between the frame and the palette at the field's value.
  const worst = (bytes: Uint8Array) => {
    let gap = 0;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const world = viewCssToWorld(transform, { x: x + 0.5, y: y + 0.5 });
        for (let channel = 0; channel < 3; channel++) {
          gap = Math.max(
            gap,
            Math.abs(bytes[(y * size + x) * 4 + channel] - viridis(value(world.x, world.y) / span, channel)),
          );
        }
      }
    }
    return gap;
  };
  // Dither moves a pixel by under one colour step; the rest of the allowance is the byte it rounds to.
  expect(worst(await draw(plain()))).toBeLessThan(1.5);
  expect(worst(await draw(plain(false)))).toBeLessThan(1.5);
  expect(worst(await draw(plain(true)))).toBeGreaterThan(3);
});

test('one scene frame serves every draw until the raster changes', async () => {
  const { request, draw } = await setup();
  const allocations = () => renderer!.stats.composeSceneAllocations;
  await draw(request(false));
  expect(allocations()).toBe(1);
  await draw(request(true));
  await draw(request(false));
  expect(allocations()).toBe(1);
  await draw(request(false, 128));
  expect(allocations()).toBe(2);
});

test('dither leaves a color already on a byte value there', async () => {
  const { request, draw } = await setup();
  const { rgba } = fieldPalette('viridis');
  for (const [colorBounds, entry] of [
    [{ min: 10, max: 20 }, 0],
    [{ min: -20, max: -10 }, 255],
  ] as const) {
    const bytes = await draw({ ...request(true), colorBounds });
    for (let i = 0; i < bytes.length; i += 4) {
      for (let channel = 0; channel < 3; channel++) {
        if (bytes[i + channel] !== rgba[entry * 4 + channel]) {
          expect(`pixel ${i / 4} channel ${channel}: ${bytes[i + channel]}`).toBe(
            `${rgba[entry * 4 + channel]}`,
          );
        }
      }
    }
  }
});

test('overlays draw over the encoded frame, leaving the rest of it alone', async () => {
  const { request, draw } = await setup();
  const art = await draw(request(true)),
    overlaid = await draw(request(true, size, true));
  let changed = 0;
  art.forEach((byte, i) => {
    if (byte !== overlaid[i]) {
      changed++;
    }
  });
  expect(changed).toBeGreaterThan(100);
  // Lines of a 9 by 9 grid cover a small part of the frame: a cleared frame would change nearly all of it.
  expect(changed).toBeLessThan(art.length / 2);
});

test('relief shades color by the angle of the surface to a light at the upper left, and leaves it alone when off', async () => {
  const { request, draw } = await setup();
  const span = 0.3;
  const lit = (
    camera: FieldViewRequest['camera'],
    relief?: boolean,
    reliefStrength?: number,
    max = span,
  ): FieldViewRequest => {
    const input = request(false);
    return {
      ...input,
      camera,
      colorBounds: { min: 0, max },
      look: {
        ...input.look,
        ...(relief === undefined ? {} : { relief }),
        ...(reliefStrength === undefined ? {} : { reliefStrength }),
      },
    };
  };
  const camera = { x: 0.5, y: 0.5, zoom: 1 };
  const flat = await draw(lit(camera));
  expect(await draw(lit(camera, false))).toEqual(flat);
  // Strength 0 is a flat surface: shade 1 everywhere.
  expect(await draw(lit(camera, true, 0))).toEqual(flat);
  const light = [-1, -1, 1.4].map((c) => c / Math.hypot(-1, -1, 1.4));
  for (const [view, strength] of [
    [camera, undefined],
    [{ x: 0.45, y: 0.55, zoom: 2 }, undefined],
    [camera, 1.5],
  ] as const) {
    const input = lit(view, true, strength),
      bytes = await draw(input),
      transform = createViewTransform(input.camera, input.raster),
      scale = (strength ?? 0.25) / span;
    let worst = 0,
      lighter = 0,
      darker = 0;
    for (let y = 8; y < size - 8; y += 3) {
      for (let x = 8; x < size - 8; x += 3) {
        const world = viewCssToWorld(transform, { x: x + 0.5, y: y + 0.5 }),
          field = value(world.x, world.y),
          slope = (-2 * field) / blobSize ** 2,
          gx = slope * (world.x - 0.5) * scale,
          gy = slope * (world.y - 0.5) * scale,
          length = Math.hypot(gx, gy, 1),
          lambert = (-gx * light[0] - gy * light[1] + light[2]) / length,
          shade = Math.min(1.5, Math.max(0.35, 0.35 + (0.65 * Math.max(lambert, 0)) / light[2]));
        for (let channel = 0; channel < 3; channel++) {
          const color = decode(viridis(field / span, channel) / 255) * shade,
            expected = 255 * encode(Math.min(1, color));
          worst = Math.max(worst, Math.abs(bytes[(y * size + x) * 4 + channel] - expected));
        }
        lighter += shade > 1.02 ? 1 : 0;
        darker += shade < 0.98 ? 1 : 0;
      }
    }
    expect(worst).toBeLessThan(2);
    expect(lighter).toBeGreaterThan(100);
    expect(darker).toBeGreaterThan(100);
  }
});

test('relief on a steep blob changes smoothly around the disc, with no hard split along the diagonal', async () => {
  const { request, draw } = await setup();
  // A color range 100 times narrower than the blob's height makes its flank steep at every strength.
  const input = request(false),
    bytes = await draw({
      ...input,
      colorBounds: { min: 0, max: 0.003 },
      look: { ...input.look, relief: true, reliefStrength: 2 },
    });
  const radius = 60,
    steps = 720,
    sum = (index: number) => bytes[index] + bytes[index + 1] + bytes[index + 2];
  const ring = Array.from({ length: steps }, (_, i) => {
    const angle = (2 * Math.PI * i) / steps;
    return sum(
      (Math.round(size / 2 + radius * Math.sin(angle)) * size +
        Math.round(size / 2 + radius * Math.cos(angle))) *
        4,
    );
  });
  let jump = 0;
  ring.forEach((brightness, i) => {
    jump = Math.max(jump, Math.abs(brightness - ring[(i + 1) % steps]));
  });
  // Lit and dark sides differ a lot, yet neighbouring pixels differ little.
  expect(Math.max(...ring) - Math.min(...ring)).toBeGreaterThan(150);
  expect(jump).toBeLessThan(40);
});

// The center node sits at the camera, so its pixel is the same world point at every zoom.
test('sample points grow and shrink with the cell between bounds, and fade out smoothly below them', async () => {
  const nodes = 33,
    { request, draw, ref } = await setup(nodes);
  const centre = size / 2,
    atZoom = (zoom: number, points: boolean): FieldViewRequest => {
      const input = request(false);
      return {
        ...input,
        camera: { x: 0.5, y: 0.5, zoom },
        scalarPolicy: {
          output: ref,
          threshold: 0.1,
          bounds: { min: 0, max: 1 },
          ambiguity: 'center',
        },
        look: { ...input.look, overlays: { ...input.look.overlays, points } },
      };
    };
  const oneCell = (zoom: number) => {
    const t = createViewTransform(atZoom(zoom, false).camera, atZoom(zoom, false).raster);
    return (
      1 /
      (nodes - 1) /
      (viewCssToWorld(t, { x: centre + 1, y: centre }).x - viewCssToWorld(t, { x: centre, y: centre }).x)
    );
  };
  // Zoom for a cell of this many CSS pixels.
  const zoomFor = (cell: number) => cell / oneCell(1);
  const measure = async (cell: number) => {
    const zoom = zoomFor(cell),
      [plain, dotted] = [await draw(atZoom(zoom, false)), await draw(atZoom(zoom, true))];
    let area = 0;
    const reach = 7;
    for (let y = centre - reach; y <= centre + reach; y++) {
      for (let x = centre - reach; x <= centre + reach; x++) {
        const at = (y * size + x) * 4;
        area +=
          plain[at] !== dotted[at] || plain[at + 1] !== dotted[at + 1] || plain[at + 2] !== dotted[at + 2]
            ? 1
            : 0;
      }
    }
    const at = (Math.floor(centre) * size + Math.floor(centre)) * 4;
    let change = 0;
    for (let channel = 0; channel < 3; channel++) {
      change += Math.abs(plain[at + channel] - dotted[at + channel]);
    }
    return { cell: oneCell(zoom), radius: Math.sqrt(area / Math.PI), change };
  };
  // Radius follows the cell between its floor and ceiling.
  const small = await measure(12),
    mid = await measure(25),
    large = await measure(60),
    huge = await measure(120);
  expect(small.radius).toBeGreaterThan(0.8);
  expect(mid.radius).toBeGreaterThan(small.radius + 0.5);
  expect(large.radius).toBeGreaterThan(mid.radius + 0.5);
  expect(huge.radius).toBeLessThan(large.radius + 1);
  expect(Math.abs(mid.radius - 3.1)).toBeLessThan(1);
  // Opacity falls to nothing with no step: neighbouring cell sizes differ by a small part of the full change.
  const full = (await measure(40)).change,
    fade: number[] = [];
  for (let cell = 3; cell <= 12.5; cell += 0.5) {
    fade.push((await measure(cell)).change / full);
  }
  expect(fade[0]).toBe(0);
  expect(fade.at(-1)!).toBeGreaterThan(0.9);
  expect(fade.some((alpha) => alpha > 0.1 && alpha < 0.9)).toBe(true);
  fade.forEach((alpha, i) => {
    if (i > 0) {
      expect(alpha - fade[i - 1]).toBeGreaterThanOrEqual(-0.05);
      expect(alpha - fade[i - 1]).toBeLessThan(0.25);
    }
  });
});

test('relief leaves colors that encode an angle alone', async () => {
  const { request, draw } = await setup();
  const input = request(false),
    direction = { ...input, look: { ...input.look, shading: 'direction' as const } };
  // The Look packs relief only where it applies (passLook), so a slope direction with Relief switched on draws as without.
  const slope = patchLook(createLook('slope'), { layers: { field: { relief: {} } } });
  const packed = passLook(slope, input.output).look;
  expect(packed.shading).toBe('direction');
  expect(await draw({ ...direction, look: { ...direction.look, relief: packed.relief } })).toEqual(
    await draw(direction),
  );
});

const threshold = 0.295;
function lined(
  input: FieldViewRequest,
  contourMode: 'field' | 'marching-squares',
  bloom?: boolean,
): FieldViewRequest {
  const bounds = { min: 0, max: 1 };
  return {
    ...input,
    contourMode,
    scalarPolicy: {
      output: input.output as Extract<FieldViewRequest['output'], { kind: 'scalar' }>,
      threshold,
      bounds,
      ambiguity: 'center',
    },
    look: {
      ...input.look,
      shading: 'shadingNone',
      overlays: { ...input.look.overlays, contour: true },
      ...(bloom === undefined ? {} : { bloom }),
    },
  };
}
// These tests need a strong glow, which is no longer the starting value.
const strongBloom = { bloomLine: 10, bloomField: 0.3, bloomThreshold: 0.1, bloomSpread: 30 };
const strong = (input: FieldViewRequest): FieldViewRequest => ({
  ...input,
  look: { ...input.look, ...strongBloom },
});
const green = (bytes: Uint8Array, width: number, x: number, y: number) => bytes[(y * width + x) * 4 + 1];

test.each(['field', 'marching-squares'] as const)(
  'the %s line takes the Look contour color, and teal without one',
  async (mode) => {
    const { request, draw } = await setup();
    const input = lined(request(false), mode);
    const teal = await draw(input);
    expect(await draw({ ...input, look: { ...input.look, contourColor: '#75f1d1' } })).toEqual(teal);
    const red = await draw({ ...input, look: { ...input.look, contourColor: '#ff0000' } });
    const row = size / 2;
    let line = size - 1;
    while (line > 0 && green(teal, size, line, row) < 120) {
      line--;
    }
    expect(line).toBeGreaterThan(row);
    const at = (row * size + line) * 4;
    expect(red[at]).toBeGreaterThan(teal[at] + 100);
    expect(green(red, size, line, row)).toBeLessThan(green(teal, size, line, row) - 100);
  },
);

test.each(['field', 'marching-squares'] as const)(
  'bloom makes the %s line glow, falling off with distance, and leaves far pixels exact',
  async (mode) => {
    const { request, draw } = await setup();
    const off = await draw(lined(request(false), mode));
    expect(await draw(lined(request(false), mode, false))).toEqual(off);
    const on = await draw(strong(lined(request(false), mode, true)));
    expect(await draw(strong(lined(request(false), mode, true)))).toEqual(on);
    const row = size / 2;
    let line = size - 1;
    while (line > 0 && green(off, size, line, row) < 120) {
      line--;
    }
    expect(line).toBeGreaterThan(row);
    const glow = (distance: number) =>
      green(on, size, line + distance, row) - green(off, size, line + distance, row);
    // The line's own emission: from its color's share of field bloom alone, a line this thin barely shows at all.
    expect(glow(8)).toBeGreaterThan(40);
    expect(glow(4)).toBeGreaterThan(glow(16));
    expect(glow(16)).toBeGreaterThan(0);
    // Bloom only adds.
    on.forEach((byte, i) => {
      if (byte < off[i]) {
        expect(`byte ${i}: ${byte}`).toBe(`at least ${off[i]}`);
      }
    });
    // The frame's corners are far past the blur of a line round its center.
    for (const [x, y] of [
      [0, 0],
      [size - 1, 0],
      [0, size - 1],
      [size - 1, size - 1],
    ]) {
      expect(green(on, size, x, y)).toBe(green(off, size, x, y));
    }
  },
);

// A heatmap with level rings and a threshold line, so every bloom setting has something to act on.
const glowing = (input: FieldViewRequest, look: Partial<FieldViewRequest['look']>): FieldViewRequest => {
  const base = lined(input, 'field', true);
  return {
    ...base,
    // The blob reads 0.27 to 0.3 on screen: colors and rings go there.
    colorBounds: { min: 0.26, max: 0.3 },
    scalarPolicy: { ...base.scalarPolicy!, bounds: { min: 0.26, max: 0.3 } },
    look: { ...base.look, shading: 'heatmap', levels: true, levelCount: 4, ...look },
  };
};
const differing = (a: Uint8Array, b: Uint8Array) => a.reduce((n, byte, i) => n + (byte === b[i] ? 0 : 1), 0);

test('each bloom setting changes the picture, and the defaults written out change nothing', async () => {
  const { request, draw } = await setup();
  const input = request(false);
  const base = await draw(glowing(input, {}));
  expect(
    await draw(
      glowing(input, {
        bloomLine: 2,
        bloomField: 0.05,
        bloomThreshold: 0.3,
        bloomSpread: 20,
        bloomTint: '#ffffff',
        bloomRings: 1,
        brightness: 1,
        brightnessAt: 'after',
      }),
    ),
  ).toEqual(base);
  const changes: Record<string, Partial<FieldViewRequest['look']>> = {
    'line strength': { bloomLine: 0 },
    'field strength': { bloomField: 1.5 },
    threshold: { bloomThreshold: 0.6 },
    spread: { bloomSpread: 6 },
    tint: { bloomTint: '#ff0000' },
    'level ring strength': { bloomRings: 0 },
    'brightness after': { brightness: 0.5 },
    'brightness before': { brightness: 0.5, brightnessAt: 'before' },
  };
  for (const [name, change] of Object.entries(changes)) {
    expect(differing(await draw(glowing(input, change)), base), name).toBeGreaterThan(500);
  }
});

test('a tinted glow adds only its own color, and brightness scales the picture', async () => {
  const { request, draw } = await setup();
  const input = request(false);
  const base = await draw(glowing(input, {})),
    off = await draw({ ...glowing(input, {}), look: { ...glowing(input, {}).look, bloom: false } }),
    red = await draw(glowing(input, { bloomTint: '#ff0000' }));
  let redGlow = 0;
  for (let i = 0; i < base.length; i += 4) {
    expect(red[i + 1]).toBe(off[i + 1]);
    expect(red[i + 2]).toBe(off[i + 2]);
    redGlow += red[i] - off[i];
  }
  expect(redGlow).toBeGreaterThan(1000);
  const dim = await draw(glowing(input, { bloomLine: 0, bloomField: 0, brightness: 0.5 }));
  const flat = await draw(glowing(input, { bloomLine: 0, bloomField: 0 }));
  // Brightness still acts with Bloom off.
  const dimOff = await draw(glowing(input, { bloom: false, brightness: 0.5 }));
  expect(differing(dimOff, off)).toBeGreaterThan(1000);
  const at = (y: number) => (y * size + size / 2) * 4 + 1;
  for (const y of [40, 100, 160]) {
    const expected = 255 * encode(decode(flat[at(y)] / 255) * 0.5);
    expect(Math.abs(dim[at(y)] - expected)).toBeLessThan(2);
  }
});

test('dragging a bloom setting compiles no pipeline', async () => {
  const { request, draw } = await setup();
  const input = request(false);
  await draw(glowing(input, {}));
  const gpu = context!.device.gpu;
  let compiled = 0;
  const create = gpu.createRenderPipelineAsync.bind(gpu);
  gpu.createRenderPipelineAsync = ((...args: Parameters<typeof create>) => {
    compiled++;
    return create(...args);
  }) as typeof create;
  try {
    for (const bloomLine of [2, 5, 8, 20]) {
      await draw(glowing(input, { bloomLine, bloomSpread: 10 + bloomLine, brightness: 1 + bloomLine / 20 }));
    }
  } finally {
    gpu.createRenderPipelineAsync = create;
  }
  expect(compiled).toBe(0);
});

test('the glow of a line keeps its size on screen at a higher device pixel ratio', async () => {
  const { request, draw } = await setup();
  const tail = async (scale: number) => {
    const raster = { cssWidth: size, cssHeight: size, width: size * scale, height: size * scale };
    const input = { ...request(false), raster };
    const off = await draw(lined(input, 'field')),
      on = await draw(strong(lined(input, 'field', true)));
    const width = size * scale,
      row = width / 2;
    let line = width - 1;
    while (line > 0 && green(off, width, line, row) < 120) {
      line--;
    }
    const at = (css: number) =>
      green(on, width, line + css * scale, row) - green(off, width, line + css * scale, row);
    return at(32) / at(8);
  };
  // The tail, where a chain of fixed depth would run out: its reach is fixed in device pixels, so at four times the
  // pixels it would stop a quarter of the way out.
  const one = await tail(1),
    four = await tail(4);
  expect(one).toBeGreaterThan(0.1);
  expect(four / one).toBeGreaterThan(0.5);
  expect(four / one).toBeLessThan(2);
});

test('bloom keeps one chain until the raster changes, and off allocates none', async () => {
  const { request, draw } = await setup();
  const allocations = () => renderer!.stats.composeBloomAllocations;
  await draw(lined(request(false), 'field'));
  expect(allocations()).toBe(0);
  await draw(lined(request(false), 'field', true));
  await draw(lined(request(true), 'field', true));
  expect(allocations()).toBe(1);
  await draw(lined(request(false, 128), 'field', true));
  expect(allocations()).toBe(2);
});

test('a new scene frame that keeps the chain size draws from the new frame', async () => {
  const { request, draw } = await setup();
  await draw(lined(request(false), 'field', true));
  // 256 and 255 both halve to a chain of 128.
  const smaller = lined(request(false, size - 1), 'field', true);
  const first = await draw(smaller);
  expect(renderer!.stats.composeSceneAllocations).toBe(2);
  expect(renderer!.stats.composeBloomAllocations).toBe(1);
  expect(await draw(smaller)).toEqual(first);
});

const particleSpan = 0.3;
function particled(
  input: FieldViewRequest,
  simulationTime: number,
  on: boolean | undefined = true,
): FieldViewRequest {
  return {
    ...input,
    simulationTime,
    colorBounds: { min: 0, max: particleSpan },
    // The base Look is plain, which sets no swirl (fx-ktv); these tests step with the slope default's turn.
    look: {
      ...input.look,
      ribbonSwirl: (Math.atan(0.8) * 180) / Math.PI,
      ...(on === undefined ? {} : { particles: on }),
    },
  };
}
/** Each particle's newest run of one path, oldest point first; born when it reaches back to its birth. */
async function newestPaths() {
  const { values, count, points, head } = await particleRing();
  const point = (id: number, back: number) => (id * points + ((head - back + points) % points)) * 4;
  return Array.from({ length: count }, (_, id) => {
    const path: [number, number][] = [];
    let born = false;
    for (let back = 0; back < points && !born; back++) {
      const at = point(id, back);
      if (back > 0 && values[at + 3] !== values[point(id, back - 1) + 3] - 1) {
        break;
      }
      path.unshift([values[at], values[at + 1]]);
      born = values[at + 3] === 1;
    }
    return { path, born };
  });
}
/** Velocity at a path point by the 5-point central difference, accurate to the slice to the fourth. */
function pathVelocity(path: readonly (readonly [number, number])[], at: number, slice: number) {
  return [0, 1].map(
    (axis) =>
      (path[at - 2][axis] - 8 * path[at - 1][axis] + 8 * path[at + 1][axis] - path[at + 2][axis]) /
      (12 * slice),
  );
}
function zoomed(input: FieldViewRequest, zoom: number): FieldViewRequest {
  return { ...input, camera: { ...input.camera, zoom } };
}
async function particleRing() {
  const { ring, count, points, head } = renderer!.inspectParticles()!;
  const device = context!.device.gpu,
    staging = device.createBuffer({
      size: ring.size,
      usage: 8 | 1,
    }),
    encoder = device.createCommandEncoder();
  encoder.copyBufferToBuffer(ring, 0, staging, 0, ring.size);
  device.queue.submit([encoder.finish()]);
  await staging.mapAsync(1);
  const values = new Float32Array(staging.getMappedRange().slice(0));
  staging.destroy();
  return { values, count, points, head };
}

// One classic RK4 step of h from (x, y) through a motion per unit of step, as the particle shader advances.
function advanceRk4(x: number, y: number, h: number, motion: (x: number, y: number) => [number, number]) {
  const k1 = motion(x, y),
    k2 = motion(x + 0.5 * h * k1[0], y + 0.5 * h * k1[1]),
    k3 = motion(x + 0.5 * h * k2[0], y + 0.5 * h * k2[1]),
    k4 = motion(x + h * k3[0], y + h * k3[1]);
  return [
    x + (h / 6) * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]),
    y + (h / 6) * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]),
  ];
}

test('a particle step follows the field gradient, turned by the swirl, at a length that divides by zoom', async () => {
  const { request, draw } = await setup();
  for (const zoom of [1, 4]) {
    for (let frame = 0; frame < 12; frame++) {
      await draw(zoomed(particled(request(false), frame / 60), zoom));
    }
    const { values, count, points, head } = await particleRing();
    const swirl = Math.atan(0.8),
      probe = 0.002 / zoom;
    let compared = 0,
      moved = 0;
    for (let id = 0; id < count; id++) {
      const before = (id * points + ((head + points - 1) % points)) * 4,
        after = (id * points + head) * 4;
      // Past 1, w counts the steps of the path.
      if (values[after + 3] < 2) {
        continue;
      }
      const [x, y] = [values[before], values[before + 1]];
      const motion = (u: number, v: number): [number, number] => {
        const gx = (value(u + probe, v) - value(u - probe, v)) / (2 * probe),
          gy = (value(u, v + probe) - value(u, v - probe)) / (2 * probe),
          size = Math.hypot(gx, gy),
          speed = Math.min(1, (1.2 * size) / particleSpan) / size;
        return [
          (gx * Math.cos(swirl) - gy * Math.sin(swirl)) * speed,
          (gx * Math.sin(swirl) + gy * Math.cos(swirl)) * speed,
        ];
      };
      const [ax, ay] = advanceRk4(x, y, 0.0065 / zoom, motion),
        [vx, vy] = [ax - x, ay - y];
      expect(values[after] - x).toBeCloseTo(vx, 5);
      expect(values[after + 1] - y).toBeCloseTo(vy, 5);
      compared++;
      moved += Math.hypot(vx, vy) > 1e-4 / zoom ? 1 : 0;
    }
    expect(compared).toBeGreaterThan(count / 2);
    expect(moved).toBeGreaterThan(count / 4);
  }
});

test('particles swirl around a vortex source on top of the gradient step', async () => {
  const { request, draw } = await setup(9, true);
  for (let frame = 0; frame < 12; frame++) {
    await draw(particled(request(false), frame / 60));
  }
  const { values, count, points, head } = await particleRing();
  // The vortex has no wave phase here: prepared time is 0.
  const field = (u: number, v: number) => {
    const x = (u - 0.5) / vortexSize,
      y = (v - 0.5) / vortexSize,
      r = Math.hypot(x, y);
    return (
      value(u, v) + vortexGain * Math.exp(-r * r) * (0.35 + 0.65 * Math.cos(3 * Math.atan2(y, x) + 6 * r))
    );
  };
  const turn = Math.atan(0.8),
    probe = 0.002;
  let compared = 0,
    swirled = 0;
  for (let id = 0; id < count; id++) {
    const before = (id * points + ((head + points - 1) % points)) * 4,
      after = (id * points + head) * 4;
    if (values[after + 3] < 2) {
      continue;
    }
    const [x, y] = [values[before], values[before + 1]];
    const motion = (u: number, v: number): [number, number] => {
      const gx = (field(u + probe, v) - field(u - probe, v)) / (2 * probe),
        gy = (field(u, v + probe) - field(u, v - probe)) / (2 * probe),
        size = Math.hypot(gx, gy),
        speed = Math.min(1, (1.2 * size) / particleSpan) / size,
        dx = u - 0.5,
        dy = v - 0.5,
        ring =
          (vortexGain * Math.exp(-(dx * dx + dy * dy) / vortexSize ** 2) * 1.4) /
          (Math.hypot(dx, dy) + 0.015);
      return [
        (gx * Math.cos(turn) - gy * Math.sin(turn)) * speed - dy * ring,
        (gx * Math.sin(turn) + gy * Math.cos(turn)) * speed + dx * ring,
      ];
    };
    const [ax, ay] = advanceRk4(x, y, 0.0065, motion);
    expect(values[after] - x).toBeCloseTo(ax - x, 5);
    expect(values[after + 1] - y).toBeCloseTo(ay - y, 5);
    compared++;
    const at = Math.hypot(x - 0.5, y - 0.5),
      ring = (vortexGain * Math.exp(-(at * at) / vortexSize ** 2) * 1.4) / (at + 0.015);
    swirled += at * ring * 0.0065 > 5e-4 ? 1 : 0;
  }
  expect(compared).toBeGreaterThan(count / 2);
  expect(swirled).toBeGreaterThan(50);
});

test('particles spawn past the view edge, with the density inside the view kept', async () => {
  const { request, draw } = await setup();
  await draw(particled(request(false), 0));
  const { values, count, points, head } = await particleRing();
  let inside = 0,
    outside = 0;
  for (let id = 0; id < count; id++) {
    const at = (id * points + head) * 4;
    expect(values[at + 3]).toBe(1);
    // The view covers 0 to 1 in x and y; 1.24 on each half extent reaches -0.12 to 1.12.
    for (const axis of [values[at], values[at + 1]]) {
      expect(axis).toBeGreaterThanOrEqual(-0.12);
      expect(axis).toBeLessThanOrEqual(1.12);
    }
    const seen = [values[at], values[at + 1]].every((axis) => axis >= 0 && axis <= 1);
    inside += seen ? 1 : 0;
    outside += seen ? 0 : 1;
  }
  // 1400 over 1.54 times the area is about 909 in view, as 900 over the view was.
  expect(inside).toBeGreaterThan(830);
  expect(inside).toBeLessThan(990);
  expect(outside).toBeGreaterThan(300);
});

// Particle 0 onward each get one segment across a grid of the view, so the ring holds only what a test sets. It sits
// just behind the newest, which a fraction of a step cuts short.
async function lightSegments(
  request: (dither: boolean, raster?: number) => FieldViewRequest,
  draw: (input: FieldViewRequest) => Promise<Uint8Array>,
  zoom: number,
  length: number,
  w: number,
  tail = 40,
) {
  const raster = 1024,
    zoomedFrame = zoomed(particled(request(false, raster), 0), zoom),
    frame = { ...zoomedFrame, look: { ...zoomedFrame.look, ribbonTail: tail } };
  await draw(frame);
  const { ring, points, head } = renderer!.inspectParticles()!;
  const lit = async (segments: boolean) => {
    const data = new Float32Array(ring.size / 4);
    for (let row = 0; row < 20 && segments; row++) {
      for (let column = 0; column < 10; column++) {
        const id = row * 10 + column,
          x = 0.4 + column * 0.02 + ((id * 0.37) % 1) * 0.001,
          y = 0.4 + row * 0.01 + ((id * 0.61) % 1) * 0.001,
          newest = (id * points + ((head + points - 1) % points)) * 4,
          older = (id * points + ((head + points - 2) % points)) * 4;
        data.set([x, y, 1, w], newest);
        data.set([x - length, y, 1, w - 1], older);
      }
    }
    context!.device.gpu.queue.writeBuffer(ring, 0, data);
    return draw(frame);
  };
  const empty = await lit(false),
    drawn = await lit(true);
  let sum = 0;
  drawn.forEach((byte, i) => {
    sum += Math.abs(byte - empty[i]);
  });
  return sum;
}

test('a segment shorter than a full step on screen is dimmer, and a full step is as bright at every zoom', async () => {
  const { request, draw } = await setup();
  const wholes: number[] = [];
  for (const zoom of [1, 4]) {
    const full = 0.0065 / zoom,
      whole = await lightSegments(request, draw, zoom, full, 40),
      half = await lightSegments(request, draw, zoom, full / 2, 40);
    expect(whole).toBeGreaterThan(0);
    // Half the length lights half as many pixels, and dims them by half again.
    expect(half / whole).toBeLessThan(0.35);
    expect(half / whole).toBeGreaterThan(0.15);
    wholes.push(whole);
  }
  // A full step spans the same CSS pixels at any zoom, so it fades by the same amount, which is not at all.
  expect(wholes[1] / wholes[0]).toBeGreaterThan(0.8);
  expect(wholes[1] / wholes[0]).toBeLessThan(1.25);
});

test('a particle fades in over its first 12 steps', async () => {
  const { request, draw } = await setup();
  const full = 0.0065,
    grown = await lightSegments(request, draw, 1, full, 40),
    twelve = await lightSegments(request, draw, 1, full, 13),
    newborn = await lightSegments(request, draw, 1, full, 2);
  expect(twelve / grown).toBeGreaterThan(0.9);
  expect(newborn / grown).toBeLessThan(0.2);
});

test('the newest step of a ribbon draws at full opacity whatever the tail, so short tails stay visible', async () => {
  const { request, draw } = await setup();
  const full = 0.0065,
    long = await lightSegments(request, draw, 1, full, 40, 40);
  for (const tail of [2, 3, 10]) {
    const ratio = (await lightSegments(request, draw, 1, full, 40, tail)) / long;
    expect(ratio, `tail ${tail}`).toBeGreaterThan(0.95);
    expect(ratio, `tail ${tail}`).toBeLessThan(1.05);
  }
});

test('each ribbon setting changes the ribbons drawn from the same history', async () => {
  const { request, draw } = await setup();
  // A fresh renderer per run replays the same spawns, so only the setting can make a difference.
  const run = async (settings: Partial<PassLook>) => {
    renderer!.dispose();
    renderer = await createFieldWebGpuView(context!);
    let image = new Uint8Array();
    for (let frame = 0; frame < 12; frame++) {
      const input = particled(request(false), frame / 60);
      // A narrow color range steepens the slope past the even pace, where true speed differs.
      image = await draw({
        ...input,
        colorBounds: { min: 0, max: 0.05 },
        look: { ...input.look, ...settings },
      });
    }
    return image;
  };
  const plain = await run({});
  expect(await run({})).toEqual(plain);
  const bloomed = await run({ bloom: true }),
    fallen = await run({ ribbonFollow: 'fall' });
  const rows: readonly (readonly [Partial<PassLook>, Uint8Array])[] = [
    [{ ribbonFollow: 'true' }, plain],
    [{ ribbonSpeed: 2 }, plain],
    [{ ribbonCount: 500 }, plain],
    [{ ribbonTail: 10 }, plain],
    [{ ribbonWidth: 3 }, plain],
    [{ ribbonOpacity: 0.2 }, plain],
    [{ ribbonLifetime: 0.4 }, plain],
    [{ ribbonColoring: 'speed' }, plain],
    [{ ribbonColoring: 'single', ribbonColor: '#ff0000' }, plain],
    [{ ribbonSwirl: 90 }, plain],
    [{ bloom: true, ribbonGlow: 1 }, bloomed],
    [{ ribbonFollow: 'fall' }, plain],
    [{ ribbonFollow: 'fall', ribbonStrength: 100 }, fallen],
  ];
  for (const [settings, baseline] of rows) {
    expect(await run(settings), JSON.stringify(settings)).not.toEqual(baseline);
  }
  // Seventeen renderers compile slowly in Firefox.
}, 90_000);

test('ribbons are born at the chosen start: random, sources, the point, the line, and random without sources', async () => {
  const { request, draw } = await setup();
  // The first frame births every particle, so the newest point of each is where its ribbon starts.
  const births = async (
    settings: Partial<PassLook>,
    sources?: readonly (readonly [number, number])[],
    zoom = 1,
  ) => {
    renderer!.dispose();
    renderer = await createFieldWebGpuView(context!);
    await draw({
      ...zoomed(particled(request(false), 0), zoom),
      look: { ...particled(request(false), 0).look, ...settings },
      ...(sources ? { sources } : {}),
    });
    const { values, count, points, head } = await particleRing();
    return Array.from({ length: count }, (_, id) => {
      const at = (id * points + head) * 4;
      return [values[at], values[at + 1]] as const;
    });
  };
  const near = (a: readonly [number, number], b: readonly [number, number]) =>
    Math.hypot(a[0] - b[0], a[1] - b[1]);
  // A ring of 0.5 to 1 times the 0.02 spread, which divides by zoom.
  const inRing = (at: readonly [number, number], center: readonly [number, number], zoom = 1) =>
    near(at, center) > 0.01 / zoom - 1e-5 && near(at, center) < 0.02 / zoom + 1e-5;

  const random = await births({}),
    xs = random.map((at) => at[0]);
  // Over the whole view, grown by 24%.
  expect(Math.min(...xs)).toBeLessThan(-0.05);
  expect(Math.max(...xs)).toBeGreaterThan(1.05);

  const point = [0.3, 0.6] as const;
  const atPoint = await births({ ribbonStart: 'point', ribbonPoint: point });
  expect(atPoint.every((at) => inRing(at, point))).toBe(true);
  expect(
    (await births({ ribbonStart: 'point', ribbonPoint: point }, undefined, 2)).every((at) =>
      inRing(at, point, 2),
    ),
  ).toBe(true);

  const [from, to] = [
    [0.2, 0.3],
    [0.8, 0.7],
  ] as const;
  const alongLine = await births({ ribbonStart: 'line', ribbonLine: [from, to] }),
    length = near(from, to);
  const along = alongLine.map(
    (at) => ((at[0] - from[0]) * (to[0] - from[0]) + (at[1] - from[1]) * (to[1] - from[1])) / length ** 2,
  );
  // On the segment, and spread along all of it.
  expect(
    alongLine.every(
      (at, i) =>
        near(at, [from[0] + along[i] * (to[0] - from[0]), from[1] + along[i] * (to[1] - from[1])]) < 1e-5,
    ),
  ).toBe(true);
  expect(Math.min(...along)).toBeGreaterThanOrEqual(0);
  expect(Math.max(...along)).toBeLessThanOrEqual(1);
  expect(Math.max(...along) - Math.min(...along)).toBeGreaterThan(0.9);

  const sources = [
    [0.25, 0.25],
    [0.75, 0.5],
  ] as const;
  const fromSources = await births({ ribbonStart: 'sources' }, sources);
  expect(fromSources.every((at) => sources.some((source) => inRing(at, source)))).toBe(true);
  for (const source of sources) {
    expect(fromSources.filter((at) => inRing(at, source)).length).toBeGreaterThan(fromSources.length * 0.3);
  }

  // A scene without sources starts them at random, exactly as an unset start does.
  expect(await births({ ribbonStart: 'sources' }, [])).toEqual(random);
  expect(await births({ ribbonStart: 'sources' })).toEqual(random);
}, 90_000);

test('source-frame ring births use the source velocity in the first fall step', async () => {
  const { request, draw } = await setup(9, false, 'mass'),
    center = [0.5, 0.5] as const,
    sourceVelocity = [0.14, -0.06] as const;
  const paths = async (velocity: readonly [number, number], sourceFrame = true, zoom = 1) => {
    renderer!.dispose();
    renderer = await createFieldWebGpuView(context!);
    for (const time of [0, 1 / 60]) {
      const input = zoomed(particled(request(false, 32), time), zoom);
      await draw({
        ...input,
        look: {
          ...input.look,
          ribbonFollow: 'fall',
          ribbonBirth: { kind: 'orbit', sense: 1 },
          ribbonStart: 'sources',
          ...(sourceFrame ? { ribbonSourceRing: { inner: 0.08, outer: 0.15 } } : {}),
          ribbonTail: 8,
          ribbonLifetime: 10,
        },
        sources: [[...center, ...velocity]],
      });
    }
    return newestPaths().then((runs) => runs.filter(({ born, path }) => born && path.length > 1));
  };
  const still = await paths([0, 0]),
    moving = await paths(sourceVelocity);
  expect(await paths([0, 0], false)).toEqual(await paths(sourceVelocity, false));
  const zoomedRing = await paths([0, 0], true, 2);
  expect(zoomedRing.length).toBeGreaterThan(20);
  expect(
    zoomedRing.every(({ path }) => {
      const [x, y] = path[0];
      const radius = Math.hypot(x - center[0], y - center[1]);
      return radius >= 0.08 - 1e-5 && radius <= 0.15 + 1e-5;
    }),
  ).toBe(true);
  expect(still.length).toBeGreaterThan(20);
  expect(moving).toHaveLength(still.length);
  for (const [index, { path: withMotion }] of moving.entries()) {
    const withoutMotion = still[index].path,
      birth = withMotion[0],
      start = withoutMotion[0],
      radius = Math.hypot(birth[0] - center[0], birth[1] - center[1]);
    expect(birth).toEqual(start);
    expect(radius).toBeGreaterThanOrEqual(0.08 - 1e-5);
    expect(radius).toBeLessThanOrEqual(0.15 + 1e-5);
    expect(withMotion[1][0] - birth[0] - (withoutMotion[1][0] - start[0])).toBeCloseTo(
      sourceVelocity[0] / 60,
      4,
    );
    expect(withMotion[1][1] - birth[1] - (withoutMotion[1][1] - start[1])).toBeCloseTo(
      sourceVelocity[1] / 60,
      4,
    );
  }
}, 90_000);

test('a falling ribbon orbiting two wells keeps its energy', async () => {
  const { request, draw } = await setup(9, false, 'gaussian');
  const strength = 3,
    slice = 1 / 60,
    tail = 120;
  // 150 steps, about four turns at the deeper well's 0.4 s period; lives of 10 s outlast them. A small raster
  // keeps 151 draws quick in Firefox; particles move in world units, whatever it is.
  for (let frame = 0; frame <= 150; frame++) {
    const input = particled(request(false, 32), frame / 60);
    await draw({
      ...input,
      look: {
        ...input.look,
        ribbonFollow: 'fall',
        ribbonStrength: strength,
        ribbonTail: tail,
        ribbonLifetime: 10,
      },
    });
  }
  let orbits = 0,
    drift = 0,
    launch = 0;
  for (const { path, born } of await newestPaths()) {
    // A path born in view starts at rest, so its first step is at most its force times the slice squared.
    if (born && path.length > 1) {
      launch = Math.max(launch, Math.hypot(path[1][0] - path[0][0], path[1][1] - path[0][1]));
    }
    if (path.length < 100) {
      continue;
    }
    const energies = path.slice(2, -2).map(([x, y], at) => {
      const [vx, vy] = pathVelocity(path, at + 2, slice);
      return 0.5 * (vx * vx + vy * vy) + strength * wellValue(x, y);
    });
    const travel = path
      .slice(1)
      .reduce((sum, [x, y], at) => sum + Math.hypot(x - path[at][0], y - path[at][1]), 0);
    // Bound deep in the wells (below a third of the deeper well's depth) and swinging: still particles keep their
    // energy too. Measured: 69 such paths, each travelling 0.38 to 2.7 world units.
    if (energies[0] > -strength / 3 || travel < 0.2) {
      continue;
    }
    drift = Math.max(drift, ...energies.map((energy) => Math.abs(energy - energies[0])));
    orbits++;
  }
  expect(orbits).toBeGreaterThan(40);
  // Measured 0.0056; a respawn keeping its old velocity would step by its whole speed.
  expect(launch).toBeLessThan(0.01);
  // Within 1% of the deeper well's depth, where explicit Euler drifts past 100%. Measured 0.33%; a 3-point
  // velocity reads 2% here, its own error at the substeps' accuracy (fx-1ivqm).
  expect(drift).toBeLessThan(0.01 * strength);
}, 60_000);

test.each([
  ['along an axis', 0],
  ['diagonally', 45],
])(
  'a falling ribbon plunging %s through a mass well core swings through and keeps its energy (fx-1ivqm)',
  async (_, degrees) => {
    const { request, draw } = await setup(9, false, 'mass');
    const slice = 1 / 60,
      angle = (degrees * Math.PI) / 180,
      start = [massWell.x + 0.2 * Math.cos(angle), massWell.y + 0.2 * Math.sin(angle)] as const;
    const formula = sourceFormulas.find(({ id }) => id === 'well')!.evaluate,
      gain = influenceSizeGain('well', massWell.size),
      potential = (x: number, y: number) =>
        gain *
        formula((x - massWell.x) / massWell.size, (y - massWell.y) / massWell.size, 0, massWell.softness),
      depth = -potential(massWell.x, massWell.y);
    // Births at rest on a ring round the point fall straight through the core, the closest pass there is, and
    // reach the far side about 0.7 s later. 118 steps cover the swing out to the far side's turn, and the tail
    // (at most 120) still holds their births.
    for (let frame = 0; frame <= 118; frame++) {
      const input = particled(request(false, 32), frame / 60);
      await draw({
        ...input,
        look: {
          ...input.look,
          ribbonFollow: 'fall',
          ribbonStrength: 1,
          ribbonStart: 'point',
          ribbonPoint: start,
          ribbonTail: 120,
          ribbonLifetime: 10,
        },
      });
    }
    const distance = ([x, y]: readonly [number, number]) => Math.hypot(x - massWell.x, y - massWell.y);
    let swings = 0,
      drift = 0;
    for (const { path, born } of await newestPaths()) {
      if (!born || path.length < 90) {
        continue;
      }
      const birth = potential(...path[0]);
      // Through the core: on the far side of the well from its birth.
      const [bx, by] = [path[0][0] - massWell.x, path[0][1] - massWell.y];
      expect(path.some(([x, y]) => (x - massWell.x) * bx + (y - massWell.y) * by < -0.01)).toBe(true);
      // Velocity from 1/60 s samples is only good a few cores out, where the path is gentle.
      for (let at = 2; at + 2 < path.length; at++) {
        if (path.slice(at - 2, at + 3).some((point) => distance(point) < 0.1)) {
          continue;
        }
        const [vx, vy] = pathVelocity(path, at, slice);
        drift = Math.max(drift, Math.abs(0.5 * (vx * vx + vy * vy) + potential(...path[at]) - birth));
      }
      swings++;
    }
    expect(swings).toBeGreaterThan(100);
    // Measured 0.04% both ways. A fixed 1/60 s step read 8%; substeps counted from the Hessian's diagonal alone
    // read 5% diagonally, where it sees half the well's pull.
    expect(drift).toBeLessThan(0.01 * depth);
  },
  60_000,
);

test.each([
  ['passes over', 5],
  ['is turned back by', 12],
])(
  'a beam birth flies at its speed and %s a positive peak whose climb is %s times shy of its energy (fx-pe7dq)',
  async (_, factor) => {
    const { request, draw } = await setup(9, false, 'none');
    const speed = 1.5,
      // Measured: the peak's climb is about 8.6 times shy of blobGain; a factor of 5 clears it, 12 does not.
      strength = (factor * (0.5 * speed * speed)) / (0.95 * blobGain);
    for (let frame = 0; frame <= 100; frame++) {
      const input = particled(request(false, 32), frame / 60);
      await draw({
        ...input,
        look: {
          ...input.look,
          ribbonFollow: 'fall',
          ribbonStrength: strength,
          ribbonBirth: { kind: 'beam', direction: 0, speed },
          ribbonStart: 'line',
          ribbonLine: [
            [0, 0.1],
            [0, 0.9],
          ],
          ribbonTail: 120,
          ribbonLifetime: 10,
        },
      });
    }
    let launch = 0,
      turned = 0,
      passed = 0;
    for (const { path, born } of await newestPaths()) {
      if (!born || path.length < 10) {
        continue;
      }
      launch = Math.max(launch, Math.abs(path[1][0] - path[0][0] - speed / 60) / (speed / 60));
      const reach = Math.max(...path.map(([x]) => x)),
        last = path[path.length - 1][0];
      turned += reach - last > 0.05 ? 1 : 0;
      passed += last > 0.6 ? 1 : 0;
    }
    // The first step moves by the beam's speed over the slice, the field's pull being a fraction of it there.
    expect(launch).toBeLessThan(0.05);
    expect(factor > 8.6 ? turned : passed).toBeGreaterThan(50);
    expect(factor > 8.6 ? passed : turned).toBe(0);
  },
  60_000,
);

test('a beam birth at 90 degrees flies up the screen (fx-pe7dq)', async () => {
  const { request, draw } = await setup(9, false, 'none');
  const speed = 1.5;
  for (let frame = 0; frame <= 5; frame++) {
    const input = particled(request(false, 32), frame / 60);
    await draw({
      ...input,
      look: {
        ...input.look,
        ribbonFollow: 'fall',
        ribbonStrength: 0.01,
        ribbonBirth: { kind: 'beam', direction: Math.PI / 2, speed },
        ribbonStart: 'point',
        ribbonPoint: [0.5, 0.5],
        ribbonTail: 120,
        ribbonLifetime: 10,
      },
    });
  }
  let up = 0;
  for (const { path, born } of await newestPaths()) {
    if (born && path.length > 1) {
      const [dx, dy] = [path[1][0] - path[0][0], path[1][1] - path[0][1]];
      // The world is y down, so up the screen is a negative step; the field's pull is a fraction of the beam here.
      up += Math.abs(dx) < (0.1 * speed) / 60 && Math.abs(dy + speed / 60) < (0.1 * speed) / 60 ? 1 : 0;
    }
  }
  expect(up).toBeGreaterThan(10);
}, 60_000);

test.each([
  ['along an axis', 0, 1],
  ['along an axis', 0, -1],
  ['diagonally', 45, 1],
] as const)(
  'orbit births %s of a mass well (%s deg) with sense %s circle it for their lives within 2 percent radius (fx-pe7dq)',
  async (_, degrees, sense) => {
    const { request, draw } = await setup(9, false, 'mass');
    const angle = (degrees * Math.PI) / 180,
      start = [massWell.x + 0.2 * Math.cos(angle), massWell.y + 0.2 * Math.sin(angle)] as const;
    // Births on a ring round the point 0.2 from the well, so radii run 0.18 to 0.22. A diagonal needs the
    // seventh read: without it Hxy is one-sided, the speed 3.2% off, and the radius swings about 6%.
    for (let frame = 0; frame <= 300; frame++) {
      const input = particled(request(false, 32), frame / 60);
      await draw({
        ...input,
        look: {
          ...input.look,
          ribbonFollow: 'fall',
          ribbonStrength: 1,
          ribbonBirth: { kind: 'orbit', sense },
          ribbonStart: 'point',
          ribbonPoint: start,
          ribbonTail: 120,
          ribbonLifetime: 10,
        },
      });
    }
    let circling = 0,
      drift = 0,
      turning = 0;
    for (const { path, born } of await newestPaths()) {
      if (born && path.length > 1) {
        const [x, y] = [path[0][0] - massWell.x, path[0][1] - massWell.y],
          [dx, dy] = [path[1][0] - path[0][0], path[1][1] - path[0][1]];
        // Counter-clockwise on screen, y down, is a negative cross product.
        turning += Math.sign(x * dy - y * dx) === -sense ? 1 : 0;
      }
      if (path.length < 100) {
        continue;
      }
      const radii = path.map(([x, y]) => Math.hypot(x - massWell.x, y - massWell.y)),
        mean = radii.reduce((sum, r) => sum + r, 0) / radii.length;
      drift = Math.max(drift, (Math.max(...radii) - Math.min(...radii)) / 2 / mean);
      circling++;
    }
    expect(circling).toBeGreaterThan(40);
    expect(turning).toBeGreaterThan(40);
    expect(drift).toBeLessThan(0.02);
  },
  90_000,
);

test('particles step by simulation time: frame rate leaves trail length alone, and a pause stops them', async () => {
  const { request, draw } = await setup();
  const steps = () => renderer!.stats.particleSteps;
  await draw(particled(request(false), 1));
  const start = steps();
  for (let frame = 1; frame <= 30; frame++) {
    await draw(particled(request(false), 1 + frame / 30));
  }
  const at30 = steps() - start;
  for (let frame = 1; frame <= 60; frame++) {
    await draw(particled(request(false), 2 + frame / 60));
  }
  const at60 = steps() - start - at30;
  expect(Math.abs(at30 - at60)).toBeLessThanOrEqual(1);
  expect(at60).toBeGreaterThanOrEqual(59);
  const held = steps();
  const still = await draw(particled(request(false), 3));
  expect(await draw(particled(request(false), 3))).toEqual(still);
  expect(steps()).toBe(held);
});

test('particles take every step a high Speed owes in one draw, and drop a backlog past their longest life', async () => {
  const { request, draw } = await setup();
  const steps = () => renderer!.stats.particleSteps;
  await draw(particled(request(false), 1));
  let before = steps();
  await draw(particled(request(false), 1 + 2));
  expect(steps() - before).toBe(120);
  before = steps();
  await draw(particled(request(false), 3 + 1000));
  expect(steps() - before).toBe(160);
});

test('particles take one step per frame on a jittered 60 Hz clock, with no 0, 2, 1 cycle', async () => {
  const { request, draw } = await setup();
  const steps = () => renderer!.stats.particleSteps;
  let time = 1;
  await draw(particled(request(false), time));
  const perFrame: number[] = [];
  for (let frame = 0; frame < 120; frame++) {
    const before = steps();
    time += [0.01666, 0.01666, 0.01668][frame % 3];
    await draw(particled(request(false), time));
    perFrame.push(steps() - before);
  }
  expect(perFrame.every((count) => count === 1)).toBe(true);
});

test('particles draw trails over art, and absent or off changes nothing', async () => {
  const { request, draw } = await setup();
  const plain = await draw(particled(request(false), 0, undefined));
  expect(await draw(particled(request(false), 0, false))).toEqual(plain);
  for (let frame = 0; frame < 30; frame++) {
    await draw(particled(request(false), frame / 60));
  }
  const lit = await draw(particled(request(false), 30 / 60));
  let changed = 0;
  lit.forEach((byte, i) => {
    changed += byte !== plain[i] ? 1 : 0;
  });
  expect(changed).toBeGreaterThan(500);
});

test('ribbons write no line emission, so bloom sees only their brightness', async () => {
  const { request, draw } = await setup();
  const look = (bloom: boolean, input: FieldViewRequest): FieldViewRequest => ({
    ...input,
    look: { ...input.look, shading: 'shadingNone', bloom, ...(bloom ? strongBloom : {}) },
  });
  for (let frame = 0; frame < 30; frame++) {
    await draw(look(false, particled(request(false), frame / 60)));
  }
  const off = await draw(look(false, particled(request(false), 30 / 60)));
  const on = await draw(look(true, particled(request(false), 30 / 60)));
  let lift = 0;
  on.forEach((byte, i) => {
    lift = Math.max(lift, byte - off[i]);
  });
  // Their brightness passes the bloom threshold. Emission, at ten times color, lifts it past 200.
  expect(lift).toBeGreaterThan(10);
  expect(lift).toBeLessThan(100);
});

// One long segment at ring segment `index`, drawn at `fraction` of a step; the columns its pixels span.
async function segmentColumns(
  request: (dither: boolean, raster?: number) => FieldViewRequest,
  draw: (input: FieldViewRequest) => Promise<Uint8Array>,
  index: number,
  fraction: number,
) {
  const raster = 1024,
    frame = particled(request(false, raster), 0);
  await draw(frame);
  const { ring, points, head } = renderer!.inspectParticles()!,
    at = (point: number) => ((head + 1 + point) % points) * 4;
  const data = new Float32Array(ring.size / 4);
  data.set([0.4, 0.5, 1, 20], at(index));
  data.set([0.5, 0.5, 1, 21], at(index + 1));
  context!.device.gpu.queue.writeBuffer(ring, 0, data);
  const later = particled(request(false, raster), fraction / 60),
    drawn = await draw(later);
  context!.device.gpu.queue.writeBuffer(ring, 0, new Float32Array(ring.size / 4));
  const empty = await draw(later);
  let low = raster,
    high = -1;
  drawn.forEach((byte, i) => {
    if (byte !== empty[i]) {
      const column = Math.floor(i / 4) % raster;
      low = Math.min(low, column);
      high = Math.max(high, column);
    }
  });
  return { low, high };
}

test('the newest and oldest ribbon segments are cut by the step fraction, so the trail glides', async () => {
  const { request, draw } = await setup(),
    last = 39,
    whole = await segmentColumns(request, draw, last - 1, 0),
    head = await segmentColumns(request, draw, last, 0.5),
    tail = await segmentColumns(request, draw, 0, 0.5);
  // 0.1 of the view is about 100 columns; half a step cuts 50 from one end.
  expect(whole.high - whole.low).toBeGreaterThan(90);
  expect(head.low).toBeCloseTo(whole.low, -1);
  expect(Math.abs(head.high - (whole.low + whole.high) / 2)).toBeLessThanOrEqual(3);
  expect(tail.high).toBeCloseTo(whole.high, -1);
  expect(Math.abs(tail.low - (whole.low + whole.high) / 2)).toBeLessThanOrEqual(3);
  expect(head.high - head.low).toBeLessThan(whole.high - whole.low - 40);
});

// The brightness of a straight path of equal steps, drawn `fraction` into a step. With `shifted`, the path is the same
// one a step later: each point holds what its newer neighbour did. Steps span 0.4 of the view whatever the tail, longer
// than a full step, so a pixel of rasterised length at the trail's ends weighs little.
async function pathBrightness(
  request: (dither: boolean, raster?: number) => FieldViewRequest,
  draw: (input: FieldViewRequest) => Promise<Uint8Array>,
  tail: number,
  shifted: boolean,
  fraction: number,
  columns: [number, number] = [0, 1024],
) {
  const raster = 1024,
    frame = (time: number) => {
      const input = particled(request(false, raster), time);
      return { ...input, look: { ...input.look, ribbonTail: tail } };
    };
  await draw(frame(0));
  const { ring, points, head } = renderer!.inspectParticles()!;
  const data = new Float32Array(ring.size / 4);
  for (let age = 0; age < points; age++) {
    const slot = ((head + 1 + age) % points) * 4,
      path = age + (shifted ? 1 : 0);
    data.set([0.3 + (path * 0.4) / tail, 0.5, 1, 20 + path], slot);
  }
  context!.device.gpu.queue.writeBuffer(ring, 0, data);
  const drawn = await draw(frame(fraction / 60));
  context!.device.gpu.queue.writeBuffer(ring, 0, new Float32Array(ring.size / 4));
  const empty = await draw(frame(fraction / 60));
  let sum = 0;
  drawn.forEach((byte, i) => {
    const column = Math.floor(i / 4) % raster;
    if (column >= columns[0] && column < columns[1]) {
      sum += Math.abs(byte - empty[i]);
    }
  });
  return sum;
}

test.each([2, 10, 40])(
  'at tail %i a ribbon is as bright just before a step as just after it',
  async (tail) => {
    const { request, draw } = await setup(),
      before = await pathBrightness(request, draw, tail, false, 0.9),
      after = await pathBrightness(request, draw, tail, true, 0);
    expect(before).toBeGreaterThan(0);
    // The two differ by a tenth of a step of path (a tenth of a tail-2 trail), not by a sawtooth of the whole trail.
    expect(Math.abs(before - after) / Math.max(before, after)).toBeLessThan(0.2);
  },
);

test('at tail 10 the oldest step of a ribbon is far dimmer than the newest', async () => {
  const { request, draw } = await setup(),
    // The path runs left to right over columns 300 to 700, a tenth of it per step. The oldest keeps about fade^8 of the
    // newest's alpha (0.05); the sRGB output lifts that to about 0.27 in pixels; a trail without fade measures 2 here.
    oldest = await pathBrightness(request, draw, 10, false, 0, [300, 340]),
    newest = await pathBrightness(request, draw, 10, false, 0, [660, 700]);
  expect(newest).toBeGreaterThan(0);
  expect(oldest / newest).toBeGreaterThan(0.1);
  expect(oldest / newest).toBeLessThan(0.45);
});

test.each([2, 3])(
  'at tail %i a ribbon keeps its brightness all through a step, with no pulse',
  async (tail) => {
    const { request, draw } = await setup(),
      start = await pathBrightness(request, draw, tail, false, 0);
    expect(start).toBeGreaterThan(0);
    for (const fraction of [0.3, 0.6]) {
      const ratio = (await pathBrightness(request, draw, tail, false, fraction)) / start;
      expect(ratio, `fraction ${fraction}`).toBeGreaterThan(0.95);
      expect(ratio, `fraction ${fraction}`).toBeLessThan(1.05);
    }
  },
);
