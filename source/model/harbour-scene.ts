import type { CompositionFrame } from '../composition';
import type { Look } from '../looks';
import type { GridFieldObject } from './field-document';
import { defaultGridDefinition, type GridDefinition } from './grid-field';
import type { BayPlace } from './harbour';
import { antennaUp, mostEmitters } from './radar';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';
import type { ViewPoint } from './view-transform';

export type HarbourSceneId = 'radar-harbour';

/** What of the bay stays clear of the panels as the scene opens, in shares of its grid's size; the rest reaches behind them. */
export const harbourMiddle = { width: 1.25, height: 0.9 } as const;

/** The antenna's middle in the world, and how long a wave is there. */
export function bayPlace(
  { x, y, size }: CompositionFrame,
  { extent, params }: GridDefinition,
): Readonly<{ origin: ViewPoint; wave: number }> {
  return {
    origin: { x, y: y + (extent.height / 2 - antennaUp * params.wavelength) * size },
    wave: params.wavelength * size,
  };
}
/** Where a place in the world is in the bay. */
export function placeInBay(frame: CompositionFrame, grid: GridDefinition, { x, y }: ViewPoint): BayPlace {
  const { origin, wave } = bayPlace(frame, grid);
  return { x: (x - origin.x) / wave, y: (origin.y - y) / wave };
}

/** The Look leaves the picture to the bay. */
export function harbourScene(id: HarbourSceneId): Readonly<{
  grid: GridFieldObject;
  others: readonly [];
  look: Look;
  camera: Readonly<{ x: number; y: number; zoom: number }>;
}> {
  const { params, ...grid } = defaultGridDefinition('radar');
  return {
    others: [],
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Bay',
      appearance: 'harbour',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...grid,
        params: { ...params, emitters: mostEmitters },
        size: 480,
        extent: { width: 104 / 60, height: 1 },
        edges: 'open',
      },
    },
    look: { layers: [], frame: { objects: 'skins' } },
    camera: { x: 0.5, y: 0.56, zoom: 0.87 },
  };
}

export const harbourSceneCatalogue = [
  {
    id: 'radar-harbour',
    name: 'Radar: harbour in fog',
    group: 'Wave experiments',
    description:
      'A row of 16 antennas sends a pulse of simulated waves, 2 m long. The fog glows where echoes came from, worked out from the antennas’ voltages alone. A slanted side stays dark, and a rock hides what is behind it. Ship radars use shorter waves, about 3 cm.',
    tryThis:
      'Click into the fog to send a pulse that way. Then bring the red survey boat between the pier heads with few pulses.',
    play: {
      sliders: [],
      events: [
        {
          buttons: [
            { label: 'Sweep', event: 'sweep' },
            { label: 'Lift the fog', event: 'fog' },
          ],
        },
      ],
      again: 'Start again',
    } satisfies ScenePlay,
  },
] as const;
