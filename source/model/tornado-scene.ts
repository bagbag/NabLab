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
      'Air that turns slowly is drawn together under a rising column and spins ever faster, like a skater who pulls in the arms. Its wind breaks what stands on an invented plain, each thing at its own strength. The updraft is set. Time runs ten times faster. This is no forecast.',
    tryThis:
      'Let warm air rise, then drag the storm over the wood, the hamlet and the farm. Can a storm of 80 m/s get away with EF1?',
    play: {
      events: [{ buttons: [{ label: 'Let warm air rise', event: 'rise' }] }],
      sliders: [
        { label: 'Updraft', role: '@grid.params.rise', range: [30, 100], unit: ' m/s' },
        { label: 'Circulation', role: '@grid.params.circulation', range: [20000, 150000], unit: ' m²/s' },
      ],
      choices: [
        {
          label: 'Watch from',
          role: '@grid.params.watch',
          options: [
            { label: 'Road', value: 0 },
            {
              label: 'Farm',
              value: 1,
              tryThis: 'Lead the storm past the barn. What goes first, and at which wind?',
            },
          ],
        },
        {
          label: 'Show',
          role: '@grid.params.show',
          options: [
            { label: 'Storm', value: 0 },
            {
              label: 'Wind',
              value: 1,
              tryThis: 'A cut through the axis. Which way does the air go in the core?',
            },
            { label: 'Pressure', value: 2 },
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
