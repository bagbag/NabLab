import elasticWgsl from '../../fields/grid-elastic.wgsl?raw';
import { gridLattice, type GridDefinition } from '../../model/grid-field';
import type { GridSolverRecord } from '../grid-webgpu';

/** dt·vp/h at the stability limit of the second-order staggered velocity-stress step in 2D: 1/√2. */
export const elasticStabilityLimit = Math.SQRT1_2;

/**
 * The fastest P speed the authored values allow (fx-yino): the ambient one, or the value of a bound P speed region.
 * The slice and the absorbing band's rate follow it.
 */
export function elasticSpeedBound(definition: GridDefinition): number {
  return Math.max(definition.params.pSpeed, definition.inputs.pSpeed?.mapping.value ?? 0);
}

/** The slice in scene seconds: the time step as a fraction of the limit at the fastest P speed. */
export const elasticSlice = (definition: GridDefinition) =>
  (definition.timeStep * elasticStabilityLimit) / (definition.size * elasticSpeedBound(definition));

/** The absorbing band's damping rate at its outer nodes, per scene second: 25 vp over the band's width (as the wave row's). */
const bandRate = (definition: GridDefinition, band: number) =>
  band ? (25 * elasticSpeedBound(definition) * definition.size) / band : 0;

export const elasticSolver: GridSolverRecord = {
  wgsl: elasticWgsl,
  // vx (on the east face), vy (north face), σxx, σyy (the node) and σxy (the north-east corner).
  components: 5,
  slice: elasticSlice,
  // dt/h, the band's rate, dt, the source kind, the ambient P speed, S speed and density, the Restart source's strength;
  // then its centre in cells of the extent and its σ in cells.
  pack: (definition, band) => {
    const { params, size } = definition,
      lattice = gridLattice(definition, { x: 0, y: 0 });
    return new Float32Array([
      elasticSlice(definition) * size,
      bandRate(definition, band),
      elasticSlice(definition),
      params.sourceKind >= 0.5 ? 1 : 0,
      params.pSpeed,
      params.sSpeed,
      params.density,
      params.sourceStrength,
      params.sourceX * lattice.nx,
      params.sourceY * lattice.ny,
      params.dropWidth * size,
    ]);
  },
  // Each role: 0 where the input is below its level (the ambient parameter) else the value plus 1, so a region's S speed
  // of 0 (a liquid) stays distinct from the ambient.
  medium: Array.from({ length: 3 }, () => 'select(0.0, m.y + 1.0, v > m.x)'),
  entries: {
    step: 'elastic_velocity',
    poke: 'elastic_poke',
    output: 'elastic_output',
    init: 'elastic_init',
    extra: ['elastic_stress'],
  },
  sequence: () => ['elastic_velocity', 'elastic_stress'],
  poke: (definition, cell, amplitude) => [
    cell.x,
    cell.y,
    amplitude,
    definition.params.dropWidth * definition.size,
  ],
};
