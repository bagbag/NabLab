import type { Look } from '../looks';
import type { GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';
import { snowView } from './snowslide';

export const avalancheSceneCatalogue = [
  {
    id: 'avalanche',
    name: 'Avalanche',
    group: 'Grains',
    description:
      'A slab of snow rests on a weak layer, thicker here than a real one. Cut it, and a crack runs through the layer in slow motion. The slab slides, breaks into blocks and raises a cloud of powder. What trees, hut and wall bear is an assumption.',
    tryThis: 'Saw along the blue layer. Then save hut and trees with one wall.',
    play: {
      choices: [
        {
          label: 'Hand',
          role: '@grid.params.tool',
          options: [
            { label: 'Saw', value: 0 },
            {
              label: 'Boulder',
              value: 1,
              tryThis: 'Hold a boulder on the slab. Where does it break the layer?',
            },
            { label: 'Snowfall', value: 2, tryThis: 'Hold to let it snow. How much can the layer carry?' },
          ],
        },
        {
          label: 'In the way',
          role: '@grid.params.barrier',
          options: [
            { label: 'Nothing', value: 0 },
            { label: 'Wall', value: 1, tryThis: 'Drag the wall to its place, then saw. Does it hold?' },
            { label: 'Dam', value: 2, tryThis: 'Drag the dam to its place, then saw.' },
          ],
        },
      ],
      sliders: [
        { label: 'Slope', role: '@grid.params.angle', range: [30, 45], unit: '°' },
        { label: 'Weak layer', role: '@grid.params.strength', range: [24, 50], ends: ['fragile', 'firm'] },
      ],
      again: 'Lay the snow again',
    } satisfies ScenePlay,
  },
] as const;
export type AvalancheSceneId = (typeof avalancheSceneCatalogue)[number]['id'];

/** The Look leaves the picture to the mountain. */
export function avalancheSceneParts(id: AvalancheSceneId): Readonly<{ grid: GridFieldObject; look: Look }> {
  return {
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Mountainside',
      appearance: 'avalanche',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaultGridDefinition('avalanche'),
        size: 4 * snowView.width,
        extent: { width: 1, height: snowView.height / snowView.width },
      },
    },
    look: { layers: [], frame: { objects: 'skins' } },
  };
}
