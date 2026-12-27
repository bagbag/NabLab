import { openSpaceSpeed } from './emitter';
import { drivingEmitters, type FieldDocument } from './field-document';
import type { FieldEditOperation } from './field-edits';

export const machZehnderPhaseSwitchSceneId = 'grid-mach-zehnder-phase-switch';
export const machZehnderWavelength = 0.1;
export const machZehnderCarrier = openSpaceSpeed / machZehnderWavelength;
/** Optical coordinates count wavelengths with y pointing up; the world has y down. */
export const machZehnderPoint = (x: number, y: number) => ({
  x: -159 / 320 + x * machZehnderWavelength,
  y: 512 / 320 - y * machZehnderWavelength,
});
/** The middle of the grid: the circuit lies right of the scene's card and between the bars above and below. */
export const machZehnderCenter = { x: 0.15, y: 0.53125 } as const;
export const machZehnderPhaseSwitchIds = {
  grid: `${machZehnderPhaseSwitchSceneId}-grid`,
  inputs: `${machZehnderPhaseSwitchSceneId}-emitters`,
  west: `${machZehnderPhaseSwitchSceneId}-west`,
  south: `${machZehnderPhaseSwitchSceneId}-south`,
} as const;

const offsets = Array.from({ length: 11 }, (_, i) => 0.5 * (i - 5));
const weights = offsets.map((offset) => Math.exp(-((offset / 2) ** 2)));
const strength = weights.reduce((sum, weight) => sum + weight, 0);
export const machZehnderLaunchProfile = offsets.map((offset, i) => ({
  offset,
  amplitude: weights[i] / strength,
}));

/** Reads the accepted phase of the complete bound launch and plans one ordinary edit. */
export function machZehnderPhaseSwitch(document: FieldDocument) {
  const { root } = document;
  const ids = machZehnderPhaseSwitchIds;
  // Browse retains the root ID, so at most that one owned ID can move.
  const grids = root.children.filter(
    (child) =>
      child.kind === 'grid' &&
      child.grid.solver === 'wave' &&
      (root.id === ids.grid ? child.grid.inputs.emitters?.object === ids.inputs : child.id === ids.grid),
  );
  const grid = grids[0];
  if (grids.length !== 1 || grid?.kind !== 'grid' || !grid.enabled) {
    return undefined;
  }
  const binding = grid.grid.inputs.emitters?.object;
  const inputs = root.children.find((child) => child.id === binding);
  if (
    inputs?.kind !== 'group' ||
    inputs.children.length !== 2 ||
    (root.id !== ids.inputs && inputs.id !== ids.inputs)
  ) {
    return undefined;
  }
  const launch = (id: string, other: string) =>
    inputs.children.find(
      (child) => child.kind === 'group' && (root.id === id ? child.id !== other : child.id === id),
    );
  const westGroup = launch(ids.west, ids.south);
  const southGroup = launch(ids.south, ids.west);
  if (!westGroup || !southGroup) {
    return undefined;
  }
  const west = drivingEmitters(root, westGroup.id);
  const south = drivingEmitters(root, southGroup.id);
  if (west.length !== machZehnderLaunchProfile.length || south.length !== west.length) {
    return undefined;
  }
  const opposed = south[0].producer.amplitude[0] < 0;
  const sign = opposed ? -1 : 1;
  const operations: FieldEditOperation[] = [];
  // Recipe coefficients may differ between engines while packing to the same Wave Float32 values.
  for (const [i, { amplitude }] of machZehnderLaunchProfile.entries()) {
    const a = west[i].producer;
    const b = south[i].producer;
    if (
      [a, b].some(
        (source) =>
          source.waveform.kind !== 'steady' ||
          source.frequency !== machZehnderCarrier ||
          source.phaseRate !== 0 ||
          source.start !== 0 ||
          Math.fround(source.amplitude[1]) !== 0,
      ) ||
      Math.fround(a.amplitude[0]) !== Math.fround(amplitude) ||
      Math.fround(b.amplitude[0]) !== Math.fround(sign * amplitude)
    ) {
      return undefined;
    }
    operations.push({
      kind: 'replace-complex-producer',
      target: south[i].id,
      producer: { ...b, amplitude: [-b.amplitude[0], -b.amplitude[1]] },
    });
  }
  return { opposed, operations };
}
