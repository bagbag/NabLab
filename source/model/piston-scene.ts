import type { Look } from '../looks';
import type { GridFieldObject } from './field-document';
import { defaultGridDefinition, gridLattice, type GridDefinition } from './grid-field';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';

/**
 * What the model's units are for argon (ε/k = 119.8 K, σ = 0.3405 nm): a temperature in K, a length in nm, a pressure in bar
 * and an energy per atom in kJ/mol. The layer counts as one atom thick, which makes a push along a line a pressure. A flat
 * layer boils far colder than real argon, so these say how large things are and no more.
 */
export const argon = { kelvin: 119.8, nanometres: 0.3405, bar: 419, kilojoules: 0.996 } as const;

/** The atoms' weight in the scene, in ε/σ (set): enough that the liquid lies at the bottom. */
export const pistonWeight = 0.003;
/** Time step in τ: 0.03 already heats the atoms by itself. */
export const pistonStep = 0.02;

export const pistonSceneCatalogue = [
  {
    id: 'piston-boiling',
    name: 'Boiling under a piston',
    group: 'Machines',
    description:
      'A few hundred atoms that attract each other, as liquid and vapour in a glass cylinder. The heater warms and the cooler cools all of the glass at once. Numbers are those of argon, but in one flat layer: only their order of size is right.',
    tryThis:
      'Slide the heater or the cooler under the glass, and follow the curve. Then boil the argon without heat: pull the handle.',
    play: {
      sliders: [
        {
          label: 'Room',
          role: '@grid.params.temperature',
          range: [0.36, 0.45],
          times: argon.kelvin,
          unit: ' K',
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

/** The glass's temperature over the heater and over the cooler (set). */
export const underGlass = { heater: 0.52, cooler: 0.35 } as const;
/** Whether something that stands at `at` along the cylinder stands under its glass. */
export const isUnder = (definition: GridDefinition, at: number) =>
  at > 0 && at < pistonRoom(definition).longest;
/** The temperature of the glass: the room's, the heater's or the cooler's, and their middle with both under it. */
export function glassTemperature(definition: GridDefinition) {
  const { temperature, heater, cooler } = definition.params,
    under = [
      ...(isUnder(definition, heater) ? [underGlass.heater] : []),
      ...(isUnder(definition, cooler) ? [underGlass.cooler] : []),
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
