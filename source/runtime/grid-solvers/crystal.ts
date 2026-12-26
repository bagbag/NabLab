import crystalWgsl from '../../fields/grid-crystal.wgsl?raw';
import type { GridDefinition } from '../../model/grid-field';
import { gridParticlesWgsl, particleCount, particleSort } from '../grid-particles';
import type { GridSolverRecord } from '../grid-webgpu';

/** The slice in reduced time at time step 1: about 1/45 of an atom's vibration in the lattice. */
const crystalSliceFactor = 0.01;

/** The slice in reduced time units τ. */
export const crystalStep = (definition: GridDefinition) => crystalSliceFactor * definition.timeStep;

/** The atom size σ in cells; the neighbour search widens with it, so Refine keeps the picture. */
export const crystalSigma = (definition: GridDefinition) => definition.params.atomSize * definition.size;

/** Atoms the box holds at up to 0.85 per σ², just under a crystal that fills it; more would overlap at Restart. */
export const crystalCount = (definition: GridDefinition) =>
  Math.min(
    definition.params.count,
    particleCount.max,
    Math.max(
      1,
      Math.floor(
        (0.85 * definition.extent.width * definition.extent.height) / definition.params.atomSize ** 2,
      ),
    ),
  );

export const crystalSolver: GridSolverRecord = {
  wgsl: `${gridParticlesWgsl}\n${crystalWgsl}`,
  // Order x and y and temperature per node, gathered once per frame.
  components: 3,
  slice: (definition) => crystalStep(definition) / definition.params.pace,
  pack: (definition) =>
    new Float32Array([
      crystalSigma(definition),
      crystalStep(definition),
      definition.params.exchange,
      definition.params.temperature,
      definition.params.start,
    ]),
  // Heat: added to the bath's temperature where the input exceeds the level.
  medium: ['select(0.0, m.y, v > m.x)'],
  entries: {
    step: 'crystal_drift',
    poke: 'crystal_poke',
    output: 'crystal_output',
    init: 'crystal_init',
    extra: ['crystal_force', 'crystal_publish'],
  },
  sequence: () => ['crystal_drift', particleSort, 'crystal_force'],
  // The sort again: a frame without slices may follow a Restart, a poke or a Refine.
  publish: [particleSort, 'crystal_publish'],
  particles: {
    count: crystalCount,
    // Nothing deposits momentum.
    speed: () => 1,
    perParticle: ['crystal_init', 'crystal_poke', 'crystal_drift', 'crystal_force'],
    // Half the rest distance 2^(1/6)·σ, so atoms in a crystal touch.
    radius: (definition) => 2 ** (1 / 6) * 0.5 * crystalSigma(definition),
    // A slice moves an atom by its velocity times this.
    travel: (definition) => crystalStep(definition) * crystalSigma(definition),
  },
  // The disc's centre and radius in cells, and a seed for the speeds.
  poke: (definition, cell) => [
    cell.x,
    cell.y,
    definition.params.dropWidth * definition.size,
    Math.floor(Math.random() * 2 ** 24),
  ],
};
