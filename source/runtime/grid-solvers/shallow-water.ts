import shallowWaterWgsl from '../../fields/grid-shallow-water.wgsl?raw';
import { gridSolverRows, waterGravity, type GridDefinition } from '../../model/grid-field';
import type { GridSolverRecord } from '../grid-webgpu';

/** c·dt/h at the stability limit of the staggered forward-backward scheme in 2D: 1/√2. */
export const shallowWaterStabilityLimit = Math.SQRT1_2;

const groundMapping = gridSolverRows['shallow-water'].roles[0].mapping;

/** The ground clamp's depth: the bound mapping's, else the row's initial (an unbound bed is flat at its negative). */
export function groundDeepest(definition: GridDefinition): number {
  return (
    definition.inputs.ground?.mapping.deepest ?? groundMapping.find(({ key }) => key === 'deepest')!.initial
  );
}

/** The deepest water the authored values allow: the sea over the deepest bed, plus the margin for drops and run-up. */
export function deepestWater(definition: GridDefinition): number {
  return Math.max(0, definition.params.seaLevel + groundDeepest(definition)) + definition.params.depthMargin;
}

/** The time step as a fraction of the limit at the speed sqrt(g·h) of the deepest water (fx-yino, fx-fjnux). */
export function shallowWaterSlice(definition: GridDefinition): number {
  return (
    (definition.timeStep * shallowWaterStabilityLimit) /
    (definition.size * Math.sqrt(waterGravity * deepestWater(definition)))
  );
}

export const shallowWaterSolver: GridSolverRecord = {
  wgsl: shallowWaterWgsl,
  // Depth, the two face fluxes and the bed height the step saw, which the output pass cannot read from the medium.
  components: 4,
  slice: shallowWaterSlice,
  // g·dt/h and dt/h (the flux and depth updates per cell), then the ground clamp's depth and the sea level.
  pack: (definition) => {
    const k = shallowWaterSlice(definition) * definition.size;
    return new Float32Array([k * waterGravity, k, groundDeepest(definition), definition.params.seaLevel]);
  },
  // Bed height + deepest, so an unbound or valueless plane (0) is the flat bed at -deepest. m is (level, scale, deepest).
  medium: ['max(m.y * (v - m.x), -m.z) + m.z'],
  entries: { step: 'water_step', poke: 'water_poke', output: 'water_output', init: 'water_init' },
  poke: (definition, cell, amplitude) => [
    cell.x,
    cell.y,
    amplitude,
    definition.params.dropWidth * definition.size,
  ],
};
