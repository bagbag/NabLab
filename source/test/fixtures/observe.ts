import { compositionTransformPoint } from '../../composition';
import complexWgsl from '../../fields/complex-field.wgsl?raw';
import orbitalWgsl from '../../fields/orbital.wgsl?raw';
import type { FieldOutputDescriptor, FieldRef } from '../../model/field-output';
import type { FieldSession } from '../../runtime/field-session';
import type {
  FieldGpuDirectRead,
  FieldGpuPoint,
  FieldGpuQueryInput as QueryInput,
  FieldWebGpuQueries as Queries,
} from '../../runtime/field-webgpu-queries';
import type { WebGpuContext } from '../../runtime/webgpu-context';

/** Reads sample points of a committed output through `observe`, as the app does. */
export async function observeSamples(
  session: FieldSession,
  output: FieldRef,
  latticeId: number,
  points: readonly (readonly [number, number])[],
) {
  const captured = await session.observe({
    output,
    latticeId,
    policyRevision: 0,
    geometryRevision: 0,
    kind: 'samples',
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
export async function gather(
  query: Queries,
  input: QueryInput,
  points: readonly FieldGpuPoint[],
  direct: FieldGpuDirectRead,
) {
  return query.readSamplesCapture(await query.captureSamples(input, points, direct));
}

/** World position of lattice node [column, row]. */
export function nodeWorld(
  lattice: Pick<FieldOutputDescriptor['lattice'], 'samples' | 'frame'>,
  [column, row]: readonly [number, number],
): [number, number] {
  const { x, y } = compositionTransformPoint(
    lattice.frame,
    column / (lattice.samples - 1),
    row / (lattice.samples - 1),
  );
  return [x, y];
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

/**
 * A display whose field is the same everywhere: parameter words 0 and 1 are the components and
 * word 2 is the valid flag, so a test sets the value the query must read with one buffer write.
 */
export function constantField(context: WebGpuContext) {
  const buffer = context.device.createBuffer({ size: 16, usage: ['storage', 'copy_dst'] });
  const code = `${orbitalWgsl}\n${complexWgsl}
struct FpValue { components: vec2<f32>, valid: u32, }
struct FpWords { data: array<u32>, }
fn fp_art(world: vec2<f32>) -> FpValue {
  return FpValue(vec2<f32>(bitcast<f32>(fieldParams.data[0]), bitcast<f32>(fieldParams.data[1])), fieldParams.data[2]);
}`;
  return {
    direct: { code, parameters: buffer.gpu } satisfies FieldGpuDirectRead,
    set(components: readonly [number, number], valid = true) {
      buffer.write(
        new Uint32Array([...new Uint32Array(new Float32Array(components).buffer), valid ? 1 : 0, 0]),
      );
    },
    dispose: () => buffer.destroy(),
  };
}
