import shallowWaterWgsl from '../../fields/grid-shallow-water.wgsl?raw';
import { gridSolverRows, waterGravity, type GridDefinition } from '../../model/grid-field';
import type { GridSolverRecord } from '../grid-webgpu';

/** c·dt/h at the stability limit of the staggered forward-backward scheme in 2D: 1/√2. */
export const shallowWaterStabilityLimit = Math.SQRT1_2;

// Three local midpoint corrections bound rotation-only drift at this maximum angle.
const rotationAngleLimit = 1 / 32;
const stillSlice = ['water_step'];
const rotatingSlice = [
  'water_rotation_residual',
  'water_rotation_first',
  'water_rotation_second',
  'water_rotation_flux',
  'water_rotating_step',
];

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

/** The time step as a fraction of both the gravity-wave CFL limit and the midpoint rotation limit. */
export function shallowWaterSlice(definition: GridDefinition): number {
  const gravitySlice =
    (definition.timeStep * shallowWaterStabilityLimit) /
    (definition.size * Math.sqrt(waterGravity * deepestWater(definition)));
  return Math.min(gravitySlice, (definition.timeStep * rotationAngleLimit) / Math.abs(definition.params.f0));
}

export const shallowWaterSolver: GridSolverRecord = {
  wgsl: shallowWaterWgsl,
  // Depth, the two face fluxes and the bed height the step saw, which the output pass cannot read from the medium.
  components: 4,
  // The original residual and one alternating pair of fluxes.
  planes: 4,
  slice: shallowWaterSlice,
  pack: (definition) => {
    const dt = shallowWaterSlice(definition),
      k = dt * definition.size;
    return new Float32Array([
      k * waterGravity,
      k,
      groundDeepest(definition),
      definition.params.seaLevel,
      dt * definition.params.f0,
    ]);
  },
  // Bed height + deepest, so an unbound or valueless plane (0) is the flat bed at -deepest. m is (level, scale, deepest).
  medium: ['max(m.y * (v - m.x), -m.z) + m.z'],
  entries: {
    step: 'water_step',
    poke: 'water_poke',
    output: 'water_output',
    init: 'water_init',
    extra: rotatingSlice,
  },
  sequence: (definition) => (definition.params.f0 === 0 ? stillSlice : rotatingSlice),
  poke: (definition, cell, amplitude) => [
    cell.x,
    cell.y,
    amplitude,
    definition.params.dropWidth * definition.size,
  ],
};
