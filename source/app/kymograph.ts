import type { FieldGeneration } from '../model/field-generation';

export type KymographRow = Readonly<{
  time: number;
  generation: FieldGeneration;
  values: readonly (number | null)[];
}>;

export const kymographRowLimit = 128;
const fullTurn = 2 * Math.PI;
// One Float32 ULP at π covers only representational equality for a half-turn.
const antipodeTolerance = 2 ** -22;

export function angularPlotCrossesSeam(before: number, after: number): boolean {
  return Math.abs(after - before) >= Math.PI - antipodeTolerance;
}

export type KymographTimeBracket = Readonly<{ before: number; after: number; fraction: number }>;

/** Keep one row per distinct scene time, oldest first. */
export function appendKymographRow(
  rows: readonly KymographRow[],
  row: KymographRow,
): readonly KymographRow[] {
  const previous = rows.at(-1);
  if (previous?.time === row.time) {
    return rows;
  }
  if (previous && row.time < previous.time) {
    return [row];
  }
  return [...rows, row].slice(-kymographRowLimit);
}

/** Locate a scene time between rows, continuing from the previous upper index for a linear-time scan. */
export function kymographTimeBracket(
  rows: readonly KymographRow[],
  time: number,
  startAt = 0,
): KymographTimeBracket {
  if (!rows.length) {
    return { before: 0, after: 0, fraction: 0 };
  }
  let after = Math.min(rows.length - 1, Math.max(0, startAt));
  while (after < rows.length - 1 && rows[after]!.time < time) {
    after++;
  }
  const before = Math.max(0, after - 1),
    first = rows[before]!,
    last = rows[after]!;
  return {
    before,
    after,
    fraction:
      first.time === last.time || time <= first.time
        ? 0
        : time >= last.time
          ? 1
          : (time - first.time) / (last.time - first.time),
  };
}

/** Interpolate one position, preserving unavailable samples as gaps except at exact row times. */
export function interpolateKymographValue(
  before: number | null | undefined,
  after: number | null | undefined,
  fraction: number,
  angular = false,
): number | null {
  if (fraction <= 0) {
    return before ?? null;
  }
  if (fraction >= 1) {
    return after ?? null;
  }
  if (before == null || after == null) {
    return null;
  }
  if (angular) {
    let delta = after - before;
    if (delta > Math.PI) {
      delta -= fullTurn;
    } else if (delta < -Math.PI) {
      delta += fullTurn;
    }
    if (Math.abs(Math.abs(delta) - Math.PI) <= antipodeTolerance) {
      return null;
    }
    const value = before + delta * fraction;
    return ((((value + Math.PI) % fullTurn) + fullTurn) % fullTurn) - Math.PI;
  }
  return before + (after - before) * fraction;
}
