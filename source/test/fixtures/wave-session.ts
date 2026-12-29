import { createLook } from '../../looks';
import type { FieldDocument, FieldGroupDefinition, GridFieldObject } from '../../model/field-document';
import { fieldRefKey, type FieldRef } from '../../model/field-output';
import { defaultMainWorkspace, viewQuantities, type MainWorkspace } from '../../model/field-workspace';
import { defaultGridDefinition, type GridDefinition } from '../../model/grid-field';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { convertSceneDefinition } from '../../model/scene-document';
import { FieldSession, type FieldSessionCommit, type FieldSessionEvent } from '../../runtime/field-session';
import { createScene } from '../../scenes';

export const grid = (definition: Partial<GridDefinition>, id = 'pond'): GridFieldObject => ({
  ...scalarObjectDefaults(id),
  motion: { mode: 'still' },
  kind: 'grid',
  grid: { ...defaultGridDefinition('wave'), ...definition },
});
export const group = (id: string, children: FieldGroupDefinition['children']): FieldGroupDefinition => ({
  ...scalarObjectDefaults(id),
  kind: 'group',
  motion: { mode: 'still' },
  memberMotion: { mode: 'still' },
  aggregate: null,
  children,
});
/** The scene root holds droplets and a basin group around the pond; view 0 shows the pond, or the droplets. */
export function scene(pond: GridFieldObject) {
  const scalar = convertSceneDefinition(createScene('droplets', 17)).root;
  const source: FieldDocument = {
    format: 'nablab',
    version: 3,
    root: group('$document', [scalar, group('basin', [pond])]),
  };
  const look = createLook('color-field'),
    showing = (object: string) =>
      defaultMainWorkspace(null, look, viewQuantities({ object, output: 'value' }));
  return { source, pond: showing(pond.id), droplets: showing(scalar.id) };
}
export const drop = [{ x: 0.5, y: 0.5, amplitude: 1 }];

/** Opens the scene in a session on `canvas`, adds it to `sessions` for the caller to dispose, and reads what it publishes. */
export async function openWaveSession(
  canvas: HTMLCanvasElement,
  sessions: FieldSession[],
  source: FieldDocument,
  workspace: MainWorkspace,
  onEvent?: (event: FieldSessionEvent) => void,
) {
  const session = new FieldSession(canvas, { onEvent });
  sessions.push(session);
  await session.ready;
  let commit = await session.replace(source, workspace);
  /** The pond's published value as a probe reads it, by default at the centre and one drop width off it. */
  const samples = async (
    points: readonly (readonly [number, number])[] = [
      [0.5, 0.5],
      [0.55, 0.5],
    ],
    requestedOutput?: FieldRef,
  ) => {
    const descriptor = commit.outputs.find((item) =>
      requestedOutput
        ? fieldRefKey(item.descriptor.ref) === fieldRefKey(requestedOutput)
        : item.descriptor.ref.object === 'pond',
    )!.descriptor;
    const observed = await session.observe(
      {
        view: 0,
        kind: 'samples',
        output: requestedOutput ?? descriptor.ref,
        latticeId: descriptor.lattice.id,
        policyRevision: 0,
        geometryRevision: 0,
        points,
      },
      commit.generation.document,
    );
    if (observed.kind !== 'samples') {
      throw Error('Missing samples');
    }
    return observed.samples;
  };
  const observe = async (output: FieldRef, point: readonly [number, number] = [0.5, 0.5]) => {
    const descriptor = commit.outputs.find(
      (item) => fieldRefKey(item.descriptor.ref) === fieldRefKey(output),
    )?.descriptor;
    if (!descriptor) {
      throw Error(`Missing published output ${fieldRefKey(output)}`);
    }
    const observed = await session.observe(
      {
        view: 0,
        kind: 'samples',
        source: 'drawn',
        output,
        latticeId: descriptor.lattice.id,
        policyRevision: 0,
        geometryRevision: 0,
        points: [point],
      },
      commit.generation.document,
    );
    if (observed.kind !== 'samples') {
      throw Error('Missing samples');
    }
    return observed.samples[0]!;
  };
  /** The published lattice cell holding a world point, as contours and Auto read it. */
  const cell = async (x: number, y: number) => {
    const descriptor = commit.outputs.find((item) => item.descriptor.ref.object === 'pond')!.descriptor,
      { h } = descriptor.lattice;
    const observed = await session.observe(
      {
        view: 0,
        kind: 'cell',
        output: descriptor.ref,
        latticeId: descriptor.lattice.id,
        policyRevision: 0,
        geometryRevision: 0,
        cell: [Math.floor(x / h), Math.floor(y / h)],
        ambiguity: 'center',
        thresholdPolicy: { kind: 'explicit', threshold: 0 },
      },
      commit.generation.document,
    );
    if (observed.kind !== 'cell') {
      throw Error('Missing cell');
    }
    return observed.observation;
  };
  const probe = async () => (await samples()).map((sample) => sample.components[0]);
  const track = async (next: Promise<FieldSessionCommit>) => {
    commit = await next;
    return commit;
  };
  return { session, canvas, samples, observe, cell, probe, track };
}
