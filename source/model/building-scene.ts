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
      'An invented block of flats in the round: 2,282 pieces of concrete, brick and glass that lean, bend, crack and fall only by the forces between them. A charge bursts a metre behind the place you click, and only presses for a few milliseconds. What it reaches depends on the walls in its way, and what falls then on which columns are left. Neighbours, trees and parked cars are in the way of the rubble.',
    tryThis: 'Click the ground floor. Then press Replay and try a small charge, or one high up.',
    play: {
      switches: [{ label: 'Dust', role: '@grid.params.dust' }],
      choices: [
        {
          label: 'Wreck it with',
          role: '@grid.params.tool',
          options: [
            { label: 'Charge', value: 0 },
            {
              label: 'Ball',
              value: 1,
              tryThis: 'Click where the steel ball should hit. Aim for a column on the ground floor.',
            },
          ],
        },
      ],
      sliders: [
        {
          label: 'Size',
          role: '@grid.params.strength',
          range: [0.35, 1.4],
          scale: 'log',
          ends: ['small', 'big'],
          wordsOnly: true,
        },
        { label: 'Time', role: '@grid.params.pace', range: [0.05, 1], scale: 'log', ends: ['slow', 'real'] },
      ],
      events: [
        {
          when: { role: '@grid.params.tool', value: 0 },
          buttons: [{ label: 'Set it off', event: 'charge' }],
        },
        { when: { role: '@grid.params.tool', value: 1 }, buttons: [{ label: 'Throw it', event: 'charge' }] },
      ],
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
