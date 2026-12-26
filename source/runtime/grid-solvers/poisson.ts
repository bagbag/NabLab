import gridPoissonWgsl from '../../fields/grid-poisson.wgsl?raw';
import { gridLattice } from '../../model/grid-field';
import type { GridSolverRecord } from '../grid-webgpu';
import {
  poissonMediumSolveWgsl,
  poissonSolveEntries,
  poissonSolveGroups,
  poissonSolveSequence,
} from '../poisson-solve';

/** Scene seconds per slice: a steady solve has no time of its own, so a slice is a frame at 60 per second. */
export const poissonSlice = 1 / 60;

export const poissonSolver: GridSolverRecord = {
  wgsl: `${poissonMediumSolveWgsl}\n${gridPoissonWgsl}`,
  // phi and the solve's scratch (fields/poisson-solve.wgsl lists the layout): 4 per node in each of the three levels.
  components: 4,
  slice: () => poissonSlice,
  // h² for the node-unit equation, and the conductor's potential.
  pack: (definition) =>
    new Float32Array([1 / definition.size ** 2, definition.inputs.conductor?.mapping.held ?? 0]),
  // Conductivity k = clamp(1 + gain · max(input, 0), min, max), stored as k − 1 so an unbound plane (0) is conductivity
  // 1. Charge: scale · max(input, 0) (a shape's depth is negative outside it). A conductor or ground is held where the
  // input exceeds the level (the margin is positive); the conductor at the mapping's potential, the ground at 0.
  medium: ['clamp(1.0 + m.x * max(v, 0.0), m.y, m.z) - 1.0', 'm.x * max(v, 0.0)', 'v - m.x', 'v - m.x'],
  entries: {
    step: 'ps_begin',
    poke: 'poisson_poke',
    output: 'poisson_output',
    extra: poissonSolveEntries.filter((entry) => entry !== 'ps_begin'),
  },
  sequence: (definition) => {
    const { nx, ny } = gridLattice(definition, { x: 0, y: 0 });
    return poissonSolveSequence([nx, ny], definition.params.iterations);
  },
  groups: poissonSolveGroups,
  poke: () => [],
};
