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
import { startEvent, type ScenePlay } from './scene-play';
import type { ObjectAppearance } from './scene-presentation';

export const magnetSceneCatalogue = [
  {
    id: 'magnet-table',
    name: 'Magnet table',
    group: 'Magnets',
    description:
      'Bar magnets, a piece of iron and a compass on paper strewn with iron filings. Everything is flat: magnets and iron go on without end above and below the table, so the field fades more slowly than a real one. How filings gather in chains is drawn by a rule; which way they point is calculated.',
    tryThis:
      'Bring a magnet to the iron or to the other one, then pull them apart again. Everything is flat, so the field reaches further than a real one.',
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
  {
    id: 'magnet-brake',
    name: 'Magnetic brake',
    group: 'Magnets',
    description:
      'Three equal magnets fall between plastic, aluminium and copper. None of these is magnetic, yet a moving magnet drives currents in the metal, orange one way round and blue the other, and their field holds it back: the faster it falls, the harder. Everything is flat, and magnets and strips go on without end into the picture.',
    tryThis: 'Let the magnets go, or drag one up and drop it. The glow shows the currents that brake it.',
    play: {
      events: [{ buttons: [{ label: 'Let go', event: startEvent }] }],
      sliders: [
        {
          label: 'Conductivity',
          role: '@grid.params.conductivity',
          range: [2.25, 18],
          scale: 'log',
          ends: ['hot metal', 'ice cold'],
        },
        { label: 'Strength', role: 'strength', of: 'pieces', range: [0.5, 1.5], ends: ['weak', 'strong'] },
      ],
    } satisfies ScenePlay,
  },
] as const;
export type MagnetSceneId = (typeof magnetSceneCatalogue)[number]['id'];

/** Whether an object is a piece on a magnet table, or a group of them. */
export function onMagnetTable(document: FieldDocument, id: string): boolean {
  const bound = new Set(
    sceneGrids(document).flatMap(({ node }) =>
      node.grid.solver === 'magnets' ? (node.grid.inputs.pieces?.object ?? []) : [],
    ),
  );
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

/** The lanes of a brake in table units: their middles, where the magnets start, the floor and the stopwatches. */
export const brakeTrack = { lanes: [-1.1, 0, 1.1], start: -0.6, floor: 0.7, watch: -0.87 } as const;

type MagnetScene = Readonly<{
  objects: readonly FieldObjectDefinition[];
  grid: GridFieldObject;
  look: Look;
}>;

/** What lies on a table or hangs in a brake; its gain is the magnets' Strength. */
const piecesOf = (name: string, children: readonly FieldObjectDefinition[]): FieldGroupDefinition => ({
  ...scalarObjectDefaults('pieces'),
  name,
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
  children,
});

/** Three magnets, each between two strips of its lane. */
function magnetBrake(): MagnetScene {
  const definition = defaultGridDefinition('brake'),
    half = { long: 0.13, across: 0.09, strip: 0.04 },
    // From the bottom of a magnet at the start down to the floor.
    top = brakeTrack.start + 0.17,
    reach = (brakeTrack.floor - top) / 2,
    beside = half.across + 0.03 + half.strip;
  const pieces = piecesOf('Magnets and strips', [
    ...brakeTrack.lanes.map((x, k) =>
      piece(`magnet-${'abc'[k]}`, 'Magnet', 'bar-magnet', [x, brakeTrack.start, -Math.PI / 2], half.across, {
        kind: 'shape',
        shape: 'box',
        aspect: half.long / half.across,
      }),
    ),
    ...(['plastic', 'aluminium', 'copper'] as const).flatMap((material, k) =>
      ([-1, 1] as const).map((side) =>
        piece(
          `${material}-${side < 0 ? 'left' : 'right'}`,
          `${material[0].toUpperCase()}${material.slice(1)} strip`,
          `${material}-strip`,
          [brakeTrack.lanes[k] + side * beside, top + reach, Math.PI / 2],
          half.strip,
          { kind: 'shape', shape: 'box', aspect: reach / half.strip },
        ),
      ),
    ),
  ]);
  const grid: GridFieldObject = {
    ...scalarObjectDefaults('magnet-brake-grid'),
    name: 'Magnetic brake',
    appearance: 'brake-lanes',
    motion: { mode: 'still' },
    kind: 'grid',
    grid: {
      ...definition,
      // Four nodes across the gap between magnet and metal.
      size: 248,
      extent: { width: 1.9, height: 2 * unit },
      inputs: { pieces: { object: pieces.id, mapping: {} } },
    },
  };
  return {
    objects: [grid, pieces],
    grid,
    look: {
      layers: [{ kind: 'contours', threshold: { hidden: true }, levels: { count: 16, colored: false } }],
      frame: { objects: 'skins' },
    },
  };
}

export function magnetTable(id: MagnetSceneId): MagnetScene {
  if (id === 'magnet-brake') {
    return magnetBrake();
  }
  const definition = defaultGridDefinition('magnets');
  const pieces = piecesOf('On the table', [
    // Far enough from the iron that it lies still while the first one swings.
    barMagnet('magnet-a', [-0.98, 0.1, 0.12]),
    barMagnet('magnet-b', [0.92, -0.3, 0.12]),
    piece('iron', 'Iron bar', undefined, [0.12, 0.1, 0.6], 0.06, {
      kind: 'shape',
      shape: 'box',
      aspect: 5,
    }),
    piece('compass', 'Compass', 'compass', [0.12, 0.62, 0], 0.11, { kind: 'shape', shape: 'circle' }),
  ]);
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
