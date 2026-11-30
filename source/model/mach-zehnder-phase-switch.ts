import { openSpaceSpeed } from './emitter';
import { drivingEmitters, type FieldDocument } from './field-document';
import type { FieldEditOperation } from './field-edits';

export const machZehnderPhaseSwitchSceneId = 'grid-mach-zehnder-phase-switch';
export const machZehnderWavelength = 0.1;
export const machZehnderCarrier = openSpaceSpeed / machZehnderWavelength;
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
  const inputs = root.children.find((child) => child.id === ids.inputs);
  const grid = root.children.find((child) => child.id === ids.grid);
  if (
    inputs?.kind !== 'group' ||
    inputs.children.length !== 2 ||
    grid?.kind !== 'grid' ||
    !grid.enabled ||
    grid.grid.solver !== 'wave' ||
    grid.grid.inputs.emitters?.object !== inputs.id ||
    !inputs.children.some((child) => child.id === ids.west) ||
    !inputs.children.some((child) => child.id === ids.south)
  ) {
    return undefined;
  }
  const west = drivingEmitters(root, ids.west);
  const south = drivingEmitters(root, ids.south);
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
