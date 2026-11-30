import type { AmplitudeUnit, ScalarUnit } from './model/field-output';

// World-unit depths are ~0.02 for typical radii, so two decimals would label them 0.00/0.01 (fx-wnf).
export function formatSampleValue(
  value: number,
  unit?: ScalarUnit | AmplitudeUnit,
  small?: 'preserve-nonzero',
): string {
  const world = unit === 'world';
  if (Math.abs(value) < (world ? 0.0005 : 0.005)) {
    if (small === 'preserve-nonzero' && value !== 0) {
      return value.toExponential(2);
    }
    return world ? '0.000' : '0.00';
  }
  return value.toFixed(world ? 3 : 2);
}

export function formatSampleUnit(unit?: ScalarUnit | AmplitudeUnit): string {
  if (!unit || unit === 'dimensionless') {
    return '';
  }
  return unit === 'radian' ? ' rad' : ` ${unit}`;
}
