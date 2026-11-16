import quantumWgsl from '../../fields/grid-quantum.wgsl?raw';
import { quantumBandWavenumber, quantumHbarOverMass, type GridDefinition } from '../../model/grid-field';
import type { GridSolverRecord } from '../grid-webgpu';
import { createScreenWatch } from './quantum-detector';

/** The largest kinetic energy per ħ on the grid in rad per scene second: (α/2)·(32/3)/h², the 4th-order Laplacian's peak. */
export function quantumKineticMax(definition: GridDefinition): number {
  return (quantumHbarOverMass / 2) * (32 / 3) * definition.size ** 2;
}

/** The potential clamp's two ends in rad per scene second: the bound mapping's, else the row's defaults (unbound is 0). */
export function quantumPotentialRange(definition: GridDefinition): Readonly<{ min: number; max: number }> {
  const mapping = definition.inputs.potential?.mapping;
  return definition.inputs.potential ? { min: mapping!.min, max: mapping!.max } : { min: 0, max: 0 };
}

/**
 * The complex leapfrog is stable only while |dt·E| < 1 over the spectrum of H, which spans from the potential's lowest
 * value to the largest kinetic energy plus its highest: the slice is the time step as a fraction of 1 over the larger
 * magnitude (fx-yino, fx-fjnux, fx-mtg5x). A deep well bounds it as a high barrier does.
 */
export function quantumSlice(definition: GridDefinition): number {
  const { min, max } = quantumPotentialRange(definition),
    energy = Math.max(quantumKineticMax(definition) + Math.max(max, 0), -min);
  return definition.timeStep / energy;
}

/**
 * The band's damping rate Γ at its outer nodes per scene second, for `band` cells: 12.5 v / band width with the group
 * velocity v = α·k at the longest wavelength on the grid, the wave band's 25 c0 over its width as an amplitude decay
 * (fields/grid-wave.wgsl), rising as the depth squared.
 */
export function quantumBandRate(definition: GridDefinition, band: number): number {
  return band ? (12.5 * quantumHbarOverMass * quantumBandWavenumber(definition) * definition.size) / band : 0;
}

/** The extent's span of nodes along an axis of world length `extent`. */
const spanNodes = (definition: GridDefinition, extent: number) =>
  Math.max(2, Math.round(extent * definition.size));

/** The packet's centre in cells of the extent: its fractions of the extent's span of nodes. */
function packetCentre(definition: GridDefinition) {
  return [
    definition.params.packetX * (spanNodes(definition, definition.extent.width) - 1),
    definition.params.packetY * (spanNodes(definition, definition.extent.height) - 1),
  ];
}

/** The detector screen's column in state nodes: its fraction of the extent's span of nodes, band included. */
function screenColumn(definition: GridDefinition, band: number) {
  return band + definition.params.screenX * (spanNodes(definition, definition.extent.width) - 1);
}

/**
 * The solenoid's branch cut in state nodes: its first column and the row j0 it runs below (between j0 and j0 + 1), from the
 * solenoid's fractions of the extent as the packet's. The row stays 3 nodes clear of both edges of the state, where
 * the shared edge mirror would fold a tap across the cut back onto it.
 */
function quantumCut(definition: GridDefinition, band: number) {
  const rows = spanNodes(definition, definition.extent.height) + 2 * band,
    { solenoidX, solenoidY } = definition.params;
  return {
    column: Math.round(band + solenoidX * (spanNodes(definition, definition.extent.width) - 1)),
    row: Math.min(
      Math.max(Math.floor(band + solenoidY * (spanNodes(definition, definition.extent.height) - 1)), 3),
      rows - 5,
    ),
  };
}

export const quantumSolver: GridSolverRecord = {
  wgsl: quantumWgsl,
  // The average density, the hits and the screen's arrival (fields/grid-quantum.wgsl).
  planes: 3,
  // R and I interleaved.
  components: 2,
  slice: quantumSlice,
  // Quantum's fields after the shape: α dt / (2 h²), dt, the band's rate, the packet's centre in cells of the extent, its
  // σ in cells and its wavenumber in radians per cell; then, after the fill word, the average density's EMA weight per slice,
  // the screen's column in state nodes, the flux's phase 2π flux and the cut's column and row in state nodes.
  pack: (definition, band) => {
    const dt = quantumSlice(definition),
      { size, params } = definition,
      cut = quantumCut(definition, band);
    return new Float32Array([
      (quantumHbarOverMass * dt * size ** 2) / 2,
      dt,
      quantumBandRate(definition, band),
      ...packetCentre(definition),
      params.packetWidth * size,
      params.momentumX / size,
      params.momentumY / size,
      -Math.expm1(-dt / params.averaging),
      Math.round(screenColumn(definition, band)),
      2 * Math.PI * params.flux,
      cut.column,
      cut.row,
    ]);
  },
  // Walls: input minus level, a wall node where positive. Potential: scale · input clamped to the range, in rad per
  // scene second.
  medium: ['v - m.x', 'clamp(m.x * v, m.y, m.z)'],
  entries: {
    step: 'quantum_step',
    poke: 'quantum_poke',
    output: 'quantum_output',
    init: 'quantum_init',
  },
  start: ['quantum_start_h', 'quantum_start_previous'],
  // A launched packet at the pointer, with the params' width and momentum; the amplitude scales it.
  poke: (definition, cell, amplitude) => [
    cell.x,
    cell.y,
    amplitude,
    definition.params.packetWidth * definition.size,
  ],
  screen: {
    plane: 2,
    column: (definition, band) => Math.round(screenColumn(definition, band)),
    watch: () => createScreenWatch(1),
    // A dot of σ one cell: the negative width marks a hit item (fields/grid-quantum.wgsl).
    hit: (definition, band, row) => [Math.round(screenColumn(definition, band)), band + row, 1, -1],
    launch: (definition, band) =>
      definition.params.fireRepeatedly >= 0.5
        ? (([x, y]) => [x + band, y + band, 1, definition.params.packetWidth * definition.size])(
            packetCentre(definition),
          )
        : undefined,
  },
};
