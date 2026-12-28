import { expect, test } from 'vite-plus/test';

import { scenePresentationObjects } from '../app/scene-callout-plan';
import { validateFieldDocument } from '../model/field-document';
import type { FieldRef } from '../model/field-output';
import { createFieldScene, type FieldSceneId } from '../model/field-scenes';
import { squareLattice } from '../model/lattice';
import { FIELD_GPU_SAMPLE_ABI } from '../runtime/field-gpu-layout';
import { createOrderedFieldProgram, prepareFieldProgram } from '../runtime/field-plan';
import { describeFieldInputs } from '../runtime/field-webgpu-inputs';
import { analyticDisplayCode } from '../runtime/field-webgpu-view';
import { prepareFieldDisplayWgsl } from '../runtime/field-wgsl';
import { createSpatialState, spatialWorldFrames } from '../runtime/spatial-state';
import { windBodies } from '../runtime/wind-bodies';

const displayed = (id: FieldSceneId, curl = false) => {
  const { document, workspace } = createFieldScene(id),
    index = validateFieldDocument(document),
    subject = workspace.viewState.views[0].subject,
    ref: FieldRef = curl ? { object: subject.object, output: 'velocity', derive: [{ op: 'curl' }] } : subject,
    program = createOrderedFieldProgram(document, index, [{ ref, lattice: squareLattice(8) }]),
    prepared = prepareFieldProgram(
      program,
      document,
      createSpatialState(document.root),
      describeFieldInputs(program, index).bindings,
      new Map([[subject.object, 0]]),
    );
  return { document, display: prepareFieldDisplayWgsl(prepared, 0) };
};
const solid = (id: FieldSceneId, curl = false) =>
  analyticDisplayCode(
    'heatmap',
    FIELD_GPU_SAMPLE_ABI.scalarKind,
    displayed(id, curl).display,
    false,
  ).includes('ART_SOLID_WALLS = true');

test('walls draw as solids, and dry land stays background in a curl view of the water too', () => {
  expect(solid('grid-double-slit')).toBe(true);
  expect(solid('grid-fluid-cylinder', true)).toBe(true);
  expect(solid('water-beach')).toBe(false);
  expect(solid('water-beach', true)).toBe(false);
});

test('the box a mask is evaluated in holds every body with room to spare and leaves out the open air', () => {
  for (const [id, height] of [
    ['grid-lbm-car', 0.3],
    ['grid-lbm-karman', 0.3],
  ] as const) {
    const { document, display } = displayed(id),
      base = Number(/fp_near\(world,(\d+)u\)/.exec(display.code)![1]),
      [x0, y0, x1, y1] = new Float32Array(display.params.buffer, 4 * (base + 20), 4),
      state = createSpatialState(document.root),
      { enabled } = scenePresentationObjects(document, document.root.id, state),
      grid = [...enabled.values()].find((node) => node.kind === 'grid')!,
      edge = windBodies(grid, enabled, spatialWorldFrames(document.root, state)).flatMap(
        ({ outline }) => outline,
      );
    expect(edge.length, id).toBeGreaterThan(100);
    for (const { x, y } of edge) {
      expect(Math.min(x - x0, x1 - x, y - y0, y1 - y), id).toBeGreaterThan(0.02);
    }
    expect(y1 - y0, id).toBeLessThan(height);
  }
});
