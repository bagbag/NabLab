import cahnHilliardWgsl from '../../fields/grid-cahn-hilliard.wgsl?raw';
import type { GridSolverRecord } from '../grid-webgpu';

/** Model lengths per world unit, fixed under Refine. */
const modelLengthScale = 128;

export const cahnHilliardSolver: GridSolverRecord = {
  wgsl: cahnHilliardWgsl,
  components: 1,
  slice: ({ timeStep, params }) => timeStep / params.rate,
  pack: ({ timeStep, size, params, inputs }) =>
    new Float32Array([
      timeStep,
      params.gamma,
      size / modelLengthScale,
      params.mean,
      params.noise,
      Number(inputs.initial !== undefined),
    ]),
  medium: ['clamp(m.x * v, -1.0, 1.0)'],
  entries: {
    step: 'ch_step',
    init: 'ch_init',
    poke: 'ch_poke',
    output: 'ch_output',
  },
  fft: { pack: 'ch_pack', unpack: 'ch_unpack' },
  poke: (definition, cell, amplitude) => [
    cell.x,
    cell.y,
    amplitude,
    definition.params.dropWidth * definition.size,
  ],
};
