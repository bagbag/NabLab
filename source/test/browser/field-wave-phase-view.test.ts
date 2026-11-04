import type { Buffer, Texture } from 'vgpu/core';
import { afterEach, expect, test } from 'vite-plus/test';

import {
  compositionTransformPoint,
  identityCompositionFrame,
  inverseCompositionFrame,
} from '../../composition';
import { createSources, sourceFormulas, sourcePhaseAt } from '../../field';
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
  prepareFieldWavePhaseDiagnostics,
} from '../../runtime/field-plan';
import { createFieldWebGpu, type FieldWebGpu } from '../../runtime/field-webgpu';
import {
  createFieldWebGpuView,
  type FieldWebGpuView,
  type FieldViewRequest,
} from '../../runtime/field-webgpu-view';
import { prepareFieldDisplayWgsl, prepareFieldWgsl } from '../../runtime/field-wgsl';
import { createSpatialState } from '../../runtime/spatial-state';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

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
const field = (
  id: string,
  formula: 'wave' | 'radialWave',
  frame: ScalarFieldObject['frame'],
  gain: number,
  offset: number,
): ScalarFieldObject => ({
  ...base(id),
  frame,
  kind: 'field',
  gain,
  offset,
  producer: { kind: 'influence', formula, code: '', softness: 0.12 },
});
const group = (
  id: string,
  children: readonly FieldObjectDefinition[],
  gain: number | null,
  offset = 0,
  method: 'sum' | 'subtract' = 'sum',
): FieldGroupDefinition => ({
  ...base(id),
  kind: 'group',
  children,
  memberMotion: { mode: 'still' },
  aggregate: gain === null ? null : { kind: 'scalar', units: 'dimensionless', method, gain, offset },
});

test('native wave phase uses shared per-leaf phases, signed ancestor gains, and coherence', async () => {
  context = await createWebGpuContext();
  renderer = await createFieldWebGpuView(context);
  evaluator = createFieldWebGpu(context);
  const plane = field('plane', 'wave', { x: 0.42, y: 0.47, size: 0.72, rotation: 0.21 }, 0.75, 1.4),
    radial = field('radial', 'radialWave', { x: 0.57, y: 0.53, size: 0.66, rotation: -0.17 }, 0.5, -0.8),
    painted: ScalarFieldObject = {
      ...base('painted'),
      kind: 'field',
      gain: 1,
      offset: 0,
      producer: { kind: 'painted', samples: 2, values: [0, 1, 1, 0] },
    },
    aggregate = group(
      'aggregate',
      [
        plane,
        group('negative-parent', [radial], -0.8, 2.3),
        field('ignored-offset', 'wave', plane.frame, 0, 99),
      ],
      1.2,
      -3.1,
      'subtract',
    ),
    living = group('living', [aggregate], null),
    document: FieldDocument = {
      format: 'field-explorer',
      version: 2,
      root: group('document', [painted, living], null),
    },
    experiments = { painted: 'painted', living: 'living', scalarAggregate: 'aggregate' },
    admitted = validateFieldDocument(document, experiments),
    output = { object: 'aggregate', kind: 'scalar', output: 'value' } as const,
    program = createOrderedFieldProgram(
      document,
      admitted,
      experiments,
      'living',
      [{ ref: output, samples: 2, frame: identityCompositionFrame }],
      { samples: 2, frame: identityCompositionFrame },
    ),
    time = 1.37,
    state = { ...createSpatialState(document.root), time, tick: 82 },
    prepared = prepareFieldProgram(program, document, state, []),
    membership = prepareFieldScalarDiagnostics(document, admitted, program, 0),
    waveMembership = prepareFieldWavePhaseDiagnostics(document, admitted, program, 0),
    display = prepareFieldDisplayWgsl(prepared, 0, membership, waveMembership),
    token = await evaluator.stage(prepareFieldWgsl(prepared));
  evaluator.accept(token);
  const root = evaluator.committedOutput(0),
    texture = context.device.createTexture({
      kind: '2d',
      size: [65, 65],
      format: context.capabilities.canvasFormat,
      usage: ['copy_dst', 'copy_src', 'render_attachment'],
    });
  resources.push(texture);
  const analyticDisplay = {
      root,
      preparation: display,
      parameters: evaluator.committedParameters(),
      sources: [{ id: plane.id }, { id: radial.id }, { id: 'ignored-offset' }],
      wavePhaseDiagnostics: display.wavePhaseDiagnostics,
    },
    camera = { x: 0.5, y: 0.5, zoom: 1 },
    raster = { cssWidth: 65, cssHeight: 65, width: 65, height: 65 },
    look = { ...createLook('wave-phase'), cyclicIntensity: 'magnitude' as const },
    request: FieldViewRequest = {
      output,
      analyticDisplay,
      look,
      colorBounds: { min: -5, max: 5 },
      camera,
      raster,
    },
    x = 38,
    y = 29,
    world = viewCssToWorld(createViewTransform(camera, raster), { x: x + 0.5, y: y + 0.5 });
  await renderer.render(root, request, () => texture.gpu);
  const phasePixel = await pixel(texture, x, y),
    local = (source: ScalarFieldObject) => {
      const point = compositionTransformPoint(inverseCompositionFrame(source.frame), world.x, world.y);
      return { x: point.x - 0.5, y: point.y - 0.5 };
    },
    source = (shape: 'wave' | 'radialWave') => {
      const formula = sourceFormulas.find((item) => item.id === shape)!;
      return { ...createSources()[0]!, shape, evaluate: formula.evaluate };
    },
    planePhase = sourcePhaseAt(source('wave'), local(plane).x, local(plane).y, time)!,
    radialPhase = sourcePhaseAt(source('radialWave'), local(radial).x, local(radial).y, time)!,
    // The scalar reducer method/offsets do not enter the phasor weights.
    terms = [
      { phase: planePhase, signedWeight: plane.gain * 1.2 },
      { phase: radialPhase, signedWeight: radial.gain * 1.2 * -0.8 },
    ],
    real = terms.reduce((sum, term) => sum + term.signedWeight * Math.cos(term.phase), 0),
    imaginary = terms.reduce((sum, term) => sum + term.signedWeight * Math.sin(term.phase), 0),
    total = terms.reduce((sum, term) => sum + Math.abs(term.signedWeight), 0),
    coherence = Math.hypot(real, imaginary) / total,
    angle = Math.atan2(imaginary, real),
    fraction = (((angle / (2 * Math.PI)) % 1) + 1) % 1,
    palette = fieldPalette('twilight').rgba,
    paletteOffset = Math.round(fraction * 255) * 4,
    expected = [
      Math.round(16 * (1 - coherence) + palette[paletteOffset]! * coherence),
      Math.round(23 * (1 - coherence) + palette[paletteOffset + 1]! * coherence),
      Math.round(37 * (1 - coherence) + palette[paletteOffset + 2]! * coherence),
      255,
    ];
  phasePixel.forEach((value, index) => expect(Math.abs(value - expected[index]!)).toBeLessThanOrEqual(3));

  const nativeTexture = context.device.createTexture({
    kind: '2d',
    size: [65, 65],
    format: context.capabilities.canvasFormat,
    usage: ['copy_src', 'render_attachment'],
  });
  resources.push(nativeTexture);
  const beforeNative = renderer.stats;
  await renderer.renderNative(root, request, () => nativeTexture.gpu);
  expect(await pixel(nativeTexture, x, y)).toEqual(phasePixel);
  expect(renderer.stats.privateFrameAllocations).toBe(beforeNative.privateFrameAllocations);
  expect(renderer.stats.presentationCopies).toBe(beforeNative.presentationCopies);

  await renderer.render(root, { ...request, look: { ...look, shading: 'heatmap' } }, () => texture.gpu);
  expect(await pixel(texture, x, y)).not.toEqual(phasePixel);
  await expect(
    renderer.render(
      { ...root, frame: { ...root.frame, x: root.frame.x + 0.01 } },
      request,
      () => texture.gpu,
    ),
  ).rejects.toThrow(/exact borrowed numeric root\/lattice/);
  expect(renderer.stats.readbackBytes).toBe(0);
  expect(renderer.stats.nativeCpuSamples).toBe(0);
});

async function pixel(texture: Texture, x: number, y: number) {
  return [
    ...new Uint8Array(
      await texture.read({ mipLevel: 0, region: { origin: [x, y, 0], size: [1, 1, 1] } }),
    ).slice(0, 4),
  ];
}
