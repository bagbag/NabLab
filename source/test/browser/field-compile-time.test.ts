import type { Texture } from 'vgpu/core';
import { afterEach, expect, test, vi } from 'vite-plus/test';

import { createLook, passLook } from '../../looks';
import {
  validateFieldDocument,
  type FieldDocument,
  type FieldGroupDefinition,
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
  type FieldWebGpuView,
} from '../../runtime/field-webgpu-view';
import { prepareFieldDisplayWgsl, prepareFieldWgsl } from '../../runtime/field-wgsl';
import { createSpatialState } from '../../runtime/spatial-state';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

// A generated program must compile in time a person does not notice: helpers that looked simple once cost tens of
// seconds here, because Metal inlines them at every call site (fx-re4.22). The slowest measures about 240 ms.
const coldCompileLimitMs = 1000;

// A fresh profile is not cold: macOS keeps its Metal cache outside it, and Dawn renames identifiers. Only a changed
// literal reaches the compiler as new text. The salt scales fp_modify's result, which every scalar program runs; the
// picture shifts by a part in a million, which this test does not look at.
const saltedExpression = 'gain * (raw.components.x + offset)';

let context: WebGpuContext | undefined,
  renderer: FieldWebGpuView | undefined,
  texture: Texture | undefined,
  salted = 0;
const evaluators: FieldWebGpu[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  renderer?.dispose();
  evaluators.splice(0).forEach((evaluator) => evaluator.dispose());
  texture?.destroy();
  context?.dispose();
  context = renderer = texture = undefined;
  salted = 0;
});

async function openView() {
  context = await createWebGpuContext();
  renderer = await createFieldWebGpuView(context);
  texture = context.device.createTexture({
    kind: '2d',
    size: [64, 64],
    format: context.capabilities.canvasFormat,
    usage: ['copy_dst', 'copy_src', 'render_attachment'],
  });
}

function saltShaders(artModules?: string[]) {
  const original = GPUDevice.prototype.createShaderModule;
  vi.spyOn(GPUDevice.prototype, 'createShaderModule').mockImplementation(function (
    this: GPUDevice,
    descriptor: GPUShaderModuleDescriptor,
  ) {
    if (descriptor.code.includes('fn field_art_fragment')) {
      artModules?.push(descriptor.code);
    }
    if (!descriptor.code.includes(saltedExpression)) {
      return original.call(this, descriptor);
    }
    salted++;
    // Whole 2^-20 steps, so each stays a distinct Float32 near 1.
    const salt = (1 + Math.ceil(Math.random() * 65_536) / 1_048_576).toFixed(10);
    return original.call(this, {
      ...descriptor,
      code: descriptor.code.replace(saltedExpression, `(${saltedExpression}) * ${salt}`),
    });
  });
}

const base = (id: string) => ({ ...scalarObjectDefaults(id), motion: { mode: 'still' as const } });
const wave = (id: string, x: number): ScalarFieldObject => ({
  ...base(id),
  frame: { x, y: 0.5, size: 0.4, rotation: 0.1 },
  kind: 'field',
  gain: 1,
  offset: 0,
  color: '#ff8a65',
  producer: { kind: 'influence', formula: 'wave', code: '', softness: 0.12 },
});
const group = (
  id: string,
  children: FieldGroupDefinition['children'],
  aggregate: boolean,
): FieldGroupDefinition => ({
  ...base(id),
  kind: 'group',
  children,
  memberMotion: { mode: 'still' },
  aggregate: aggregate ? { kind: 'scalar', units: 'dimensionless', method: 'sum', gain: 1, offset: 0 } : null,
});

async function scene(count: number) {
  const sources = Array.from({ length: count }, (_, i) => wave(`w${i}`, 0.05 + 0.07 * i));
  const painted: ScalarFieldObject = {
    ...base('painted'),
    kind: 'field',
    gain: 1,
    offset: 0,
    producer: { kind: 'painted', samples: 2, values: [0, 0, 0, 0] },
  };
  const document: FieldDocument = {
    format: 'nablab',
    version: 2,
    root: group('document', [painted, group('living', [group('aggregate', sources, true)], false)], false),
  };
  const roles = { painted: 'painted', living: 'living', scalarAggregate: 'aggregate' };
  const index = validateFieldDocument(document, roles);
  const ref = { object: 'aggregate', output: 'value' } as const;
  const program = createOrderedFieldProgram(document, index, roles, 'living', [
    { ref, lattice: squareLattice(2) },
  ]);
  const prepared = prepareFieldProgram(program, document, createSpatialState(document.root), []);
  const evaluator = createFieldWebGpu(context!);
  evaluators.push(evaluator);
  const started = performance.now();
  await evaluator.evaluate(prepareFieldWgsl(prepared));
  const computeMs = performance.now() - started;
  const root = evaluator.output(0);
  const preparation = prepareFieldDisplayWgsl(
    prepared,
    0,
    prepareFieldScalarDiagnostics(document, index, program, 0),
    prepareFieldWavePhaseDiagnostics(document, index, program, 0),
  );
  const request = (
    look: Parameters<typeof createLook>[0],
    contourMode?: 'marching-squares',
  ): FieldViewRequest => ({
    ...(contourMode ? { contourMode } : {}),
    output: ref,
    look: passLook(createLook(look), ref).look,
    colorBounds: { min: 0, max: 1 },
    scalarPolicy: { output: ref, threshold: 0.5, bounds: { min: 0, max: 1 }, ambiguity: 'center' },
    camera: { x: 0.5, y: 0.5, zoom: 1 },
    raster: { cssWidth: 64, cssHeight: 64, width: 64, height: 64 },
    analyticDisplay: {
      root,
      preparation,
      parameters: evaluator.parameters(),
      sources,
      wavePhaseDiagnostics: preparation.wavePhaseDiagnostics,
    },
  });
  const draw = async (look: Parameters<typeof createLook>[0], contourMode?: 'marching-squares') => {
    const before = performance.now();
    await renderer!.render(root, request(look, contourMode), () => texture!.gpu);
    return performance.now() - before;
  };
  return { computeMs, draw };
}

test(
  'a many-source program compiles cold within the limit, in every shading',
  { timeout: 300_000 },
  async () => {
    saltShaders();
    await openView();
    // The fixed view pipelines belong to the first draw of any scene, not to this program.
    await (await scene(1)).draw('color-field');
    salted = 0;

    const { computeMs, draw } = await scene(12);
    const times = {
      computeMs,
      directMs: await draw('color-field'),
      sourceColorsMs: await draw('source-colors'),
      wavePhaseMs: await draw('wave-phase'),
    };
    console.log(`COLD COMPILE ${JSON.stringify(times)}`);
    // One compute program and three art programs, or the salt stopped reaching the compiler and this proves nothing.
    expect(salted).toBeGreaterThanOrEqual(4);
    expect(Math.max(...Object.values(times))).toBeLessThan(coldCompileLimitMs);
  },
);

test(
  'only the Marching squares contour mode compiles the marching-squares branch into the art module',
  { timeout: 300_000 },
  async () => {
    const modules: string[] = [];
    saltShaders(modules);
    await openView();
    await (await scene(1)).draw('color-field');
    modules.length = 0;
    const { draw } = await scene(12);
    const defaultMs = await draw('color-field');
    const marchingMs = await draw('color-field', 'marching-squares');
    console.log(`ART COMPILE ${JSON.stringify({ defaultMs, marchingMs })}`);
    expect(modules.map((code) => /const ART_MARCHING_SQUARES = (\w+);/.exec(code)?.[1])).toEqual([
      'false',
      'true',
    ]);
  },
);
