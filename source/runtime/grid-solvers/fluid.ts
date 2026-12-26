import fluidWgsl from '../../fields/grid-fluid.wgsl?raw';
import type { GridDefinition } from '../../model/grid-field';
import type { GridSolverRecord } from '../grid-webgpu';

/** A stir or vent relaxes the air toward its own values with this time constant in scene seconds. */
export const fluidStirTime = 0.05;

/**
 * The speed the current Buoyancy implies in world units per scene second: about 1.2·sqrt(|β|·H) for a box of height H
 * (measured: β 16 reaches 5.7 cells per step). The slice reads it as it reads Inflow, so a Buoyancy edit
 * moves the slice (fx-fo1kk).
 */
export const fluidBuoyantSpeed = (definition: GridDefinition) =>
  1.2 * Math.sqrt(Math.abs(definition.params.buoyancy) * definition.extent.height);

/**
 * The fastest authored speed: the inflow (open edges only), the Stir speed cap, the vents' or the current Buoyancy's. A
 * drag never changes it.
 */
export function fluidSpeedBound(definition: GridDefinition): number {
  return Math.max(
    definition.edges === 'open' ? definition.params.inflow : 0,
    definition.params.stirSpeed,
    definition.inputs.vents?.mapping.speed ?? 0,
    fluidBuoyantSpeed(definition),
  );
}

/** The fluid slice in scene seconds: the time step in cells of the fastest authored speed (fx-03jul). */
export function fluidSlice(definition: GridDefinition): number {
  return definition.timeStep / (definition.size * fluidSpeedBound(definition));
}

/** Sweeps over the 8 × 8 blocks of the coarse pressure correction: cheap, and more change nothing visible. */
const blockSweeps = 12;

/**
 * The entry points of one slice in order: advection with the stir, vents, leaks, source and buoyancy, the divergence,
 * the pressure (a coarse correction over blocks, then sweeps over the nodes, each the red then the black half of a
 * checkerboard, in place), the projection and the rim.
 */
export function fluidSequence(definition: GridDefinition): readonly string[] {
  return [
    'fluid_advect',
    'fluid_divergence',
    'fluid_gather',
    ...Array.from({ length: blockSweeps }, () => ['fluid_block_red', 'fluid_block_black']).flat(),
    'fluid_spread',
    ...Array.from({ length: definition.params.pressureSweeps }, () => ['fluid_red', 'fluid_black']).flat(),
    'fluid_project',
    'fluid_boundary',
  ];
}

export const fluidSolver: GridSolverRecord = {
  wgsl: fluidWgsl,
  // Velocity, dye and a scratch component per node.
  components: 4,
  sweeps: true,
  slice: fluidSlice,
  pack: (definition) => {
    const slice = fluidSlice(definition),
      vent = definition.inputs.vents?.mapping,
      direction = ((vent?.direction ?? 0) * Math.PI) / 180;
    return new Float32Array([
      slice * definition.size,
      definition.params.inflow,
      definition.params.buoyancy * slice,
      Math.exp(-definition.params.dyeFade * slice),
      -Math.expm1(-slice / fluidStirTime),
      definition.edges === 'open' ? 1 : definition.edges === 'open-air' ? 2 : 0,
      slice,
      definition.inputs.leaks?.mapping.outside ?? 0,
      (vent?.speed ?? 0) * Math.cos(direction),
      (vent?.speed ?? 0) * Math.sin(direction),
      vent?.supply ?? 0,
      Math.exp(-definition.params.eddyBreakup * slice),
      definition.params.surroundings,
    ]);
  },
  // Obstacles: input minus level, solid where positive. Dye source: the dye held inside the shape, at most 1. Vents: 1
  // inside. Leaks: their rate inside. Heat: its warming per second inside.
  medium: [
    'v - m.x',
    'min(m.x * max(v, 0.0), 1.0)',
    'select(0.0, 1.0, v > 0.0)',
    'select(0.0, m.x, v > 0.0)',
    'select(0.0, m.x, v > 0.0)',
  ],
  entries: {
    step: 'fluid_advect',
    poke: 'fluid_poke',
    output: 'fluid_output',
    init: 'fluid_init',
    extra: [
      'fluid_divergence',
      'fluid_gather',
      'fluid_block_red',
      'fluid_block_black',
      'fluid_spread',
      'fluid_red',
      'fluid_black',
      'fluid_project',
      'fluid_boundary',
    ],
  },
  sequence: fluidSequence,
  // The block sweeps run over 8 × 8 blocks of nodes, a group per 8 × 8 of those.
  groups: (entry, [nx, ny]) =>
    entry.startsWith('fluid_block_') ? [Math.ceil(nx / 64), Math.ceil(ny / 64)] : undefined,
  // Two items: a dye drop, then the stir velocity at your drag speed up to the cap, in world units per second.
  poke: (definition, cell, amplitude, velocity) => {
    const speed = Math.hypot(velocity?.x ?? 0, velocity?.y ?? 0),
      scale = speed > definition.params.stirSpeed ? definition.params.stirSpeed / speed : 1;
    return [
      cell.x,
      cell.y,
      amplitude,
      definition.params.dropWidth * definition.size,
      (velocity?.x ?? 0) * scale,
      (velocity?.y ?? 0) * scale,
      velocity ? 1 : 0,
      0,
    ];
  },
};
