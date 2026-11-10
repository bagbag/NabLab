import smoothLifeWgsl from '../../fields/grid-smoothlife.wgsl?raw';
import type { GridDefinition } from '../../model/grid-field';
import type { GridSolverRecord } from '../grid-webgpu';

// The accepted SmoothLife-like rule (fields/grid-smoothlife.wgsl). Its step is the model step, the common time step
// (0.01 to 0.2), and the authored Rate maps model time to scene seconds (fx-03jul, fx-5zh6j), so the time step only
// trades accuracy for cost.

/** Scene seconds per slice: one model step at `rate` model time units per scene second. */
export const smoothLifeSlice = (definition: GridDefinition) => definition.timeStep / definition.params.rate;

/** Sums of the disc (R/3) and annulus (R) weights, which the kernel's `sl_weights` formula normalizes by. */
export function smoothLifeWeightSums(radius: number): readonly [disc: number, annulus: number] {
  const clamp = (x: number) => Math.min(1, Math.max(0, x)),
    reach = Math.ceil(radius);
  let disc = 0,
    annulus = 0;
  for (let y = -reach; y <= reach; y++) {
    for (let x = -reach; x <= reach; x++) {
      const d = Math.hypot(x, y),
        inner = clamp(radius / 3 + 0.5 - d);
      disc += inner;
      annulus += clamp(radius + 0.5 - d) - inner;
    }
  }
  return [disc, annulus];
}

export const smoothLifeSolver: GridSolverRecord = {
  wgsl: smoothLifeWgsl,
  components: 1,
  slice: smoothLifeSlice,
  pack: ({ params, timeStep }) =>
    new Float32Array([
      params.radius,
      timeStep,
      ...smoothLifeWeightSums(params.radius),
      params.birthLow,
      params.birthHigh,
      params.deathLow,
      params.deathHigh,
    ]),
  // The seeds' strength, clamped to 0..1.
  medium: ['clamp(m.x * v, 0.0, 1.0)'],
  entries: {
    step: 'smoothlife_step',
    poke: 'smoothlife_poke',
    output: 'smoothlife_output',
    init: 'smoothlife_init',
  },
  // A poke item: centre in cells, amplitude, the row's seed radius in cells.
  poke: (definition, cell, amplitude) => [
    cell.x,
    cell.y,
    amplitude,
    definition.params.dropWidth * definition.size,
  ],
};
