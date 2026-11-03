import { sameFieldGeneration, type FieldGeneration } from './field-generation';

export type ScalarValuePoint = readonly [number, number];
export type ScalarValueRefresh = {
  readonly sceneRevision: number;
  readonly samples: number;
  readonly geometryRevision: number;
  readonly generation: FieldGeneration;
  readonly points: readonly ScalarValuePoint[];
  readonly values: Float32Array;
  cursor: number;
};
export type ScalarValueRefreshIdentity = Readonly<{
  sceneRevision: number;
  samples: number;
  geometryRevision: number;
  visible: boolean;
  generation: FieldGeneration;
}>;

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

export function createScalarValueRefresh(
  identity: ScalarValueRefreshIdentity,
  points: readonly ScalarValuePoint[],
): ScalarValueRefresh {
  if (
    !identity.visible ||
    !Number.isInteger(identity.sceneRevision) ||
    !Number.isInteger(identity.samples) ||
    identity.samples < 2 ||
    !Number.isInteger(identity.geometryRevision) ||
    !Array.isArray(points) ||
    points.some(
      ([x, y]) =>
        !Number.isInteger(x) ||
        !Number.isInteger(y) ||
        x < 0 ||
        y < 0 ||
        x >= identity.samples ||
        y >= identity.samples,
    )
  ) {
    throw new Error('Invalid scalar value refresh');
  }
  return {
    sceneRevision: identity.sceneRevision,
    samples: identity.samples,
    geometryRevision: identity.geometryRevision,
    generation: { ...identity.generation },
    points: [...points],
    values: new Float32Array(points.length),
    cursor: 0,
  };
}

export function scalarValueBatch(
  refresh: ScalarValueRefresh,
): Readonly<{ offset: number; points: readonly ScalarValuePoint[] }> {
  if (refresh.cursor >= refresh.points.length) {
    throw new Error('Exhausted scalar value batches');
  }
  return { offset: refresh.cursor, points: refresh.points.slice(refresh.cursor, refresh.cursor + 256) };
}

/** Accepts one batch into private storage; callers publish only the completed array. */
export function acceptScalarValueBatch(
  refresh: ScalarValueRefresh,
  batch: Readonly<{ offset: number; values: Float32Array; generation: FieldGeneration }>,
  current: ScalarValueRefreshIdentity,
): boolean {
  const sameGeneration = sameFieldGeneration(batch.generation, refresh.generation);
  const stillCurrent =
    current.visible &&
    current.sceneRevision === refresh.sceneRevision &&
    current.samples === refresh.samples &&
    current.geometryRevision === refresh.geometryRevision &&
    sameFieldGeneration(current.generation, refresh.generation);
  const expectedLength = Math.min(256, refresh.points.length - refresh.cursor);
  if (
    !stillCurrent ||
    !sameGeneration ||
    batch.offset !== refresh.cursor ||
    batch.values.length !== expectedLength ||
    !batch.values.every(Number.isFinite) ||
    batch.values.length > 256 ||
    batch.offset + batch.values.length > refresh.points.length
  ) {
    return false;
  }
  refresh.values.set(batch.values, batch.offset);
  refresh.cursor += batch.values.length;
  return true;
}

export function scalarValueRefreshComplete(refresh: ScalarValueRefresh): boolean {
  return refresh.cursor === refresh.points.length;
}
