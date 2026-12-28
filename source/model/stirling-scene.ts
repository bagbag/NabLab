import type { Look } from '../looks';
import type { GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';
import type { Under } from './stirling';

/** What the left end of the cylinder is in, by the value of the grid's setting. */
export const stirlingUnder = ['nothing', 'flame', 'ice'] as const satisfies readonly Under[];
/** How many times slower than real the engine is shown. */
export const stirlingSlowdown = 4;
/**
 * The picture: millimetres from the inside of the hot end that lie in its middle, right and down, and how many a world unit
 * is. The nodes, which publish how warm it is, lie so many millimetres apart.
 */
export const stirlingView = { x: 190, y: 14, unit: 400, cell: 5 } as const;

export const stirlingSceneCatalogue = [
  {
    id: 'stirling-engine',
    name: 'Stirling engine',
    group: 'Machines',
    description:
      'The air never leaves this engine. A loose plug shifts it between a warm and a cold end, and its pressure swings push the piston. Any difference in warmth will do, and turned by hand it makes one. Shown 4 times slower than it runs; its metal warms 60 times faster than real metal.',
    tryThis: 'Turn the wheel clockwise and the left end gets cold: can you make frost? Or light the flame.',
    play: {
      choices: [
        {
          label: 'Left end in',
          role: '@grid.params.under',
          options: [
            { label: 'Air', value: 0, sets: { '@grid.params.brake': 0, '@grid.params.stroke': 28 } },
            {
              label: 'Flame',
              value: 1,
              sets: { '@grid.params.brake': 0.045, '@grid.params.stroke': 28 },
              tryThis:
                'Let it get hot, then spin the wheel along the arrow. Which brake and stroke give most power?',
            },
            {
              label: 'Salted ice',
              value: 2,
              sets: { '@grid.params.brake': 0, '@grid.params.stroke': 20 },
              tryThis:
                'Spin the wheel along the arrow: on ice it runs the other way round. How long a stroke does it bear?',
            },
          ],
        },
      ],
      sliders: [
        {
          label: 'Brake',
          role: '@grid.params.brake',
          range: [0, 0.15],
          times: 100 / 0.15,
          unit: ' %',
        },
        { label: 'Piston stroke', role: '@grid.params.stroke', range: [10, 40], unit: ' mm' },
      ],
      switches: [{ label: 'Regenerator', role: '@grid.params.mesh' }],
    } satisfies ScenePlay,
  },
] as const;
export type StirlingSceneId = (typeof stirlingSceneCatalogue)[number]['id'];

/** The engine, and the Look that leaves the picture to it. */
export function stirlingSceneParts(id: StirlingSceneId): Readonly<{ grid: GridFieldObject; look: Look }> {
  return {
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Stirling engine',
      appearance: 'stirling-engine',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaultGridDefinition('stirling'),
        size: stirlingView.unit / stirlingView.cell,
        extent: { width: 1.6, height: 0.9 },
      },
    },
    look: { layers: [], frame: { objects: 'skins' } },
  };
}
