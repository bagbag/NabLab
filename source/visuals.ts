import type { AmplitudeUnit, ScalarUnit } from './model/field-output';

// World-unit depths are ~0.02 for typical radii, so two decimals would label them 0.00/0.01 (fx-wnf).
export function formatSampleValue(value: number, unit?: ScalarUnit | AmplitudeUnit): string {
  const world = unit === 'world';
  return Math.abs(value) < (world ? 0.0005 : 0.005)
    ? world
      ? '0.000'
      : '0.00'
    : value.toFixed(world ? 3 : 2);
}
