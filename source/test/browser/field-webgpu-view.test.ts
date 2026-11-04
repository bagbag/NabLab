import type { Buffer, Texture } from 'vgpu/core';
import { afterEach, expect, test } from 'vite-plus/test';

import { identityCompositionFrame } from '../../composition';
import type { CompositionFrame } from '../../composition';
import { createLook } from '../../looks';
import { createViewTransform, viewWorldToCss } from '../../model/view-transform';
import { fieldPalette } from '../../palettes';
import { FIELD_GPU_SAMPLE_ABI, type FieldGpuSampleKind } from '../../runtime/field-gpu-layout';
import type {
  FieldNumericDescriptor,
  FieldProgramInstruction,
  FieldProgramRequest,
  FieldProgramRoot,
  FieldProgramJob,
  FieldSelectionShape,
  PreparedFieldProgram,
} from '../../runtime/field-plan';
import { createFieldWebGpu, type FieldWebGpu } from '../../runtime/field-webgpu';
import {
  createFieldWebGpuView,
  type FieldWebGpuView,
  type FieldViewRoot,
  type FieldViewRequest,
} from '../../runtime/field-webgpu-view';
import { prepareFieldWgsl } from '../../runtime/field-wgsl';
import type { FlowWebGpuParticleSpan } from '../../runtime/flow-webgpu';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';
import { createScene } from '../../scenes';

let context: WebGpuContext | undefined,
  renderer: FieldWebGpuView | undefined,
  fieldEvaluator: FieldWebGpu | undefined;
const buffers: Buffer[] = [],
  textures: Texture[] = [];
afterEach(() => {
  fieldEvaluator?.dispose();
  fieldEvaluator = undefined;
  renderer?.dispose();
  renderer = undefined;
  for (const resource of [...buffers.splice(0), ...textures.splice(0)]) {
    resource.destroy();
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
function root(
  values: readonly (readonly [number, number])[],
  n = 2,
  kind: FieldGpuSampleKind = FIELD_GPU_SAMPLE_ABI.scalarKind,
  flags: number = FIELD_GPU_SAMPLE_ABI.nativeValid,
): FieldViewRoot {
  const prefix = 17 ** 2,
    data = new ArrayBuffer((prefix + n * n) * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes),
    view = new DataView(data);
  for (let i = 0; i < prefix + n * n; i++) {
    const value = i < prefix ? [99, 99] : values[(i - prefix) % values.length];
    view.setFloat32(i * 16, value[0], true);
    view.setFloat32(i * 16 + 4, value[1], true);
    view.setUint32(i * 16 + 8, flags, true);
    view.setUint32(i * 16 + 12, kind, true);
  }
  const buffer = context!.device.createBuffer({
    size: data.byteLength,
    usage: ['storage', 'copy_dst', 'copy_src'],
  });
  buffer.write(data);
  buffers.push(buffer);
  return { buffer: buffer.gpu, sampleOffset: prefix, n, kind, frame: identityCompositionFrame };
}
function request(width = 129, cssWidth = width): FieldViewRequest {
  return {
    output: { object: 'a', kind: 'scalar', output: 'value' },
    look: createLook('color-field', createScene('droplets', 1)),
    scalarPolicy: {
      output: { object: 'a', kind: 'scalar', output: 'value' },
      threshold: 0,
      bounds: { min: -1, max: 1 },
      ambiguity: 'high',
    },
    numericBounds: { min: -1, max: 1 },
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
function vectorProducer(frame: CompositionFrame): PreparedFieldProgram {
  const selection: FieldSelectionShape = { kind: 'vector', output: 'velocity', meaning: 'velocity' },
    output = { nativeKind: 'vector', units: 'world/scene-second' } as const,
    instruction: FieldProgramInstruction = { id: 'producer', kind: 'vector', kernel: 'uniform', output },
    root: FieldProgramRoot = {
      instruction: 0,
      object: 'producer',
      nativeSelection: selection,
      nativeOutput: output,
      samples: 2,
      frame,
      sampleOffset: 0,
      sampleCount: 4,
      validationEntries: [0],
    },
    request: FieldProgramRequest = {
      nativeRoot: 0,
      object: 'producer',
      selection,
      outputUnits: 'world/scene-second',
    },
    job: FieldProgramJob = {
      nativeRoot: 0,
      validationEntries: [0],
      samples: 2,
      frame,
      invocationOffset: 0,
      invocationCount: 4,
    },
    descriptor: FieldNumericDescriptor = {
      instruction: 0,
      id: 'producer',
      kind: 'vector',
      frame,
      strength: 1.6,
      scale: 1,
      seed: 0,
    };
  return {
    program: {
      branch: 'living',
      instructions: [instruction],
      roots: [root],
      requests: [request],
      jobs: [job],
      validationEntries: [0],
    },
    descriptors: [descriptor],
    residentInputs: [],
  };
}

test('native field view reads odd packed prefixes, exact palette entries and physical/CSS DPR without field writes', async () => {
  const { renderer } = await setup();
  const span = root([[0, 0]]),
    borrowed = buffers[0],
    before = await borrowed.read(64, span.sampleOffset * 16);
  for (const [size, css] of [
    [17, 17],
    [35, 17.5],
    [129, 43],
  ]) {
    const texture = target(size),
      input = request(size, css);
    const look = { ...input.look, palette: 'berlin' };
    await renderer.render(span, { ...input, look }, () => texture.gpu);
    const rgba = fieldPalette('berlin').rgba;
    expect(await pixel(texture, Math.floor(size / 2), Math.floor(size / 2))).toEqual(
      Array.from(rgba.slice(128 * 4, 128 * 4 + 4)),
    );
    expect(renderer.stats.fieldMaterializeCount).toBe(0);
    expect(renderer.stats.readbackBytes).toBe(0);
  }
  expect(await borrowed.read(64, span.sampleOffset * 16)).toEqual(before);
});

test('complex wrap reconstructs components before phase, intrinsic zero is background, numeric rejection is distinct', async () => {
  const { renderer } = await setup(),
    texture = target(35),
    base = request(35, 17.5);
  const input: FieldViewRequest = {
    ...base,
    output: { object: 'psi', kind: 'complex', output: 'amplitude' },
    scalarPolicy: undefined,
    phaseDensityBounds: [0, 1],
  };
  const span = root(
    [
      [-0.5, 0.025],
      [-0.5, -0.025],
      [-0.5, 0.025],
      [-0.5, -0.025],
    ],
    2,
    FIELD_GPU_SAMPLE_ABI.complexKind,
  );
  await renderer.render(span, input, () => texture.gpu);
  const rgba = fieldPalette('twilight').rgba,
    background = [16, 23, 37, 255],
    densityStrength = 0.25;
  const observed = await pixel(texture, 17, 17),
    expected = Array.from(rgba.slice(128 * 4, 128 * 4 + 4)).map((value, index) =>
      Math.round(background[index] * (1 - densityStrength) + value * densityStrength),
    );
  observed.forEach((value, i) => expect(Math.abs(value - expected[i])).toBeLessThanOrEqual(1));
  const zero = root([[0, 0]], 2, FIELD_GPU_SAMPLE_ABI.complexKind);
  await renderer.render(zero, input, () => texture.gpu);
  expect(await pixel(texture, 17, 17)).toEqual([16, 23, 37, 255]);
  // Deliberate invalid sample fixture; its real flags must remain untouched by either renderer path.
  const rejected = root([[0, 0]], 2, FIELD_GPU_SAMPLE_ABI.complexKind, FIELD_GPU_SAMPLE_ABI.numericReject);
  const rejectedBuffer = buffers.find(({ gpu }) => gpu === rejected.buffer)!;
  const sampleFlags = async () =>
    new DataView(
      await rejectedBuffer.read(
        4,
        rejected.sampleOffset * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes + FIELD_GPU_SAMPLE_ABI.flagsByteOffset,
      ),
    ).getUint32(0, true);
  await renderer.render(rejected, input, () => texture.gpu);
  expect(await pixel(texture, 17, 17)).toEqual(background);
  expect(await sampleFlags()).toBe(FIELD_GPU_SAMPLE_ABI.numericReject);
  const beforeNativeUnavailable = renderer.stats;
  const nativeTexture = target(35);
  await renderer.renderNative(rejected, input, () => nativeTexture.gpu);
  expect(await pixel(nativeTexture, 17, 17)).toEqual(background);
  expect(await sampleFlags()).toBe(FIELD_GPU_SAMPLE_ABI.numericReject);
  expect(renderer.stats.nativeCpuSamples).toBe(beforeNativeUnavailable.nativeCpuSamples);
  expect(renderer.stats.readbackBytes).toBe(beforeNativeUnavailable.readbackBytes);
});

test('classic compact MS draws straight ambiguous-cell segments and camera-only redraw does not compute geometry', async () => {
  const { renderer } = await setup(),
    texture = target(),
    input = request();
  const span = root([
    [1, 0],
    [-1, 0],
    [-1, 0],
    [1, 0],
  ]);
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
  expect(renderer.stats.compileCount).toBe(6);
});

test('a raster inset moves field and contour geometry together, as a pure translation by half the inset', async () => {
  const { renderer } = await setup(),
    input = request();
  const span = root([
    [1, 0],
    [-1, 0],
    [-1, 0],
    [1, 0],
  ]);
  const looks = [
    input.look,
    { ...input.look, shading: 'shadingNone' as const, overlays: { ...input.look.overlays, contour: true } },
  ];
  const inset = 40,
    shift = inset / 2;
  for (const look of looks) {
    const plain = target(),
      covered = target();
    await renderer.render(span, { ...input, look }, () => plain.gpu);
    await renderer.render(
      span,
      { ...input, look, raster: { ...input.raster, insetRight: inset } },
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
  const span = root([
    [-1, 0],
    [1, 0],
    [-1, 0],
    [1, 0],
  ]);
  for (const dpr of [1, 3]) {
    const width = 129 * dpr,
      texture = target(width),
      input = request(width, 129),
      center = Math.floor(width / 2);
    const look = {
      ...input.look,
      palette: 'berlin',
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
    const rgba = fieldPalette('berlin').rgba;
    expect(await pixel(texture, center, center)).toEqual(Array.from(rgba.slice(128 * 4, 128 * 4 + 4)));
    expect(await pixel(texture, center - dpr, center)).toEqual(left);
    expect(await pixel(texture, center + dpr, center)).toEqual(right);
  }
});

test('unsupported compiler diagnostics reject while preserving old presentation pixels and borrowed field resources', async () => {
  const { renderer } = await setup(),
    texture = target(17),
    input = request(17),
    span = root([[0.5, 0]]);
  await renderer.render(span, input, () => texture.gpu);
  const before = await pixel(texture, 8, 8),
    stats = renderer.stats;
  await expect(
    renderer.render(span, { ...input, look: { ...input.look, shading: 'mix' } }, () => texture.gpu),
  ).rejects.toThrow(/contribution hook/);
  await expect(
    renderer.render(span, { ...input, look: { ...input.look, shading: 'phase' } }, () => texture.gpu),
  ).rejects.toThrow(/enabled wave source in this scalar field/);
  expect(await pixel(texture, 8, 8)).toEqual(before);
  expect(renderer.stats).toEqual(stats);
  renderer.dispose();
  expect(new Float32Array(await buffers[0].read(16, span.sampleOffset * 16))[0]).toBe(0.5);
  expect(context!.status).toBe('alive');
});

test('staged Look changes leave presentation untouched until accepted and can be abandoned', async () => {
  const { renderer } = await setup();
  const span = root([[0.7, 0]]),
    input = request(),
    texture = target();
  await renderer.render(span, input, () => texture.gpu);
  const before = await pixel(texture, 64, 64);
  const changed = {
    ...input,
    look: {
      ...input.look,
      shading: 'shadingNone' as const,
      overlays: { ...input.look.overlays, contour: false },
    },
  };
  const abandoned = await renderer.stage(span, changed);
  expect(await pixel(texture, 64, 64)).toEqual(before);
  renderer.abort(abandoned);
  expect(await pixel(texture, 64, 64)).toEqual(before);
  const accepted = await renderer.stage(span, changed);
  await renderer.present(accepted, () => texture.gpu);
  expect(await pixel(texture, 64, 64)).not.toEqual(before);
  await renderer.render(span, input, () => texture.gpu);
  expect(await pixel(texture, 64, 64)).toEqual(before);
});

test('existing translated/rotated lattice frame is shared by native reconstruction and classic geometry at zoom/pan', async () => {
  const { renderer } = await setup(),
    texture = target(129),
    input = request();
  const base = root([
    [1, 0],
    [-1, 0],
    [-1, 0],
    [1, 0],
  ]);
  const span: FieldViewRoot = { ...base, frame: { x: 0.45, y: 0.55, size: 0.5, rotation: Math.PI / 2 } };
  const look = {
    ...input.look,
    shading: 'shadingNone' as const,
    overlays: { ...input.look.overlays, contour: true },
  };
  const camera = { x: 0.45, y: 0.55, zoom: 2 };
  await renderer.render(span, { ...input, camera, look }, () => texture.gpu);
  // F(.75,.25) = (.575,.675), on the same straight MS segment as the identity case.
  const point = viewWorldToCss(createViewTransform(camera, input.raster), { x: 0.575, y: 0.675 });
  expect(await pixel(texture, Math.floor(point.x), Math.floor(point.y))).toEqual([117, 241, 209, 255]);
  expect(renderer.stats.contourComputeCount).toBe(1);
});

test('resident native vector arrows follow camera/DPR in CSS pixels without changing the field buffer', async () => {
  const { renderer } = await setup(),
    base = request(258, 129),
    input: FieldViewRequest = {
      ...base,
      output: { object: 'v', kind: 'vector', output: 'velocity', meaning: 'velocity' },
      scalarPolicy: undefined,
      look: { ...base.look, shading: 'shadingNone' },
      camera: { x: 0.48, y: 0.53, zoom: 1.5 },
      flow: {
        appearance: {
          arrows: true,
          tracers: true,
          arrowDensity: 3,
          arrowColor: '#ff0000',
          tracerColor: '#00ff00',
          tracerRadiusCss: 2,
        },
      },
    },
    span = root([[0.8, 0]], 2, FIELD_GPU_SAMPLE_ABI.vectorKind),
    borrowed = buffers[0],
    before = await borrowed.read(64, span.sampleOffset * 16);
  const frame = target(258);
  // The viewport-center glyph is inside the native lattice under this zoom/pan.
  await renderer.render(span, input, () => frame.gpu);
  const center = await pixel(frame, 122, 118);
  expect(center[0]).toBeGreaterThan(center[1] + 80);
  expect(center[0]).toBeGreaterThan(180);
  expect(await borrowed.read(64, span.sampleOffset * 16)).toEqual(before);
  expect(renderer.stats.readbackBytes).toBe(0);
  expect(renderer.stats.nativeCpuSamples).toBe(0);
});

test('borrowed committed tracer span draws CSS-radius antialiased quads and remains byte-identical', async () => {
  const { renderer } = await setup(),
    base = request(258, 129),
    frame = target(258),
    particleBuffer = context!.device.createBuffer({ size: 16, usage: ['storage', 'copy_src', 'copy_dst'] });
  buffers.push(particleBuffer);
  particleBuffer.write(new Float32Array([0.5, 0.5, 7, 3]));
  const particles: FlowWebGpuParticleSpan = {
      buffer: particleBuffer.gpu,
      byteOffset: 0,
      byteLength: 16,
      count: 1,
      strideBytes: 16,
      coordinates: 'world-x-right-y-down',
      bounds: 'unit-square',
      layout: 'xy-age-flags',
    },
    before = await particleBuffer.read(16),
    input: FieldViewRequest = {
      ...base,
      output: { object: 'v', kind: 'vector', output: 'velocity', meaning: 'velocity' },
      scalarPolicy: undefined,
      look: { ...base.look, shading: 'shadingNone' },
      flow: {
        appearance: {
          arrows: false,
          tracers: true,
          arrowDensity: 3,
          arrowColor: '#ff0000',
          tracerColor: '#00ff00',
          tracerRadiusCss: 3,
        },
        particles,
      },
    },
    span = root([[0.8, 0]], 2, FIELD_GPU_SAMPLE_ABI.vectorKind);
  await renderer.render(span, input, () => frame.gpu);
  const center = await pixel(frame, 129, 129),
    outsideRadius = await pixel(frame, 140, 129);
  expect(center[1]).toBeGreaterThan(center[0] + 80);
  expect(outsideRadius).toEqual([16, 23, 37, 255]);
  expect(await particleBuffer.read(16)).toEqual(before);
  expect(renderer.stats.readbackBytes).toBe(0);
  expect(renderer.stats.nativeCpuSamples).toBe(0);
});

test('unavailable numeric vectors suppress flow arrows without changing the shading-none background', async () => {
  const { renderer } = await setup(),
    base = request(258, 129),
    frame = target(258),
    input: FieldViewRequest = {
      ...base,
      output: { object: 'v', kind: 'vector', output: 'velocity', meaning: 'velocity' },
      scalarPolicy: undefined,
      look: { ...base.look, shading: 'shadingNone' },
      flow: {
        appearance: {
          arrows: true,
          tracers: true,
          arrowDensity: 3,
          arrowColor: '#ff0000',
          tracerColor: '#00ff00',
          tracerRadiusCss: 2,
        },
      },
    },
    invalid = root([[0.8, 0]], 2, FIELD_GPU_SAMPLE_ABI.vectorKind, FIELD_GPU_SAMPLE_ABI.numericReject);
  await renderer.render(invalid, input, () => frame.gpu);
  expect(await pixel(frame, 122, 118)).toEqual([16, 23, 37, 255]);
  expect(renderer.stats.nativeCpuSamples).toBe(0);
  expect(renderer.stats.readbackBytes).toBe(0);
});

test('a tracer-enabled flow view without an attached particle span is a valid empty presentation', async () => {
  const { renderer } = await setup(),
    base = request(35, 17.5),
    frame = target(35),
    input: FieldViewRequest = {
      ...base,
      output: { object: 'v', kind: 'vector', output: 'velocity', meaning: 'velocity' },
      scalarPolicy: undefined,
      look: { ...base.look, shading: 'shadingNone' },
      flow: {
        appearance: {
          arrows: false,
          tracers: true,
          arrowDensity: 3,
          arrowColor: '#ff0000',
          tracerColor: '#00ff00',
          tracerRadiusCss: 2,
        },
      },
    },
    span = root([[0.8, 0]], 2, FIELD_GPU_SAMPLE_ABI.vectorKind);
  await renderer.render(span, input, () => frame.gpu);
  expect(await pixel(frame, 17, 17)).toEqual([16, 23, 37, 255]);
});

test('private frames are reused across draws and aborts, and replaced when the raster changes', async () => {
  const { renderer } = await setup(),
    scalar = root([
      [0, 0],
      [1, 0],
      [1, 0],
      [0, 0],
    ]),
    small = request(32),
    smallTarget = target(32);
  for (let draw = 0; draw < 3; draw++) {
    await renderer.render(scalar, small, () => smallTarget.gpu);
  }
  expect(renderer.stats.privateFrameAllocations).toBe(1);
  renderer.abort(await renderer.stage(scalar, small));
  await renderer.render(scalar, small, () => smallTarget.gpu);
  expect(renderer.stats.privateFrameAllocations).toBe(1);
  const largeTarget = target(64);
  await renderer.render(scalar, request(64), () => largeTarget.gpu);
  expect(renderer.stats.privateFrameAllocations).toBe(2);
});

test('world-space vectors retain their basis while a rotated lattice controls spatial sampling', async () => {
  const { renderer } = await setup(),
    base = request(258, 129),
    frame = target(258),
    input: FieldViewRequest = {
      ...base,
      output: { object: 'v', kind: 'vector', output: 'velocity', meaning: 'velocity' },
      scalarPolicy: undefined,
      look: { ...base.look, shading: 'shadingNone' },
      flow: {
        appearance: {
          arrows: true,
          tracers: false,
          arrowDensity: 1,
          arrowColor: '#ff0000',
          tracerColor: '#00ff00',
          tracerRadiusCss: 2,
        },
      },
    },
    baseRoot = root(
      [
        [8, 0],
        [-8, 0],
        [-8, 0],
        [8, 0],
      ],
      2,
      FIELD_GPU_SAMPLE_ABI.vectorKind,
    ),
    span: FieldViewRoot = {
      ...baseRoot,
      frame: { x: 0.5, y: 0.5, size: 0.5, rotation: Math.PI / 2 },
    };
  await renderer.render(span, input, () => frame.gpu);
  // Cell (2, 1) and (2, 2) centers at device (107.5, 96.75) and (107.5, 161.25). Bilinear speed is 4/3 world per
  // second there, so arrows are 20.64 CSS px long: tips at x 86.86 and 128.14, with wings 12 device px back.
  expect(await redCount(frame, 258, 112, 97)).toBeGreaterThan(0);
  expect(await redPixels(frame, 258, 108, 103)).toEqual([]);
  expect(await redCount(frame, 258, 103, 161)).toBeGreaterThan(0);
  expect(await redPixels(frame, 258, 108, 169)).toEqual([]);
  expect(await redCount(frame, 258, 96, 103, 0)).toBeGreaterThan(0);
  expect(await redPixels(frame, 258, 120, 103, 0)).toEqual([]);
  expect(await redCount(frame, 258, 117, 168, 0)).toBeGreaterThan(0);
  expect(await redPixels(frame, 258, 94, 168, 0)).toEqual([]);
});

test('actual rotated vector producer presents its already-transformed world velocity once', async () => {
  const { renderer } = await setup(),
    producerFrame = { x: 0.5, y: 0.5, size: 0.5, rotation: Math.PI / 2 },
    frame = target(258),
    input: FieldViewRequest = {
      ...request(258, 129),
      output: { object: 'producer', kind: 'vector', output: 'velocity', meaning: 'velocity' },
      scalarPolicy: undefined,
      look: { ...request(258, 129).look, shading: 'shadingNone' },
      flow: {
        appearance: {
          arrows: true,
          tracers: false,
          arrowDensity: 1,
          arrowColor: '#ff0000',
          tracerColor: '#00ff00',
          tracerRadiusCss: 2,
        },
      },
    };
  fieldEvaluator = createFieldWebGpu(context!);
  const token = await fieldEvaluator.stage(prepareFieldWgsl(vectorProducer(producerFrame)));
  fieldEvaluator.accept(token);
  const span = fieldEvaluator.committedOutput(0);
  await renderer.render(span, input, () => frame.gpu);
  expect(span.frame).toEqual(producerFrame);
  expect(await redCount(frame, 258, 108, 96)).toBeGreaterThan(0);
  expect(await redCount(frame, 258, 106, 100)).toBeGreaterThan(0);
  expect(await redCount(frame, 258, 110, 100)).toBeGreaterThan(0);
  expect(await redCount(frame, 258, 108, 92)).toBeGreaterThan(0);
  expect(await redCount(frame, 258, 98, 97)).toBe(0);
});
