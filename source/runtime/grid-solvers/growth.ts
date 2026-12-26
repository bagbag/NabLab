import gridGrowthWgsl from '../../fields/grid-growth.wgsl?raw';
import { gridLattice } from '../../model/grid-field';
import type { GridSolverRecord } from '../grid-webgpu';
import {
  poissonMediumSolveWgsl,
  poissonSolveEntries,
  poissonSolveGroups,
  poissonSolveSequence,
} from '../poisson-solve';
import { poissonSolver } from './poisson';

/** Slices a scene second. Each is one solve and one round of growth, so the cost does not follow the growth speed. */
const growthRate = 120;

const single = ['growth_clock', 'growth_peak', 'growth_trace'];
const before = ['growth_clock', 'growth_clear'];
const after = ['growth_weigh', 'growth_peak', 'growth_race', 'growth_grow', 'growth_trace'];

export const growthSolver: GridSolverRecord = {
  wgsl: `${poissonMediumSolveWgsl}\n${gridGrowthWgsl}`,
  components: 4,
  // The solve's sums and the growth's numbers, then per cell: when it grew, from which neighbour, whether it was struck.
  planes: 4,
  slice: () => 1 / growthRate,
  // h² and the seed's potential for the solve, the exponent and the growth a slice; the flash, the pause in slices,
  // whether to flash gently and the side leaders.
  pack: ({ size, params }) =>
    new Float32Array([
      1 / size ** 2,
      1,
      params.exponent,
      // The strongest tip waits 1 / rate slices on average, so 240 a second is about all one cell a slice allows.
      params.speed / growthRate,
      params.flash,
      params.pause * growthRate,
      Number(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false),
      params.leaders,
    ]),
  medium: poissonSolver.medium,
  entries: {
    step: 'growth_clock',
    poke: 'growth_poke',
    output: 'growth_output',
    extra: [...before.slice(1), ...poissonSolveEntries, ...after],
  },
  sequence: (definition) => {
    const { nx, ny } = gridLattice(definition, { x: 0, y: 0 });
    // One step is enough: the field barely changes between slices, and each starts from the last.
    return [...before, ...poissonSolveSequence([nx, ny], 1), ...after];
  },
  groups: (entry, nodes) => (single.includes(entry) ? [1, 1] : poissonSolveGroups(entry, nodes)),
  poke: () => [],
};
