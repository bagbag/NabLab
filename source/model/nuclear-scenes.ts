import type { Look } from '../looks';
import type { GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { reactorGrid } from './reactor';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';

export const nuclearSceneCatalogue = [
  {
    id: 'chain-reaction',
    name: 'Chain reaction',
    group: 'Nuclei',
    description:
      'A neutron splits a heavy nucleus, which throws out two or three new ones. Whether that dies out or runs away hangs on one number: new neutrons per neutron lost. A real chain takes less than a millionth of a second.',
    tryThis: 'Start a neutron. Then shrink the sheet until the chain dies out.',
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
  {
    id: 'reactor-rods',
    name: 'Steer a reactor',
    group: 'Nuclei',
    description:
      'Fuel plates in water, cut open. Water slows the neutrons, control rods swallow them, steam calms the reaction. The city is lit from 10 % power. Not a real reactor: neutrons fly far slower, and 20 in 100 come late (in truth 0.65), so that one can steer.',
    tryThis:
      'Pull the rods up, one by one or all with the slider, until the whole city has light. At 120 % they drop and it goes dark.',
    play: {
      sliders: [],
      choices: [
        {
          label: 'Late neutrons',
          role: '@grid.params.late',
          options: [
            { label: 'On', value: 1 },
            {
              label: 'Off',
              value: 0,
              tryThis: 'Now all come at once. Draw the rods again: how fast does it climb?',
            },
          ],
        },
      ],
      events: [{ buttons: [{ label: 'Drop the rods', event: 'drop' }] }],
      again: 'Start again',
    } satisfies ScenePlay,
  },
] as const;
export type NuclearSceneId = (typeof nuclearSceneCatalogue)[number]['id'];

type Parts = Readonly<{ grid: GridFieldObject; look: Look }>;
export const nuclearSceneParts = (id: NuclearSceneId): Parts =>
  id === 'reactor-rods' ? reactorCore(id) : nucleiSheet(id);

const reactorNodes = 64;
/** The hall with the reactor's pool, and the city beside it. */
export const reactorCamera = { x: 0.68, y: 0.406, zoom: 0.84 };

function reactorCore(id: NuclearSceneId): Parts {
  return {
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Reactor core',
      appearance: 'reactor-core',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaultGridDefinition('reactor'),
        // The coarsest a grid may be; the camera makes up for how small that is.
        size: reactorNodes,
        extent: { width: reactorGrid.nx / reactorNodes, height: reactorGrid.ny / reactorNodes },
      },
    },
    look: {
      layers: [],
      frame: { objects: 'skins' },
      effects: { bloom: { field: 0.35, threshold: 0.75, spread: 26 } },
    },
  };
}

function nucleiSheet(id: NuclearSceneId): Parts {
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
