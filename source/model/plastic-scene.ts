import type { Look } from '../looks';
import type { GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { plasticView } from './plastic';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';

export const plasticSceneCatalogue = [
  {
    id: 'force-lab',
    name: 'Force lab',
    group: 'Buildings',
    description:
      'Clear, rubbery plastic between two filters that together let no light through. Load turns the light, so it gets past: every stripe is one step more. The bend is as large as in real plastic. It tears where it is stretched by 4 %, far earlier and slower than real rubber.',
    tryThis: 'Hang on one more weight. Which is the thinnest hook that holds 300 g?',
    play: {
      choices: [
        {
          label: 'Shape',
          role: '@grid.params.shape',
          options: [
            { label: 'Hook', value: 0 },
            {
              label: 'Gears',
              value: 1,
              tryThis: 'Pull the crank, one way and the other. The left gear is stuck.',
            },
            {
              label: 'Wrench',
              value: 2,
              tryThis: 'Pull its end down. Pull hard near the head and it tears.',
            },
            {
              label: 'Hole',
              value: 3,
              tryThis: 'Pull the upper grip. It tears beside the hole, where stripes crowd.',
            },
            {
              label: 'Crack',
              value: 4,
              tryThis: 'Pull the upper grip gently: the crack runs, and waits when you do.',
            },
            { label: 'Disc', value: 5, tryThis: 'Push the upper plate down on the disc.' },
          ],
        },
      ],
      sliders: [
        {
          label: 'Load',
          role: '@grid.params.weights',
          range: [0, 6],
          times: 50,
          unit: 'g',
          when: { role: '@grid.params.shape', value: 0 },
        },
        { label: 'Thickness', role: '@grid.params.thickness', range: [2, 12], unit: 'mm' },
        {
          label: 'Plastic',
          role: '@grid.params.stiffness',
          range: [1.5, 12],
          scale: 'log',
          ends: ['soft', 'stiff'],
        },
      ],
      again: 'Start again',
    } satisfies ScenePlay,
  },
] as const;
export type PlasticSceneId = (typeof plasticSceneCatalogue)[number]['id'];

/** The shapes between their filters, and the Look that leaves the picture to them. */
export function plasticSceneParts(id: PlasticSceneId): Readonly<{ grid: GridFieldObject; look: Look }> {
  const { nx, ny } = plasticView;
  return {
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Clear plastic',
      appearance: 'stressed-plastic',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: { ...defaultGridDefinition('plastic'), size: nx / 4, extent: { width: 1, height: ny / nx } },
    },
    look: { layers: [], frame: { objects: 'skins', skinView: 'forces' } },
  };
}
