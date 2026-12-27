import type { Look } from '../looks';
import type { FieldObjectDefinition, GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { microphoneAt, pictureHome, type HeardPicture } from './microphone';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';
import { towerListener } from './tower-sound';
import { crushedStorey, towerBuild, towerKinds, type Tower, type TowerSettings } from './towers';

/** Metres, y up from the ground: what the picture shows, where the towers stand, and what it draws larger. */
export const towerSite = {
  width: 96,
  height: 60,
  /** How high the ground lies over the lower edge. */
  ground: 11,
  /** The middles of the plain tower, the one on bearings and the one with a weight. */
  at: [29, 48, 67],
  /** How much larger than life everything that moves aside is drawn: ground, towers and the gap round the bearings. */
  enlarged: 5,
  /** The same for the weight and the cables it hangs on. */
  swing: 2.5,
} as const;
/** The picture for its microphone: under the ground's line it stands before it, as far down as the scene opens with. */
export const towerHeard: HeardPicture = {
  width: towerSite.width,
  height: towerSite.height,
  left: 0,
  bottom: -towerSite.ground,
  line: 0,
  strip: 3.5,
  // Drawn beside the pit of the bearings, not over it.
  start: { x: 38.5, away: towerListener.away },
};

const quake = { role: '@grid.params.source', value: 0 } as const,
  wind = { role: '@grid.params.source', value: 1 } as const;
export const towerSceneCatalogue = [
  {
    id: 'save-the-tower',
    name: 'Save the tower',
    group: 'Buildings',
    description:
      'Three equal towers on the same ground: one plain, one on soft bearings, one with a heavy weight hung at its top. Their steel frame sways to and fro in 2 seconds by itself, and shaking or wind in that rhythm swings them more and more. Everything that moves aside is drawn 5 times as far as it goes, the weight 2.5 times. In wind the bearings are held fast, as in real towers.',
    tryThis: 'Start the earthquake, or pull a tower and let go. Drag the microphone up to them.',
    play: {
      choices: [
        {
          label: 'Shaken by',
          role: '@grid.params.source',
          options: [
            { label: 'Earthquake', value: 0 },
            {
              label: 'Wind',
              value: 1,
              tryThis: 'Find the wind that swings them most. Only the weight helps.',
            },
          ],
        },
      ],
      events: [
        {
          when: quake,
          buttons: [
            { label: 'Shake', event: 'shake' },
            { label: 'Stop', event: 'stop' },
          ],
        },
        {
          when: wind,
          buttons: [
            { label: 'Blow', event: 'shake' },
            { label: 'Stop', event: 'stop' },
          ],
        },
      ],
      sliders: [
        {
          label: 'Strength',
          role: '@grid.params.strength',
          when: quake,
          scale: 'log',
          range: [0.05, 1],
          // Perceived shaking by the speed of the ground, as USGS ShakeMap names it (Worden et al. 2012).
          words: [
            [0, 'light'],
            [0.026, 'moderate'],
            [0.067, 'strong'],
            [0.139, 'very strong'],
            [0.288, 'severe'],
            [0.596, 'violent'],
          ],
          ends: ['weak', 'strong'],
        },
        {
          label: 'Period',
          role: '@grid.params.rhythm',
          when: quake,
          scale: 'log',
          range: [0.5, 8],
          unit: 's',
          swing: true,
          kinds: {
            label: 'Kind of earthquake',
            role: '@grid.params.pure',
            options: [
              { label: 'Mixed', value: 0 },
              { label: 'Pure', value: 1 },
            ],
          },
        },
        { label: 'Wind', role: '@grid.params.wind', when: wind, range: [40, 240], unit: 'km/h' },
        {
          label: 'Bearings swing in',
          role: '@grid.params.bearings',
          when: quake,
          range: [1, 8],
          unit: 's',
          swing: true,
        },
        {
          label: 'Weight swings in',
          role: '@grid.params.weight',
          range: [1, 2.7],
          unit: 's',
          swing: true,
        },
      ],
    } satisfies ScenePlay,
  },
] as const;
export type TowerSceneId = (typeof towerSceneCatalogue)[number]['id'];

export const towerSettings = (params: Readonly<Record<string, number>>): TowerSettings => ({
  damping: params.damping / 100,
  bearings: params.bearings,
  bearingDamping: params.bearingDamping / 100,
  gap: params.gap,
  locked: params.source === 1 && params.locked === 1,
  weight: params.weight,
  weightDamping: params.weightDamping / 100,
  share: params.share / 100,
});

/** The Look leaves the picture to the towers. */
export function towerSceneParts(id: TowerSceneId): Readonly<{
  grid: GridFieldObject;
  look: Look;
  others: readonly FieldObjectDefinition[];
}> {
  const frame = { x: 0.5, y: 0.5, size: 1, rotation: 0 },
    start = pictureHome(frame, towerHeard);
  return {
    others: [microphoneAt(start.x, start.y)],
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Towers',
      appearance: 'towers',
      frame,
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaultGridDefinition('towers'),
        size: 2 * towerSite.width,
        extent: { width: 1, height: towerSite.height / towerSite.width },
      },
    },
    look: { layers: [], frame: { objects: 'skins' } },
  };
}

/**
 * Metres high that the rubble of so many storeys lies on the ground, with as much of it as `crushedStorey` leaves: a stump of
 * a pyramid as wide on top as the tower, whose sides lie as steep as broken concrete does, about 35°.
 */
export function heapHeight(crushed: number) {
  const { width, height } = towerBuild,
    room = crushed * (height - crushedStorey) * width * width;
  let high = 0;
  for (let i = 0; i < 6; i++) {
    const out = high / heapSlope,
      holds = high * (width * width + 2 * width * out + (4 / 3) * out * out);
    high -= (holds - room) / (width + 2 * out) ** 2;
  }
  return high;
}
export const heapSlope = 0.7;
/** Where a floor is drawn: its middle in metres of the picture, and how far it leans to the right in radians. */
export type DrawnFloor = Readonly<{ x: number; y: number; lean: number; heap: number }>;
/**
 * A tower's foot and floors as the picture shows them. What gave way over a storey that stands lies on it as a layer; from
 * the ground up it lies in one heap, whose height the last floor's `heap` gives.
 */
export function drawnFloors({ kind, x, fallen }: Tower): readonly DrawnFloor[] {
  const { enlarged, at } = towerSite,
    { height, storeys } = towerBuild,
    crushed = Math.max(1, fallen.filter((down) => down >= 0).length / 3),
    floors: DrawnFloor[] = [{ x: at[towerKinds.indexOf(kind)] + enlarged * x[0], y: 0, lean: 0, heap: 0 }];
  let grounded = 1,
    inHeap = 0;
  for (let i = 1; i <= storeys; i++) {
    const below = floors[i - 1],
      down = Math.max(0, fallen[i]),
      share = (grounded = Math.min(grounded, down / crushedStorey)),
      heap = heapHeight((inHeap += share)),
      up = height - down - share * (height - crushedStorey),
      drift = enlarged * (x[i] - x[i - 1]),
      // Its rubble holds the block above within a few metres.
      aside = fallen[i] < 0 ? drift : (3 / crushed) * Math.tanh(drift / 3);
    floors.push({
      x: below.x + aside + Math.sin(below.lean) * up,
      y: below.y + heap - below.heap + Math.cos(below.lean) * up,
      // The roof ends up askew on the heap.
      lean:
        below.lean +
        (Math.tanh(4 * drift) * 0.045 * down) / crushedStorey / crushed +
        (i === storeys ? (kind === 'bearings' ? -0.14 : 0.14) * share : 0),
      heap,
    });
  }
  return floors;
}
/** The weight's middle in the picture, and how long its cables are drawn. */
export const drawnCable = (seconds: number) => (towerSite.swing * 9.81 * seconds ** 2) / (4 * Math.PI ** 2);
export function drawnWeight(tower: Tower, seconds: number) {
  const { x, y, lean } = drawnFloors(tower)[towerBuild.storeys],
    long = drawnCable(seconds),
    off = towerSite.swing * (tower.x[towerBuild.storeys + 1] - tower.x[towerBuild.storeys]);
  return { x: x + off, y: y - cableTop - Math.sqrt(Math.max(0.1, long * long - off * off)), top: x, lean };
}
/** Metres under the roof where the cables hang. */
export const cableTop = 0.7;
