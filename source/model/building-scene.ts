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
      'Four houses of 4,008 pieces of concrete, brick and glass that crack and fall only by the forces between them. Where concrete breaks, the steel in it goes on holding, so floors sag and hang before they fall. A charge presses for just milliseconds.',
    tryThis: 'Bring down only the tower. Then as many as you can with one charge.',
    play: {
      switches: [{ label: 'Dust', role: '@grid.params.dust' }],
      choices: [
        {
          label: 'Houses',
          role: '@grid.params.place',
          options: [
            { label: 'Block', value: 0 },
            {
              label: 'One house',
              value: 1,
              tryThis: 'Click the ground floor. Then try a small charge.',
            },
          ],
        },
        {
          label: 'Wreck it with',
          role: '@grid.params.tool',
          options: [
            { label: 'Charge', value: 0 },
            {
              label: 'Ball',
              value: 1,
              tryThis: 'Click where the steel ball should hit. One is not always enough.',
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
