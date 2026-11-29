import type {
  FieldDocument,
  FieldGroupDefinition,
  GridFieldObject,
  FieldObjectDefinition,
  ScalarFieldObject,
} from './field-document';
import { coupledWaveguideGeometry, coupledWaveguideValues } from './optical-waveguides';

const sceneId = 'grid-optical-half-adder' as const;
const assemblyId = 'optical-half-adder-assembly' as const;
const gridId = 'optical-half-adder-grid' as const;
const guideId = 'optical-half-adder-guide' as const;
const emitterGroupId = 'optical-half-adder-emitters' as const;
const inputGroupIds = ['optical-half-adder-input-a', 'optical-half-adder-input-b'] as const;
const referenceEmitterId = 'optical-half-adder-a-12' as const;
/** Authored detector frame and calibrated mean-square thresholds for the stock optical half-adder. */
export const opticalHalfAdderCalibration = {
  sceneId,
  assemblyId,
  gridId,
  guideId,
  emitterGroupId,
  inputGroupIds,
  referenceEmitterId,
  gridFrame: coupledWaveguideGeometry.gridFrame,
  guideFrameSize: coupledWaveguideGeometry.guideSpan,
  guideSamples: coupledWaveguideGeometry.samples,
  apertures: {
    sum: coupledWaveguideGeometry.apertures[0],
    carry: coupledWaveguideGeometry.apertures[1],
  },
  apertureSamples: 16,
  thresholds: { sum: 0.001025, carry: 0.003925 },
} as const;

/** The immutable stock raster is shared by the scene and its calibration baseline. */
export function opticalHalfAdderGuideValues(): readonly number[] {
  return coupledWaveguideValues();
}

export type OpticalHalfAdderFixture = Readonly<{
  assembly: FieldGroupDefinition;
  grid: GridFieldObject;
  guide: ScalarFieldObject;
  emitterGroup: FieldGroupDefinition;
  inputs: readonly [FieldGroupDefinition, FieldGroupDefinition];
}>;

function collectObjects(root: FieldGroupDefinition): Map<string, FieldObjectDefinition> {
  const objects = new Map<string, FieldObjectDefinition>();
  const visit = (node: FieldObjectDefinition) => {
    objects.set(node.id, node);
    if (node.kind === 'group') {
      node.children.forEach(visit);
    }
  };
  visit(root);
  return objects;
}

/** Resolve the fixture by its owned document identities and grid bindings, independent of labels and Look. */
export function opticalHalfAdderFixture(document: FieldDocument): OpticalHalfAdderFixture | undefined {
  const objects = collectObjects(document.root);
  const assembly = objects.get(assemblyId);
  const grid = objects.get(gridId);
  const guide = objects.get(guideId);
  const emitterGroup = objects.get(emitterGroupId);
  const inputA = objects.get(inputGroupIds[0]);
  const inputB = objects.get(inputGroupIds[1]);
  if (
    assembly?.kind !== 'group' ||
    grid?.kind !== 'grid' ||
    grid.grid.solver !== 'wave' ||
    guide?.kind !== 'field' ||
    emitterGroup?.kind !== 'group' ||
    inputA?.kind !== 'group' ||
    inputB?.kind !== 'group' ||
    grid.grid.inputs.index?.object !== guideId ||
    grid.grid.inputs.emitters?.object !== emitterGroupId ||
    !assembly.children.some((child) => child.id === grid.id) ||
    !assembly.children.some((child) => child.id === guide.id) ||
    !assembly.children.some((child) => child.id === emitterGroup.id) ||
    !emitterGroup.children.some((child) => child.id === inputA.id) ||
    !emitterGroup.children.some((child) => child.id === inputB.id)
  ) {
    return undefined;
  }
  return {
    assembly,
    grid,
    guide,
    emitterGroup,
    inputs: [inputA, inputB],
  };
}
