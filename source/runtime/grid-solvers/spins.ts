import spinsWgsl from '../../fields/grid-spins.wgsl?raw';
import type { GridDefinition } from '../../model/grid-field';
import type { GridSolverRecord } from '../grid-webgpu';

// Ising and XY share one kernel file and one step shape: a slice is one Metropolis sweep, so the time basis is the
// sweeps per scene second the authored rate gives (fx-yino). The common time step does not apply.

/** Scene seconds per slice: one sweep. */
export const spinsSlice = (definition: GridDefinition) => 1 / definition.params.sweeps;

/** The kernel's first vec4f after the shape: T, the field h, the XY step in radians, the seed. */
const pack: GridSolverRecord['pack'] = ({ params }) =>
  new Float32Array([params.temperature, params.field, Math.PI * (params.step ?? 0), params.seed]);

/** A poke item: centre in cells, amplitude, radius in cells. */
const poke: GridSolverRecord['poke'] = (definition, cell, amplitude) => [
  cell.x,
  cell.y,
  amplitude,
  definition.params.dropWidth * definition.size,
];

// Planes: the initial state (0 where unbound), then the temperature (its source's depth inside, never below 0) and the
// field (signed), each added to its param (0 where unbound).
const common = {
  wgsl: spinsWgsl,
  // The spin or angle, and the node's own sweep count (the random stream's counter).
  components: 2,
  slice: spinsSlice,
  pack,
  poke,
} as const;

const sequence = (kind: 'ising' | 'xy') => () => [`${kind}_even`, `${kind}_odd`];

export const isingSolver: GridSolverRecord = {
  ...common,
  // Initial: +1 where the input exceeds the level, −1 where it does not.
  medium: ['select(-1.0, 1.0, v > m.x)', 'm.x * max(v, 0.0)', 'm.x * v'],
  entries: {
    step: 'ising_even',
    poke: 'ising_poke',
    output: 'ising_output',
    init: 'ising_init',
    extra: ['ising_odd'],
  },
  sequence: sequence('ising'),
};

export const xySolver: GridSolverRecord = {
  ...common,
  // Initial: the angle scale · input wrapped into (0, 2π], so that 0 can mean unbound.
  medium: [
    '6.28318530718 - (m.x * v - 6.28318530718 * floor(m.x * v / 6.28318530718))',
    'm.x * max(v, 0.0)',
    'm.x * v',
  ],
  entries: { step: 'xy_even', poke: 'xy_poke', output: 'xy_output', init: 'xy_init', extra: ['xy_odd'] },
  sequence: sequence('xy'),
};
