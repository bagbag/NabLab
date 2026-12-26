import lightWgsl from '../../fields/grid-light.wgsl?raw';
import type { GridDefinition } from '../../model/grid-field';
import {
  glassLoss,
  glassPermittivity,
  lampSpectrum,
  lampWaist,
  lightClock,
  lightGlass,
  lightSamples,
  lightSpeed,
  lightTones,
  sodiumLine,
} from '../../model/light';
import type { GridSolverRecord } from '../grid-webgpu';

const headerBytes = 48,
  toneBytes = 32;
export const lampBytes = headerBytes + lightTones.length * toneBytes;
/** The output pass shows the wave this many times slower than the grid runs, or it would only flicker. */
const slowMotion = 14;

/** The lamp for the frame's slices: its pose in state cells, its half height, and the grid's slice count so far. */
export function packLamp(
  definition: GridDefinition,
  lamp: Readonly<{ x: number; y: number; dx: number; dy: number; half: number }> | undefined,
  taken: number,
  slices: number,
): ArrayBuffer {
  const words = new ArrayBuffer(lampBytes),
    uints = new Uint32Array(words),
    floats = new Float32Array(words),
    { params, size } = definition,
    { nu, slices: period } = lightClock(definition),
    cells = params.wavelength * size,
    gap = cells / 4.8;
  if (lamp) {
    floats.set([
      lamp.x,
      lamp.y,
      lamp.dx,
      lamp.dy,
      lamp.half / lampWaist,
      params.focus / (2 * size),
      gap,
      taken,
    ]);
  } else {
    floats.set([0, 0, 1, 0, 0, 0, gap, 0]);
  }
  uints[8] = taken % period;
  floats[9] = ((taken + slices) / slowMotion) % period;
  const strength = lampSpectrum(params.color, params.spread);
  lightTones.forEach(({ harmonic, nm, rgb }, k) => {
    const number = (2 * Math.PI * sodiumLine) / (cells * nm),
      at = (headerBytes + k * toneBytes) / 4;
    // A line drive s·cos(ωt) makes a wave of amplitude s / (2·nu·ω) each way, and the pair 2·sin(number·gap) times it
    // forwards; the footprint takes e^(−number²σ²/2).
    floats[at] =
      (Math.sqrt(params.brightness * strength[k]) * nu * nu * number) /
      (Math.sin(number * gap) * Math.exp(-0.5 * (0.7 * number) ** 2));
    floats[at + 1] = number;
    uints[at + 2] = harmonic;
    floats.set(rgb, at + 4);
  });
  return words;
}

export const lightSolver: GridSolverRecord = {
  wgsl: lightWgsl,
  components: 1,
  planes: 2 + lightSamples,
  lamp: true,
  slice: (definition) => lightClock(definition).nu / (lightSpeed * definition.size),
  pack: (definition, band) => {
    const { nu, stride, slices, resonance } = lightClock(definition),
      { constant, resonant } = glassPermittivity(lightGlass(definition));
    return new Float32Array([
      nu * nu,
      constant,
      resonant,
      resonance * resonance,
      band ? (25 * nu) / band : 0,
      stride,
      slices,
      0.5 * glassLoss * resonance,
      definition.inputs.mirrors ? 1 : 0,
    ]);
  },
  // Glass: the share of the cell inside the shape, whose value is its depth in world units.
  medium: ['clamp(v / length(vec2f(place.x.x, place.y.x)) + 0.5, 0.0, 1.0)', 'v'],
  entries: { step: 'light_step', poke: 'light_poke', output: 'light_output' },
  poke: (definition, cell, amplitude) => [
    cell.x,
    cell.y,
    amplitude,
    (definition.params.wavelength * definition.size) / 4,
  ],
};
