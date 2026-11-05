export function formatSampleValue(value: number): string {
  return Math.abs(value) < 0.005 ? '0.00' : value.toFixed(2);
}
