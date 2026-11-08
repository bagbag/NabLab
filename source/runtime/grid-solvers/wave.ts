import waveWgsl from '../../fields/grid-wave.wgsl?raw';
import { gridBandCells, waveSpeed, type GridDefinition } from '../../model/grid-field';
import type { GridSolverRecord } from '../grid-webgpu';

/** c0·dt/h at the stability limit of kick-drift with the 4th-order Laplacian in 2D: √(4 / (2 · 64/12)). */
export const waveStabilityLimit = Math.sqrt(0.375);

/** The wave slice in scene seconds: the time step as a fraction of the limit at c0, the fastest speed. */
export function waveSlice(definition: GridDefinition): number {
  return (definition.timeStep * waveStabilityLimit) / (waveSpeed * definition.size);
}

/**
 * The open band's damping rate at its outer nodes, per scene second: 25 c0 over the band's width, with γ rising as
 * the depth squared. Reflection then depends on the band's width in wavelengths alone; at normal incidence it is about
 * 6e-2 of the energy at 0.5 wavelength, 2e-3 at 1 and 1e-5 at 1.5 (band-probe.mjs, a 1D twin of this scheme). A
 * steeper rise reflects more off the gradient, a gentler one lets more through and back.
 */
export function waveBandRate(definition: GridDefinition): number {
  const cells = gridBandCells(definition);
  return cells ? (25 * waveSpeed * definition.size) / cells : 0;
}

export const waveSolver: GridSolverRecord = {
  wgsl: waveWgsl,
  components: 1,
  slice: waveSlice,
  // Wave's fields after the shape: (c0·dt/h)², dt and the band's rate.
  pack: (definition) =>
    new Float32Array([
      (definition.timeStep * waveStabilityLimit) ** 2,
      waveSlice(definition),
      waveBandRate(definition),
      0,
    ]),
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
