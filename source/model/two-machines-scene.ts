import type { Look } from '../looks';
import type { GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';
import { machineRoom, type MachineKind } from './two-machines';

/** Where things are in the picture (fields/machine-room-set.wgsl), in metres from the room's lower left-hand corner. */
export const machineRoomView = {
  /** What a scene in the middle of the stage shows at least. */
  shows: { left: -0.35, right: 7.4, bottom: -0.3, top: 4.55 },
  /** The kept picture's edges: left, lower, right and upper. */
  sheet: [-4, -2, 10.2, 5.9875],
  /** Where the eye is, before the cut. */
  eye: [2.35, 1.72, -9],
  /** How far behind the cut the wall unit's middle is, and the table's foot. */
  unitAt: 1.45,
  table: [1.95, 0, 2.05],
  /** The mast with the air's probes, and the flat sensors on the tiles, the outer wall and the glass, with the depth last. */
  sensors: {
    mast: [3.43, 0, 1.35],
    floor: [4.95, 0, 1.4],
    wall: [0.01, 1.35, 1.9],
    glass: [machineRoom.width - 0.01, 1.35, 0.9],
  },
  /** The two fans outdoors: their middles and how large they are, in the garden and on the roof. */
  fans: [
    [6.86, 0.3, 0.5, 0.336],
    [0.89, 3.83, 0.4, 0.232],
  ],
  /** Where the machines are pressed: left, lower, right and upper edge as drawn. */
  presses: {
    unit: [0.2, 2.18, 0.67, 2.64],
    floor: [6.14, -0.1, 7.28, 0.9],
  } satisfies Record<MachineKind, readonly number[]>,
} as const;

/** What the picture and its panel tell of the room. */
export type MachineRoomReading = Readonly<{
  runs: MachineKind | undefined;
  heating: boolean;
  /** Minutes on the clock of the floor and the walls since the start, and whether hours go by quickly. */
  minutes: number;
  hurries: boolean;
  wanted: number;
  /** °C at the person: the air at the head and the feet, and what the body feels. */
  head: number;
  feels: number;
  feet: number;
  /** kW: what the machine gives to the room or takes out of it, and draws from the socket. */
  moves: number;
  electric: number;
  /** The first over the second, of each machine as it ran last. */
  cop: Partial<Readonly<Record<MachineKind, number>>>;
  /** °C of the tiles, the outer wall and the window's glass indoors. */
  floor: number;
  wall: number;
  glass: number;
  /** °C of the water on its way into the floor, and of the dew point. */
  water: number;
  dew: number;
}>;

export const machineRoomSceneCatalogue = [
  {
    id: 'house-two-machines',
    name: 'Two ways to warm a room',
    group: 'Machines',
    description:
      'Two heat pumps take turns: one warms or cools the water in the floor, the other blows air. Air, heat and both machines are calculated; floor and walls run 60 times faster. The plumes at the fans are only drawn, and the floor’s pipes are larger than real.',
    tryThis:
      'Which machine keeps feet and head equally warm, and at what COP? Click the wall unit, then the outdoor unit on the right.',
    play: {
      events: [{ buttons: [{ label: 'Six hours later', event: 'hours' }] }],
      choices: [
        {
          label: 'Season',
          role: '@grid.params.season',
          replay: true,
          options: [
            {
              label: 'Winter',
              value: 0,
              sets: {
                '@grid.params.outside': -5,
                '@grid.params.wanted': 21,
                '@grid.params.sun': 0,
                '@grid.params.moisture': 6,
              },
            },
            {
              label: 'Summer',
              value: 1,
              tryThis: 'Both machines cool now: one blows, the other cools the floor.',
              sets: {
                '@grid.params.outside': 33,
                '@grid.params.wanted': 25,
                '@grid.params.sun': 0.5,
                '@grid.params.moisture': 11,
              },
            },
          ],
        },
      ],
      sliders: [
        { label: 'Outside', role: '@grid.params.outside', range: [-10, 38], unit: '°C' },
        { label: 'Wanted', role: '@grid.params.wanted', range: [18, 27], unit: '°C' },
      ],
      again: 'Start again',
    } satisfies ScenePlay,
  },
] as const;
export type MachineRoomSceneId = (typeof machineRoomSceneCatalogue)[number]['id'];

/** The room, and the Look that leaves the picture to it. */
export function machineRoomSceneParts(
  id: MachineRoomSceneId,
): Readonly<{ grid: GridFieldObject; look: Look }> {
  const { left, right, top, bottom } = machineRoomView.shows;
  return {
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Room',
      appearance: 'machine-room',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaultGridDefinition('machine-room'),
        size: 128,
        extent: { width: 1, height: (top - bottom) / (right - left) },
      },
    },
    look: { layers: [], frame: { objects: 'skins' } },
  };
}
/** Where a place in the room shows in the cut. */
export function inCut([x, y, z]: readonly [number, number, number]): readonly [number, number] {
  const [ex, ey, ez] = machineRoomView.eye,
    near = -ez / (z - ez);
  return [ex + (x - ex) * near, ey + (y - ey) * near];
}
/** Where a place in the cut is on the grid's frame, from its middle and downwards, in shares of its width. */
export function inRoomFrame(x: number, y: number) {
  const { left, right, top, bottom } = machineRoomView.shows;
  return {
    x: (x - (left + right) / 2) / (right - left),
    y: ((top + bottom) / 2 - y) / (right - left),
  };
}
