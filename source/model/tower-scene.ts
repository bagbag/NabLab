import type { Look } from '../looks';
import type { GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';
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

const quake = { role: '@grid.params.source', value: 0 } as const,
  wind = { role: '@grid.params.source', value: 1 } as const;
export const towerSceneCatalogue = [
  {
    id: 'save-the-tower',
    name: 'Save the tower',
    group: 'Buildings',
    description:
      'Three equal towers on the same ground: one plain, one on soft bearings, one with a heavy weight hung at its top. Their steel frame sways to and fro in 2 seconds by itself, and shaking or wind in that rhythm swings them more and more. Everything that moves aside is drawn 5 times as far as it goes, the weight 2.5 times. In wind the bearings are held fast, as in real towers.',
    tryThis: 'Start the earthquake, or pull a tower aside and let go.',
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
export function towerSceneParts(id: TowerSceneId): Readonly<{ grid: GridFieldObject; look: Look }> {
  return {
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Towers',
      appearance: 'towers',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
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

/** Where a floor is drawn: its middle in metres of the picture, and how far it leans to the right in radians. */
export type DrawnFloor = Readonly<{ x: number; y: number; lean: number }>;
/** A tower's foot and floors as the picture shows them, what gave way sunk down and leaning on what lies under it. */
export function drawnFloors({ kind, x, fallen }: Tower): readonly DrawnFloor[] {
  const { enlarged, at } = towerSite,
    { height, storeys } = towerBuild,
    crushed = Math.max(1, fallen.filter((down) => down >= 0).length / 3),
    floors: DrawnFloor[] = [{ x: at[towerKinds.indexOf(kind)] + enlarged * x[0], y: 0, lean: 0 }];
  for (let i = 1; i <= storeys; i++) {
    const below = floors[i - 1],
      down = Math.max(0, fallen[i]),
      up = height - down,
      drift = enlarged * (x[i] - x[i - 1]),
      // Its rubble holds the block above within a few metres.
      aside = fallen[i] < 0 ? drift : (3 / crushed) * Math.tanh(drift / 3);
    floors.push({
      x: below.x + aside + Math.sin(below.lean) * up,
      y: below.y + Math.cos(below.lean) * up,
      lean: below.lean + (Math.tanh(4 * drift) * 0.045 * down) / crushedStorey / crushed,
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
