import type { Look } from '../looks';
import type { GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';
import { shipView } from './ship';

export const shipSceneCatalogue = [
  {
    id: 'load-the-ship',
    name: 'Load the ship',
    group: 'Water',
    description:
      'A small coaster, cut open lengthwise, lies at a cargo quay. Lay crates in her hold and read weight, buoyancy, draught and trim. Laid level, 100 t last through the storm; at the bow she lies too deep there and takes the sea over it.',
    tryThis: 'Drag crates aboard. Load 100 t and keep her mean trim under 2° through 45 s of storm.',
    play: {
      choices: [
        {
          label: 'Sea',
          role: '@grid.params.storm',
          options: [
            { label: 'Calm', value: 0 },
            { label: 'Storm', value: 1 },
          ],
        },
      ],
      switches: [
        { label: 'Hole in the hull', role: '@grid.params.hole' },
        { label: 'Close the bulkheads', role: '@grid.params.bulkheads' },
      ],
      sliders: [],
      again: 'Unload',
    } satisfies ScenePlay,
  },
] as const;
export type ShipSceneId = (typeof shipSceneCatalogue)[number]['id'];

export function shipSceneParts(id: ShipSceneId): Readonly<{ grid: GridFieldObject; look: Look }> {
  const { width, height, cell } = shipView;
  return {
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Ship and harbour',
      appearance: 'ship',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaultGridDefinition('ship'),
        size: Math.round(width / cell),
        extent: { width: 1, height: height / width },
      },
    },
    look: { layers: [], frame: { objects: 'skins' } },
  };
}
