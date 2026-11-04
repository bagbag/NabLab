import type { Texture } from 'vgpu/core';
import { afterEach, expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import { identityCompositionFrame } from '../../composition';
import { createLook } from '../../looks';
import { validateFieldDocument } from '../../model/field-document';
import { createViewTransform, viewWorldToCss } from '../../model/view-transform';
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
  evaluator: FieldWebGpu | undefined,
  texture: Texture | undefined,
  disposeInputs: (() => void) | undefined;
afterEach(() => {
  renderer?.dispose();
  evaluator?.dispose();
  texture?.destroy();
  disposeInputs?.();
  context?.dispose();
  context = renderer = evaluator = texture = disposeInputs = undefined;
});

const size = 201;

// The grid path reads committed lattice samples, which other tests hold to a CPU evaluation. Art must agree with it
// at lattice points, and unlike it must carry on past the lattice's edge. Scalar is Direction, from the fine slope.
test.each([
  ['field-vortex', 'vector', {}, 1],
  ['orbital-superposition', 'complex', { phaseDensityBounds: [0, 1e-3] }, 1],
  // Art's slope spans one pixel and this raster's pixels are wider than a lattice cell, so art is the less exact
  // here: against a 1024 lattice it is 13 off and the grid 3, falling to 3 at four times the pixels.
  ['charge-dance', 'scalar', { numericBounds: { min: -4, max: 4 } }, 16],
] as const)('%s draws its %s output across the window through art', async (scene, kind, extra, tolerance) => {
  const recipe = initialMainRecipe(scene, 17),
    workspace = recipe.workspace;
  const output = workspace.modes.living.primary.output;
  expect(output.kind).toBe(kind);
  context = await createWebGpuContext();
  renderer = await createFieldWebGpuView(context);
  evaluator = createFieldWebGpu(context);
  const fieldInputs = createFieldWebGpuInputs(context);
  disposeInputs = () => fieldInputs.dispose();
  const index = validateFieldDocument(recipe.document, workspace.experiments);
  const program = createOrderedFieldProgram(
    recipe.document,
    index,
    workspace.experiments,
    'living',
    [{ ref: output, samples: 129, frame: identityCompositionFrame }],
    { samples: 129, frame: identityCompositionFrame },
  );
  const layout = describeFieldInputs(program, index);
  const token = await fieldInputs.stage(layout, []);
  const prepared = prepareFieldProgram(
    program,
    recipe.document,
    { ...createSpatialState(recipe.document.root), time: 1.3, tick: 78 },
    layout.bindings,
  );
  evaluator.accept(await evaluator.stage(prepareFieldWgsl(prepared), fieldInputs.candidateBuffer(token)));
  fieldInputs.accept(token);
  const root = evaluator.committedOutput(0);
  const preparation = prepareFieldDisplayWgsl(prepared, 0);
  texture = context.device.createTexture({
    kind: '2d',
    size: [size, size],
    format: context.capabilities.canvasFormat,
    usage: ['copy_dst', 'copy_src', 'render_attachment'],
  });
  const look = kind !== 'complex' ? { ...createLook('color-field'), shading: 'direction' as const } : createLook('color-field');
  const grid: FieldViewRequest = {
    output,
    look: { ...look, overlays: { ...look.overlays, grid: false, points: false, contour: false } },
    colorBounds: { min: 0, max: 1 },
    camera: { x: 0.5, y: 0.5, zoom: 0.5 },
    raster: { cssWidth: size, cssHeight: size, width: size, height: size },
    ...extra,
  } as FieldViewRequest;
  const art: FieldViewRequest = {
    ...grid,
    analyticDisplay: {
      root,
      preparation,
      parameters: evaluator.committedParameters(),
      ...(fieldInputs.committedBuffer() ? { inputs: fieldInputs.committedBuffer()! } : {}),
      sources: [],
    },
  };
  const draw = async (request: FieldViewRequest) => {
    await renderer!.render(root, request, () => texture!.gpu);
    const bytes = new Uint8Array(await texture!.read({ mipLevel: 0, region: 'all' }));
    return (x: number, y: number) => [...bytes.slice((y * size + x) * 4, (y * size + x) * 4 + 3)];
  };
  const fromGrid = await draw(grid),
    fromArt = await draw(art);
  const transform = createViewTransform(grid.camera, grid.raster);
  let compared = 0,
    worst = 0;
  for (let v = 0.2; v <= 0.8; v += 0.15) {
    for (let u = 0.2; u <= 0.8; u += 0.15) {
      const css = viewWorldToCss(transform, { x: u, y: v });
      const x = Math.round(css.x),
        y = Math.round(css.y);
      const a = fromArt(x, y),
        b = fromGrid(x, y);
      a.forEach((channel, i) => (worst = Math.max(worst, Math.abs(channel - b[i]))));
      compared++;
    }
  }
  expect(compared).toBeGreaterThan(0);
  expect(worst).toBeLessThanOrEqual(tolerance);
  // Past the lattice the grid path has nothing to read.
  const low = viewWorldToCss(transform, { x: 0, y: 0 }),
    high = viewWorldToCss(transform, { x: 1, y: 1 }),
    background = fromGrid(1, 1);
  let beyond = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (x >= low.x - 2 && x <= high.x + 2 && y >= low.y - 2 && y <= high.y + 2) {
        continue;
      }
      if (fromArt(x, y).some((channel, c) => Math.abs(channel - background[c]) > 2)) {
        beyond++;
      }
    }
  }
  expect(beyond).toBeGreaterThan(0);
});
