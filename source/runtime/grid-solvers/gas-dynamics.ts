import gasDynamicsWgsl from '../../fields/grid-gas-dynamics.wgsl?raw';
import { gasGamma, type GridDefinition } from '../../model/grid-field';
import type { GridSolverRecord } from '../grid-webgpu';

export { gasGamma } from '../../model/grid-field';

/** Whether an inflow state enters at the left edge: open edges with a positive inflow speed. */
export const gasInflows = (definition: GridDefinition) =>
  definition.edges === 'open' && definition.params.inflowSpeed > 0;

/**
 * The signal speed bound S in world units per scene second (fx-yino): the margin times the fastest |u| + sqrt(γp/ρ)
 * the authored states allow. It takes the highest pressure over the lowest density among the ambient state, the bound
 * initial regions and the inflow, which no single state reaches, and adds the inflow speed.
 */
export function gasSpeedBound(definition: GridDefinition): number {
  const { params, inputs } = definition,
    inflow = gasInflows(definition),
    densities = [params.density, inputs.density?.mapping.value, inflow ? params.inflowDensity : undefined],
    pressures = [params.pressure, inputs.pressure?.mapping.value, inflow ? params.inflowPressure : undefined],
    lowest = Math.min(...densities.filter((value) => value !== undefined)),
    highest = Math.max(...pressures.filter((value) => value !== undefined));
  return params.margin * (Math.sqrt((gasGamma * highest) / lowest) + (inflow ? params.inflowSpeed : 0));
}

/** The time step as a fraction of the time the speed bound crosses a cell, in scene seconds. */
export const gasDynamicsSlice = (definition: GridDefinition) =>
  definition.timeStep / (definition.size * gasSpeedBound(definition));

export const gasDynamicsSolver: GridSolverRecord = {
  wgsl: gasDynamicsWgsl,
  // The conserved state (ρ, ρu, ρv, E) per node.
  components: 4,
  slice: gasDynamicsSlice,
  // dt/h, the ambient density and pressure, 1 for open edges, then the inflow state and whether it enters.
  pack: (definition) =>
    new Float32Array([
      definition.timeStep / gasSpeedBound(definition),
      definition.params.density,
      definition.params.pressure,
      definition.edges === 'open' ? 1 : 0,
      definition.params.inflowSpeed,
      definition.params.inflowDensity,
      definition.params.inflowPressure,
      gasInflows(definition) ? 1 : 0,
    ]),
  // Walls: input minus level, solid where positive. Initial regions: the role's value where the input exceeds its level,
  // else 0 for the ambient parameter (the values are positive).
  medium: ['v - m.x', 'select(0.0, m.y, v > m.x)', 'select(0.0, m.y, v > m.x)'],
  entries: { step: 'gas_step', poke: 'gas_poke', output: 'gas_output', init: 'gas_init' },
  poke: () => [],
};
