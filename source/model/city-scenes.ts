import type { Look } from '../looks';
import { cityView } from './city-block';
import type { GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';

export const citySceneCatalogue = [
  {
    id: 'city-collapse',
    name: 'Falling city',
    group: 'Buildings',
    description:
      'Five invented buildings from the side, made of small pieces that bend, crack and fall by the forces between them. A charge pushes with a simple pressure pulse. Walls in the straight line weaken it, but it does not flow round corners.',
    tryThis: 'Click: a charge. Swipe: cut a column.',
    play: {
      choices: [
        {
          label: 'Start with',
          role: '@grid.params.charge',
          options: [
            { label: 'Whole foot', value: 2 },
            { label: 'By hand', value: 0 },
            { label: 'One column', value: 1 },
            { label: 'From the air', value: 3 },
          ],
        },
        {
          label: 'Tower frame',
          role: '@grid.params.frame',
          options: [
            { label: 'Concrete', value: 0 },
            { label: 'Steel', value: 1 },
          ],
        },
      ],
      sliders: [
        {
          label: 'Charge',
          role: '@grid.params.strength',
          range: [0.25, 4],
          scale: 'log',
          ends: ['small', 'big'],
        },
        { label: 'Time', role: '@grid.params.pace', range: [0.05, 1], scale: 'log', ends: ['slow', 'real'] },
      ],
      again: 'Replay',
    } satisfies ScenePlay,
  },
] as const;
export type CitySceneId = (typeof citySceneCatalogue)[number]['id'];

/** The street, and the Look that leaves the picture to it. */
export function citySceneParts(id: CitySceneId): Readonly<{ grid: GridFieldObject; look: Look }> {
  return {
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'City block',
      appearance: 'city-block',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaultGridDefinition('city'),
        size: 2 * cityView.width,
        extent: { width: 1, height: cityView.height / cityView.width },
      },
    },
    look: { layers: [], frame: { objects: 'skins' } },
  };
}
