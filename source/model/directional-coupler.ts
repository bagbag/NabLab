import type {
  FieldDocument,
  FieldGroupDefinition,
  GridFieldObject,
  ScalarFieldObject,
} from './field-document';
import type { PaintValuePatch } from './field-edits';
import { coupledWaveguideGeometry, coupledWaveguideValues } from './optical-waveguides';

export const directionalCouplerSceneId = 'grid-directional-coupler';
export const directionalCouplerIds = {
  assembly: 'directional-coupler-assembly',
  grid: 'directional-coupler-grid',
  guide: 'directional-coupler-guide',
  launch: 'directional-coupler-launch',
  reference: 'directional-coupler-launch-12',
} as const;

const lengthSetting = (name: string, end: number) => ({
  label: `${name} ${(end - coupledWaveguideGeometry.closeStart).toFixed(3)}`,
  end,
});

export const directionalCouplerLengths = [
  lengthSetting('Short', coupledWaveguideGeometry.shortEnd),
  lengthSetting('Long', 1.31),
] as const;

export type DirectionalCouplerLength = (typeof directionalCouplerLengths)[number];
export type DirectionalCouplerFixture = Readonly<{
  assembly: FieldGroupDefinition;
  grid: GridFieldObject;
  guide: ScalarFieldObject;
  launch: FieldGroupDefinition;
}>;

function findAssembly(group: FieldGroupDefinition): FieldGroupDefinition | undefined {
  if (group.id === directionalCouplerIds.assembly) {
    return group;
  }
  for (const child of group.children) {
    if (child.kind === 'group') {
      const found = findAssembly(child);
      if (found) {
        return found;
      }
    }
  }
}

/** Resolve the owned optics from accepted identities and bindings, which survive recipe reopen. */
export function directionalCouplerFixture(document: FieldDocument): DirectionalCouplerFixture | undefined {
  const assembly = findAssembly(document.root);
  if (!assembly) {
    return;
  }
  const { grid: gridId, guide: guideId, launch: launchId } = directionalCouplerIds;
  const grid = assembly.children.find(({ id }) => id === gridId);
  const guide = assembly.children.find(({ id }) => id === guideId);
  const launch = assembly.children.find(({ id }) => id === launchId);
  if (
    grid?.kind !== 'grid' ||
    grid.grid.solver !== 'wave' ||
    guide?.kind !== 'field' ||
    launch?.kind !== 'group' ||
    grid.grid.inputs.index?.object !== guide.id ||
    grid.grid.inputs.emitters?.object !== launch.id
  ) {
    return;
  }
  return { assembly, grid, guide, launch };
}

let longGuide: readonly number[] | undefined;
const valuesAtLength = (length: DirectionalCouplerLength) =>
  length === directionalCouplerLengths[0]
    ? coupledWaveguideValues()
    : (longGuide ??= coupledWaveguideValues(length.end));

export function directionalCouplerLength(
  producer: ScalarFieldObject['producer'],
): DirectionalCouplerLength | undefined {
  if (producer.kind !== 'painted' || producer.samples !== coupledWaveguideGeometry.samples) {
    return;
  }
  return directionalCouplerLengths.find((length) => {
    const values = valuesAtLength(length);
    return (
      producer.values === values ||
      (producer.values.length === values.length && producer.values.every((value, i) => value === values[i]))
    );
  });
}

export function directionalCouplerPatches(
  current: DirectionalCouplerLength,
  next: DirectionalCouplerLength,
): readonly PaintValuePatch[] {
  if (current === next) {
    return [];
  }
  const columns = coupledWaveguideGeometry.samples;
  const before = valuesAtLength(current);
  const after = valuesAtLength(next);
  const patches: PaintValuePatch[] = [];
  for (let index = 0; index < before.length; index++) {
    if (before[index] !== after[index]) {
      patches.push({
        address: { column: index % columns, row: Math.floor(index / columns) },
        before: before[index],
        after: after[index],
      });
    }
  }
  return patches;
}
