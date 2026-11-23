import type { Buffer, Texture } from 'vgpu/core';
import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import type { Supersampling } from '../../display';
import { createLook, passLook, type PassLook } from '../../looks';
import {
  validateFieldDocument,
  type FieldDocument,
  type FieldGroupDefinition,
  type FieldObjectDefinition,
  type ScalarFieldObject,
} from '../../model/field-document';
import { squareLattice } from '../../model/lattice';
import { scalarObjectDefaults } from '../../model/scalar-document';
import {
  createOrderedFieldProgram,
  prepareFieldProgram,
  prepareFieldScalarDiagnostics,
  prepareFieldWavePhaseDiagnostics,
} from '../../runtime/field-plan';
import { createFieldWebGpu, type FieldWebGpu } from '../../runtime/field-webgpu';
import {
  createFieldWebGpuView,
  type FieldViewRequest,
  type FieldViewRoot,
  type FieldWebGpuView,
} from '../../runtime/field-webgpu-view';
import { prepareFieldDisplayWgsl, prepareFieldWgsl } from '../../runtime/field-wgsl';
import { createSpatialState } from '../../runtime/spatial-state';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';
import type { WebGpuProfilerSample } from '../../runtime/webgpu-profiler';

let context: WebGpuContext | undefined,
  renderer: FieldWebGpuView | undefined,
  evaluator: FieldWebGpu | undefined;
const resources: (Buffer | Texture)[] = [];
afterEach(() => {
  renderer?.dispose();
  evaluator?.dispose();
  resources.splice(0).forEach((resource) => resource.destroy());
  context?.dispose();
  context = undefined;
  renderer = undefined;
  evaluator = undefined;
});

const base = (id: string) => ({ ...scalarObjectDefaults(id), motion: { mode: 'still' as const } });
const wave = (
  id: string,
  formula: 'wave' | 'verticalWave' | 'radialWave',
  frame: ScalarFieldObject['frame'],
): ScalarFieldObject => ({
  ...base(id),
  frame,
  kind: 'field',
  gain: 1,
  offset: 0,
  producer: { kind: 'influence', formula, code: '', softness: 0.12 },
});
const group = (
  id: string,
  children: readonly FieldObjectDefinition[],
  gain: number | null,
): FieldGroupDefinition => ({
  ...base(id),
  kind: 'group',
  children,
  memberMotion: { mode: 'still' },
  aggregate:
    gain === null ? null : { kind: 'scalar', units: 'dimensionless', method: 'sum', gain, offset: 0 },
});

/** Crossing plane waves and a radial wave whose wavelength is about `wavelength` world units. */
async function waves(wavelength: number) {
  context ??= await createWebGpuContext();
  renderer ??= await createFieldWebGpuView(context);
  evaluator ??= createFieldWebGpu(context);
  // A native wave turns 6 radians per local unit, and its frame size is about one local unit.
  const size = (6 * wavelength) / (2 * Math.PI),
    aggregate = group(
      'aggregate',
      [
        wave('plane', 'wave', { x: 0.5, y: 0.5, size, rotation: 0.3 }),
        wave('vertical', 'verticalWave', { x: 0.5, y: 0.5, size: size * 1.3, rotation: 0.1 }),
        wave('radial', 'radialWave', { x: 0.45, y: 0.55, size: size * 0.8, rotation: 0 }),
      ],
      1,
    ),
    painted: ScalarFieldObject = {
      ...base('painted'),
      kind: 'field',
      gain: 1,
      offset: 0,
      producer: { kind: 'painted', samples: 2, values: [0, 1, 1, 0] },
    },
    document: FieldDocument = {
      format: 'nablab',
      version: 2,
      root: group('document', [painted, group('living', [aggregate], null)], null),
    },
    experiments = { painted: 'painted', living: 'living', scalarAggregate: 'aggregate' },
    admitted = validateFieldDocument(document, experiments),
    output = { object: 'aggregate', output: 'value' } as const,
    program = createOrderedFieldProgram(document, admitted, experiments, 'living', [
      { ref: output, lattice: squareLattice(2) },
    ]),
    prepared = prepareFieldProgram(
      program,
      document,
      { ...createSpatialState(document.root), time: 0.4 },
      [],
    ),
    display = prepareFieldDisplayWgsl(
      prepared,
      0,
      prepareFieldScalarDiagnostics(document, admitted, program, 0),
      prepareFieldWavePhaseDiagnostics(document, admitted, program, 0),
    );
  await evaluator.evaluate(prepareFieldWgsl(prepared));
  const root = evaluator.output(0);
  return {
    root,
    request: (look: PassLook, raster: number, supersampling: Supersampling = 1): FieldViewRequest => ({
      surface: 0,
      output,
      analyticDisplay: {
        root,
        preparation: display,
        parameters: evaluator!.parameters(),
        sources: [{ id: 'plane' }, { id: 'vertical' }, { id: 'radial' }],
        wavePhaseDiagnostics: display.wavePhaseDiagnostics,
      },
      look,
      colorBounds: { min: 0, max: 3 },
      camera: { x: 0.5, y: 0.5, zoom: 1 },
      raster: { cssWidth: raster, cssHeight: raster, width: raster, height: raster },
      supersampling,
    }),
  };
}

function target(size: number) {
  const texture = context!.device.createTexture({
    kind: '2d',
    size: [size, size],
    format: context!.capabilities.canvasFormat,
    usage: ['copy_src', 'render_attachment'],
  });
  resources.push(texture);
  return texture;
}

async function draw(root: FieldViewRoot, request: FieldViewRequest, texture: Texture) {
  await renderer!.render(root, request, () => texture.gpu);
  const size = request.raster.width,
    bytes = new Uint8Array(
      await texture.read({ mipLevel: 0, region: { origin: [0, 0, 0], size: [size, size, 1] } }),
    ),
    pixels = new Uint8ClampedArray(bytes);
  // Read back tightly packed, in the channel order the existing pixel checks compare against.
  expect(pixels.length).toBe(size * size * 4);
  pixels.forEach((_, i) => i % 4 === 3 && (pixels[i] = 255));
  return pixels;
}

/** Mean distance of each pixel's colour from the picture's mean colour, in 8-bit levels. */
function spread(pixels: Uint8ClampedArray) {
  const count = pixels.length / 4,
    mean = [0, 1, 2].map(
      (channel) => pixels.reduce((sum, value, i) => (i % 4 === channel ? sum + value : sum), 0) / count,
    );
  let total = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    total += Math.hypot(pixels[i]! - mean[0]!, pixels[i + 1]! - mean[1]!, pixels[i + 2]! - mean[2]!);
  }
  return { mean, spread: total / count };
}

const pass = (id: string) => passLook(createLook(id), { object: 'aggregate', output: 'value' }).look;
const looks = {
  phase: { ...pass('wave-phase'), cyclicIntensity: 'magnitude' as const },
  phaseValidity: pass('wave-phase'),
  sources: pass('source-colors'),
  // Scalar looks colour by the filtered local mean (fx-6jk7g); lines keep the raw value.
  heatmap: pass('color-field'),
  relief: { ...pass('color-field'), relief: true },
  sourcesRelief: { ...pass('source-colors'), relief: true },
  direction: { ...pass('slope'), gradient: false },
};

test('unresolved waves fade to their local mean with Fade on and beat as today with it off', async () => {
  // About 0.4 device pixels per wavelength at 96 pixels across one world unit.
  const scene = await waves(0.4 / 96),
    texture = target(96);
  for (const [name, look] of Object.entries(looks)) {
    const on = spread(await draw(scene.root, scene.request(look, 96), texture)),
      off = spread(await draw(scene.root, scene.request({ ...look, fadeUnresolved: false }, 96), texture));
    expect(off.spread, name).toBeGreaterThan(20);
    expect(on.spread, name).toBeLessThan(off.spread / 8);
  }
  // Wave phase fades toward its background, where no phase survives.
  for (const look of [looks.phase, looks.phaseValidity]) {
    const phase = spread(await draw(scene.root, scene.request(look, 96), texture));
    phase.mean.forEach((value, i) => expect(Math.abs(value - [16, 23, 37][i]!)).toBeLessThan(6));
  }
});

test('waves near the limit fade partly, the Wave phase preset included', async () => {
  // About 2.5 device pixels per wavelength: between a quarter and a half turn per pixel.
  const scene = await waves(2.5 / 96),
    texture = target(96);
  for (const [name, look] of Object.entries(looks)) {
    const on = spread(await draw(scene.root, scene.request(look, 96), texture)),
      off = spread(await draw(scene.root, scene.request({ ...look, fadeUnresolved: false }, 96), texture));
    expect(on.spread, name).toBeLessThan(off.spread * 0.8);
  }
});

test('resolved waves draw the same with Fade on or off', async () => {
  const scene = await waves(24 / 96),
    texture = target(96);
  for (const [name, look] of Object.entries(looks)) {
    const on = await draw(scene.root, scene.request(look, 96), texture),
      off = await draw(scene.root, scene.request({ ...look, fadeUnresolved: false }, 96), texture);
    expect(spread(on).spread, name).toBeGreaterThan(20);
    expect([...on], name).toEqual([...off]);
  }
});

test('2x2 and 4x4 supersampling average the art; each sample fades only what is finer than itself', async () => {
  // About 6 pixels per wavelength (4.8 for the radial wave): under a quarter turn per pixel, so Fade leaves it.
  const scene = await waves(6 / 96),
    texture = target(96),
    off = { ...looks.sources, fadeUnresolved: false },
    single = await draw(scene.root, scene.request(off, 96, 1), texture),
    four = await draw(scene.root, scene.request(off, 96, 2), texture),
    sixteen = await draw(scene.root, scene.request(off, 96, 4), texture);
  expect([...four]).not.toEqual([...single]);
  expect(spread(sixteen).spread).toBeLessThan(spread(single).spread);
  // At one sample per pixel these waves are resolved, so Fade leaves them; at 4x4 it still does.
  expect([...(await draw(scene.root, scene.request(looks.sources, 96, 1), texture))]).toEqual([...single]);
  expect([...(await draw(scene.root, scene.request(looks.sources, 96, 4), texture))]).toEqual([...sixteen]);
});

// About 1.1 device pixels per wavelength: the beat is wide and plain.
const imageSize = 384,
  imageWavelength = 1.1 / imageSize;

test('moire before and after images', async () => {
  const size = imageSize,
    scene = await waves(imageWavelength),
    texture = target(size),
    canvas = Object.assign(document.createElement('canvas'), { width: size, height: size });
  document.body.append(canvas);
  const folder = '../../../test-results/screenshots/moire';
  const browser = /Firefox\//.test(navigator.userAgent) ? 'firefox' : 'chromium';
  for (const [name, look] of Object.entries(looks)) {
    for (const [label, request] of [
      ['before', scene.request({ ...look, fadeUnresolved: false }, size)],
      ['after', scene.request(look, size)],
      ['after-4x4', scene.request(look, size, 4)],
    ] as const) {
      canvas
        .getContext('2d')!
        .putImageData(new ImageData(await draw(scene.root, request, texture), size), 0, 0);
      await page.screenshot({ element: canvas, path: `${folder}/${name}-${label}-${browser}.png` });
    }
  }
  canvas.remove();
});

test('4K art cost for Off, 2x2 and 4x4', async () => {
  const scene = await waves(imageWavelength);
  if (/Firefox\//.test(navigator.userAgent)) {
    // Firefox withholds per-pass timestamps (webgpu-view-profiler test); the cost is measured in Chromium.
    expect(context!.profiling.status).toBe('unsupported');
    return;
  }
  const fourK = (look: PassLook, supersampling: Supersampling): FieldViewRequest => ({
    ...scene.request(look, 3840, supersampling),
    raster: { cssWidth: 1920, cssHeight: 1080, width: 3840, height: 2160 },
  });
  const wide = context!.device.createTexture({
    kind: '2d',
    size: [3840, 2160],
    format: context!.capabilities.canvasFormat,
    usage: ['render_attachment'],
  });
  resources.push(wide);
  context!.profiling.setEnabled(true);
  // Whole frame (art and compose) and the art pass alone, median over 20 frames after 4 to warm up.
  const costs: Record<string, { frame: number; art: number }> = {};
  const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
  // Fade off for comparison: the scalar fade costs a second evaluation per sample.
  const measured = { ...looks, heatmapFadeOff: { ...looks.heatmap, fadeUnresolved: false } };
  for (const [name, look] of Object.entries(measured)) {
    for (const supersampling of [1, 2, 4] as const) {
      const frames: number[] = [],
        arts: number[] = [];
      for (let frame = 0; frame < 24; frame++) {
        let stop = () => {};
        const sample = new Promise<WebGpuProfilerSample>(
          (resolve) => (stop = context!.profiling.onSample(resolve)),
        );
        context!.profiling.setStamp({
          generation: { session: 1, document: 1, update: frame },
          time: 0,
          commandId: frame,
        });
        await renderer!.render(scene.root, fourK(look, supersampling), () => wide.gpu);
        const spans = (await sample).spans,
          art = spans.find((span) => span.label === 'view.render.0');
        stop();
        if (art && frame >= 4) {
          arts.push(art.milliseconds);
          frames.push(spans.reduce((sum, span) => sum + span.milliseconds, 0));
        }
      }
      costs[`${name} ${supersampling}x${supersampling}`] = { frame: median(frames), art: median(arts) };
    }
  }
  console.info(`moire 4K cost (ms, median): ${JSON.stringify(costs)}`);
  expect(costs['sources 4x4']!.art).toBeGreaterThan(costs['sources 1x1']!.art);
});
