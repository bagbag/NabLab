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
      'A block of flats of 2,282 pieces of concrete, brick and glass that crack and fall only by the forces between them. A charge presses for just milliseconds; what comes down depends on which columns are left.',
    tryThis: 'Click the ground floor. Then Replay and try one high up.',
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
              tryThis: 'Click where the ball should hit. Aim at a ground-floor column.',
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
