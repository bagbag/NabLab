import type { Texture } from 'vgpu/core';
import { afterEach, expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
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
import { createViewTransform, viewCssToWorld } from '../../model/view-transform';
import { fieldPalette } from '../../palettes';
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
import { referenceVelocity } from '../fixtures/flow-reference';
import { orbitalReference } from '../fixtures/orbital-reference';

let context: WebGpuContext | undefined,
  renderer: FieldWebGpuView | undefined,
  evaluator: FieldWebGpu | undefined,
  disposeInputs: (() => void) | undefined;
const owned: Texture[] = [];
afterEach(() => {
  renderer?.dispose();
  evaluator?.dispose();
  owned.splice(0).forEach((texture) => texture.destroy());
  disposeInputs?.();
  context?.dispose();
  context = renderer = evaluator = disposeInputs = undefined;
});

type Color = readonly number[];
type Ref = FieldViewRequest['output'];
async function setup(document: FieldDocument, output: Ref, sibling?: Ref) {
  context = await createWebGpuContext();
  renderer = await createFieldWebGpuView(context);
  evaluator = createFieldWebGpu(context);
  const fieldInputs = createFieldWebGpuInputs(context);
  disposeInputs = () => fieldInputs.dispose();
  const index = validateFieldDocument(document);
  const program = createOrderedFieldProgram(document, index, [
    { ref: output, lattice: squareLattice(129) },
    ...(sibling ? [{ ref: sibling, lattice: squareLattice(129) }] : []),
  ]);
  const layout = describeFieldInputs(program, index, 2);
  fieldInputs.upload(layout, []);
  const prepared = prepareFieldProgram(program, document, createSpatialState(document.root), layout.bindings);
  await evaluator.evaluate(prepareFieldWgsl(prepared), fieldInputs.buffer());
  const root = evaluator.output(0);
  const preparation = prepareFieldDisplayWgsl(prepared, 0);
  const siblingRoot = sibling ? evaluator.output(1) : undefined,
    siblingPreparation = sibling ? prepareFieldDisplayWgsl(prepared, 1) : undefined;
  const draw = async (
    size: number,
    request: Omit<FieldViewRequest, 'output' | 'raster' | 'camera' | 'analyticDisplay'>,
  ) => {
    const full = {
      ...request,
      ...(siblingRoot &&
      siblingPreparation &&
      sibling &&
      request.field === undefined &&
      request.look.shading === 'cyclic'
        ? { field: { root: siblingRoot, display: siblingPreparation, ref: sibling } }
        : {}),
      output,
      camera: { x: 0.5, y: 0.5, zoom: 0.5 },
      raster: { cssWidth: size, cssHeight: size, width: size, height: size },
      analyticDisplay: {
        root,
        preparation,
        parameters: evaluator!.parameters(),
        ...(fieldInputs.buffer() ? { inputs: fieldInputs.buffer()! } : {}),
        sources: [],
      },
    } as FieldViewRequest;
    const texture = context!.device.createTexture({
      kind: '2d',
      size: [size, size],
      format: context!.capabilities.canvasFormat,
      usage: ['copy_dst', 'copy_src', 'render_attachment'],
    });
    owned.push(texture);
    await renderer!.render(root, full, () => texture.gpu);
    const bytes = new Uint8Array(await texture.read({ mipLevel: 0, region: 'all' }));
    const transform = createViewTransform(full.camera, full.raster);
    return {
      read: (x: number, y: number): Color =>
        Array.from(bytes.slice((y * size + x) * 4, (y * size + x) * 4 + 3)),
      world: (x: number, y: number) => viewCssToWorld(transform, { x: x + 0.5, y: y + 0.5 }),
      pixelWorld: 2 / size,
    };
  };
  return draw;
}
type Picture = Awaited<ReturnType<Awaited<ReturnType<typeof setup>>>>;

const look = (shading: 'direction' | 'heatmap' | 'shadingNone', contour = false): PassLook => {
  const base = passLook(createLook('color-field'), { object: 'plain', output: 'value' }).look;
  return {
    ...base,
    shading,
    fieldScale: { ...base.fieldScale, palette: 'viridis', boost: 0 },
    lineScale: { ...base.lineScale, palette: 'viridis', boost: 0 },
    cyclicIntensity: 'magnitude' as const,
    overlays: { ...base.overlays, grid: false, points: false, contour },
  };
};

const decode = (encoded: number) =>
  encoded <= 0.04045 ? encoded / 12.92 : ((encoded + 0.055) / 1.055) ** 2.4;
const encode = (linear: number) =>
  linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055;
const mixColor = (under: Color, over: Color, amount: number): Color =>
  under.map((channel, i) => channel + (over[i] - channel) * amount);
function cyclic(angle: number): Color {
  const turn = angle / (2 * Math.PI),
    position = (turn - Math.floor(turn)) * 255,
    low = Math.min(254, Math.floor(position)),
    { rgba } = fieldPalette('twilight');
  return [0, 1, 2].map(
    (channel) =>
      rgba[low * 4 + channel] * (low + 1 - position) + rgba[(low + 1) * 4 + channel] * (position - low),
  );
}
function viridis(value: number): Color {
  const position = Math.min(1, Math.max(0, value)) * 255,
    low = Math.min(254, Math.floor(position)),
    { rgba } = fieldPalette('viridis');
  return [0, 1, 2].map(
    (channel) =>
      255 *
      encode(
        decode(rgba[low * 4 + channel] / 255) * (low + 1 - position) +
          decode(rgba[(low + 1) * 4 + channel] / 255) * (position - low),
      ),
  );
}
// What art_direction does with a world direction, under a magnitude-weighted Look.
const directionColor = (background: Color, x: number, y: number) =>
  mixColor(background, cyclic(Math.atan2(y, x)), Math.tanh(Math.hypot(x, y)));
const worst = (a: Color, b: Color) => Math.max(...a.map((channel, i) => Math.abs(channel - b[i])));

function compareColors(
  picture: Picture,
  size: number,
  expected: (x: number, y: number) => Color,
  tolerance: number,
) {
  let compared = 0,
    pastLattice = 0;
  const step = Math.floor(size / 12);
  for (let y = step; y < size; y += step) {
    for (let x = step; x < size; x += step) {
      const found = picture.read(x, y),
        wanted = expected(x, y);
      expect(worst(found, wanted), `pixel ${x},${y}: ${found} wanted ${wanted}`).toBeLessThanOrEqual(
        tolerance,
      );
      compared++;
      const { x: u, y: v } = picture.world(x, y);
      if (u < 0 || u > 1 || v < 0 || v > 1) {
        pastLattice++;
      }
    }
  }
  expect(compared).toBeGreaterThan(100);
  expect(pastLattice).toBeGreaterThan(0);
}

const contourColor = [117, 241, 209];
// Line half width is 1.25 device px, with one pixel of smoothstep. The slope is a CPU difference across one pixel.
function compareLine(
  picture: Picture,
  size: number,
  value: (u: number, v: number) => number,
  threshold: number,
) {
  let onLine = 0,
    pastLattice = 0;
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      const { x: u, y: v } = picture.world(x, y),
        h = picture.pixelWorld / 2,
        slope = Math.hypot(value(u + h, v) - value(u - h, v), value(u, v + h) - value(u, v - h)),
        distance = Math.abs(value(u, v) - threshold) / slope;
      const isLine = worst(picture.read(x, y), contourColor) <= 1;
      if (distance < 0.5) {
        expect(isLine, `pixel ${x},${y} is on the line`).toBe(true);
        onLine++;
        if (u < 0 || u > 1 || v < 0 || v > 1) {
          pastLattice++;
        }
      } else if (distance > 2.25) {
        expect(isLine, `pixel ${x},${y} is off the line`).toBe(false);
      }
    }
  }
  expect(onLine).toBeGreaterThan(10);
  return pastLattice;
}

// World is y-down in [0,1]; the velocity kernels run in a y-up [-1,1] chart.
const vortex = (u: number, v: number) => {
  const local = referenceVelocity((u - 0.5) * 2, (0.5 - v) * 2, {
    kernel: 'vortex',
    strength: 1.2,
    scale: 0.9,
    seed: 17,
  });
  return { x: local.x / 2, y: -local.y / 2 };
};

test('curl flow direction takes its hue from the CPU gradient-noise velocity', async () => {
  const recipe = initialMainRecipe('field-vortex', 17);
  const document = JSON.parse(
    JSON.stringify(recipe.document).replace('"kernel":"vortex"', '"kernel":"curl"'),
  ) as FieldDocument;
  const draw = await setup(document, recipe.workspace.viewState.views[0].subject);
  const size = 201;
  const colorBounds = { min: 0, max: 1 };
  const background = (await draw(size, { look: look('shadingNone'), colorBounds })).read(0, 0);
  const picture = await draw(size, { look: look('direction'), colorBounds });
  compareColors(
    picture,
    size,
    (x, y) => {
      const { x: u, y: v } = picture.world(x, y),
        local = referenceVelocity((u - 0.5) * 2, (0.5 - v) * 2, {
          kernel: 'curl',
          strength: 1.2,
          scale: 0.9,
          seed: 17,
        });
      return directionColor(background, local.x / 2, -local.y / 2);
    },
    1,
  );
});

const speed = (u: number, v: number) => Math.hypot(vortex(u, v).x, vortex(u, v).y);

test('vector direction takes its hue and weight from the CPU velocity, across the window', async () => {
  const recipe = initialMainRecipe('field-vortex', 17);
  const draw = await setup(recipe.document, recipe.workspace.viewState.views[0].subject);
  const size = 201;
  const colorBounds = { min: 0, max: 1 };
  const background = (await draw(size, { look: look('shadingNone'), colorBounds })).read(0, 0);
  const picture = await draw(size, { look: look('direction'), colorBounds });
  compareColors(
    picture,
    size,
    (x, y) => {
      const { x: u, y: v } = picture.world(x, y),
        velocity = vortex(u, v);
      return directionColor(background, velocity.x, velocity.y);
    },
    1,
  );
});

const magnitude = {
  object: 'vortex-flow',
  output: 'velocity',
  derive: [{ op: 'magnitude' }],
} as const;
test.each([
  ['inside the lattice', 0.3],
  ['past the lattice', 0.593],
])('a vector magnitude reads CPU values, with its line %s', async (where, threshold) => {
  const recipe = initialMainRecipe('field-vortex', 17);
  const draw = await setup(recipe.document, magnitude);
  const bounds = { min: 0, max: 1 };
  const shaded = await draw(201, { look: look('heatmap'), colorBounds: bounds });
  compareColors(
    shaded,
    201,
    (x, y) => {
      const { x: u, y: v } = shaded.world(x, y);
      return viridis(speed(u, v));
    },
    2,
  );
  const lined = await draw(129, {
    look: look('heatmap', true),
    colorBounds: bounds,
    scalarPolicy: { output: magnitude, threshold, bounds, ambiguity: 'center' },
  });
  const beyond = compareLine(lined, 129, speed, threshold);
  if (where === 'past the lattice') {
    expect(beyond).toBeGreaterThan(0);
  }
});

// Scene time 0: the 1s + 2p terms at their authored coefficients, in the slice that puts 5 bohr across the world.
function orbital(u: number, v: number) {
  const point = [5 * (u - 0.5), 5 * (0.5 - v), 0] as const,
    [re1] = orbitalReference(point, [1, 0, 0]),
    [re2, im2] = orbitalReference(point, [2, 1, 1]),
    b = Math.sqrt(0.96);
  return { re: 0.2 * re1 - b * im2, im: b * re2 };
}
const density = (u: number, v: number) => orbital(u, v).re ** 2 + orbital(u, v).im ** 2;

test('complex phase and density color from the CPU amplitude, and the density line follows it', async () => {
  const recipe = initialMainRecipe('orbital-superposition', 17);
  const output = recipe.workspace.viewState.views[0].subject;
  const draw = await setup(recipe.document, output);
  const size = 201;
  const densityTop = 1e-3;
  const request = { colorBounds: { min: 0, max: 1 }, phaseDensityBounds: [0, densityTop] as const };
  const background = (await draw(size, { ...request, look: look('shadingNone') })).read(0, 0);
  const picture = await draw(size, { ...request, look: look('heatmap') });
  compareColors(
    picture,
    size,
    (x, y) => {
      const { x: u, y: v } = picture.world(x, y),
        amplitude = orbital(u, v);
      return mixColor(
        background,
        cyclic(Math.atan2(amplitude.im, amplitude.re)),
        Math.min(1, density(u, v) / densityTop),
      );
    },
    1,
  );
  const policyOutput = {
    object: output.object,
    output: 'amplitude',
    derive: [{ op: 'density' }],
  } as const;
  const bounds = { min: 0, max: 0.05 };
  const threshold = 0.002;
  const lined = await draw(129, {
    ...request,
    look: look('heatmap', true),
    scalarPolicy: { output: policyOutput, threshold, bounds, ambiguity: 'center' },
  });
  compareLine(lined, 129, density, threshold);
});

test('an explicit sibling phase remains visible where its scalar line root is unavailable', async () => {
  const orbitalRecipe = initialMainRecipe('orbital-superposition'),
    findComplex = (node: FieldObjectDefinition): FieldObjectDefinition | undefined =>
      node.kind === 'complex-field'
        ? node
        : node.kind === 'group'
          ? node.children.map(findComplex).find(Boolean)
          : undefined,
    complex = findComplex(orbitalRecipe.document.root),
    scalarDocument = blobDocument();
  if (!complex || scalarDocument.root.kind !== 'group') {
    throw Error('The sibling phase pixel fixture needs a complex field and a scalar document');
  }
  const document: FieldDocument = {
      ...scalarDocument,
      root: { ...scalarDocument.root, children: [...scalarDocument.root.children, complex] },
    },
    painted = { object: 'painted', output: 'value' } as const,
    phase = { object: complex.id, output: 'amplitude', derive: [{ op: 'phase' }] } as const,
    draw = await setup(document, painted, phase),
    base = look('shadingNone'),
    cyclicLook: PassLook = {
      ...base,
      shading: 'cyclic',
      fieldScale: { ...base.fieldScale, palette: 'twilight' },
    },
    background = await draw(201, { look: base, colorBounds: { min: -1, max: 1 } }),
    picture = await draw(201, { look: cyclicLook, colorBounds: { min: -1, max: 1 } }),
    x = 20,
    y = 100,
    point = picture.world(x, y),
    amplitude = orbital(point.x, point.y),
    expected = cyclic(Math.atan2(amplitude.im, amplitude.re));

  expect(point.x).toBeLessThan(0);
  expect(Math.hypot(amplitude.re, amplitude.im)).toBeGreaterThan(1e-6);
  expect(worst(picture.read(x, y), expected)).toBeLessThanOrEqual(2);
  expect(worst(picture.read(x, y), background.read(x, y))).toBeGreaterThan(20);
});

const blobSize = 0.3,
  blobGain = 0.5;
const base = (id: string) => ({ ...scalarObjectDefaults(id), motion: { mode: 'still' as const } });
function blobDocument(): FieldDocument {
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
  return {
    format: 'nablab',
    version: 3,
    root: group('document', [painted, group('aggregate', [blob], true)], false),
  };
}

test('scalar direction takes its hue and weight from the CPU gradient, across the window', async () => {
  const ref = { object: 'aggregate', output: 'value' } as const;
  const draw = await setup(blobDocument(), ref);
  // Art's slope spans one pixel, so coarse pixels would blur its error into this comparison.
  const size = 801;
  const bounds = { min: 0, max: 1 };
  const request = { colorBounds: bounds };
  const background = (await draw(size, { ...request, look: look('shadingNone') })).read(0, 0);
  const picture = await draw(size, { ...request, look: look('direction') });
  compareColors(
    picture,
    size,
    (x, y) => {
      const { x: u, y: v } = picture.world(x, y),
        value = blobGain * Math.exp(-(((u - 0.5) / blobSize) ** 2 + ((v - 0.5) / blobSize) ** 2)),
        scale = (-2 * value) / blobSize ** 2;
      return directionColor(background, scale * (u - 0.5), scale * (v - 0.5));
    },
    4,
  );
});
