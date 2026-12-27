import type {
  FieldDocument,
  FieldGroupDefinition,
  FieldObjectDefinition,
  GridFieldObject,
  ScalarFieldObject,
} from './field-document';
import { remapFieldSubtree } from './field-ids';
import { opticalHalfAdderCalibration, type OpticalHalfAdderFixture } from './optical-half-adder';

export const opticalTwoBitAdderSceneId = 'grid-optical-two-bit-adder' as const;
export const opticalTwoBitAdderAssemblyId = 'optical-two-bit-adder-assembly';
export const opticalTwoBitStages = ['Low', 'High', 'Restored'] as const;
type StageName = (typeof opticalTwoBitStages)[number];
type Stage = Readonly<{
  grid: GridFieldObject;
  inputs: readonly [FieldGroupDefinition, FieldGroupDefinition];
}>;

export type OpticalTwoBitAdderFixture = Readonly<{
  assembly: FieldGroupDefinition;
  guide: ScalarFieldObject;
  stages: readonly [Stage, Stage, Stage];
}>;

const stageId = (name: StageName, original: string) => `${name.toLowerCase()}-${original}`;
const child = (group: FieldGroupDefinition, id: string) => group.children.find((object) => object.id === id);

/** One stage with its two inputs on or off. The stages lie in one place, so their inputs are named by the controls alone. */
export function opticalTwoBitStageAssembly(
  fixture: OpticalHalfAdderFixture,
  name: StageName,
  lit: readonly [boolean, boolean],
) {
  const ids = new Map<string, string>();
  function collect(node: FieldObjectDefinition) {
    if (node.id === fixture.guide.id) {
      return;
    }
    ids.set(node.id, stageId(name, node.id));
    if (node.kind === 'group') {
      node.children.forEach(collect);
    }
  }
  collect(fixture.assembly);
  const stage = remapFieldSubtree(fixture.assembly, ids);
  return {
    gridId: ids.get(fixture.grid.id)!,
    assembly: {
      ...stage,
      name: `${name} optical stage`,
      children: stage.children
        .filter(({ id }) => id !== fixture.guide.id)
        .map((node) =>
          node.kind === 'grid'
            ? { ...node, name: `${name} Wave grid` }
            : node.kind === 'group'
              ? {
                  ...node,
                  children: node.children.map((input, index) => ({
                    ...input,
                    enabled: lit[index],
                    appearance: undefined,
                  })),
                }
              : node,
        ),
    },
  };
}

export function opticalTwoBitAdderFixture(document: FieldDocument): OpticalTwoBitAdderFixture | undefined {
  const calibration = opticalHalfAdderCalibration;
  const assembly = child(document.root, opticalTwoBitAdderAssemblyId);
  if (assembly?.kind !== 'group') {
    return;
  }
  const guide = child(assembly, calibration.guideId);
  if (guide?.kind !== 'field') {
    return;
  }
  const assemblyGroup = assembly;
  const guideId = guide.id;
  function stage(name: StageName): Stage | undefined {
    const group = child(assemblyGroup, stageId(name, calibration.assemblyId));
    if (group?.kind !== 'group') {
      return;
    }
    const grid = child(group, stageId(name, calibration.gridId));
    const sources = child(group, stageId(name, calibration.emitterGroupId));
    if (
      grid?.kind !== 'grid' ||
      grid.grid.solver !== 'wave' ||
      sources?.kind !== 'group' ||
      grid.grid.inputs.index?.object !== guideId ||
      grid.grid.inputs.emitters?.object !== sources.id
    ) {
      return;
    }
    const inputA = child(sources, stageId(name, calibration.inputGroupIds[0]));
    const inputB = child(sources, stageId(name, calibration.inputGroupIds[1]));
    if (inputA?.kind === 'group' && inputB?.kind === 'group') {
      return { grid, inputs: [inputA, inputB] };
    }
  }
  const low = stage('Low');
  const high = stage('High');
  const restored = stage('Restored');
  if (low && high && restored) {
    return { assembly, guide, stages: [low, high, restored] };
  }
}
