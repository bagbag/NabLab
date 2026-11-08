import waveWgsl from '../../fields/grid-wave.wgsl?raw';
import { waveSpeed, type GridDefinition } from '../../model/grid-field';
import type { GridSolverRecord } from '../grid-webgpu';

/** c0·dt/h at the stability limit of kick-drift with the 4th-order Laplacian in 2D: √(4 / (2 · 64/12)). */
export const waveStabilityLimit = Math.sqrt(0.375);

/** The wave slice in scene seconds: the time step as a fraction of the limit at c0, the fastest speed. */
export function waveSlice(definition: GridDefinition): number {
  return (definition.timeStep * waveStabilityLimit) / (waveSpeed * definition.size);
}

export const waveSolver: GridSolverRecord = {
  wgsl: waveWgsl,
  components: 1,
  slice: waveSlice,
  // Wave's fields after the shape: (c0·dt/h)² and dt.
  pack: (definition) =>
    new Float32Array([(definition.timeStep * waveStabilityLimit) ** 2, waveSlice(definition), 0, 0]),
  // Walls: input minus level, a wall node where positive. Index: s in n = 1 + s, never below 1. Loss: the damping
  // rate γ = scale · max(0, input) per scene second.
  medium: ['v - m.x', 'max(v, 0.0)', 'm.x * max(v, 0.0)'],
  entries: { step: 'wave_step', poke: 'wave_poke', output: 'wave_output' },
  poke: (definition, cell, amplitude) => [
    cell.x,
    cell.y,
    amplitude,
    definition.params.dropWidth * definition.size,
  ],
};
