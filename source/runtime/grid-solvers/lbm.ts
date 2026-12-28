import lbmWgsl from '../../fields/grid-lbm.wgsl?raw';
import nacaWgsl from '../../fields/naca-wing.wgsl?raw';
import { gridAxisNodes, lbmReynoldsLengthRange, type GridDefinition } from '../../model/grid-field';
import { holdsWing, pivotPlace } from '../../model/naca-wing';
import type { GridSolverRecord, WingState } from '../grid-webgpu';

/** The smallest lattice viscosity, a relaxation time of 0.5003: below it the collision is its own inverse. */
const minLatticeViscosity = 1e-4;
/** The fewest lattice steps a scene second gets: a slow inflow at a fixed lattice speed would otherwise stall the flow. */
export const lbmMinStepsPerSecond = 60;

/**
 * Scene seconds per slice, one lattice step: the one that makes the authored inflow the `latticeSpeed` (dimensionless),
 * floored at 1 / `lbmMinStepsPerSecond`. Below the floor (or with no inflow) the lattice speed is lower than asked.
 */
export const lbmSlice = ({ params, size }: GridDefinition) =>
  Math.min(params.latticeSpeed / (params.inflow * size), 1 / lbmMinStepsPerSecond);

/** Lattice steps per scene second. */
export const lbmStepsPerSecond = (definition: GridDefinition) => 1 / lbmSlice(definition);

/** The lattice speed of the authored inflow: `latticeSpeed`, or less at the step floor. */
export const lbmInflowSpeed = (definition: GridDefinition) =>
  definition.params.inflow * definition.size * lbmSlice(definition);

/** Re = speed · length / viscosity of the inflow past a body `length` world units long, before the eddy viscosity. */
export const lbmReynolds = (
  definition: GridDefinition,
  length = definition.reynoldsLength ?? lbmReynoldsLengthRange.initial,
) => (definition.params.inflow * length) / definition.params.viscosity;

/** The relaxation time of the viscosity before the eddy viscosity, τ = 3ν + ½ with ν = viscosity · size² · slice. */
export const lbmRelaxation = (definition: GridDefinition) =>
  0.5 +
  3 *
    Math.max(definition.params.viscosity * definition.size ** 2 * lbmSlice(definition), minLatticeViscosity);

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

/** How fast the wing's motor turns it at most, in degrees a second. */
export const wingTurnRate = 60;
export const startWing = ({ params }: GridDefinition): WingState => ({ tilt: params.tilt });
export function followWing({ tilt }: WingState, { params }: GridDefinition, seconds: number): WingState {
  const most = wingTurnRate * seconds;
  return { tilt: tilt + Math.max(-most, Math.min(most, params.tilt - tilt)) };
}

export const lbmSolver: GridSolverRecord = {
  wgsl: `const LBM_VESSEL = false;\nconst LBM_AIR = false;\nconst LBM_CROWN = false;\n${nacaWgsl}\n${lbmWgsl}`,
  // The nine D2Q9 populations of a node (fields/grid-lbm.wgsl).
  components: 9,
  // The force on the obstacles, per node: x then y (the accumulator, rewritten by every output pass).
  planes: 2,
  slice: lbmSlice,
  pack: (definition) => {
    const { size, extent, params } = definition;
    const pivot = (width: number, from: number) => (gridAxisNodes(definition, width) - 1) / 2 + from * size;
    return new Float32Array([
      lbmRelaxation(definition),
      18 * Math.SQRT2 * definition.params.smagorinsky ** 2,
      lbmInflowSpeed(definition),
      lbmStepsPerSecond(definition) / definition.size,
      lbmStepsPerSecond(definition),
      definition.params.spin * lbmInflowSpeed(definition),
      definition.params.road * lbmInflowSpeed(definition),
      0,
      ...(holdsWing(definition)
        ? [params.chord * size, pivot(extent.width, pivotPlace.x), pivot(extent.height, pivotPlace.y)]
        : [0, 0, 0]),
    ]);
  },
  wing: {
    start: startWing,
    follow: followWing,
    at: 11,
    write: (before, after, slices) => {
      const radians = Math.PI / 180;
      return [radians * after.tilt, slices ? (radians * (after.tilt - before.tilt)) / slices : 0, 0, slices];
    },
  },
  // Obstacles: input minus level, solid where positive.
  medium: ['v - m.x'],
  entries: { step: 'lbm_step', poke: 'lbm_poke', output: 'lbm_output' },
  poke: () => [],
};
