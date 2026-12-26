import gridMagnetsWgsl from '../../fields/grid-magnets.wgsl?raw';
import magnetTableWgsl from '../../fields/magnet-table.wgsl?raw';
import { gridBandCells, gridLattice, type GridDefinition } from '../../model/grid-field';
import type { GridSolverRecord } from '../grid-webgpu';
import {
  poissonSolveEntries,
  poissonSolveGroups,
  poissonSolveSequence,
  poissonSolveWgsl,
} from '../poisson-solve';

const sequenceOf = (definition: GridDefinition) => {
  const { nx, ny } = gridLattice(definition, { x: 0, y: 0 }),
    band = 2 * gridBandCells(definition);
  return ['magnets_prepare', ...poissonSolveSequence([nx + band, ny + band], definition.params.iterations)];
};

export const magnetsSolver: GridSolverRecord = {
  wgsl: `${poissonSolveWgsl}\n${magnetTableWgsl}\n${gridMagnetsWgsl}`,
  components: 4,
  planes: 3,
  magnets: true,
  slice: () => 1 / 60,
  pack: () => new Float32Array(8),
  medium: [],
  entries: {
    step: 'magnets_prepare',
    poke: 'magnets_poke',
    output: 'magnets_output',
    extra: poissonSolveEntries,
  },
  sequence: sequenceOf,
  groups: poissonSolveGroups,
  poke: () => [],
};

/** The same with metal strips, whose currents push the magnets back. */
export const brakeSolver: GridSolverRecord = {
  ...magnetsSolver,
  planes: 5,
  pushes: true,
  entries: {
    ...magnetsSolver.entries,
    extra: [...poissonSolveEntries, 'magnets_push', 'magnets_push_total'],
  },
  sequence: (definition) => [...sequenceOf(definition), 'magnets_push', 'magnets_push_total'],
  groups: (entry, nodes) => (entry === 'magnets_push_total' ? [1, 1] : poissonSolveGroups(entry, nodes)),
};
