import type { Look } from '../looks';
import type { GridFieldObject } from './field-document';
import { defaultGridDefinition, gridLattice, type GridDefinition } from './grid-field';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';

export const pistonSceneCatalogue = [
  {
    id: 'piston-boiling',
    name: 'Boil it with a piston',
    group: 'Machines',
    description:
      'A few hundred atoms that attract each other, as liquid and vapour in a glass cylinder. The lamp warms and the ice cools all of the glass at once.',
    tryThis: 'Slide the lamp or the ice under the glass, then boil it without the flame.',
    play: {
      sliders: [
        {
          label: 'Room',
          role: '@grid.params.temperature',
          range: [0.36, 0.45],
          ends: ['cold', 'warm'],
          wordsOnly: true,
        },
      ],
      switches: [{ label: 'Heat exchange', role: '@grid.params.exchange' }],
      again: 'Start again',
    } satisfies ScenePlay,
  },
] as const;
export type PistonSceneId = (typeof pistonSceneCatalogue)[number]['id'];

/** The shell of an atom at rest: the walls keep its centre this far in, in atom sizes. */
export const pistonShell = 0.5612;
/** The least room, in atom sizes along the cylinder: the atoms are then a squeezed liquid. */
export const leastLength = 20;

/** Lengths in atom sizes: how far the atoms' centres can go across and, at full stroke, along the cylinder. */
export function pistonRoom(definition: GridDefinition) {
  const { nx, ny } = gridLattice(definition, { x: 0, y: 0 }),
    sigma = definition.params.atomSize * definition.size;
  return {
    /** An atom size in cells. */
    sigma,
    height: (ny - 1) / sigma - 2 * pistonShell,
    longest: (nx - 1) / sigma - 2 * pistonShell,
  };
}
/** The length the hand asks for, in atom sizes. */
export const pistonAsked = (definition: GridDefinition) =>
  leastLength + definition.params.stroke * (pistonRoom(definition).longest - leastLength);
/** The stroke setting that asks for a length. */
export const pistonStroke = (definition: GridDefinition, length: number) =>
  Math.max(0, Math.min(1, (length - leastLength) / (pistonRoom(definition).longest - leastLength)));

/** The metal parts in atom sizes from the piston's face on: the piston, its rod and the handle at the rod's end. */
export const pistonParts = { piston: 10, rod: 101, handle: 10 } as const;

/** The glass's temperature over the lamp and over the ice (set). */
const underGlass = { lamp: 0.52, ice: 0.35 } as const;
/** Whether something that stands at `at` along the cylinder stands under its glass. */
export const isUnder = (definition: GridDefinition, at: number) =>
  at > 0 && at < pistonRoom(definition).longest;
/** The temperature of the glass: the room's, the lamp's or the ice's, and their middle with both under it. */
export function glassTemperature(definition: GridDefinition) {
  const { temperature, lamp, ice } = definition.params,
    under = [
      ...(isUnder(definition, lamp) ? [underGlass.lamp] : []),
      ...(isUnder(definition, ice) ? [underGlass.ice] : []),
    ];
  return under.length ? under.reduce((sum, one) => sum + one, 0) / under.length : temperature;
}

/**
 * The pressure at which liquid and vapour last side by side, for the chart's level line: a fit through what the model
 * shows at rest at 0.36, 0.38 and 0.40 (docs/field-experiments.md#piston). Not far above 0.41 there is no such pressure.
 */
export const boilingPressure = (temperature: number) =>
  temperature < 0.415 ? 0.0098 * Math.exp(22.4 * (temperature - 0.38)) : undefined;

/** The cylinder, and the Look that leaves the picture to it. */
export function pistonSceneParts(id: PistonSceneId): Readonly<{ grid: GridFieldObject; look: Look }> {
  const definition = defaultGridDefinition('piston');
  return {
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Cylinder',
      appearance: 'piston',
      frame: { x: 0.255, y: 0.484, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: { ...definition, size: 100, extent: { width: 0.68, height: 0.64 } },
    },
    look: { layers: [], frame: { objects: 'skins' } },
  };
}
