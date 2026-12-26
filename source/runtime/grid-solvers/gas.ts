import gasWgsl from '../../fields/grid-gas.wgsl?raw';
import type { GridDefinition } from '../../model/grid-field';
import { gridParticlesWgsl, particleCount, particleDeposit, particleSort } from '../grid-particles';
import type { GridSolverRecord } from '../grid-webgpu';

/** Slices through a contact at the default time step: the oscillation of a pair in contact has period 2π/sqrt(2k). */
const gasSliceFactor = 0.1;

/** The slice in scene seconds, from authored values: 0.1·sqrt(m/stiffness) with m = 1, times the time step. */
export const gasSlice = (definition: GridDefinition) =>
  (gasSliceFactor * definition.timeStep) / Math.sqrt(definition.params.stiffness);

/** Half a cell per slice, so a step never crosses a one-cell wall; in cells per scene second. */
export const gasSpeedBound = (definition: GridDefinition) => 0.5 / gasSlice(definition);

/** The contact distance in cells, within the one cell the neighbour search covers. */
export const gasRadius = (definition: GridDefinition) => Math.min(definition.params.radius, 1);

/** The kinetic energy of a middling atom, at 40 cells per scene second per axis (`temperature`). */
export const gasWarmth = 40 ** 2;

export const gasSolver: GridSolverRecord = {
  wgsl: `${gridParticlesWgsl}\n${gasWgsl}`,
  // Particles per node and their mean velocity, republished by every slice.
  components: 3,
  slice: gasSlice,
  pack: (definition) =>
    new Float32Array([
      gasRadius(definition),
      definition.params.stiffness,
      gasSlice(definition),
      gasSpeedBound(definition),
      definition.params.temperature,
      1 / definition.size,
    ]),
  // Walls: input minus level, solid where positive. Initial density: the keep probability min(scale·input, 1) where
  // the input is positive and -1 (no particle) where it is not; 0, an even fill, where the role has no value.
  medium: ['v - m.x', 'select(-1.0, min(m.x * v, 1.0), v > 0.0)'],
  entries: {
    step: 'gas_drift',
    poke: 'gas_poke',
    output: 'gas_output',
    init: 'gas_init',
    extra: ['gas_force', 'gas_publish'],
  },
  sequence: () => ['gas_drift', particleSort, 'gas_force', particleDeposit, 'gas_publish'],
  particles: {
    count: (definition) => Math.min(Math.max(1, definition.params.count), particleCount.max),
    speed: gasSpeedBound,
    perParticle: ['gas_init', 'gas_poke', 'gas_drift', 'gas_force'],
    radius: (definition) => gasRadius(definition) / 2,
    travel: gasSlice,
    warmth: gasWarmth,
  },
  // The disc's centre and radius in cells, and a seed that picks which particles come.
  poke: (definition, cell) => [
    cell.x,
    cell.y,
    definition.params.dropWidth * definition.size,
    Math.floor(Math.random() * 2 ** 24),
  ],
};
