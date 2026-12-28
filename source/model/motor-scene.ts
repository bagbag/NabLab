import type { Look } from '../looks';
import type { GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { fieldGrid } from './motor-field';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';

const lit = { role: '@grid.params.battery', value: 0 } as const,
  fed = { role: '@grid.params.battery', value: 1 } as const;

export const motorSceneCatalogue = [
  {
    id: 'motor-lamps',
    name: 'Motor and generator',
    group: 'Machines',
    description:
      'A hand-turned generator, 5 cm across, lights a street. Its magnet drives current through three coils, which pulls back: more houses, more drag. On a battery the same machine is a motor and turns a fan. White lines are the magnetic field. Shown 20 times slower than it runs.',
    tryThis: 'Drag the magnet round to light the street. Can you keep 12 houses lit for 10 seconds?',
    play: {
      choices: [
        {
          label: 'Coils on',
          role: '@grid.params.battery',
          options: [
            { label: 'Houses', value: 0 },
            {
              label: 'Battery',
              value: 1,
              tryThis: 'The motor turns the fan. Hold the magnet still: it pulls harder.',
            },
          ],
        },
      ],
      sliders: [
        { label: 'Street', role: '@grid.params.lamps', range: [0, 4], times: 3, unit: 'houses', when: lit },
        { label: 'Battery', role: '@grid.params.volts', range: [1, 6], unit: 'V', when: fed },
      ],
      switches: [{ label: 'Field lines', role: '@grid.params.lines' }],
    } satisfies ScenePlay,
  },
] as const;
export type MotorSceneId = (typeof motorSceneCatalogue)[number]['id'];

/** The machine, and the Look that leaves the picture to it. */
export function motorSceneParts(id: MotorSceneId): Readonly<{ grid: GridFieldObject; look: Look }> {
  return {
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Electric machine',
      appearance: 'electric-machine',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: { ...defaultGridDefinition('motor'), size: fieldGrid.nodes, extent: { width: 1, height: 1 } },
    },
    look: { layers: [], frame: { objects: 'skins' } },
  };
}
