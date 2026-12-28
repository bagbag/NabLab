import type { Look } from '../looks';
import type { GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';
import { clearEdges, type ViewRaster } from './view-transform';

/** The plane of the scene in the units of model/solar-wind.ts, and how its time runs. All of it is set. */
export const windSpace = {
  left: -4,
  right: 9,
  side: 4.5,
  /** Cells a unit. */
  cells: 64,
  /** Time units a scene second: 5 minutes of the real wind. */
  pace: 2,
  /** Up to here on both sides of the Earth the calculation's open edges do not show. */
  clear: 3.55,
  /** Where the magnet's axis points at the start: from north away from the sun. */
  tilt: 0.2,
  /** A gust of the sun: against a usual wind, and the time units it lasts. */
  storm: { density: 3, speed: 1.6, mach: 9, field: -0.3, lasts: 16 },
} as const;

export type SolarWindReading = Readonly<{
  /** The wind has been let go. */
  blows: boolean;
  storm: boolean;
  /** How bright the northern lights are, now and at most since the start, 0 to 1. */
  lights: number;
  best: number;
}>;

/** The window to the ground in CSS pixels, at the lower right of what cards and panels leave free. */
export function groundWindow(raster: ViewRaster) {
  const { left, right, top, bottom } = clearEdges(raster),
    margin = 14,
    width = Math.max(200, Math.min(0.23 * (right - left), 0.24 * (bottom - top) * 1.78)),
    height = width / 1.78;
  return { x: right - margin - width, y: bottom - margin - height, width, height };
}

export const solarWindSceneCatalogue = [
  {
    id: 'solar-wind',
    name: 'Solar wind',
    group: 'Magnets',
    description:
      "The Sun's wind of charged gas squeezes the Earth's magnet and draws it out into a tail. Where its field points south it joins the Earth's: blobs tear off, gas falls to the poles. Calculated in a flat plane, so sizes and times differ. The Earth is drawn 3 times too large.",
    tryThis: 'Let the wind blow, then turn its field south. Make the brightest northern lights.',
    play: {
      events: [
        {
          buttons: [
            { label: 'Let the wind blow', event: 'wind' },
            { label: 'Solar storm', event: 'storm' },
          ],
        },
      ],
      sliders: [
        {
          label: "Wind's field",
          role: '@grid.params.field',
          range: [-0.3, 0.05],
          ends: ['south', 'north'],
          wordsOnly: true,
        },
        {
          label: "Earth's magnet",
          role: '@grid.params.magnet',
          range: [0.4, 1.4],
          ends: ['weak', 'strong'],
          wordsOnly: true,
        },
      ],
      again: 'Calm again',
    } satisfies ScenePlay,
  },
] as const;
export type SolarWindSceneId = (typeof solarWindSceneCatalogue)[number]['id'];

/** The Earth in the wind, and the Look that leaves the picture to it. */
export function solarWindSceneParts(id: SolarWindSceneId): Readonly<{ grid: GridFieldObject; look: Look }> {
  const wide = windSpace.right - windSpace.left;
  return {
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Earth in the wind',
      appearance: 'earth-in-wind',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaultGridDefinition('magnet-gas'),
        size: wide * windSpace.cells,
        extent: { width: 1, height: (2 * windSpace.side) / wide },
      },
    },
    look: { layers: [], frame: { objects: 'skins' } },
  };
}
