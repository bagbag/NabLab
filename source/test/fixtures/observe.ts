import type { FieldRef } from '../../model/field-output';
import type { FieldSession } from '../../runtime/field-session';
import type {
  FieldGpuPoint,
  FieldGpuQueryInput as QueryInput,
  FieldWebGpuQueries as Queries,
} from '../../runtime/field-webgpu-queries';

/** Reads sample points of a committed output through `observe`, as the app does. */
export async function observeSamples(
  session: FieldSession,
  output: FieldRef,
  latticeId: number,
  points: readonly (readonly [number, number])[],
  coordinates: 'world' | 'lattice' = 'world',
) {
  const captured = await session.observe({
    output,
    latticeId,
    policyRevision: 0,
    geometryRevision: 0,
    kind: 'samples',
    coordinates,
    points,
  });
  if (captured.kind !== 'samples') {
    throw Error('Expected a samples observation');
  }
  return captured;
}

/** Reads one marching-squares cell at an explicit threshold through `observe`. */
export async function observeCell(
  session: FieldSession,
  output: FieldRef,
  latticeId: number,
  cell: readonly [number, number],
  threshold: number,
  ambiguity: 'center' | 'high' | 'low' = 'center',
) {
  const captured = await session.observe({
    output,
    latticeId,
    policyRevision: 0,
    geometryRevision: 0,
    kind: 'cell',
    cell,
    ambiguity,
    thresholdPolicy: { kind: 'explicit', threshold },
  });
  if (captured.kind !== 'cell') {
    throw Error('Expected a cell observation');
  }
  return captured;
}

/** Query-level oracle: capture then read, the path `observe` uses. */
export async function gather(query: Queries, input: QueryInput, points: readonly FieldGpuPoint[]) {
  return query.readSamplesCapture(await query.captureSamples(input, points));
}

/** Exact [column, row] lattice addresses. */
export async function gatherNodes(query: Queries, input: QueryInput, points: readonly FieldGpuPoint[]) {
  return query.readSamplesCapture(await query.captureSamples(input, points, 'lattice'));
}

export async function inspectCell(
  query: Queries,
  input: QueryInput,
  cell: readonly [number, number],
  threshold: number,
  ambiguity: 'center' | 'high' | 'low' = 'center',
) {
  return (await query.readCellCapture(await query.captureCell(input, cell, { threshold, ambiguity })))
    .observation;
}
