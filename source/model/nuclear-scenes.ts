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
      'A large reactor core, computed assembly by assembly: neutrons, late ones too, heat, steam, xenon and damage, with turbine and city behind it. An invented plant after textbook physics.',
    tryThis:
      'Let the evening begin, then draw the rods a little at a time, ahead of the demand. Miss less than 5 MWh.',
    play: {
      sliders: [],
      choices: [
        {
          label: 'Task',
          role: '@grid.params.situation',
          options: [
            { label: 'Evening demand', value: 0 },
            {
              label: 'Pumps off',
              value: 1,
              tryThis: 'Full power, protection off. Stop the pumps and watch what the core does by itself.',
            },
            {
              label: 'Save the core',
              value: 2,
              tryThis:
                'Cut the current, then speed up the clock. Restore feed water before the bare fuel is damaged.',
            },
            {
              label: 'Catch the window',
              value: 3,
              tryThis:
                'Fuel nearly spent. Drop the rods, wait, then draw them all out and reach the old power within 15 minutes.',
            },
          ],
        },
      ],
      // With a label it is a plain button: the big one would read as the thing to do first.
      events: [{ label: 'Shutdown', buttons: [{ label: 'Drop the rods', event: 'drop' }] }],
      again: 'Start again',
    } satisfies ScenePlay,
  },
] as const;
export type NuclearSceneId = (typeof nuclearSceneCatalogue)[number]['id'];

type Parts = Readonly<{ grid: GridFieldObject; look: Look }>;
export const nuclearSceneParts = (id: NuclearSceneId): Parts =>
  id === 'reactor-rods' ? reactorCore(id) : nucleiSheet(id);

const reactorNodes = 64;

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
        // The coarsest a grid may be; the camera makes up for how small that is. It holds the Heat view's cut.
        size: reactorNodes,
        extent: { width: 95 / reactorNodes, height: 53 / reactorNodes },
      },
    },
    look: {
      layers: [],
      frame: { objects: 'skins' },
      effects: { bloom: { field: 0.22, threshold: 0.85, spread: 26 } },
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
