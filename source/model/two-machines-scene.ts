import type { Look } from '../looks';
import type { GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { cutaways } from './machine-cutaway';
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
  /** How far behind the cut the wall unit's middle is, which the cut goes through, and the table's foot. */
  unitAt: 0.5,
  table: [1.95, 0, 2.05],
  /** Where the readings hang: the armchair the air is measured round, the boards, the outer wall and the glass, with the depth last. */
  readings: {
    chair: [machineRoom.person.at, 0, 1.6],
    floor: [4.95, 0, 1.4],
    wall: [0.01, 1.35, 1.9],
    glass: [machineRoom.width - 0.01, 1.35, 0.9],
  },
  /** How deep the open fronts of the outdoor units lie, in the garden and on the roof. */
  fronts: [0.55, 0.44],
  /** Where the machines are pressed: left, lower, right and upper edge as drawn. */
  presses: {
    unit: [-0.03, 2.27, 0.52, 2.8],
    floor: [6.18, -0.06, 7.51, 1.12],
    roof: [0.5, 3.53, 1.72, 4.36],
  } satisfies Record<MachineKind | 'roof', readonly number[]>,
} as const;

/** A machine's loop: bar, °C, kJ/kg, kW, and g/s of propane. */
export type LoopReading = Readonly<{
  heating: boolean;
  /** Bar behind the valve and behind the compressor, and °C at which propane boils there. */
  pressure: readonly [low: number, high: number];
  boils: readonly [low: number, high: number];
  /** °C and kJ/kg before the compressor, behind it, and before the valve. */
  suction: LoopState;
  discharge: LoopState;
  beforeValve: LoopState;
  /** The share that turns to gas in the valve, and how far that is open. */
  flash: number;
  opening: number;
  flow: number;
  turns: number;
  /** °C of the air or water into the indoor coil and out of it. */
  leaves: readonly [from: number, to: number];
  /** g of water that a minute's air leaves on the wall unit's coil. */
  drips: number;
}>;
type LoopState = Readonly<{ celsius: number; enthalpy: number }>;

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
  /** kW between the machine and the air outdoors, and those of the vapour that the wall unit takes out of the room. */
  outdoors: number;
  moist: number;
  /** kW more that the propane brings than the room gets: into the indoor coil's metal, or out of it (negative). */
  metal: number;
  /** What the propane moves over what the machine draws, of each as it ran last. */
  cop: Partial<Readonly<Record<MachineKind, number>>>;
  /** Of each machine as it ran last. */
  loops: Partial<Readonly<Record<MachineKind, LoopReading>>>;
  /** °C outdoors, of the screed and of the floor's water on its way back, and kW from the water into the floor. */
  outside: number;
  screed: number;
  back: number;
  toFloor: number;
  /** °C of the boards, the outer wall and the window's glass indoors. */
  floor: number;
  wall: number;
  glass: number;
  /** °C of the water on its way into the floor, and of the dew point. */
  water: number;
  dew: number;
  /** °C of the air that the wall unit blows, while it runs. */
  blown?: number;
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
/** The fans outdoors, in the garden and on the roof: their middles in the room and how large they are. */
export const outdoorFans = machineRoomView.fronts.map((z, k) => {
  const [x, y, r] = cutaways[k ? 'unit' : 'floor'].fan,
    [ex, ey, ez] = machineRoomView.eye,
    far = (z - ez) / -ez;
  return [ex + (x - ex) * far, ey + (y - ey) * far, z, r * far] as const;
});
