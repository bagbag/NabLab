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
      'Shapes of clear, rubbery plastic, 24 cm wide, between two filters that together let no light through. Loaded plastic turns the light, so it gets past the second filter: black is no load, and every further stripe means one step more. Stripes crowd where the load does: in the bend of the hook, beside the hole, at the tip of the crack. The bending is as large as in real plastic. It tears where it is stretched by 4 %, far earlier and far slower than real rubber; gears and disc do not tear. The hand stops at 10 % stretch or a turn of 10 degrees. The swing back and the fall are drawn, not worked out.',
    tryThis: 'Pull the hook down: stripes crowd in its bend. Pull harder and it tears.',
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
              tryThis: 'Pull the right gear round, one way and the other. The left one is stuck on its axle.',
            },
            {
              label: 'Wrench',
              value: 2,
              tryThis: 'Its end bends as far as this lab goes. Pull nearer the head and it tears.',
            },
            {
              label: 'Hole',
              value: 3,
              tryThis: 'Pull the upper grip. It tears beside the hole, where the load is highest.',
            },
            {
              label: 'Crack',
              value: 4,
              tryThis: 'Pull the upper grip gently: the crack runs on, and waits when you do.',
            },
            { label: 'Disc', value: 5, tryThis: 'Push the upper plate down on the disc.' },
          ],
        },
        {
          label: 'Light',
          role: '@grid.params.light',
          options: [
            { label: 'White', value: 0 },
            { label: 'Yellow', value: 1 },
          ],
        },
      ],
      sliders: [
        { label: 'Thickness', role: '@grid.params.thickness', range: [2, 12], unit: 'mm' },
        {
          label: 'Plastic',
          role: '@grid.params.stiffness',
          range: [1.5, 12],
          scale: 'log',
          ends: ['soft', 'stiff'],
        },
      ],
      switches: [{ label: 'Keep holding', role: '@grid.params.keep' }],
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
