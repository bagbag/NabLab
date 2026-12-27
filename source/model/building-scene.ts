import type { Look } from '../looks';
import { buildingView } from './building';
import type { GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';

export const buildingSceneCatalogue = [
  {
    id: 'building-fall',
    name: 'Falling building',
    group: 'Buildings',
    description:
      'An invented block of flats in the round: 2,282 pieces of concrete, brick and glass that lean, bend, crack and fall only by the forces between them. A charge bursts a metre behind the place you click, and only presses for a few milliseconds. What it reaches depends on the walls in its way, and what falls then on which columns are left.',
    tryThis: 'Click the ground floor. Then press Replay and try a small charge, or one high up.',
    play: {
      sliders: [
        {
          label: 'Charge',
          role: '@grid.params.strength',
          range: [0.35, 1.4],
          scale: 'log',
          ends: ['small', 'big'],
          wordsOnly: true,
        },
        { label: 'Time', role: '@grid.params.pace', range: [0.05, 1], scale: 'log', ends: ['slow', 'real'] },
      ],
      events: [{ buttons: [{ label: 'Set it off', event: 'charge' }] }],
      again: 'Replay',
    } satisfies ScenePlay,
  },
] as const;
export type BuildingSceneId = (typeof buildingSceneCatalogue)[number]['id'];

/** The house on its street, and the Look that leaves the picture to it. */
export function buildingSceneParts(id: BuildingSceneId): Readonly<{ grid: GridFieldObject; look: Look }> {
  const { width, height } = buildingView;
  return {
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Building',
      appearance: 'building',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaultGridDefinition('building'),
        // A node to each metre.
        size: width,
        extent: { width: 1, height: height / width },
      },
    },
    look: { layers: [], frame: { objects: 'skins' } },
  };
}
