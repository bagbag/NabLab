import type { Buffer, Texture } from 'vgpu/core';
import { afterEach, expect, test, vi } from 'vite-plus/test';

import { mixSourceColors, sourceColorHex, sourceColorMixModes } from '../../colors';
import { identityCompositionFrame } from '../../composition';
import type { FieldSource } from '../../field';
import { createLook, passLook } from '../../looks';
import { defaultOrbitalSlice, identityOrbitalOrientation } from '../../model/complex-field';
import {
  validateFieldDocument,
  type ComplexFieldObject,
  type FieldDocument,
  type FieldGroupDefinition,
  type FieldObjectDefinition,
  type ScalarFieldObject,
} from '../../model/field-document';
import type { FieldSelection } from '../../model/field-output';
import { squareLattice } from '../../model/lattice';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { createViewTransform, viewCssToWorld, viewWorldToCss } from '../../model/view-transform';
import {
  createOrderedFieldProgram,
  prepareFieldProgram,
  prepareFieldScalarDiagnostics,
  prepareFieldWavePhaseDiagnostics,
} from '../../runtime/field-plan';
import { createFieldWebGpu, type FieldWebGpu } from '../../runtime/field-webgpu';
import { createFieldWebGpuQueries } from '../../runtime/field-webgpu-queries';
import {
  createFieldWebGpuView,
  type FieldWebGpuView,
  type FieldViewRequest,
} from '../../runtime/field-webgpu-view';
import { prepareFieldDisplayWgsl, prepareFieldWgsl } from '../../runtime/field-wgsl';
import { createSpatialState } from '../../runtime/spatial-state';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';
import { inspectCell } from '../fixtures/observe';

let context: WebGpuContext | undefined,
  renderer: FieldWebGpuView | undefined,
  evaluator: FieldWebGpu | undefined;
const owned: (Buffer | Texture)[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  renderer?.dispose();
  evaluator?.dispose();
  owned.splice(0).forEach((resource) => resource.destroy());
  context?.dispose();
  context = undefined;
  renderer = undefined;
  evaluator = undefined;
});
const base = (id: string) => ({ ...scalarObjectDefaults(id), motion: { mode: 'still' as const } });
const group = (
  id: string,
  children: readonly FieldObjectDefinition[],
  gain: number | null = null,
): FieldGroupDefinition => ({
  ...base(id),
  kind: 'group',
  children,
  memberMotion: { mode: 'still' },
  aggregate:
    gain === null ? null : { kind: 'scalar', units: 'dimensionless', method: 'sum', gain, offset: 0.5 },
});
async function setup(custom = false) {
  context = await createWebGpuContext();
  renderer = await createFieldWebGpuView(context);
  evaluator = createFieldWebGpu(context);
  const a: ScalarFieldObject = {
    ...base('gaussian'),
    frame: { x: 0.4, y: 0.5, size: 0.2, rotation: 0 },
    kind: 'field',
    gain: 0.7,
    offset: -0.1,
    color: '#ff8a65',
    producer: { kind: 'influence', formula: 'blob', code: '', softness: 0.12 },
  };
  const b: ScalarFieldObject = {
    ...base('second'),
    frame: { x: 0.6, y: 0.45, size: 0.4, rotation: custom ? 0.3 : 0 },
    kind: 'field',
    gain: -0.4,
    offset: -0.15,
    producer: {
      kind: 'influence',
      formula: custom ? 'custom' : 'wave',
      code: custom ? 'return x-y;' : '',
      softness: 0.12,
    },
  };
  const paint: ScalarFieldObject = {
    ...base('painted'),
    kind: 'field',
    gain: 1,
    offset: 0,
    producer: { kind: 'painted', samples: 2, values: [0, 1, 1, 0] },
  };
  const document: FieldDocument = {
    format: 'nablab',
    version: 3,
    root: group('document', [paint, group('aggregate', [a, group('nested', [b], 1.25)], -0.8)]),
  };
  const index = validateFieldDocument(document);
  const ref = { object: 'aggregate', output: 'value' } as const;
  const program = createOrderedFieldProgram(document, index, [{ ref, lattice: squareLattice(2) }]);
  const prepared = prepareFieldProgram(
    program,
    document,
    { ...createSpatialState(document.root), time: 1.3, update: 78 },
    custom ? [{ id: b.id, wordOffset: 0, samples: 2 }] : [],
  );
  let inputs: GPUBuffer | undefined;
  const raw = [-0.2, 0.7, -0.6, 0.4];
  if (custom) {
    const input = context.device.createBuffer({ size: 16, usage: ['storage', 'copy_dst'] });
    input.write(new Float32Array(raw));
    owned.push(input);
    inputs = input.gpu;
  }
  await evaluator.evaluate(prepareFieldWgsl(prepared), inputs);
  const root = evaluator.output(0);
  const preparation = prepareFieldDisplayWgsl(
    prepared,
    0,
    prepareFieldScalarDiagnostics(document, index, program, 0),
    prepareFieldWavePhaseDiagnostics(document, index, program, 0),
  );
  const texture = context.device.createTexture({
    kind: '2d',
    size: [65, 65],
    format: context.capabilities.canvasFormat,
    usage: ['copy_dst', 'copy_src', 'render_attachment'],
  });
  owned.push(texture);
  const request: FieldViewRequest = {
    output: ref,
    look: passLook(createLook('source-colors'), ref).look,
    colorBounds: { min: -2, max: 2 },
    camera: { x: 0.5, y: 0.5, zoom: 1 },
    raster: { cssWidth: 65, cssHeight: 65, width: 65, height: 65 },
    analyticDisplay: {
      root,
      preparation,
      parameters: evaluator.parameters(),
      inputs,
      sources: [a, b],
      wavePhaseDiagnostics: preparation.wavePhaseDiagnostics,
    },
  };
  const values = (x: number, y: number) => {
    const first = (Math.exp(-(((x - 0.4) / 0.2) ** 2 + ((y - 0.5) / 0.2) ** 2)) - 0.1) * 0.7;
    const secondRaw = custom
      ? raw[0] * (1 - x) * (1 - y) + raw[1] * x * (1 - y) + raw[2] * (1 - x) * y + raw[3] * x * y
      : 0.5 + 0.5 * Math.sin(6 * ((x - 0.6) / 0.4) - 1.3);
    return [
      Math.fround(first * Math.fround(-0.8)),
      Math.fround(Math.fround((secondRaw - 0.15) * -0.4) * 1.25 * Math.fround(-0.8)),
    ];
  };
  return { root, request, texture, sources: [a, b], values, preparation, renderer, context, evaluator };
}
const sample = async (texture: Texture, x: number, y: number) => [
  ...new Uint8Array(
    await texture.read({ mipLevel: 0, region: { origin: [x, y, 0], size: [1, 1, 1] } }),
  ).slice(0, 4),
];
function oracle(
  values: number[],
  sources: readonly ScalarFieldObject[],
  mode: (typeof sourceColorMixModes)[number],
) {
  const constants: FieldSource[] = values.map((value, i) => ({
    id: sources[i].id,
    name: sources[i].id,
    x: 0.5,
    y: 0.5,
    vx: 0,
    vy: 0,
    radius: 0.5,
    strength: value,
    shape: 'custom',
    code: '',
    evaluate: () => 1,
    color: sourceColorHex(sources[i]),
  }));
  return mixSourceColors(constants, 2, 0, mode).slice(0, 4);
}

test('all six analytic mixes match existing CPU color semantics; coarse analysis does not cap detail', async () => {
  const s = await setup();
  const points = [
    [32, 32],
    [22, 32],
    [42, 26],
    [18, 40],
  ] as const;
  const writes = vi.spyOn(s.context.device.gpu.queue, 'writeBuffer');
  for (const mode of sourceColorMixModes) {
    const request = { ...s.request, look: { ...s.request.look, mixMode: mode } };
    await s.renderer.render(s.root, request, () => s.texture.gpu);
    for (const [x, y] of points) {
      const world = viewCssToWorld(createViewTransform(request.camera, request.raster), {
        x: x + 0.5,
        y: y + 0.5,
      });
      const expected = oracle(s.values(world.x, world.y), s.sources, mode);
      const actual = await sample(s.texture, x, y);
      actual.forEach((value, i) => expect(Math.abs(value - expected[i])).toBeLessThanOrEqual(1));
    }
  }
  expect(s.renderer.stats.compileCount).toBe(4);
  await s.renderer.render(
    s.root,
    { ...s.request, look: { ...s.request.look, mixMode: 'weighted' } },
    () => s.texture.gpu,
  );
  const corners = [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
  ].map(([x, y]) => s.values(x, y));
  const sampled = corners[0].map((_, i) => corners.reduce((sum, value) => sum + value[i] / 4, 0));
  const sampledColor = oracle(sampled, s.sources, 'weighted');
  const actual = await sample(s.texture, 32, 32);
  expect(Math.max(...actual.map((value, i) => Math.abs(value - sampledColor[i])))).toBeGreaterThan(20);
  expect(
    writes.mock.calls.some(
      ([buffer]) => buffer === s.root.buffer || buffer === s.request.analyticDisplay!.parameters,
    ),
  ).toBe(false);
  expect(s.renderer.stats).toMatchObject({ fieldMaterializeCount: 0, nativeCpuSamples: 0 });
});

test('Dominant Source colors uses converted orbital density, not its larger real amplitude', async () => {
  context = await createWebGpuContext();
  renderer = await createFieldWebGpuView(context);
  evaluator = createFieldWebGpu(context);
  const charge: ScalarFieldObject = {
    ...base('charge'),
    frame: { x: 0.5, y: 0.5, size: 0.2, rotation: 0 },
    kind: 'field',
    gain: 0.4,
    offset: 0,
    color: '#0000ff',
    producer: { kind: 'influence', formula: 'blob', code: '', softness: 0.12 },
  };
  const orbital: ComplexFieldObject = {
    ...base('orbital-1s'),
    frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
    kind: 'complex-field',
    producer: {
      kind: 'orbital',
      terms: [{ n: 1, l: 0, m: 0, coefficient: [1, 0] }],
      slice: { ...defaultOrbitalSlice, bohrPerLocalUnit: 16 },
      orientation: identityOrbitalOrientation,
      modelTimeRate: 1,
    },
  };
  const dimensionless = (children: readonly FieldObjectDefinition[]): FieldDocument => {
    const childOutputs: Record<string, FieldSelection> = Object.fromEntries(
      children
        .filter((child) => child.kind === 'complex-field')
        .map((child) => [child.id, { output: 'amplitude', derive: [{ op: 'density-influence' }] as const }]),
    );
    return {
      format: 'nablab',
      version: 3,
      root: group('document', [
        {
          ...group('aggregate', children, 1),
          aggregate: {
            kind: 'scalar',
            units: 'dimensionless',
            method: 'sum',
            gain: 1,
            offset: 0,
            ...(Object.keys(childOutputs).length ? { childOutputs } : {}),
          },
        },
      ]),
    };
  };
  const texture = context.device.createTexture({
    kind: '2d',
    size: [65, 65],
    format: context.capabilities.canvasFormat,
    usage: ['copy_dst', 'copy_src', 'render_attachment'],
  });
  owned.push(texture);
  const render = async (children: readonly FieldObjectDefinition[]) => {
    const document = dimensionless(children),
      index = validateFieldDocument(document),
      ref = { object: 'aggregate', output: 'value' } as const,
      program = createOrderedFieldProgram(document, index, [{ ref, lattice: squareLattice(2) }]),
      prepared = prepareFieldProgram(program, document, createSpatialState(document.root), []);
    await evaluator!.evaluate(prepareFieldWgsl(prepared));
    const root = evaluator!.output(0),
      diagnostics = prepareFieldScalarDiagnostics(document, index, program, 0);
    if (!diagnostics.eligible) {
      throw Error(diagnostics.reason);
    }
    const display = prepareFieldDisplayWgsl(prepared, 0, diagnostics),
      request: FieldViewRequest = {
        output: ref,
        look: {
          ...passLook(createLook('source-colors'), ref).look,
          mixMode: 'dominant',
        },
        colorBounds: { min: 0, max: 1 },
        camera: { x: 0.5, y: 0.5, zoom: 1 },
        raster: { cssWidth: 65, cssHeight: 65, width: 65, height: 65 },
        analyticDisplay: {
          root,
          preparation: display,
          parameters: evaluator!.parameters(),
          sources: diagnostics.members.map(({ object }) => {
            const member = children.find((child) => child.id === object)!;
            return {
              id: member.id,
              ...('color' in member && member.color !== undefined ? { color: member.color } : {}),
            };
          }),
        },
      };
    await renderer!.render(root, request, () => texture.gpu);
    return sample(texture, 32, 32);
  };

  const density = 1 / Math.PI,
    amplitude = 1 / Math.sqrt(Math.PI),
    combined = await render([charge, orbital]),
    chargeOnly = await render([charge]),
    orbitalOnly = await render([orbital]);
  expect(density).toBeLessThan(0.4);
  expect(0.4).toBeLessThan(amplitude);
  expect(combined).toEqual(chargeOnly);
  expect(combined).not.toEqual(orbitalOnly);

  const pixelWeight = (pixel: readonly number[], color: string) => {
      const rgb = [1, 3, 5].map((offset) => parseInt(color.slice(offset, offset + 2), 16)),
        background = [16, 23, 37],
        channel = rgb.findIndex((value, index) => value !== background[index]);
      return (pixel[channel]! - background[channel]!) / (rgb[channel]! - background[channel]!);
    },
    orbitalColor = sourceColorHex({ id: orbital.id }),
    chargeWeight = pixelWeight(chargeOnly, charge.color!),
    orbitalDensityWeight = pixelWeight(orbitalOnly, orbitalColor);
  expect(orbitalColor).not.toBe(charge.color);
  expect(orbitalDensityWeight).toBeCloseTo(density, 2);
  expect(chargeWeight).toBeGreaterThan(orbitalDensityWeight + 0.03);
  expect(chargeWeight).toBeLessThan(amplitude - 0.05);
});

test('Dominant Source colors weights one composed shape Cut by its converted silhouette', async () => {
  context = await createWebGpuContext();
  renderer = await createFieldWebGpuView(context);
  evaluator = createFieldWebGpu(context);
  const charge: ScalarFieldObject = {
    ...base('charge'),
    frame: { x: 0.5, y: 0.5, size: 0.2, rotation: 0 },
    kind: 'field',
    gain: 0.4,
    offset: 0,
    color: '#0000ff',
    producer: { kind: 'influence', formula: 'blob', code: '', softness: 0.12 },
  };
  const shape = (id: string, size: number): ScalarFieldObject => ({
    ...base(id),
    frame: { x: 0.5, y: 0.5, size, rotation: 0 },
    kind: 'field',
    gain: 1,
    offset: 0,
    producer: { kind: 'shape', shape: 'circle' },
  });
  const silhouette: FieldGroupDefinition = {
    ...base('silhouette'),
    kind: 'group',
    children: [shape('outer', 0.12), shape('cut-out', 0.08)],
    memberMotion: { mode: 'still' },
    aggregate: {
      kind: 'scalar',
      method: 'cut',
      units: 'world',
      gain: 1,
      offset: 0,
      softness: 0.01,
      blend: { width: 0.01, profile: 'cubic' },
    },
  };
  const aggregate = {
      ...group('aggregate', [charge, silhouette], 1),
      aggregate: {
        kind: 'scalar' as const,
        units: 'dimensionless' as const,
        method: 'sum' as const,
        gain: 1,
        offset: 0,
        childOutputs: {
          silhouette: { output: 'value' as const, derive: [{ op: 'shape-influence' as const }] as const },
        },
      },
    },
    document: FieldDocument = {
      format: 'nablab',
      version: 3,
      root: group('document', [aggregate]),
    };
  const index = validateFieldDocument(document),
    ref = { object: 'aggregate', output: 'value' } as const,
    program = createOrderedFieldProgram(document, index, [{ ref, lattice: squareLattice(2) }]),
    prepared = prepareFieldProgram(program, document, createSpatialState(document.root), []);
  await evaluator.evaluate(prepareFieldWgsl(prepared));
  const diagnostics = prepareFieldScalarDiagnostics(document, index, program, 0);
  if (!diagnostics.eligible) {
    throw Error(diagnostics.reason);
  }
  expect(diagnostics).toMatchObject({
    eligible: true,
    members: [{ object: 'charge' }, { object: 'silhouette', selection: { projection: 'shape-influence' } }],
  });
  const display = prepareFieldDisplayWgsl(prepared, 0, diagnostics),
    texture = context.device.createTexture({
      kind: '2d',
      size: [65, 65],
      format: context.capabilities.canvasFormat,
      usage: ['copy_dst', 'copy_src', 'render_attachment'],
    });
  owned.push(texture);
  const output = async () => {
    const request: FieldViewRequest = {
      output: ref,
      look: { ...passLook(createLook('source-colors'), ref).look, mixMode: 'dominant' },
      colorBounds: { min: 0, max: 1 },
      camera: { x: 0.5, y: 0.5, zoom: 1 },
      raster: { cssWidth: 65, cssHeight: 65, width: 65, height: 65 },
      analyticDisplay: {
        root: evaluator!.output(0),
        preparation: display,
        parameters: evaluator!.parameters(),
        sources: diagnostics.members.map(({ object }) => ({
          id: object,
          color: object === 'silhouette' ? '#ff0000' : charge.color!,
        })),
      },
    };
    await renderer!.render(evaluator!.output(0), request, () => texture.gpu);
    return sample(texture, 32, 32);
  };
  const combined = await output();
  expect(combined[2]).toBeGreaterThan(combined[0]);
});

test('palette/camera metadata reuses one variant; a rejected draw retains prior pixels', async () => {
  const s = await setup();
  await s.renderer.render(s.root, s.request, () => s.texture.gpu);
  const before = await sample(s.texture, 32, 32);
  await expect(
    s.renderer.render(
      s.root,
      {
        ...s.request,
        analyticDisplay: { ...s.request.analyticDisplay!, root: { ...s.root } },
      },
      () => s.texture.gpu,
    ),
  ).rejects.toThrow(/exact borrowed/);
  expect(await sample(s.texture, 32, 32)).toEqual(before);
  await s.renderer.render(
    s.root,
    {
      ...s.request,
      camera: { x: 0.45, y: 0.5, zoom: 1.2 },
      analyticDisplay: {
        ...s.request.analyticDisplay!,
        sources: [{ id: s.sources[0].id, color: '#00ff00' }, s.sources[1]],
      },
    },
    () => s.texture.gpu,
  );
  expect(s.renderer.stats.compileCount).toBe(4);
  const ineligible = {
    ...s.preparation,
    scalarDiagnostics: { eligible: false as const, reason: 'typed source attribution unavailable' },
  };
  await expect(
    s.renderer.render(
      s.root,
      { ...s.request, analyticDisplay: { ...s.request.analyticDisplay!, preparation: ineligible } },
      () => s.texture.gpu,
    ),
  ).rejects.toThrow(/typed source attribution/);
  expect(s.context.status).toBe('alive');
});

test('analytic custom raw input reconstructs the actual job lattice despite a different producer frame', async () => {
  const s = await setup(true);
  expect(s.preparation.residentInputs[0].frame).toEqual(identityCompositionFrame);
  await s.renderer.render(s.root, s.request, () => s.texture.gpu);
  for (const [x, y] of [
    [18, 22],
    [32, 32],
    [44, 39],
  ]) {
    const world = viewCssToWorld(createViewTransform(s.request.camera, s.request.raster), {
      x: x + 0.5,
      y: y + 0.5,
    });
    const actual = await sample(s.texture, x, y),
      expected = oracle(s.values(world.x, world.y), s.sources, 'weighted');
    actual.forEach((value, i) => expect(Math.abs(value - expected[i])).toBeLessThanOrEqual(1));
  }
});

async function marchingSquaresSetup() {
  const s = await setup();
  const queries = await createFieldWebGpuQueries(s.context);
  const query = { root: s.root, selection: { kind: 'scalar' as const, output: 'value' as const } };
  const frame = await queries.updateScalarFrame(
    query,
    {
      rule: 'relative',
      fraction: 0.5,
      autoRange: true,
      autoLevel: true,
      sceneSeconds: 0,
      attackSeconds: 0,
      holdSeconds: 0,
      memorySeconds: 0,
      threshold: 0.5,
      bounds: { min: 0, max: 1 },
    },
    {
      channel: '0/scalar',
      generation: { session: 1, document: 1, update: 0 },
      time: 0,
      output: { object: 'scalar', output: 'value' },
      latticeId: 1,
      policyRevision: 0,
    },
  );
  const { statistics: summary } = await queries.readCapture(await queries.captureScalarFrame(frame));
  queries.releaseScalarFrame(frame);
  expect(summary.available).toBe(true);
  const threshold = (summary.min! + summary.max!) / 2;
  const cell = await inspectCell(queries, query, [0, 0], threshold, 'center');
  expect(cell.segmentCount).toBeGreaterThan(0);
  queries.dispose();
  const bounds = { min: summary.min!, max: summary.max! };
  const contoured = (shading: 'mix' | 'phase' | 'heatmap'): FieldViewRequest => ({
    ...s.request,
    scalarPolicy: {
      output: s.request.output as Extract<FieldViewRequest['output'], { kind: 'scalar' }>,
      threshold,
      bounds,
      ambiguity: 'center',
    },
    look: {
      ...s.request.look,
      shading,
      overlays: { ...s.request.look.overlays, contour: true },
    },
  });
  const segment = cell.segments![0];
  const midpoint = (input: FieldViewRequest) =>
    viewWorldToCss(createViewTransform(input.camera, input.raster), {
      x: (segment[0][0] + segment[1][0]) / 2,
      y: (segment[0][1] + segment[1][1]) / 2,
    });
  return { ...s, contoured, midpoint };
}

test.each(['mix', 'phase', 'heatmap'] as const)(
  'Marching squares over %s art draws real segments, and a camera-only redraw reuses them',
  async (shading) => {
    const s = await marchingSquaresSetup();
    const input = { ...s.contoured(shading), contourMode: 'marching-squares' as const };
    await s.renderer.render(s.root, input, () => s.texture.gpu);
    const pixel = s.midpoint(input);
    expect(await sample(s.texture, Math.floor(pixel.x), Math.floor(pixel.y))).toEqual([117, 241, 209, 255]);
    expect(s.renderer.stats.contourComputeCount).toBe(1);
    await s.renderer.render(
      s.root,
      { ...input, camera: { x: 0.45, y: 0.5, zoom: 1.2 } },
      () => s.texture.gpu,
    );
    expect(s.renderer.stats.contourComputeCount).toBe(1);
  },
);

test('Field contours stay the default and compute no segments', async () => {
  const s = await marchingSquaresSetup();
  await s.renderer.render(s.root, s.contoured('mix'), () => s.texture.gpu);
  expect(s.renderer.stats.contourComputeCount).toBe(0);
  await s.renderer.render(s.root, { ...s.contoured('mix'), contourMode: 'field' }, () => s.texture.gpu);
  expect(s.renderer.stats.contourComputeCount).toBe(0);
});

test('relief shades Source colors both ways, and absent or off leaves them alone', async () => {
  const s = await marchingSquaresSetup();
  const read = async (relief?: boolean) => {
    const input = s.contoured('mix');
    await s.renderer.render(
      s.root,
      {
        ...input,
        look: {
          ...input.look,
          overlays: { ...input.look.overlays, contour: false },
          ...(relief === undefined ? {} : { relief }),
        },
      },
      () => s.texture.gpu,
    );
    return new Uint8Array(await s.texture.read({ mipLevel: 0, region: 'all' }));
  };
  const flat = await read();
  expect(await read(false)).toEqual(flat);
  const lit = await read(true);
  let lighter = 0,
    darker = 0;
  for (let i = 0; i < lit.length; i += 4) {
    const change = lit[i] + lit[i + 1] + lit[i + 2] - flat[i] - flat[i + 1] - flat[i + 2];
    lighter += change > 6 ? 1 : 0;
    darker += change < -6 ? 1 : 0;
  }
  expect(lighter).toBeGreaterThan(100);
  expect(darker).toBeGreaterThan(100);
});

test('a Marching squares line has a soft edge over the art beneath it', async () => {
  const s = await marchingSquaresSetup();
  const read = async () => new Uint8Array(await s.texture.read({ mipLevel: 0, region: 'all' }));
  const lined = { ...s.contoured('mix'), contourMode: 'marching-squares' as const };
  const plain = { ...lined, look: { ...lined.look, overlays: { ...lined.look.overlays, contour: false } } };
  await s.renderer.render(s.root, plain, () => s.texture.gpu);
  const under = await read();
  await s.renderer.render(s.root, lined, () => s.texture.gpu);
  const over = await read();
  let full = 0,
    soft = 0;
  for (let i = 0; i < over.length; i += 4) {
    if (over[i] === 117 && over[i + 1] === 241 && over[i + 2] === 209) {
      full++;
    } else if (over[i] !== under[i] || over[i + 1] !== under[i + 1] || over[i + 2] !== under[i + 2]) {
      soft++;
    }
  }
  expect(full).toBeGreaterThan(0);
  expect(soft).toBeGreaterThan(0);
});
