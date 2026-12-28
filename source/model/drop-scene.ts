import type { Look } from '../looks';
import type { GridFieldObject } from './field-document';
import { glassDrop } from './glass-drop';
import { defaultGridDefinition } from './grid-field';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';

export const dropSceneCatalogue = [
  {
    id: 'glass-drop',
    name: "Prince Rupert's drop",
    group: 'Buildings',
    description:
      'Molten glass cooled in water: a hard, pressed skin round a pulled core. The head bears a hammer; a snipped tail turns all of it to powder. Cooling runs twice as fast as real, cracks 100,000 times slower at first, crumbs up to 25 times slower. How fast a crack can run is set.',
    tryThis: 'Break it without touching the head. First drop it into the water.',
    play: {
      events: [
        { buttons: [{ label: 'Drop it', event: 'drop' }] },
        {
          buttons: [
            { label: 'Hammer', event: 'hammer' },
            { label: 'Snip the tail', event: 'snip' },
          ],
        },
      ],
      choices: [
        {
          label: 'Cooled',
          role: '@grid.params.slowly',
          options: [
            { label: 'In water', value: 0 },
            { label: 'Slowly', value: 1 },
          ],
        },
      ],
      sliders: [
        { label: 'Blow', role: '@grid.params.blow', range: [2, 10], unit: 'kN' },
        { label: 'Time', role: '@grid.params.pace', range: [2, 50], scale: 'log', unit: 'µs/s' },
      ],
      again: 'New drop',
    } satisfies ScenePlay,
  },
] as const;
export type DropSceneId = (typeof dropSceneCatalogue)[number]['id'];

/** The picture's height for its width. */
export const dropPicture = 0.625;
/**
 * Where things stand, in millimetres: the jar at 0, the head's middle on the anvil far beside it, x to the right, y up and z
 * to the eye. The bench's top is at 0, and the table lies under both.
 */
export const dropStage = {
  table: 25,
  jar: { radius: 25, water: 28, high: 39 },
  bench: { head: 260, middle: 17, wide: 34, deep: 14 },
  /** The stand under the neck, from the head's middle, and where the tail can be cut. */
  stand: 14,
  snips: [18, 37],
  /** What the picture shows of jar and anvil: its middle and its width. */
  shots: [
    { x: 0, y: 25.5, width: 176 },
    { x: 276.5, y: 4, width: 76 },
  ],
  /** How far the eye is, in widths of the picture, and how far it looks down, in radians. */
  away: 3.2,
  tilt: 0.085,
} as const;
/** The height of the head's middle over the water, in it and on the bench. */
const heights = {
  hangs: 41,
  meets: dropStage.jar.water + glassDrop.head,
  sinks: -15,
  lies: glassDrop.head,
} as const;
/** Scene seconds from letting go until the head meets the water, and the ones of its way to the bench. */
export const dropTimes = { falls: 0.35, lifts: 2.4, slowly: 4 } as const;

const smooth = (from: number, to: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
export type DropPose = Readonly<{
  /** The head's middle, and the way of the tail from it: 0 to the right, a quarter turn up. */
  x: number;
  y: number;
  turn: number;
  /** 0 the jar, 1 the anvil. */
  shot: number;
}>;
/** Where the drop is so many seconds after it was let go, and with which share of its way to the bench behind it. */
export function dropPose(fallen: number, lifted: number, slowly: boolean): DropPose {
  const { hangs, meets, sinks, lies } = heights,
    { falls } = dropTimes,
    speed = (2 * (hangs - meets)) / falls,
    deep = meets - sinks,
    low = slowly
      ? hangs
      : fallen < falls
        ? hangs - (hangs - meets) * (fallen / falls) ** 2
        : sinks + deep * Math.exp((-(fallen - falls) * speed) / deep),
    high = 48;
  return {
    x: dropStage.bench.head * smooth(0.3, 0.9, lifted),
    y: low + (high - low) * smooth(0, 0.4, lifted) - (high - lies) * smooth(0.6, 1, lifted),
    turn: (Math.PI / 2) * (1 - smooth(0.25, 0.7, lifted)),
    shot: smooth(0.3, 0.92, lifted),
  };
}
/** Where a spot of the picture, from its middle in shares of its width, is on the lying drop: along it from the head's middle, and up. */
export function onDrop(right: number, up: number) {
  const [, { x, y, width }] = dropStage.shots;
  return { x: x + right * width - dropStage.bench.head, y: y + up * width - heights.lies };
}

/** The drop, a jar, an anvil and tools; the Look leaves the picture to them. */
export function dropSceneParts(id: DropSceneId): Readonly<{ grid: GridFieldObject; look: Look }> {
  return {
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Glass drop',
      appearance: 'glass-drop',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaultGridDefinition('drop'),
        size: 64,
        extent: { width: 1, height: dropPicture },
      },
    },
    look: { layers: [], frame: { objects: 'skins' } },
  };
}
