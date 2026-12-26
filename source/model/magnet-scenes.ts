import type { Look } from '../looks';
import {
  sceneGrids,
  type FieldDocument,
  type FieldGroupDefinition,
  type FieldObjectDefinition,
  type GridFieldObject,
} from './field-document';
import { defaultGridDefinition } from './grid-field';
import { scalarObjectDefaults, type ShapeProducer } from './scalar-document';
import type { ScenePlay } from './scene-play';
import type { ObjectAppearance } from './scene-presentation';

export const magnetSceneCatalogue = [
  {
    id: 'magnet-table',
    name: 'Magnet table',
    group: 'Magnets',
    description:
      'Bar magnets, a piece of iron and a compass on paper strewn with iron filings. Everything is flat: magnets and iron go on without end above and below the table, so the field fades more slowly than a real one. How filings gather in chains is drawn by a rule; which way they point is calculated.',
    tryThis:
      'Drag and turn the magnets, and let one go near the other. Everything is flat, so the field reaches further than a real one.',
    play: {
      choices: [
        {
          label: 'Material',
          role: '@grid.params.permeability',
          options: [
            { label: 'Iron', value: 100 },
            { label: 'Wood', value: 1 },
          ],
        },
      ],
      sliders: [
        { label: 'Strength', role: 'strength', of: 'pieces', range: [0.2, 2], ends: ['weak', 'strong'] },
        {
          label: 'Filings',
          role: '@grid.params.filings',
          range: [20_000, 200_000],
          ends: ['few', 'many'],
        },
      ],
    } satisfies ScenePlay,
  },
] as const;
export type MagnetSceneId = (typeof magnetSceneCatalogue)[number]['id'];

/** Whether an object is a piece on a magnet table, or a group of them. */
export function onMagnetTable(document: FieldDocument, id: string): boolean {
  const bound = new Set(sceneGrids(document).flatMap(({ node }) => node.grid.inputs.pieces?.object ?? []));
  const within = (node: FieldObjectDefinition, on: boolean): boolean =>
    node.id === id
      ? on
      : node.kind === 'group' && node.children.some((child) => within(child, on || bound.has(node.id)));
  return bound.size > 0 && within(document.root, false);
}

/** The table is the picture; Contours, once switched on, are the calculated field lines. */
const magnetLook: Look = {
  layers: [
    {
      kind: 'contours',
      hidden: true,
      threshold: { hidden: true },
      levels: { count: 16 },
    },
  ],
  frame: { objects: 'skins' },
};

/** Where the middle of the sheet lies, and world units per half sheet height. */
const middle = { x: 0.5, y: 0.5 },
  unit = 0.58;

function piece(
  id: string,
  name: string,
  appearance: ObjectAppearance | undefined,
  [x, y, rotation]: readonly [number, number, number],
  half: number,
  producer: ShapeProducer,
): FieldObjectDefinition {
  return {
    ...scalarObjectDefaults(id),
    name,
    ...(appearance && { appearance }),
    frame: { x: middle.x + unit * x, y: middle.y + unit * y, size: unit * half, rotation },
    motion: { mode: 'still' },
    kind: 'field',
    gain: 1,
    offset: 0,
    producer,
  };
}

/** A bar magnet as the Add menu makes it. */
export const barMagnet = (
  id: string,
  at: readonly [number, number, number] = [0, 0.6, 0],
): FieldObjectDefinition =>
  piece(id, 'Bar magnet', 'bar-magnet', at, 0.085, { kind: 'shape', shape: 'box', aspect: 4 });

export function magnetTable(id: MagnetSceneId): Readonly<{
  objects: readonly FieldObjectDefinition[];
  grid: GridFieldObject;
  look: Look;
}> {
  const definition = defaultGridDefinition('magnets');
  const pieces: FieldGroupDefinition = {
    ...scalarObjectDefaults('pieces'),
    name: 'On the table',
    motion: { mode: 'still' },
    kind: 'group',
    memberMotion: { mode: 'still' },
    aggregate: {
      kind: 'scalar',
      method: 'union',
      units: 'world',
      gain: 1,
      offset: 0,
      blend: { width: 0, profile: 'cubic' },
    },
    children: [
      barMagnet('magnet-a', [-0.72, 0.1, 0.12]),
      barMagnet('magnet-b', [0.85, -0.12, 0.12]),
      piece('iron', 'Iron bar', undefined, [0.06, -0.02, -0.55], 0.06, {
        kind: 'shape',
        shape: 'box',
        aspect: 5,
      }),
      piece('compass', 'Compass', 'compass', [0.12, 0.62, 0], 0.11, { kind: 'shape', shape: 'circle' }),
    ],
  };
  const grid: GridFieldObject = {
    ...scalarObjectDefaults(`${id}-grid`),
    name: 'Magnet table',
    appearance: 'filings-paper',
    motion: { mode: 'still' },
    kind: 'grid',
    grid: {
      ...definition,
      size: 176,
      extent: { width: 1.9, height: 2 * unit },
      params: { ...definition.params, opening: 1 },
      inputs: { pieces: { object: pieces.id, mapping: {} } },
    },
  };
  return { objects: [grid, pieces], grid, look: magnetLook };
}
