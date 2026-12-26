import type { Buffer, Texture } from 'vgpu/core';
import { afterEach, expect, test } from 'vite-plus/test';

import { identityCompositionFrame } from '../../composition';
import type { CompositionFrame } from '../../composition';
import { createLook, passLook, type PassLook } from '../../looks';
import type { AmbiguityRule, FieldRef, ScalarSelection } from '../../model/field-output';
import { squareLattice, type Lattice } from '../../model/lattice';
import { createViewTransform, viewWorldToCss } from '../../model/view-transform';
import { FIELD_GPU_SAMPLE_ABI } from '../../runtime/field-gpu-layout';
import {
  createFieldWebGpuView,
  type FieldWebGpuView,
  type FieldViewRoot,
  type FieldViewRequest,
} from '../../runtime/field-webgpu-view';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';
import { createScene } from '../../scenes';
import {
  paintedScalar,
  expectPaletteBlend,
  readSamples,
  uniformVector,
  type AnalyticField,
} from '../fixtures/field-analytic-view';

let context: WebGpuContext | undefined, renderer: FieldWebGpuView | undefined;
const buffers: Buffer[] = [],
  textures: Texture[] = [],
  fields: AnalyticField<FieldRef>[] = [];
afterEach(() => {
  renderer?.dispose();
  renderer = undefined;
  for (const resource of [...buffers.splice(0), ...textures.splice(0)]) {
    resource.destroy();
  }
  for (const field of fields.splice(0)) {
    field.dispose();
  }
  context?.dispose();
  context = undefined;
});
async function setup() {
  context = await createWebGpuContext();
  renderer = await createFieldWebGpuView(context);
  return { context, renderer };
}
function target(width = 129, height = width): Texture {
  const texture = context!.device.createTexture({
    kind: '2d',
    size: [width, height],
    format: context!.capabilities.canvasFormat,
    usage: ['copy_dst', 'copy_src', 'render_attachment'],
  });
  textures.push(texture);
  return texture;
}
/** A scalar field that is the bilinear lattice `values` over `lattice`, drawn through its analytic display. */
async function scalar(values: readonly number[], lattice?: Lattice, gain?: number) {
  const field = await paintedScalar(context!, values, lattice, gain);
  fields.push(field);
  return field;
}
async function vector(strength: number, frame: CompositionFrame = identityCompositionFrame) {
  const field = await uniformVector(context!, frame, strength);
  fields.push(field);
  return field;
}
/**
 * Flow arrows read the committed lattice, while the picture comes from the display. A lattice the producer cannot
 * make (a saddle, a rejected sample) is borrowed beside the display of a uniform field with the same layout.
 */
async function craftedVector(
  values: readonly (readonly [number, number])[],
  frame: CompositionFrame = identityCompositionFrame,
  flags: number = FIELD_GPU_SAMPLE_ABI.nativeValid,
  // Samples ahead of the lattice, all invalid: a reader that ignores the offset finds no arrows.
  sampleOffset = 0,
): Promise<AnalyticField<FieldRef>> {
  const field = await vector(1, frame),
    data = new ArrayBuffer((sampleOffset + 4) * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes),
    view = new DataView(data);
  values.forEach((value, i) => {
    view.setFloat32((sampleOffset + i) * 16, value[0], true);
    view.setFloat32((sampleOffset + i) * 16 + 4, value[1], true);
    view.setUint32((sampleOffset + i) * 16 + 8, flags, true);
  });
  for (let i = 0; i < sampleOffset + 4; i++) {
    view.setUint32(i * 16 + 12, FIELD_GPU_SAMPLE_ABI.vectorKind, true);
  }
  const buffer = context!.device.createBuffer({ size: data.byteLength, usage: ['storage', 'copy_dst'] });
  buffer.write(data);
  buffers.push(buffer);
  const crafted: FieldViewRoot = { ...field.root, buffer: buffer.gpu, sampleOffset },
    { preparation } = field.analyticDisplay;
  return {
    ...field,
    root: crafted,
    analyticDisplay: {
      ...field.analyticDisplay,
      root: crafted,
      preparation: { ...preparation, root: { ...preparation.root, sampleOffset } },
    },
  };
}
function request(field: AnalyticField<FieldRef>, width = 129, cssWidth = width): FieldViewRequest {
  return {
    output: field.ref,
    analyticDisplay: field.analyticDisplay,
    look: passLook(createLook('color-field', createScene('droplets', 1)), field.ref).look,
    scalarPolicy: {
      output: field.ref as FieldRef<ScalarSelection>,
      threshold: 0,
      bounds: { min: -1, max: 1 },
      ambiguity: 'high',
    },
    colorBounds: { min: -1, max: 1 },
    camera: { x: 0.5, y: 0.5, zoom: 1 },
    raster: { cssWidth, cssHeight: cssWidth, width, height: width },
  };
}
async function pixel(texture: Texture, x: number, y: number): Promise<number[]> {
  const bytes = await texture.read({ mipLevel: 0, region: { origin: [x, y, 0], size: [1, 1, 1] } });
  return Array.from(bytes.slice(0, 4));
}
async function redPixels(texture: Texture, width: number, centerX: number, centerY: number, radius = 2) {
  const bytes = await texture.read({ mipLevel: 0, region: 'all' });
  const pixels: { x: number; y: number; rgba: number[] }[] = [];
  for (let y = centerY - radius; y <= centerY + radius; y++) {
    for (let x = centerX - radius; x <= centerX + radius; x++) {
      const offset = (y * width + x) * 4;
      if (bytes[offset] > bytes[offset + 1] + 60 && bytes[offset] > bytes[offset + 2] + 60) {
        pixels.push({ x, y, rgba: Array.from(bytes.slice(offset, offset + 4)) });
      }
    }
  }
  return pixels;
}
async function redCount(texture: Texture, width: number, centerX: number, centerY: number, radius = 2) {
  return (await redPixels(texture, width, centerX, centerY, radius)).length;
}
test('native field view reads the exact palette entry and physical/CSS DPR without field writes', async () => {
  const { renderer } = await setup(),
    // Palette position 191.45 under the -1..1 range, where the nearest entry is a visible step off the blend.
    position = 191.45,
    value = (2 * position) / 255 - 1,
    field = await scalar([value, value, value, value]),
    span = field.root,
    before = await readSamples(context!, span, 4);
  for (const [size, css] of [
    [17, 17],
    [35, 17.5],
    [129, 43],
  ]) {
    const texture = target(size),
      input = request(field, size, css);
    const look = { ...input.look, fieldScale: { ...input.look.fieldScale, palette: 'inferno', boost: 0 } };
    await renderer.render(span, { ...input, look }, () => texture.gpu);
    expectPaletteBlend(await pixel(texture, Math.floor(size / 2), Math.floor(size / 2)), 'inferno', position);
    expect(renderer.stats.fieldMaterializeCount).toBe(0);
  }
  expect(await readSamples(context!, span, 4)).toEqual(before);
});

test('classic compact MS draws straight ambiguous-cell segments and camera-only redraw does not compute geometry', async () => {
  const { renderer } = await setup(),
    texture = target(),
    field = await scalar([1, -1, -1, 1]),
    input = { ...request(field), contourMode: 'marching-squares' as const },
    span = field.root;
  const look = {
    ...input.look,
    shading: 'shadingNone' as const,
    overlays: { ...input.look.overlays, contour: true },
  };
  await renderer.render(span, { ...input, look }, () => texture.gpu);
  const point = viewWorldToCss(createViewTransform(input.camera, input.raster), { x: 0.75, y: 0.25 });
  // This point lies on a straight classic segment, away from the bilinear zero cross.
  expect(await pixel(texture, Math.floor(point.x), Math.floor(point.y))).toEqual([117, 241, 209, 255]);
  expect(renderer.stats.contourComputeCount).toBe(1);
  await renderer.render(span, { ...input, look, camera: { x: 0.45, y: 0.55, zoom: 2 } }, () => texture.gpu);
  expect(renderer.stats.contourComputeCount).toBe(1);
  await renderer.render(
    span,
    { ...input, look: { ...look, levels: true, coloredLevels: true, levelCount: 16 } },
    () => texture.gpu,
  );
  expect(renderer.stats.contourComputeCount).toBe(1);
  await renderer.render(
    span,
    { ...input, look, scalarPolicy: { ...input.scalarPolicy!, threshold: 0.2 } },
    () => texture.gpu,
  );
  expect(renderer.stats.contourComputeCount).toBe(2);
  expect(renderer.stats.fieldMaterializeCount).toBe(0);
  expect(renderer.stats.compileCount).toBe(4);
});

test('withholding a view target leaves the next draw to compute its contour and critical points', async () => {
  const { renderer } = await setup();
  const field = await scalar([1, -1, -1, 1]);
  const input = request(field);
  const shown: FieldViewRequest = {
    ...input,
    contourMode: 'marching-squares',
    look: {
      ...input.look,
      overlays: { ...input.look.overlays, contour: true, criticalPoints: true },
    },
  };
  await renderer.render(field.root, shown, () => undefined);
  expect(renderer.stats).toMatchObject({ renderCount: 0, contourComputeCount: 0, classifyComputeCount: 0 });
  const texture = target();
  await renderer.render(field.root, shown, () => texture.gpu);
  expect(renderer.stats).toMatchObject({ renderCount: 1, contourComputeCount: 1, classifyComputeCount: 1 });
});

test('X-ray draws the classic marching squares segment under Field contours with the Contour overlay off', async () => {
  const { renderer } = await setup(),
    texture = target(),
    field = await scalar([1, -1, -1, 1]),
    input = request(field),
    look = { ...input.look, shading: 'shadingNone' as const };
  const point = viewWorldToCss(createViewTransform(input.camera, input.raster), { x: 0.75, y: 0.25 });
  await renderer.render(field.root, { ...input, look }, () => texture.gpu);
  expect(await pixel(texture, Math.floor(point.x), Math.floor(point.y))).not.toEqual([117, 241, 209, 255]);
  await renderer.render(field.root, { ...input, look, xray: true }, () => texture.gpu);
  // The same straight classic segment the Marching squares mode draws.
  expect(await pixel(texture, Math.floor(point.x), Math.floor(point.y))).toEqual([117, 241, 209, 255]);
});

test('X-ray keeps a second scalar contour separate from the ordinary marching-squares contour', async () => {
  const { context, renderer } = await setup();
  const texture = target();
  const ordinary = await scalar([-1, 1, -1, 1]);
  const technical = await scalar([-1, -1, 1, 1]);
  const samples = new Uint8Array(128);
  samples.set(await readSamples(context, ordinary.root, 4));
  samples.set(await readSamples(context, technical.root, 4), 64);
  const buffer = context.device.createBuffer({ size: samples.byteLength, usage: ['storage', 'copy_dst'] });
  buffer.write(samples);
  buffers.push(buffer);
  const root = { ...ordinary.root, buffer: buffer.gpu, sampleOffset: 0 };
  const input = {
    ...request(ordinary),
    analyticDisplay: {
      ...ordinary.analyticDisplay,
      root,
      preparation: {
        ...ordinary.analyticDisplay.preparation,
        root: { ...ordinary.analyticDisplay.preparation.root, sampleOffset: 0 },
      },
    },
    contourMode: 'marching-squares' as const,
  };
  const look = {
    ...input.look,
    shading: 'shadingNone' as const,
    overlays: { ...input.look.overlays, contour: true },
  };
  const xray = {
    root: { ...technical.root, buffer: buffer.gpu, sampleOffset: 4 },
    display: technical.analyticDisplay.preparation,
    ref: technical.ref,
    threshold: 0,
    ambiguity: 'high' as const,
    colorBounds: { min: -1, max: 1 },
  };
  const ordinaryPoint = viewWorldToCss(createViewTransform(input.camera, input.raster), { x: 0.5, y: 0.25 });
  const technicalPoint = viewWorldToCss(createViewTransform(input.camera, input.raster), { x: 0.25, y: 0.5 });
  const read = (point: { x: number; y: number }) => pixel(texture, Math.floor(point.x), Math.floor(point.y));
  await renderer.render(root, { ...input, look }, () => texture.gpu);
  const ordinaryColor = await read(ordinaryPoint);
  const previous = await read(technicalPoint);
  expect(ordinaryColor).toEqual([117, 241, 209, 255]);
  expect(previous).not.toEqual(ordinaryColor);
  await renderer.render(root, { ...input, look, xray }, () => texture.gpu);
  expect(await read(ordinaryPoint)).toEqual(ordinaryColor);
  expect(await read(technicalPoint)).toEqual(ordinaryColor);
  expect(renderer.stats.contourComputeCount).toBe(2);
  await renderer.render(root, { ...input, look }, () => texture.gpu);
  expect(await read(technicalPoint)).toEqual(previous);
});

/** Pixels at world points under one look, contour mode and Ambiguous cells choice, with the Contour overlay off. */
async function viewPixels(
  field: AnalyticField<FieldRef>,
  look: Partial<FieldViewRequest['look']>,
  contourMode: 'field' | 'marching-squares',
  ambiguity: AmbiguityRule,
  points: readonly (readonly [number, number])[],
) {
  const texture = target(),
    input = request(field);
  await renderer!.render(
    field.root,
    {
      ...input,
      contourMode,
      scalarPolicy: { ...input.scalarPolicy!, ambiguity },
      look: { ...input.look, ...look, overlays: { ...input.look.overlays, contour: false } },
    },
    () => texture.gpu,
  );
  const view = createViewTransform(input.camera, input.raster);
  return Promise.all(
    points.map(([x, y]) => {
      const css = viewWorldToCss(view, { x, y });
      return pixel(texture, Math.floor(css.x), Math.floor(css.y));
    }),
  );
}

test('the threshold fill follows marching squares cell by cell with the Ambiguous cells rule', async () => {
  await setup();
  const field = await scalar([1, -1, -1, 1]),
    look = { shading: 'solid' as const, levels: false };
  // (.6,.3) lies between the bilinear zero cross and the straight segment cutting off the TR corner; (.1,.1) is
  // inside the fill in every mode, (.9,.1) outside it.
  const points = [
    [0.6, 0.3],
    [0.1, 0.1],
    [0.9, 0.1],
  ] as const;
  const [smooth, filled, empty] = await viewPixels(field, look, 'field', 'high', points);
  expect(filled).not.toEqual(empty);
  expect(smooth).toEqual(empty);
  // Connecting high corners keeps the saddle's middle high; connecting low corners cuts it.
  const high = await viewPixels(field, look, 'marching-squares', 'high', points);
  expect(high).toEqual([filled, filled, empty]);
  const low = await viewPixels(field, look, 'marching-squares', 'low', points);
  expect(low).toEqual([empty, filled, empty]);
});

test('the asymptotic decider connects a saddle the Center value rule connects the other way, for line and fill', async () => {
  await setup();
  // Diagonal pair 3.5, 0.1 against -1, -2: the corner average is 0.15 (Center value connects high) while the
  // bilinear saddle value is -0.25 (the decider connects low). The negated field is the mirror: Center value
  // connects low and the decider high. Edge crossings: bottom x = .778, left y = .636, right y = .909, top
  // x = .952. In both cases Center value's segments pass (.889,.455) and (.476,.818), the decider's (.389,.318)
  // and (.976,.955).
  const cases = [
    { values: [3.5, -1, -2, 0.1], decider: 'low', corner: [0.97, 0.03] },
    { values: [-3.5, 1, 2, -0.1], decider: 'high', corner: [0.03, 0.03] },
  ] as const;
  for (const { values, decider: deciderSide, corner } of cases) {
    const field = await scalar([...values]),
      look = { shading: 'solid' as const, levels: false },
      middle = [[0.5, 0.5]] as const;
    const [empty] = await viewPixels(field, look, 'marching-squares', 'center', [corner]);
    const [filled] = await viewPixels(field, look, 'marching-squares', 'high', middle);
    expect(await viewPixels(field, look, 'marching-squares', 'low', middle)).toEqual([empty]);
    const [center] = await viewPixels(field, look, 'marching-squares', 'center', middle);
    const [decider] = await viewPixels(field, look, 'marching-squares', 'decider', middle);
    expect(center).toEqual(deciderSide === 'high' ? empty : filled);
    expect(decider).toEqual(deciderSide === 'high' ? filled : empty);
    expect(center).not.toEqual(decider);
    const input = { ...request(field), contourMode: 'marching-squares' as const },
      view = createViewTransform(input.camera, input.raster),
      lineLook = {
        ...input.look,
        shading: 'shadingNone' as const,
        overlays: { ...input.look.overlays, contour: true },
      };
    const linePixels = async (ambiguity: AmbiguityRule) => {
      const texture = target();
      await renderer!.render(
        field.root,
        { ...input, look: lineLook, scalarPolicy: { ...input.scalarPolicy!, ambiguity } },
        () => texture.gpu,
      );
      return Promise.all(
        [
          [0.889, 0.455],
          [0.476, 0.818],
          [0.389, 0.318],
          [0.976, 0.955],
        ].map(([x, y]) => {
          const css = viewWorldToCss(view, { x, y });
          return pixel(texture, Math.floor(css.x), Math.floor(css.y));
        }),
      );
    };
    const line = [117, 241, 209, 255],
      onLine = async (ambiguity: AmbiguityRule) =>
        (await linePixels(ambiguity)).map((rgba) => rgba.join() === line.join());
    expect(await onLine('center')).toEqual([true, true, false, false]);
    expect(await onLine('decider')).toEqual([false, false, true, true]);
  }
});

test('level lines follow marching squares segments in that mode and keep their styles', async () => {
  await setup();
  const field = await scalar([1, -1, -1, 1]),
    // Levels at ±0.5. The 0.5 segment cutting off TR runs (.25,0)–(1,.75) through (.625,.375), where the bilinear
    // value is near zero; the bilinear 0.5 curve crosses the diagonal at (.146,.146), far from any segment.
    segment = [0.625, 0.375] as const,
    curve = [0.1464, 0.1464] as const,
    look = { shading: 'shadingNone' as const, levels: true, levelCount: 3, coloredLevels: false },
    points = [segment, curve];
  const plain = (mode: 'field' | 'marching-squares') =>
    viewPixels(field, { ...look, levels: false }, mode, 'high', points);
  const [fieldBare, msBare] = [await plain('field'), await plain('marching-squares')];
  const fieldLines = await viewPixels(field, look, 'field', 'high', points);
  expect(fieldLines[0]).toEqual(fieldBare[0]);
  expect(fieldLines[1]).not.toEqual(fieldBare[1]);
  const msLines = await viewPixels(field, look, 'marching-squares', 'high', points);
  expect(msLines[0]).not.toEqual(msBare[0]);
  expect(msLines[1]).toEqual(msBare[1]);
  // Style and colour reach marching-squares lines: Strength by size and palette colours each change the pixel.
  const strength = await viewPixels(field, { ...look, levelStyle: 'strength' }, 'marching-squares', 'high', [
    segment,
  ]);
  expect(strength[0]).not.toEqual(msLines[0]);
  const colored = await viewPixels(field, { ...look, coloredLevels: true }, 'marching-squares', 'high', [
    segment,
  ]);
  expect(colored[0]).not.toEqual(msLines[0]);
});

test('marching-squares fill takes the high side of a single segment and nothing of a zero-area saddle', async () => {
  await setup();
  const look = { shading: 'solid' as const, levels: false };
  // The segment cutting off TL runs (.5,0)–(0,.5); (.27,.27) lies past it but inside the bilinear curve.
  const points = [
    [0.1, 0.1],
    [0.27, 0.27],
    [0.8, 0.8],
  ] as const;
  const [filled, , empty] = await viewPixels(await scalar([1, -1, -1, 1]), look, 'field', 'high', [
    [0.1, 0.1],
    [0.5, 0.5],
    [0.9, 0.1],
  ]);
  expect(await viewPixels(await scalar([1, -1, -1, -1]), look, 'marching-squares', 'high', points)).toEqual([
    filled,
    empty,
    empty,
  ]);
  expect(await viewPixels(await scalar([-1, 1, 1, 1]), look, 'marching-squares', 'high', points)).toEqual([
    empty,
    filled,
    filled,
  ]);
  // TL and BR exactly at the threshold, TR and BL below: connecting high corners leaves only the diagonal.
  for (const ambiguity of ['high', 'low'] as const) {
    expect(
      await viewPixels(await scalar([0, -1, -1, 0]), look, 'marching-squares', ambiguity, [
        [0.2, 0.7],
        [0.7, 0.2],
      ]),
    ).toEqual([empty, empty]);
  }
});

test('a marching-squares level line reaches into the neighbouring cell and log spacing places its levels', async () => {
  await setup();
  const look = { shading: 'shadingNone' as const, levels: true, levelCount: 3, coloredLevels: false };
  // Two columns of cells; the 0.5 segment runs just right of x = .5, inside the right cells only.
  const field = await scalar([0, 0.4999, 1.45, 0, 0.4999, 1.45, 0, 0.4999, 1.45], squareLattice(3)),
    texture = target(258),
    input = request(field, 258, 129);
  const render = async (levels: boolean) => {
    await renderer!.render(
      field.root,
      {
        ...input,
        contourMode: 'marching-squares',
        look: { ...input.look, ...look, levels, overlays: { ...input.look.overlays, contour: false } },
      },
      () => texture.gpu,
    );
    // Device pixel 128 of 258 sits at world .498, in the left cells, half a device pixel from the line.
    return pixel(texture, 128, 129);
  };
  const bare = await render(false);
  expect(await render(true)).not.toEqual(bare);

  // v = 2x - 1: Logarithmic places a level at 0.4 (x = .7), From threshold at 0.5 (x = .75).
  const ramp = await scalar([-1, 1, -1, 1]),
    at = [[0.7, 0.5]] as const;
  const [plain] = await viewPixels(ramp, { ...look, levels: false }, 'marching-squares', 'high', at);
  const [even] = await viewPixels(ramp, look, 'marching-squares', 'high', at);
  const [log] = await viewPixels(ramp, { ...look, levelSpacing: 'log' }, 'marching-squares', 'high', at);
  expect(even).toEqual(plain);
  expect(log).not.toEqual(plain);
});

test('marching-squares level lines still draw beside a corner far below the colour range', async () => {
  await setup();
  // TL at -10 against bounds -1..1: the 0.5 segment runs about (.954,0)–(0,.954) through (.477,.477).
  const field = await scalar([-10, 1, 1, 1]),
    look = { shading: 'shadingNone' as const, levels: true, levelCount: 3, coloredLevels: false },
    points = [[0.477, 0.477]] as const;
  const [bare] = await viewPixels(field, { ...look, levels: false }, 'marching-squares', 'high', points);
  const [lined] = await viewPixels(field, look, 'marching-squares', 'high', points);
  expect(lined).not.toEqual(bare);
});

test('a raster inset moves field and contour geometry together, as a pure translation by half the inset', async () => {
  const { renderer } = await setup(),
    field = await scalar([1, -1, -1, 1]),
    input = { ...request(field), contourMode: 'marching-squares' as const };
  const span = field.root;
  const looks = [
    input.look,
    { ...input.look, shading: 'shadingNone' as const, overlays: { ...input.look.overlays, contour: true } },
  ];
  // The cover leaves 89 px; a scene reaching 44.5 px to the right then centres 20 px left of the middle.
  const cover = { left: 0, right: 40, top: 0, bottom: 0 },
    frame = { left: 0.2, right: 44.5 / 129, top: 0.5, bottom: 0.5 },
    shift = 20;
  for (const look of looks) {
    const plain = target(),
      covered = target();
    await renderer.render(span, { ...input, look }, () => plain.gpu);
    await renderer.render(
      span,
      { ...input, look, raster: { ...input.raster, cover, frame } },
      () => covered.gpu,
    );
    const a = await plain.read({ mipLevel: 0, region: 'all' }),
      b = await covered.read({ mipLevel: 0, region: 'all' });
    let differing = 0,
      compared = 0;
    for (let y = 0; y < 129; y++) {
      for (let x = 0; x < 129 - shift; x++) {
        compared++;
        const at = (y * 129 + x) * 4,
          from = (y * 129 + x + shift) * 4;
        if ([0, 1, 2, 3].some((channel) => b[at + channel] !== a[from + channel])) {
          differing++;
        }
      }
    }
    expect(compared).toBeGreaterThan(0);
    expect(differing).toBe(0);
    expect(Array.from(a).some((value, index) => value !== b[index])).toBe(true);
  }
});

test('palette-colored levels retain their color without darkening adjacent field pixels at multiple DPRs', async () => {
  const { renderer } = await setup();
  const field = await scalar([-1, 1, -1, 1]),
    span = field.root;
  for (const dpr of [1, 3]) {
    const width = 129 * dpr,
      texture = target(width),
      input = request(field, width, 129),
      center = Math.floor(width / 2);
    const look = {
      ...input.look,
      fieldScale: { ...input.look.fieldScale, palette: 'batlow', boost: 0.08 },
      lineScale: { ...input.look.lineScale, palette: 'batlow', boost: 0.08 },
      gradient: false,
      levels: false,
      coloredLevels: true,
      levelCount: 3,
      overlays: { ...input.look.overlays, contour: false, grid: false, points: false },
    };
    await renderer.render(span, { ...input, look }, () => texture.gpu);
    const left = await pixel(texture, center - dpr, center),
      right = await pixel(texture, center + dpr, center);
    await renderer.render(span, { ...input, look: { ...look, levels: true } }, () => texture.gpu);
    // The level at the middle of the range, stretched by the boost: position 130.44.
    const boost = 10 ** (2 * 0.08) - 1;
    expectPaletteBlend(
      await pixel(texture, center, center),
      'batlow',
      (Math.asinh(boost * 0.5) / Math.asinh(boost)) * 255,
    );
    expect(await pixel(texture, center - dpr, center)).toEqual(left);
    expect(await pixel(texture, center + dpr, center)).toEqual(right);
  }
});

test('unsupported compiler diagnostics reject while preserving old presentation pixels and borrowed field resources', async () => {
  const { renderer } = await setup(),
    texture = target(17),
    field = await scalar([0.5, 0.5, 0.5, 0.5]),
    input = request(field, 17),
    span = field.root;
  await renderer.render(span, input, () => texture.gpu);
  const before = await pixel(texture, 8, 8),
    stats = renderer.stats;
  await expect(
    renderer.render(span, { ...input, look: { ...input.look, shading: 'mix' } }, () => texture.gpu),
  ).rejects.toThrow(/authored diagnostic membership/);
  await expect(
    renderer.render(span, { ...input, look: { ...input.look, shading: 'phase' } }, () => texture.gpu),
  ).rejects.toThrow(/enabled wave source in this scalar field/);
  expect(await pixel(texture, 8, 8)).toEqual(before);
  expect(renderer.stats).toEqual(stats);
  renderer.dispose();
  expect(new Float32Array((await readSamples(context!, span, 1)).buffer)[0]).toBe(0.5);
  expect(context!.status).toBe('alive');
});

test('a translated and scaled lattice is shared by native reconstruction and classic geometry at zoom/pan', async () => {
  const { renderer } = await setup(),
    texture = target(129),
    field = await scalar([1, -1, -1, 1], { i0: 1, j0: 1, nx: 2, ny: 2, h: 0.5 }),
    input = { ...request(field), contourMode: 'marching-squares' as const };
  const span = field.root;
  const look = {
    ...input.look,
    shading: 'shadingNone' as const,
    overlays: { ...input.look.overlays, contour: true },
  };
  const camera = { x: 0.75, y: 0.75, zoom: 2 };
  await renderer.render(span, { ...input, camera, look }, () => texture.gpu);
  // The lattice spans (0.5, 0.5) to (1, 1), so local (.75,.25) is world (.875,.625): the same straight MS segment as the identity case.
  const point = viewWorldToCss(createViewTransform(camera, input.raster), { x: 0.875, y: 0.625 });
  expect(await pixel(texture, Math.floor(point.x), Math.floor(point.y))).toEqual([117, 241, 209, 255]);
  expect(renderer.stats.contourComputeCount).toBe(1);
});

test('resident native vector arrows follow camera/DPR in CSS pixels without changing the field buffer', async () => {
  const { renderer } = await setup(),
    field = await vector(0.8),
    base = request(field, 258, 129),
    input: FieldViewRequest = {
      ...base,
      scalarPolicy: undefined,
      look: { ...base.look, shading: 'shadingNone' },
      camera: { x: 0.48, y: 0.53, zoom: 1.5 },
      flow: {
        appearance: {
          arrows: true,
          arrowDensity: 3,
          arrowColor: '#ff0000',
        },
      },
    },
    span = field.root,
    before = await readSamples(context!, span, 4);
  const frame = target(258);
  // The viewport-center glyph is inside the native lattice under this zoom/pan.
  await renderer.render(span, input, () => frame.gpu);
  const center = await pixel(frame, 120, 114);
  expect(center[0]).toBeGreaterThan(center[1] + 80);
  expect(center[0]).toBeGreaterThan(180);
  expect(await readSamples(context!, span, 4)).toEqual(before);
  expect(renderer.stats.nativeCpuSamples).toBe(0);
});

test('invalid vector samples suppress flow arrows without changing the shading-none background', async () => {
  const { renderer } = await setup(),
    invalid = await craftedVector(
      [
        [0.8, 0],
        [0.8, 0],
        [0.8, 0],
        [0.8, 0],
      ],
      undefined,
      0,
    ),
    base = request(invalid, 258, 129),
    frame = target(258),
    input: FieldViewRequest = {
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
    };
  await renderer.render(invalid.root, input, () => frame.gpu);
  expect(await pixel(frame, 120, 114)).toEqual([16, 23, 37, 255]);
  expect(renderer.stats.nativeCpuSamples).toBe(0);
});

test('actual rotated vector producer presents its already-transformed world velocity once', async () => {
  const { renderer } = await setup(),
    producerFrame = { x: 0.5, y: 0.5, size: 0.5, rotation: Math.PI / 2 },
    field = await vector(1.6, producerFrame),
    frame = target(258),
    input: FieldViewRequest = {
      ...request(field, 258, 129),
      scalarPolicy: undefined,
      look: { ...request(field, 258, 129).look, shading: 'shadingNone' },
      flow: {
        appearance: {
          arrows: true,
          arrowDensity: 1,
          arrowColor: '#ff0000',
        },
      },
    };
  const span = field.root;
  await renderer.render(span, input, () => frame.gpu);
  expect(span.lattice).toEqual(squareLattice(2));
  expect(await redCount(frame, 258, 130, 128)).toBeGreaterThan(0);
  expect(await redCount(frame, 258, 128, 132)).toBeGreaterThan(0);
  expect(await redCount(frame, 258, 132, 132)).toBeGreaterThan(0);
  expect(await redCount(frame, 258, 130, 124)).toBeGreaterThan(0);
  expect(await redCount(frame, 258, 120, 129)).toBe(0);
});

test('pixels with no value draw the background, not a color; a huge lattice still draws color', async () => {
  const { renderer } = await setup(),
    texture = target(33),
    small = await scalar([0, 1, 2, 3], { i0: 3, j0: 3, nx: 3, ny: 3, h: 0.125 }, 1);
  await renderer.render(small.root, request(small, 33), () => texture.gpu);
  expect(await pixel(texture, 1, 1)).toEqual([16, 23, 37, 255]);
  expect(await pixel(texture, 16, 16)).not.toEqual([16, 23, 37, 255]);
  const huge = await scalar([1e6, 1e6, 1e6, 1e6], undefined, 2);
  await renderer.render(huge.root, request(huge, 33), () => texture.gpu);
  expect(await pixel(texture, 16, 16)).not.toEqual([16, 23, 37, 255]);
});

test('flow arrows read the lattice at its sample offset, not at the start of the buffer', async () => {
  const { renderer } = await setup(),
    field = await craftedVector(
      [
        [0.8, 0],
        [0.8, 0],
        [0.8, 0],
        [0.8, 0],
      ],
      undefined,
      FIELD_GPU_SAMPLE_ABI.nativeValid,
      17 ** 2,
    ),
    base = request(field, 258, 129),
    frame = target(258),
    input: FieldViewRequest = {
      ...base,
      scalarPolicy: undefined,
      look: { ...base.look, shading: 'shadingNone' },
      camera: { x: 0.48, y: 0.53, zoom: 1.5 },
      flow: {
        appearance: {
          arrows: true,
          arrowDensity: 3,
          arrowColor: '#ff0000',
        },
      },
    };
  await renderer.render(field.root, input, () => frame.gpu);
  // The glyph the sample-offset-zero arrows test finds at the viewport centre.
  const center = await pixel(frame, 120, 114);
  expect(center[0]).toBeGreaterThan(center[1] + 80);
  expect(center[0]).toBeGreaterThan(180);
});

async function particleRing(view = renderer!) {
  const { ring, count, points, head } = view.inspectParticles()!;
  const staging = context!.device.createBuffer({ size: ring.size, usage: ['copy_dst', 'copy_src'] }),
    encoder = context!.device.gpu.createCommandEncoder();
  encoder.copyBufferToBuffer(ring, 0, staging.gpu, 0, ring.size);
  context!.device.gpu.queue.submit([encoder.finish()]);
  const values = new Float32Array(await staging.read(ring.size));
  staging.destroy();
  return { values, count, points, head };
}

test('Flow ribbons step by the velocity the arrows read, times a 1/60 s slice, at every zoom', async () => {
  const { renderer } = await setup(),
    // Rotated and scaled, so a basis or y-sign slip shows as a wrong direction.
    field = await vector(1.6, { x: 0.5, y: 0.5, size: 0.5, rotation: Math.PI / 3 }),
    samples = new DataView((await readSamples(context!, field.root, 1)).buffer),
    velocity = [samples.getFloat32(0, true), samples.getFloat32(4, true)],
    frame = target(129);
  expect(Math.hypot(velocity[0], velocity[1])).toBeGreaterThan(0.1);
  for (const zoom of [0.25, 1, 32]) {
    const base = request(field);
    for (let step = 0; step < 12; step++) {
      await renderer.render(
        field.root,
        {
          ...base,
          scalarPolicy: undefined,
          look: { ...base.look, shading: 'shadingNone', particles: true },
          camera: { ...base.camera, zoom },
          simulationTime: step / 60,
        },
        () => frame.gpu,
      );
    }
    const { values, count, points, head } = await particleRing();
    let compared = 0;
    for (let id = 0; id < count; id++) {
      const before = (id * points + ((head + points - 1) % points)) * 4,
        after = (id * points + head) * 4;
      // Past 1, w counts the steps of the path.
      if (values[after + 3] < 2) {
        continue;
      }
      expect(values[after] - values[before]).toBeCloseTo(velocity[0] / 60, 6);
      expect(values[after + 1] - values[before + 1]).toBeCloseTo(velocity[1] / 60, 6);
      compared++;
    }
    expect(compared, `zoom ${zoom}`).toBeGreaterThan(count / 2);
  }
});

test('a covered Flow view advances the same ribbons without acquiring or rasterizing a target', async () => {
  const { context, renderer: covered } = await setup(),
    exposed = await createFieldWebGpuView(context),
    frame = target(129);
  try {
    for (const [step, strength] of [0.8, 1.2, 1.6, 1].entries()) {
      const field = await vector(strength, { x: 0.5, y: 0.5, size: 0.5, rotation: Math.PI / 3 }),
        base = request(field),
        look = { ...base.look, shading: 'shadingNone', particles: true } as const,
        input = { ...base, scalarPolicy: undefined, look, simulationTime: step / 60 };
      await covered.render(field.root, { ...input, computeOnly: true }, () => {
        throw Error('covered rendering requested a canvas target');
      });
      await exposed.render(field.root, input, () => frame.gpu);
      const hiddenState = await particleRing(covered),
        exposedState = await particleRing(exposed);
      expect(hiddenState).toEqual(exposedState);
    }
    expect(covered.stats).toMatchObject({ renderCount: 0, contourComputeCount: 0 });
    expect(covered.stats.particleSteps).toBe(exposed.stats.particleSteps);

    const field = await vector(1.4),
      base = request(field),
      visible = {
        ...base,
        scalarPolicy: undefined,
        look: { ...base.look, shading: 'shadingNone', particles: true },
        simulationTime: 5 / 60,
      } as const;
    await covered.render(field.root, visible, () => frame.gpu);
    await exposed.render(field.root, visible, () => frame.gpu);
    expect(await particleRing(covered)).toEqual(await particleRing(exposed));
    expect(covered.stats.renderCount).toBe(1);
  } finally {
    exposed.dispose();
  }
});

test('Flow ribbons are born at the point, along the line, and around the sources, or at random without any', async () => {
  await setup();
  const field = await vector(1.6, { x: 0.5, y: 0.5, size: 0.5, rotation: Math.PI / 3 }),
    frame = target(129);
  // The first frame births every particle, so the newest point of each is where its ribbon starts.
  const births = async (look: Partial<PassLook>, sources?: readonly (readonly [number, number])[]) => {
    // A fresh renderer, since particles only birth on their first step.
    renderer!.dispose();
    renderer = await createFieldWebGpuView(context!);
    const base = request(field);
    await renderer.render(
      field.root,
      {
        ...base,
        scalarPolicy: undefined,
        look: { ...base.look, shading: 'shadingNone', particles: true, ...look },
        simulationTime: 0,
        ...(sources ? { sources } : {}),
      },
      () => frame.gpu,
    );
    const { values, count, points, head } = await particleRing();
    return Array.from({ length: count }, (_, id) => {
      const at = (id * points + head) * 4;
      return [values[at], values[at + 1]] as const;
    });
  };
  const away = (at: readonly [number, number], from: readonly [number, number]) =>
    Math.hypot(at[0] - from[0], at[1] - from[1]);
  const random = await births({});
  expect(Math.max(...random.map((at) => at[0])) - Math.min(...random.map((at) => at[0]))).toBeGreaterThan(1);

  const point = [0.3, 0.6] as const;
  // A ring of 0.5 to 1 times the 0.02 spread.
  expect(
    (await births({ ribbonStart: 'point', ribbonPoint: point })).every(
      (at) => away(at, point) > 0.01 - 1e-5 && away(at, point) < 0.02 + 1e-5,
    ),
  ).toBe(true);

  const line = [
    [0.2, 0.3],
    [0.8, 0.7],
  ] as const;
  const alongLine = await births({ ribbonStart: 'line', ribbonLine: line });
  // Within a hair of the segment: its distances to the two ends sum to its length.
  expect(alongLine.every((at) => away(at, line[0]) + away(at, line[1]) - away(line[0], line[1]) < 1e-5)).toBe(
    true,
  );
  expect(Math.max(...alongLine.map((at) => away(at, line[0])))).toBeGreaterThan(0.8 * away(line[0], line[1]));

  const sources = [
    [0.25, 0.25],
    [0.75, 0.5],
  ] as const;
  const around = await births({ ribbonStart: 'sources' }, sources);
  expect(around.every((at) => sources.some((source) => away(at, source) < 0.02 + 1e-5))).toBe(true);
  for (const source of sources) {
    expect(around.filter((at) => away(at, source) < 0.02 + 1e-5).length).toBeGreaterThan(around.length * 0.3);
  }

  expect(await births({ ribbonStart: 'sources' }, [])).toEqual(random);
});

test('Even flow ribbons step by the velocity direction, turned by the swirl, at a length that divides by zoom', async () => {
  const { renderer } = await setup(),
    field = await vector(1.6, { x: 0.5, y: 0.5, size: 0.5, rotation: Math.PI / 3 }),
    samples = new DataView((await readSamples(context!, field.root, 1)).buffer),
    velocity = [samples.getFloat32(0, true), samples.getFloat32(4, true)],
    size = Math.hypot(velocity[0], velocity[1]),
    frame = target(129);
  // A quarter turn takes (x, y) to (-y, x).
  const direction = [-velocity[1] / size, velocity[0] / size];
  for (const zoom of [1, 4]) {
    const base = request(field);
    for (let step = 0; step < 12; step++) {
      await renderer.render(
        field.root,
        {
          ...base,
          scalarPolicy: undefined,
          look: {
            ...base.look,
            shading: 'shadingNone',
            particles: true,
            ribbonFollow: 'even',
            ribbonSwirl: 90,
            ribbonSpeed: 2,
          },
          camera: { ...base.camera, zoom },
          simulationTime: step / 60,
        },
        () => frame.gpu,
      );
    }
    const { values, count, points, head } = await particleRing();
    const length = (2 * 0.0065) / zoom;
    let compared = 0;
    for (let id = 0; id < count; id++) {
      const before = (id * points + ((head + points - 1) % points)) * 4,
        after = (id * points + head) * 4;
      if (values[after + 3] < 2) {
        continue;
      }
      expect(values[after] - values[before]).toBeCloseTo(direction[0] * length, 6);
      expect(values[after + 1] - values[before + 1]).toBeCloseTo(direction[1] * length, 6);
      compared++;
    }
    expect(compared, `zoom ${zoom}`).toBeGreaterThan(count / 2);
  }
});

/** Critical marks on a 9x9 lattice (50 CSS px cells) of a quadratic whose stationary point is at `at`, in nodes. */
async function criticalMarks(shape: (di: number, dj: number) => number, at: { i: number; j: number }) {
  const { renderer } = await setup(),
    n = 9,
    values = Array.from({ length: n * n }, (_, k) => shape((k % n) - at.i, Math.floor(k / n) - at.j) / 40),
    field = await scalar(values, squareLattice(n)),
    input = request(field, 401),
    texture = target(401),
    look = {
      ...input.look,
      shading: 'solid' as const,
      levels: false,
      overlays: { ...input.look.overlays, contour: false, grid: false, points: false, criticalPoints: true },
    };
  await renderer.render(field.root, { ...input, look }, () => texture.gpu);
  const view = createViewTransform(input.camera, input.raster),
    css = (i: number, j: number) => viewWorldToCss(view, { x: i / (n - 1), y: j / (n - 1) }),
    bytes = await texture.read({ mipLevel: 0, region: 'all' }),
    // Pure white pixels: the glyph strokes, which nothing else on this render reaches.
    whites: { x: number; y: number }[] = [];
  for (let y = 0; y < 401; y++) {
    for (let x = 0; x < 401; x++) {
      const o = (y * 401 + x) * 4;
      if (bytes[o] === 255 && bytes[o + 1] === 255 && bytes[o + 2] === 255) {
        whites.push({ x: x + 0.5, y: y + 0.5 });
      }
    }
  }
  const near = (p: { x: number; y: number }, r: number) =>
    whites.filter((w) => Math.hypot(w.x - p.x, w.y - p.y) <= r);
  return { truth: css(at.i, at.j), node: css(Math.round(at.i), Math.round(at.j)), whites, near };
}

const peak = (di: number, dj: number) => -(di * di + dj * dj);

test('a peak mark sits on its fitted stationary point, not on its grid node', async () => {
  const { truth, node, near } = await criticalMarks(peak, { i: 3.3, j: 4.6 });
  // The filled triangle covers the true point; the node 0.3-0.4 cell away is outside its reach.
  expect(near(truth, 1.5).length).toBeGreaterThan(0);
  expect(near(node, 3).length).toBe(0);
});

// Two like charges along an axis give the di^2 - dj^2 saddle, along a diagonal the di * dj one. The third is
// almost halfway between four nodes, which all fit nearly the same point (an exact tie marks nothing).
// A cross reaches 4 sqrt(2) + the stroke from its centre; 0.1 cell is 5 px.
test.each([
  ['an axis', (di: number, dj: number) => di * di - dj * dj, { i: 3.3, j: 4.6 }],
  ['a diagonal', (di: number, dj: number) => di * dj, { i: 3.3, j: 4.6 }],
  ['a diagonal, near midway', (di: number, dj: number) => di * dj, { i: 3.45, j: 4.55 }],
] as const)('a saddle on %s draws one cross within 0.1 cell of the true point', async (_, shape, at) => {
  const { truth, whites, near } = await criticalMarks(shape, at);
  expect(near(truth, 5).length).toBeGreaterThan(0);
  // No white beyond one cross's reach: a second mark would sit at least 0.2 cell away.
  expect(near(truth, 7).length).toBe(whites.length);
});
