import gridChainWgsl from '../../fields/grid-chain.wgsl?raw';
import { gridLattice } from '../../model/grid-field';
import type { GridSolverRecord } from '../grid-webgpu';

export const chainSolver: GridSolverRecord = {
  wgsl: gridChainWgsl,
  components: 1,
  slice: () => 1 / 60,
  pack: () => new Float32Array(8),
  chain: (definition) => {
    const { nx, ny } = gridLattice(definition, { x: 0, y: 0 }),
      { density, sheet, absorbers } = definition.params;
    return { width: nx / definition.size, height: ny / definition.size, density, sheet, absorbers };
  },
  medium: [],
  entries: { step: 'chain_step', poke: 'chain_poke', output: 'chain_output' },
  poke: () => [],
};
