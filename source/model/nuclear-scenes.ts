import type { Look } from '../looks';
import type { GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';

export const nuclearSceneCatalogue = [
  {
    id: 'chain-reaction',
    name: 'Chain reaction',
    group: 'Nuclei',
    description:
      'A neutron splits a heavy nucleus, and two or three new ones fly on, the first few in slow motion. Whether that dies out or runs away hangs on one number: how many new neutrons there are for each one lost. Real nuclei are far smaller for their distance, and all of this takes less than a millionth of a second.',
    tryThis:
      'Start a neutron, or click where one should start. Then make the sheet smaller or sparser until the reaction dies out.',
    play: {
      events: [{ buttons: [{ label: 'Neutron', event: 'neutron' }] }],
      sliders: [
        {
          label: 'Nuclei',
          role: '@grid.params.density',
          range: [100, 1050],
          ends: ['sparse', 'dense'],
          wordsOnly: true,
        },
        {
          label: 'Sheet',
          role: '@grid.params.sheet',
          range: [0.2, 0.9],
          ends: ['small', 'large'],
          wordsOnly: true,
        },
        {
          label: 'Absorbers',
          role: '@grid.params.absorbers',
          range: [0, 0.5],
          unit: '%',
          times: 100,
        },
      ],
      again: 'Fresh sheet',
    } satisfies ScenePlay,
  },
] as const;
export type NuclearSceneId = (typeof nuclearSceneCatalogue)[number]['id'];

export function nucleiSheet(id: NuclearSceneId): Readonly<{ grid: GridFieldObject; look: Look }> {
  const definition = defaultGridDefinition('chain');
  return {
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Sheet of nuclei',
      appearance: 'nuclei-sheet',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...definition,
        size: 64,
        extent: { width: 1.9, height: 1.0625 },
      },
    },
    look: {
      layers: [],
      frame: { objects: 'skins' },
      effects: { bloom: { field: 0.4, threshold: 0.75, spread: 26 } },
    },
  };
}
