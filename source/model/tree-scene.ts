import type { Look } from '../looks';
import type { FieldObjectDefinition, GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { microphoneAt } from './microphone';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';
import { treeListener } from './tree-sound';

/** Metres: what the picture shows, how high the ground lies over its lower edge, and how far the trunk stands from its left one. */
export const treeSite = { width: 72, height: 45, ground: 10, trunk: 32 } as const;
/** The same for its microphone, in metres from the foot of the trunk. */
export const treeHeard = {
  width: treeSite.width,
  height: treeSite.height,
  left: -treeSite.trunk,
  bottom: -treeSite.ground,
} as const;

export const treeSceneCatalogue = [
  {
    id: 'tree-storm',
    name: 'Tree in a storm',
    group: 'Buildings',
    description:
      'A beech 21 m high in the wind. The crown slows the air, and the air bends the wood, down to the roots. Whatever is nearest to its end goes first: a branch, the trunk or the hold of the roots. The tree sways about once in 3 seconds. How well the ground holds is an assumption.',
    tryThis: 'Start the storm, or pull a branch until it breaks. Drag the microphone into the crown.',
    play: {
      events: [
        {
          buttons: [
            { label: 'Start storm', event: 'storm' },
            { label: 'Calm', event: 'calm' },
          ],
        },
      ],
      choices: [
        {
          label: 'Ground',
          role: '@grid.params.ground',
          options: [
            { label: 'Firm', value: 0 },
            {
              label: 'Deep roots',
              value: 1,
              tryThis: 'These roots hold. Start the storm: what breaks instead?',
            },
            { label: 'Wet', value: 2, tryThis: 'Soaked ground holds less. How little wind is enough?' },
            {
              label: 'Shallow',
              value: 3,
              tryThis: 'Rock lies close below, so the roots spread flat. Start the storm.',
            },
          ],
        },
      ],
      sliders: [
        { label: 'Wind', role: '@grid.params.wind', range: [20, 160], unit: 'km/h' },
        { label: 'Gusts', role: '@grid.params.gusts', range: [0, 35], ends: ['steady', 'wild'] },
      ],
      again: 'New tree',
    } satisfies ScenePlay,
  },
] as const;
export type TreeSceneId = (typeof treeSceneCatalogue)[number]['id'];

/** The Look leaves the picture to the tree. */
export function treeSceneParts(id: TreeSceneId): Readonly<{
  grid: GridFieldObject;
  look: Look;
  others: readonly FieldObjectDefinition[];
}> {
  const { width, height, trunk, ground } = treeSite;
  return {
    others: [
      microphoneAt((trunk + treeListener.x) / width, 0.5 + (height / 2 - ground - treeListener.y) / width),
    ],
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Tree',
      appearance: 'tree',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaultGridDefinition('tree'),
        size: 4 * treeSite.width,
        extent: { width: 1, height: treeSite.height / treeSite.width },
      },
    },
    look: { layers: [], frame: { objects: 'skins' } },
  };
}
