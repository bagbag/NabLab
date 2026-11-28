import type {
  FieldDocument,
  FieldGroupDefinition,
  GridFieldObject,
  FieldObjectDefinition,
  ScalarFieldObject,
} from './field-document';

const sceneId = 'grid-optical-half-adder' as const;
const assemblyId = 'optical-half-adder-assembly' as const;
const gridId = 'optical-half-adder-grid' as const;
const guideId = 'optical-half-adder-guide' as const;
const emitterGroupId = 'optical-half-adder-emitters' as const;
const inputGroupIds = ['optical-half-adder-input-a', 'optical-half-adder-input-b'] as const;
const referenceEmitterId = 'optical-half-adder-a-12' as const;
const guideSamples = 993;
const guideSpan = 3.1;
const guideHalfWidth = 0.03;
const guideEntry = { start: 0.18, length: 0.4 };
const guideCouplingEnd = 1.208;

/** Authored detector frame and calibrated mean-square thresholds for the stock optical half-adder. */
export const opticalHalfAdderCalibration = {
  sceneId,
  assemblyId,
  gridId,
  guideId,
  emitterGroupId,
  inputGroupIds,
  referenceEmitterId,
  gridFrame: { centerX: 0.75, centerY: 0.5, width: 2.5, height: 0.7, units: 'scaled' as const },
  guideFrameSize: guideSpan,
  guideSamples,
  apertures: {
    sum: { x: 1.8, y: 0.4, halfWidth: guideHalfWidth },
    carry: { x: 1.8, y: 0.6, halfWidth: guideHalfWidth },
  },
  apertureSamples: 16,
  thresholds: { sum: 0.001025, carry: 0.003925 },
} as const;

let stockGuideValues: readonly number[] | undefined;
const cosineEase = (value: number) => {
  const t = Math.min(1, Math.max(0, value));
  return 0.5 * (1 - Math.cos(Math.PI * t));
};
const halfAdderGuideCenters = (x: number): readonly [number, number] => {
  const approach = 1 - cosineEase((x - guideEntry.start) / guideEntry.length);
  const exit = cosineEase((x - guideCouplingEnd) / guideEntry.length);
  const offset = (0.075 + 0.125 * (approach + exit)) / 2;
  return [0.5 - offset, 0.5 + offset];
};
/** The immutable stock raster is shared by the scene and its calibration baseline. */
export function opticalHalfAdderGuideValues(): readonly number[] {
  if (stockGuideValues) {
    return stockGuideValues;
  }
  const values = Array<number>(guideSamples * guideSamples);
  const center = (guideSamples - 1) / 2;
  const offsets = Array.from({ length: guideSamples }, (_, i) => {
    const x = 0.75 + guideSpan * (i / (guideSamples - 1) - 0.5);
    return 0.5 - halfAdderGuideCenters(x)[0];
  });
  for (let j = 0; j <= center; j++) {
    const offset = ((center - j) * guideSpan) / (guideSamples - 1);
    for (let i = 0; i < guideSamples; i++) {
      const index = Math.abs(offset - offsets[i]) < guideHalfWidth ? 0.5 : 0;
      values[j * guideSamples + i] = index;
      values[(guideSamples - 1 - j) * guideSamples + i] = index;
    }
  }
  stockGuideValues = values;
  return values;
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
    guide.producer.kind !== 'painted' ||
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
  if (!inputA.children.some((child) => child.id === referenceEmitterId)) {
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
