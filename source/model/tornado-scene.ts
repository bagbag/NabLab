import type { Look } from '../looks';
import type { GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';

export const tornadoSceneCatalogue = [
  {
    id: 'tornado',
    name: 'Tornado',
    group: 'Fluid grid',
    description:
      'Air that turns slowly is drawn together under a rising column and spins ever faster, like a skater who pulls in the arms. The land is invented and the updraft is set. Time runs ten times faster. This is no forecast.',
    tryThis: 'Let warm air rise and drag the storm over the barn. Can cold air stop it?',
    play: {
      events: [{ buttons: [{ label: 'Let warm air rise', event: 'rise' }] }],
      sliders: [
        { label: 'Updraft', role: '@grid.params.rise', range: [30, 100], unit: 'm/s' },
        {
          label: 'Turning around it',
          role: '@grid.params.turning',
          range: [0.06, 0.3],
          ends: ['slow', 'fast'],
          wordsOnly: true,
        },
      ],
      choices: [
        {
          label: 'A click lays down',
          role: '@grid.params.lays',
          options: [
            { label: 'Cold air', value: 0 },
            {
              label: 'A wood',
              value: 1,
              tryThis: 'Click under the funnel. Trees slow the wind at the ground, and it draws up.',
            },
          ],
        },
      ],
    } satisfies ScenePlay,
  },
] as const;
export type TornadoSceneId = (typeof tornadoSceneCatalogue)[number]['id'];

/** The Look leaves the picture to the storm. */
export function tornadoSceneParts(id: TornadoSceneId): Readonly<{ grid: GridFieldObject; look: Look }> {
  return {
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Tornado',
      appearance: 'tornado',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: { ...defaultGridDefinition('tornado'), size: 96, extent: { width: 1, height: 1 } },
    },
    look: { layers: [], frame: { objects: 'skins' } },
  };
}
