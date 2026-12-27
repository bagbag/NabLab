import gasDynamicsWgsl from '../../fields/grid-gas-dynamics.wgsl?raw';
import { gasGamma, gasInflows, strongestShock, type GridDefinition } from '../../model/grid-field';
import type { GridSolverRecord } from '../grid-webgpu';

export { gasGamma } from '../../model/grid-field';

/**
 * The signal speed bound S in world units per scene second (fx-yino): the margin times the fastest |u| + sqrt(γp/ρ)
 * the authored states allow. It takes the highest pressure over the lowest density among the ambient state, the bound
 * initial regions and the inflow, which no single state reaches, and adds the inflow speed. A charge counts by its own
 * sound speed: the air it drives into the air at rest stays slower. What charges do to the hot thin air of others outruns
 * it: `gas_pace` in the WGSL then shortens the slices until that has passed.
 */
export function gasSpeedBound(definition: GridDefinition): number {
  const { params, inputs } = definition,
    inflow = gasInflows(definition),
    densities = [params.density, inputs.density?.mapping.value, inflow ? params.inflowDensity : undefined],
    pressures = [params.pressure, inputs.pressure?.mapping.value, inflow ? params.inflowPressure : undefined],
    lowest = Math.min(...densities.filter((value) => value !== undefined)),
    highest = Math.max(...pressures.filter((value) => value !== undefined));
  // Behind the strongest shock the air has this pressure and speed, and a bubble squeezed by it the density it had at least.
  const squeezed = 1 + ((2 * gasGamma) / (gasGamma + 1)) * (strongestShock ** 2 - 1),
    shocked = params.shock
      ? Math.sqrt((gasGamma * params.pressure) / params.density) *
          (2 / (gasGamma + 1)) *
          (strongestShock - 1 / strongestShock) +
        Math.sqrt((gasGamma * highest * squeezed) / lowest)
      : 0;
  return (
    params.margin *
    Math.max(
      shocked,
      Math.sqrt((gasGamma * highest) / lowest) + (inflow ? Math.max(params.inflowSpeed, params.topSpeed) : 0),
      Math.sqrt((gasGamma * params.burstPressure) / params.burstDensity),
    )
  );
}

/** The time step as a fraction of the time the speed bound crosses a cell, in scene seconds. */
export const gasDynamicsSlice = (definition: GridDefinition) =>
  definition.timeStep / (definition.size * gasSpeedBound(definition));

/** How fast the gas is brought to its speed, in sound speeds a scene second. */
const thrust = 1.6;

/** Scene seconds from one shock to the next. */
const shockEvery = 7;
/** Where a shock starts, in world units from the left edge: far enough behind for the air to push on for a while. */
const shockFrom = 0.5;

/** Scene seconds from a Restart to the charge that goes off by itself. */
export const firstCharge = 0.4;

export const gasDynamicsSolver: GridSolverRecord = {
  wgsl: gasDynamicsWgsl,
  // The conserved state (ρ, ρu, ρv, E) per node.
  components: 4,
  slice: gasDynamicsSlice,
  // dt/h, the ambient density and pressure, 1 for open edges, then the inflow state and whether it enters, a charge's density,
  // and the share of its excess heat hot gas loses in a slice.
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
      definition.params.burstDensity,
      definition.params.cooling ? 1 - Math.exp(-gasDynamicsSlice(definition) / definition.params.cooling) : 0,
      definition.size,
    ]),
  sequence: () => ['gas_pace', 'gas_step'],
  groups: (entry) => (entry === 'gas_pace' ? [1, 1] : undefined),
  // Walls: input minus level, solid where positive. Initial regions: the role's value where the input exceeds its level,
  // else 0 for the ambient parameter (the values are positive).
  medium: ['v - m.x', 'select(0.0, m.y, v > m.x)', 'select(0.0, m.y, v > m.x)'],
  entries: {
    step: 'gas_step',
    poke: 'gas_poke',
    output: 'gas_output',
    init: 'gas_init',
    extra: ['gas_pace'],
  },
  // A charge: its middle in cells, its radius in cells and its pressure. Its density is a pack value; the amplitude makes
  // it larger than the scene's.
  poke: ({ params, size }, cell, amplitude) =>
    params.burstPressure ? [cell.x, cell.y, amplitude * params.burstRadius * size, params.burstPressure] : [],
  hold: ({ params }) => params.hold,
  cruise: {
    at: 4,
    follow(speed, definition, seconds) {
      const { params } = definition,
        step = thrust * Math.sqrt((gasGamma * params.pressure) / params.density) * seconds,
        change = params.inflowSpeed - speed;
      return gasInflows(definition) && params.topSpeed
        ? speed + Math.max(-step, Math.min(step, change))
        : undefined;
    },
    poke: (change) => [0, 0, -1, change],
  },
  // Fresh bubbles in their places, and a shock on its way to them.
  beat: ({ params, size }) =>
    params.shock > 1
      ? {
          every: shockEvery,
          soon: 2,
          items: [
            [0, 0, -3, params.burstDensity],
            [shockFrom * size, params.shock, -2, 0],
          ],
        }
      : undefined,
  drops: ({ params }, from, to) =>
    params.burstPressure > params.pressure && from <= firstCharge && firstCharge < to
      ? [{ x: params.burstX, y: params.burstY, amplitude: 1 }]
      : [],
};
