import type { Look } from '../looks';
import type { GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { sandView } from './sand';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';

export const sandSceneCatalogue = [
  {
    id: 'sand-chains',
    name: 'Lightning in the sand',
    group: 'Grains',
    description:
      'Loose grains share their load unevenly: it runs along thin chains that branch and jump with every push. The grains are drawn as clear plastic between crossed filters, which light up where they are pressed. They are discs as big as footballs, and what holds them from rolling stands for the corners of real sand.',
    tryThis: 'Hold the hand on the sand. Pull the plate or the wall.',
    play: {
      choices: [
        {
          label: 'Sand in',
          role: '@grid.params.place',
          options: [
            { label: 'Box', value: 0 },
            {
              label: 'Silo',
              value: 1,
              tryThis: 'Open the outlet. If an arch blocks it, tap the arch.',
            },
            { label: 'Heap', value: 2, tryThis: 'Push into the heap. Less friction makes it slide.' },
          ],
        },
        {
          label: 'Hand',
          role: '@grid.params.tool',
          options: [
            { label: 'Push', value: 0 },
            { label: 'Pour', value: 1 },
          ],
        },
      ],
      sliders: [
        {
          label: 'Outlet',
          role: '@grid.params.outlet',
          when: { role: '@grid.params.place', value: 1 },
          range: [0, 4],
          ends: ['shut', 'wide'],
        },
        { label: 'Friction', role: '@grid.params.friction', range: [0, 1], ends: ['slippery', 'rough'] },
        {
          label: 'Grains',
          role: '@grid.params.grain',
          range: [0.18, 0.5],
          scale: 'log',
          ends: ['fine', 'coarse'],
        },
      ],
      again: 'Refill',
    } satisfies ScenePlay,
  },
] as const;
export type SandSceneId = (typeof sandSceneCatalogue)[number]['id'];

/** The sand, and the Look that leaves the picture to it and opens on its forces. */
export function sandSceneParts(id: SandSceneId): Readonly<{ grid: GridFieldObject; look: Look }> {
  return {
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Sand',
      appearance: 'sand',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaultGridDefinition('sand'),
        size: 8 * sandView.width,
        extent: { width: 1, height: sandView.height / sandView.width },
      },
    },
    look: { layers: [], frame: { objects: 'skins', skinView: 'forces' } },
  };
}
