import type { Look } from '../looks';
import type { GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';
import type { ObjectAppearance } from './scene-presentation';

const objectId = 'liquids';

export const liquidSceneCatalogue = [
  {
    id: 'liquids-oil-and-water',
    fixed: [objectId],
    name: 'Oil and water',
    group: 'Water',
    description:
      'A shaken jar: the oil breaks into drops, which meet, merge and rise back to the top. Both liquids flow alike here.',
    tryThis: 'Shake the jar, or drag through it to stir. Soap lets the oil break up more easily.',
    play: {
      events: [{ buttons: [{ label: 'Shake', event: 'shake' }] }],
      sliders: [
        {
          label: 'Oil',
          role: '@grid.params.amount',
          range: [0.1, 0.5],
          ends: ['little', 'half'],
          replay: true,
        },
        {
          label: 'Thickness',
          role: '@grid.params.thickness',
          range: [0.0002, 0.004],
          scale: 'log',
          ends: ['thin', 'syrupy'],
        },
      ],
      switches: [{ label: 'Soap', role: '@grid.params.soap' }],
    } satisfies ScenePlay,
  },
  {
    id: 'liquids-lava-lamp',
    fixed: [objectId],
    name: 'Lava lamp',
    group: 'Water',
    description:
      'Wax warms at the bottom, rises, cools under the lid and sinks again. It moves many times faster than in a real lamp.',
    tryThis: 'Turn up the heat, or drag through the wax to pull it apart.',
    play: {
      sliders: [
        { label: 'Heat', role: '@grid.params.heat', range: [1, 6], ends: ['warm', 'hot'] },
        {
          label: 'Wax',
          role: '@grid.params.amount',
          range: [0.12, 0.4],
          ends: ['little', 'much'],
          replay: true,
        },
      ],
    } satisfies ScenePlay,
  },
] as const;
export type LiquidSceneId = (typeof liquidSceneCatalogue)[number]['id'];

const scenes: Readonly<
  Record<
    LiquidSceneId,
    Readonly<{ name: string; appearance: ObjectAppearance; params: Readonly<Record<string, number>> }>
  >
> = {
  'liquids-oil-and-water': {
    name: 'Oil and water',
    appearance: 'liquid-jar',
    params: { shake: 1.4, tension: 0.003, buoyancy: 1.2, stirSpeed: 1.1 },
  },
  'liquids-lava-lamp': {
    name: 'Wax',
    appearance: 'lava-lamp',
    params: { amount: 0.26, tension: 0.004, thickness: 0.002, buoyancy: 0, heat: 3, stirSpeed: 0.8 },
  },
};

export function liquidScene(id: LiquidSceneId): Readonly<{ grid: GridFieldObject; look: Look }> {
  const { name, appearance, params } = scenes[id];
  const defaults = defaultGridDefinition('two-liquids');
  return {
    grid: {
      ...scalarObjectDefaults(objectId),
      name,
      appearance,
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaults,
        size: 256,
        extent: { width: 1.5625, height: 1 },
        params: { ...defaults.params, ...params },
      },
    },
    look: { layers: [{ kind: 'field', draw: 'water' }], frame: { objects: 'skins' } },
  };
}
