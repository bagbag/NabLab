import type { Texture } from 'vgpu/core';
import { afterEach, expect, test } from 'vite-plus/test';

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
import { createOrderedFieldProgram, prepareFieldProgram } from '../../runtime/field-plan';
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
  evaluator: FieldWebGpu | undefined;
let inputs: ReturnType<typeof createFieldWebGpuInputs> | undefined;
const owned: Texture[] = [];
afterEach(() => {
  renderer?.dispose();
  evaluator?.dispose();
  inputs?.dispose();
  owned.splice(0).forEach((texture) => texture.destroy());
  context?.dispose();
  context = renderer = evaluator = inputs = undefined;
});

const base = (id: string) => ({ ...scalarObjectDefaults(id), motion: { mode: 'still' as const } });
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
const painted = (id: string, samples: number, values: readonly number[]): ScalarFieldObject => ({
  ...base(id),
  kind: 'field',
  gain: 1,
  offset: 0,
  producer: { kind: 'painted', samples, values },
});
/** The shown field is `height(x, y)` in world units over the unit square, painted at one value per lattice node. */
function heightDocument(nodes: number, height: (x: number, y: number) => number): FieldDocument {
  const values = Array.from({ length: nodes * nodes }, (_, at) =>
    height((at % nodes) / (nodes - 1), Math.floor(at / nodes) / (nodes - 1)),
  );
  return {
    format: 'nablab',
    version: 2,
    root: group(
      'document',
      [
        painted('painted', 2, [0, 0, 0, 0]),
        group('living', [group('aggregate', [painted('surface', nodes, values)], true)], false),
      ],
      false,
    ),
  };
}

const decode = (encoded: number) =>
  encoded <= 0.04045 ? encoded / 12.92 : ((encoded + 0.055) / 1.055) ** 2.4;
const encode = (linear: number) =>
  linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055;

async function setup(nodes: number, height: (x: number, y: number) => number, size = 256) {
  context = await createWebGpuContext();
  renderer = await createFieldWebGpuView(context);
  evaluator = createFieldWebGpu(context);
  const fields = heightDocument(nodes, height),
    roles = { painted: 'painted', living: 'living', scalarAggregate: 'aggregate' },
    index = validateFieldDocument(fields, roles),
    ref = { object: 'aggregate', output: 'value' } as const,
    program = createOrderedFieldProgram(fields, index, roles, 'living', [
      { ref, lattice: squareLattice(nodes) },
    ]),
    layout = describeFieldInputs(program, index, nodes - 1);
  inputs = createFieldWebGpuInputs(context);
  inputs.upload(layout, []);
  const prepared = prepareFieldProgram(program, fields, createSpatialState(fields.root), layout.bindings);
  await evaluator.evaluate(prepareFieldWgsl(prepared), inputs.buffer());
  const root = evaluator.output(0),
    preparation = prepareFieldDisplayWgsl(prepared, 0);
  const look = passLook(createLook('color-field'), ref).look;
  // No shading: the picture is one background color, so what differs is the light.
  const request = (settings?: Partial<FieldViewRequest['look']>): FieldViewRequest => ({
    output: ref,
    look: { ...look, shading: 'shadingNone', ...settings },
    colorBounds: { min: -1, max: 1 },
    camera: { x: 0.5, y: 0.5, zoom: 1 },
    raster: { cssWidth: size, cssHeight: size, width: size, height: size },
    analyticDisplay: {
      root,
      preparation,
      parameters: evaluator!.parameters(),
      inputs: inputs!.buffer()!,
      sources: [],
    },
  });
  const draw = async (input: FieldViewRequest) => {
    const texture = context!.device.createTexture({
      kind: '2d',
      size: [size, size],
      format: context!.capabilities.canvasFormat,
      usage: ['copy_dst', 'copy_src', 'render_attachment'],
    });
    owned.push(texture);
    await renderer!.render(root, input, () => texture.gpu);
    return new Uint8Array(await texture.read({ mipLevel: 0, region: 'all' }));
  };
  return { request, draw };
}
const green = (bytes: Uint8Array, size: number, x: number, y: number) => bytes[(y * size + x) * 4 + 1];

// A sphere of radius R, cut to its cap of radius `aperture` and flat beyond, apex at height 0.
const sphereRadius = 0.2,
  aperture = 0.02;
const cap = (x: number, y: number) => {
  const r = Math.min(Math.hypot(x - 0.5, y - 0.5), aperture);
  return Math.sqrt(sphereRadius ** 2 - r ** 2) - sphereRadius;
};

test('a flat field lights the floor evenly at the strength, and only when switched on', async () => {
  const { request, draw } = await setup(65, () => 0);
  const dark = await draw(request());
  const background = decode(green(dark, 256, 128, 128) / 255);
  // Absent or false, the settings change nothing.
  expect(await draw(request({ causticStrength: 0.4 }))).toEqual(dark);
  expect(await draw(request({ caustics: false, causticDepth: 0.5 }))).toEqual(dark);
  const lit = await draw(request({ caustics: true, causticDepth: 0.3, causticStrength: 0.2 }));
  const expected = 255 * encode(background + 0.2);
  for (let at = 0; at < 256 * 256; at++) {
    expect(Math.abs(lit[at * 4 + 1] - expected)).toBeLessThanOrEqual(1);
  }
});

// The light of a sphere's cap gathers where its refracted rays cross the axis, n R / (n - 1) under the apex: one
// refraction at the surface, then the floor in the medium. (A thin lens in air focuses at R / (n - 1), which a floor
// in the medium does not model.) Zoomed on the lens so the spot is wider than a pixel, and weak enough that the
// focus does not clip: the light between a few pixels of the axis then peaks at the depth of the focus.
test('a spherical bump focuses its light at n R / (n - 1) below it, for each index', async () => {
  const { request, draw } = await setup(1025, cap, 1024);
  const sweep = async (index: number, from: number, to: number) => {
    const focus = (index * sphereRadius) / (index - 1);
    let best = 0,
      brightest = -1;
    for (let depth = from; depth <= to; depth += 0.01) {
      const input = {
        ...request({ caustics: true, causticDepth: depth, causticIndex: index, causticStrength: 0.000005 }),
        camera: { x: 0.5, y: 0.5, zoom: 16 },
      };
      const bytes = await draw(input);
      let light = 0;
      for (let y = 508; y < 516; y++) {
        for (let x = 508; x < 516; x++) {
          if (Math.hypot(x - 511.5, y - 511.5) <= 3) {
            light += decode(green(bytes, 1024, x, y) / 255);
          }
        }
      }
      if (light > brightest) {
        brightest = light;
        best = depth;
      }
    }
    expect(Math.abs(best - focus)).toBeLessThan(0.1 * focus);
    return best;
  };
  const water = await sweep(1.33, 0.7, 0.9),
    glass = await sweep(1.5, 0.5, 0.7);
  // The thin-lens depth R / (n - 1) is 0.6 for water, outside the sweep and a quarter off the peak.
  expect(Math.abs(water - sphereRadius / 0.33)).toBeGreaterThan(0.15);
  expect(glass).toBeLessThan(water);
});

// At one node per pixel a focused triangle covers no pixel centre; its light must still land (it grows to a pixel).
test('a focus finer than a pixel keeps its light', async () => {
  const { request, draw } = await setup(1025, cap, 1024);
  const dark = await draw(request());
  const lit = await draw(request({ caustics: true, causticDepth: 0.8, causticStrength: 0.001 }));
  let peak = 0;
  for (let at = 0; at < 1024 * 1024; at++) {
    peak = Math.max(peak, decode(lit[at * 4 + 1] / 255) - decode(dark[at * 4 + 1] / 255));
  }
  // The undisturbed floor adds 0.001; a pixel-sized focus gathers the light of dozens of cells.
  expect(peak).toBeGreaterThan(0.02);
});

test('caustics cost at a 1024 lattice', async () => {
  const { request, draw } = await setup(1025, cap, 1024);
  const frames = 8;
  const time = async (settings: Partial<FieldViewRequest['look']>) => {
    await draw(request(settings));
    const start = performance.now();
    for (let frame = 0; frame < frames; frame++) {
      await draw(request(settings));
    }
    return (performance.now() - start) / frames;
  };
  const without = await time({}),
    withLight = await time({ caustics: true, causticDepth: 0.3 });
  console.log(
    `caustics frame cost at 1025 nodes: ${without.toFixed(1)} ms without, ${withLight.toFixed(1)} ms with`,
  );
  expect(withLight).toBeGreaterThan(0);
});
