import { expect, test } from 'vite-plus/test';

import { validateFieldDocument } from '../model/field-document';
import type { FieldRef } from '../model/field-output';
import { createFieldScene, type FieldSceneId } from '../model/field-scenes';
import { squareLattice } from '../model/lattice';
import { FIELD_GPU_SAMPLE_ABI } from '../runtime/field-gpu-layout';
import { createOrderedFieldProgram, prepareFieldProgram } from '../runtime/field-plan';
import { describeFieldInputs } from '../runtime/field-webgpu-inputs';
import { analyticDisplayCode } from '../runtime/field-webgpu-view';
import { prepareFieldDisplayWgsl } from '../runtime/field-wgsl';
import { createSpatialState } from '../runtime/spatial-state';

const solid = (id: FieldSceneId, curl = false) => {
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
  return analyticDisplayCode(
    'heatmap',
    FIELD_GPU_SAMPLE_ABI.scalarKind,
    prepareFieldDisplayWgsl(prepared, 0),
    false,
  ).includes('ART_SOLID_WALLS = true');
};

test('walls draw as solids, and dry land stays background in a curl view of the water too', () => {
  expect(solid('grid-double-slit')).toBe(true);
  expect(solid('grid-fluid-cylinder', true)).toBe(true);
  expect(solid('water-beach')).toBe(false);
  expect(solid('water-beach', true)).toBe(false);
});
