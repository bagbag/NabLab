import type { Look } from '../looks';
import type { GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';

/** The land of the scene (FaultOptions), how its time runs, and how it is drawn. */
export const faultLand = {
  columns: 576,
  rows: 320,
  cell: 0.25,
  /** The fault creeps along beyond the edges of the picture. */
  ends: 12,
  /** With it the first long break comes in the middle of the picture. */
  seed: 12,
  /** Seconds of a quake in a scene second, and years between two quakes. */
  pace: 7,
  years: 10,
  /** How many times too far everything that moves is drawn. */
  enlarged: 1000,
  /** Metres that the plates pass each other until roads, river and fields are drawn anew. */
  mends: 8,
} as const;

/** MPa of load at which its colour is full. */
export const faultFullLoad = 12;

export type Quake = Readonly<{
  year: number;
  /** Km that broke, metres it slipped there, and where its middle is in km. */
  length: number;
  slip: number;
  place: number;
  magnitude: number;
}>;
export type FaultReading = Readonly<{
  year: number;
  /** A quake runs or its waves run out: the years stand still. */
  shaking: boolean;
  pushed: boolean;
  /** Roads, river and fields are being drawn anew, straight across the fault. */
  mending: boolean;
  /** How fast the ground moves on the left and on the right, in m/s. */
  shakes: readonly [number, number];
  /** Since the start, the latest last. */
  quakes: readonly Quake[];
}>;

export const faultSceneCatalogue = [
  {
    id: 'quake-fault',
    name: 'Earthquake fault',
    group: 'Elastic grid',
    description:
      'Two plates of an invented land, 100 km of it from above, are pushed past each other by a few centimetres a year. Friction holds them along the fault, so the ground bends until a spot gives way and the break runs on at about 3 km a second. Ten years pass in a second; in a quake the years stand still and time runs 7 times faster than real. All movement is drawn 1,000 times too far, and houses and fields are too large. Once the plates have passed each other by 8 m, roads and fields are drawn anew. Where and when it breaks follows from load and friction alone. Bright load shows where the fault holds hardest, not where it breaks next. This fault breaks in big quakes more often than real ones do.',
    tryThis: 'Push until the roads bend and break. Or wait, then click to jolt the fault.',
    play: {
      events: [
        {
          buttons: [
            { label: 'Push', event: 'push' },
            { label: 'Stop', event: 'stop' },
          ],
        },
      ],
      choices: [
        {
          label: 'Fault',
          role: '@grid.params.rough',
          replay: true,
          options: [
            { label: 'Rough', value: 0.7 },
            {
              label: 'Smooth',
              value: 0.15,
              tryThis: 'Push: it holds for long, then almost all of it breaks at once.',
            },
          ],
        },
      ],
      sliders: [
        { label: 'Speed', role: '@grid.params.push', range: [10, 120], scale: 'log', unit: 'mm/year' },
        {
          label: 'Water in the fault',
          role: '@grid.params.water',
          range: [0, 0.5],
          ends: ['dry', 'wet'],
          wordsOnly: true,
        },
      ],
      again: 'Start again',
    } satisfies ScenePlay,
  },
] as const;
export type FaultSceneId = (typeof faultSceneCatalogue)[number]['id'];

/** The two plates, and the Look that leaves the picture to them. */
export function faultSceneParts(id: FaultSceneId): Readonly<{ grid: GridFieldObject; look: Look }> {
  const { columns, rows } = faultLand;
  return {
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Fault',
      appearance: 'plates',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaultGridDefinition('fault'),
        size: columns,
        extent: { width: 1, height: rows / columns },
      },
    },
    look: { layers: [], frame: { objects: 'skins' } },
  };
}
