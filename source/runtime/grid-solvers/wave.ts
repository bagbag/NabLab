import emittersWgsl from '../../fields/grid-wave-emitters.wgsl?raw';
import plainWgsl from '../../fields/grid-wave-plain.wgsl?raw';
import waveWgsl from '../../fields/grid-wave.wgsl?raw';
import { waveSpeed, type GridDefinition } from '../../model/grid-field';
import type { GridSolverRecord } from '../grid-webgpu';

/**
 * c0·dt/h at the stability limit of the 4-4 step in 2D: with S4 = 32/3 and S2 = 8 the largest symbols of the 4th- and
 * 2nd-order Laplacians, ν²·S4 − ν⁴·S2²/12 ≤ 4 holds up to ν² = 1/2.
 */
export const waveStabilityLimit = Math.SQRT1_2;

/**
 * An emitter's footprint σ in cells (`WAVE_FOOTPRINT` in grid-wave.wgsl): a normalized Gaussian this wide ripples
 * about 0.2% with the emitter's place in its cell, where a tent ripples 13%.
 */
export const waveFootprint = 0.7;

/** The wave slice in scene seconds: the time step as a fraction of the limit at c0, the fastest speed. */
export function waveSlice(definition: GridDefinition): number {
  return (definition.timeStep * waveStabilityLimit) / (waveSpeed * definition.size);
}

/**
 * The open band's damping rate at its outer nodes, per scene second, for `band` cells: 25 c0 over the band's width,
 * with γ rising as the depth squared. Reflection then depends on the band's width in wavelengths alone; at normal
 * incidence it is about 6e-2 of the energy at 0.5 wavelength, 2e-3 at 1 and 1e-5 at 1.5 (band-probe.mjs, a 1D twin
 * of this scheme). A steeper rise reflects more off the gradient, a gentler one lets more through and back.
 */
export function waveBandRate(definition: GridDefinition, band: number): number {
  return band ? (25 * waveSpeed * definition.size) / band : 0;
}

/**
 * The footprint's gain ĝ(k) = e^(−k²σ²/2) at carrier ω (k = ω/c0, σ in world units). The grid divides its drive by it,
 * so outside the footprint it matches the gain-free exact view (fx-mhwqy).
 */
export function waveFootprintGain(definition: GridDefinition, omega: number): number {
  const k = omega / waveSpeed,
    sigma = waveFootprint / definition.size;
  return Math.exp(-0.5 * (k * sigma) ** 2);
}

export const waveSolver: GridSolverRecord = {
  wgsl: `${waveWgsl}\n${emittersWgsl}`,
  components: 1,
  slice: waveSlice,
  // Wave's fields after the shape: (c0·dt/h)², dt, the band's rate and the mean-square EMA's weight per slice.
  pack: (definition, band) =>
    new Float32Array([
      (definition.timeStep * waveStabilityLimit) ** 2,
      waveSlice(definition),
      waveBandRate(definition, band),
      -Math.expm1(-waveSlice(definition) / definition.params.averaging),
    ]),
  // u_tt − (c0/n)²∇²u = Re s(t)·δ: the kick adds dt²·Re s·g with g the footprint normalized in world area,
  // e^(−r²/2σ²)/(2πσ²h²) in cells, divided by its gain at the carrier.
  drive: (definition, omega) =>
    (waveSlice(definition) * definition.size) ** 2 /
    (2 * Math.PI * waveFootprint ** 2 * waveFootprintGain(definition, omega)),
  // Walls: input minus level, a wall node where positive. Index: s in n = 1 + s, never below 1. Loss: the damping
  // rate γ = scale · max(0, input) per scene second. A uniform Index uses the positive field as its footprint.
  medium: ['v - m.x', 'select(max(v, 0.0), select(0.0, m.x, v > 0.0), m.x > 0.0)', 'm.x * max(v, 0.0)'],
  mediumMark: { wgsl: plainWgsl, entry: 'wave_plain' },
  entries: { step: 'wave_step', poke: 'wave_poke', output: 'wave_output' },
  poke: (definition, cell, amplitude) => [
    cell.x,
    cell.y,
    amplitude,
    definition.params.dropWidth * definition.size,
  ],
};
