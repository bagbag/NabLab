import lbmWgsl from '../../fields/grid-lbm.wgsl?raw';
import type { GridDefinition } from '../../model/grid-field';
import type { GridSolverRecord } from '../grid-webgpu';

/** The fastest flow the scheme keeps near incompressible, in lattice units (a Mach number of about 0.17). */
export const lbmMaxSpeed = 0.1;
/** The smallest lattice viscosity, a relaxation time of 0.5003: below it the collision is its own inverse. */
const minLatticeViscosity = 1e-4;

/** Scene seconds per slice: one lattice step. */
export const lbmSlice = (definition: GridDefinition) => 1 / definition.params.steps;

/** The lattice speed of the authored inflow, at most `lbmMaxSpeed`. */
export const lbmInflowSpeed = (definition: GridDefinition) =>
  Math.min((definition.params.inflow * definition.size) / definition.params.steps, lbmMaxSpeed);

/** Re = speed · length / viscosity of the inflow past a body `length` world units long, before the eddy viscosity. */
export const lbmReynolds = (definition: GridDefinition, length: number) =>
  (((lbmInflowSpeed(definition) * definition.params.steps) / definition.size) * length) /
  definition.params.viscosity;

/** The relaxation time of the viscosity before the eddy viscosity, τ = 3ν + ½ with ν = viscosity · size² / steps. */
export const lbmRelaxation = (definition: GridDefinition) =>
  0.5 +
  3 *
    Math.max(
      (definition.params.viscosity * definition.size ** 2) / definition.params.steps,
      minLatticeViscosity,
    );

/**
 * The drag and lift coefficients of a body `length` world units long from the force `[x, y]` on it, summed from the force
 * plane (fields/grid-lbm.wgsl) in lattice units: F / (½ U² L) with U the lattice inflow speed. Lift is up as drawn.
 */
export function lbmCoefficients(
  definition: GridDefinition,
  length: number,
  [x, y]: readonly [number, number],
): Readonly<{ drag: number; lift: number }> {
  const scale = 0.5 * lbmInflowSpeed(definition) ** 2 * length * definition.size;
  return { drag: x / scale, lift: -y / scale };
}

export const lbmSolver: GridSolverRecord = {
  wgsl: lbmWgsl,
  // The nine D2Q9 populations of a node (fields/grid-lbm.wgsl).
  components: 9,
  // The force on the obstacles, per node: x then y (the accumulator, rewritten by every output pass).
  planes: 2,
  slice: lbmSlice,
  pack: (definition) =>
    new Float32Array([
      lbmRelaxation(definition),
      18 * Math.SQRT2 * definition.params.smagorinsky ** 2,
      lbmInflowSpeed(definition),
      definition.params.steps / definition.size,
      definition.params.steps,
    ]),
  // Obstacles: input minus level, solid where positive.
  medium: ['v - m.x'],
  entries: { step: 'lbm_step', poke: 'lbm_poke', output: 'lbm_output' },
  poke: () => [],
};
