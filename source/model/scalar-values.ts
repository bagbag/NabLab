export type ScalarValuePoint = readonly [number, number];

/** Retains the legacy even distribution of integer lattice indices. */
export function planScalarValuePoints(
  samples: number,
  columns: readonly number[],
  rows: readonly number[],
): ScalarValuePoint[] {
  if (
    !Number.isInteger(samples) ||
    samples < 2 ||
    samples > 1024 ||
    !Array.isArray(columns) ||
    !Array.isArray(rows) ||
    ![...columns, ...rows].every((value) => Number.isInteger(value) && value >= 0 && value < samples)
  ) {
    throw new Error('Value labels require valid lattice indices');
  }
  return rows.flatMap((y) => columns.map((x) => [x, y] as const));
}
