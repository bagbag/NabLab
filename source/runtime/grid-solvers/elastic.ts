import elasticWgsl from '../../fields/grid-elastic.wgsl?raw';
import groundWgsl from '../../fields/quake-ground.wgsl?raw';
import { elasticSourceCell, type GridDefinition } from '../../model/grid-field';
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

/**
 * The most Kelvin-Voigt viscosity the step leaves room for, as its time in slices: the explicit
 * step holds while (time step)² (1 + 2·slices) stays below 1. The uniform ground has none.
 */
const viscosity = (definition: GridDefinition) =>
  definition.params.ground > 0 ? Math.max(0, (0.96 / definition.timeStep ** 2 - 1) / 2) : 0;

/** The absorbing band's damping rate at its outer nodes, per scene second: 25 vp over the band's width (as the wave row's). */
const bandRate = (definition: GridDefinition, band: number) =>
  band ? (25 * elasticSpeedBound(definition) * definition.size) / band : 0;

export const elasticSolver: GridSolverRecord = {
  wgsl: `${groundWgsl}\n${elasticWgsl}`,
  // vx (on the east face), vy (north face), σxx, σyy (the node) and σxy (the north-east corner).
  components: 5,
  // The displacement and the two instrument planes.
  planes: 4,
  slice: elasticSlice,
  // dt/h, the band's rate, dt, the source kind, the ambient P speed, S speed and density, the source's strength; then the
  // Restart source's centre in cells of the extent, its σ in cells, the fault's dip, the ground's kind and soft depth, the
  // slices between the bound origin's quakes, the ground's viscosity and the rupture's length.
  pack: (definition, band) => {
    const { params, size } = definition;
    const words = new Float32Array([
      elasticSlice(definition) * size,
      bandRate(definition, band),
      elasticSlice(definition),
      params.sourceKind,
      params.pSpeed,
      params.sSpeed,
      params.density,
      params.sourceStrength,
      ...elasticSourceCell(definition),
      params.dropWidth * size,
      (params.faultDip * Math.PI) / 180,
      0,
      params.softDepth,
      definition.inputs.quake ? Math.round(params.repeat / elasticSlice(definition)) : -1,
      viscosity(definition),
      params.rupture,
    ]);
    new Uint32Array(words.buffer)[12] = params.ground;
    return words;
  },
  // Each role: 0 where the input is below its level (the ambient parameter) else the value plus 1, so a region's S speed
  // of 0 (a liquid) stays distinct from the ambient. The quake role keeps the distance to its origin plus 1: a shape's value falls by the distance from its centre.
  medium: [...Array.from({ length: 3 }, () => 'select(0.0, m.y + 1.0, v > m.x)'), 'max(m.x - v, 0.0) + 1.0'],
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
