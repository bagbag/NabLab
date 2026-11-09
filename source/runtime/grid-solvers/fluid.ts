import fluidWgsl from '../../fields/grid-fluid.wgsl?raw';
import { gridSolverRows, type GridDefinition } from '../../model/grid-field';
import type { GridSolverRecord } from '../grid-webgpu';

/** A stir relaxes the velocity toward your drag's with this time constant in scene seconds. */
export const fluidStirTime = 0.05;

const buoyancy = gridSolverRows.fluid.params.find(({ key }) => key === 'buoyancy')!;

/**
 * The speed the Buoyancy range's end implies in world units per scene second: about 1.2·sqrt(β·H) for a box of height
 * H (`.scratch/ui-v2/phase-1/round-r36/probe/buoyancy.mjs`). It is not authored, so the slice reads the bound and a
 * Buoyancy edit never moves it (fx-rt9v7, fx-yino).
 */
export const fluidBuoyantSpeed = (definition: GridDefinition) =>
  1.2 * Math.sqrt(Math.max(Math.abs(buoyancy.min), Math.abs(buoyancy.max)) * definition.extent.height);

/** The fastest authored speed: the inflow (open edges only), the Stir speed cap or the Buoyancy bound's. A drag never changes it. */
export function fluidSpeedBound(definition: GridDefinition): number {
  return Math.max(
    definition.edges === 'open' ? definition.params.inflow : 0,
    definition.params.stirSpeed,
    fluidBuoyantSpeed(definition),
  );
}

/** The fluid slice in scene seconds: the time step in cells of the fastest authored speed (fx-03jul). */
export function fluidSlice(definition: GridDefinition): number {
  return definition.timeStep / (definition.size * fluidSpeedBound(definition));
}

/**
 * The entry points of one slice in order: advection with the stir, source and buoyancy, the divergence, the Jacobi
 * iterations alternating between the two pressure buffers (the warm start's plane first), the projection from the
 * buffer the last one wrote, and the rim.
 */
export function fluidSequence(definition: GridDefinition): readonly string[] {
  const iterations = Math.round(definition.params.pressureIterations);
  return [
    'fluid_advect',
    'fluid_divergence',
    ...Array.from({ length: iterations }, (_, k) => (k % 2 === 0 ? 'fluid_jacobi_ab' : 'fluid_jacobi_ba')),
    iterations % 2 === 1 ? 'fluid_project_b' : 'fluid_project_a',
    'fluid_boundary',
  ];
}

export const fluidSolver: GridSolverRecord = {
  wgsl: fluidWgsl,
  // Velocity, dye and a scratch component per node.
  components: 4,
  slice: fluidSlice,
  pack: (definition) => {
    const slice = fluidSlice(definition);
    return new Float32Array([
      slice * definition.size,
      definition.params.inflow,
      definition.params.buoyancy * slice,
      Math.exp(-definition.params.dyeFade * slice),
      -Math.expm1(-slice / fluidStirTime),
      definition.edges === 'open' ? 1 : 0,
    ]);
  },
  // Obstacles: input minus level, solid where positive. Dye source: the dye held inside the shape, at most 1.
  medium: ['v - m.x', 'min(m.x * max(v, 0.0), 1.0)'],
  entries: {
    step: 'fluid_advect',
    poke: 'fluid_poke',
    output: 'fluid_output',
    extra: [
      'fluid_divergence',
      'fluid_jacobi_ab',
      'fluid_jacobi_ba',
      'fluid_project_a',
      'fluid_project_b',
      'fluid_boundary',
    ],
  },
  sequence: fluidSequence,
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
