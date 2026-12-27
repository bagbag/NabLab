import radarWgsl from '../../fields/grid-radar.wgsl?raw';
import waveWgsl from '../../fields/grid-wave.wgsl?raw';
import type { GridDefinition } from '../../model/grid-field';
import { antennaUp, radarReach, type RadarPulse } from '../../model/radar';
import type { GridSolverRecord } from '../grid-webgpu';
import { waveFootprint, waveSolver, waveStabilityLimit } from './wave';

const radarSlice = ({ timeStep, size, params }: GridDefinition) =>
  (timeStep * waveStabilityLimit) / (params.speed * size);
/** Periods of the wave in a slice. */
export const radarPeriods = (definition: GridDefinition) =>
  (radarSlice(definition) * definition.params.speed) / definition.params.wavelength;

/** Where the notebook of `fields/grid-radar.wgsl` holds the place of a Van Atta row, and what each emitter heard. */
export const radarRow = 72;
export const radarHeard = 96 + 16 * 512;
/** Slices until the farthest echo is in. */
export const radarRoom = (definition: GridDefinition, { emitters, length }: RadarPulse) =>
  Math.ceil(
    (2 * radarReach + length + 2 * Math.max(...emitters.map(({ delay }) => delay))) /
      radarPeriods(definition),
  );
/** What makes the row send `pulse`, its `number`-th; `band` in cells. */
export function radarItems(definition: GridDefinition, band: number, pulse: RadarPulse, number: number) {
  const [x, y] = middle(definition, band),
    cells = definition.params.wavelength * definition.size;
  return [
    [number, pulse.emitters.length, pulse.length, radarRoom(definition, pulse)],
    ...pulse.emitters.map(({ place, delay }) => [x + place * cells, y, delay, 0]),
  ].flat();
}
/**
 * The row's middle in cells. Nodes stand on whole multiples of a cell (`gridLattice`), so in an even number of them the
 * grid's middle is on a node, half a cell before the middle of the row of nodes.
 */
export const middle = ({ size, extent, params }: GridDefinition, band: number) => {
  const centre = (length: number) => band + Math.floor((Math.round(length * size) - 1) / 2);
  return [
    centre(extent.width),
    centre(extent.height) + (extent.height / 2 - antennaUp * params.wavelength) * size,
  ] as const;
};

export const radarSolver: GridSolverRecord = {
  wgsl: `${waveWgsl}\n${radarWgsl}`,
  components: 1,
  slice: radarSlice,
  pack: (definition, band) => {
    const { size, params, timeStep } = definition,
      courant2 = (timeStep * waveStabilityLimit) ** 2,
      turn = (2 * Math.PI * waveFootprint) / (params.wavelength * size);
    return new Float32Array([
      courant2,
      // A slice in periods here and the damping by the period, so that a skin swallows as much at any speed of the waves.
      radarPeriods(definition),
      band ? (25 * params.wavelength * size) / band : 0,
      0,
      radarPeriods(definition),
      // Over the footprint's area and its gain at the wave (waveFootprintGain).
      courant2 / (2 * Math.PI * waveFootprint ** 2 * Math.exp(-0.5 * turn ** 2)),
      ...middle(definition, band),
    ]);
  },
  medium: [waveSolver.medium[0], waveSolver.medium[1], 'm.x * max(v + m.y, 0.0)'],
  mediumMark: waveSolver.mediumMark,
  showsMedium: true,
  entries: { step: 'wave_step', poke: 'radar_poke', output: 'radar_output', extra: ['radar_listen'] },
  sequence: () => ['wave_step', 'radar_listen'],
  groups: (entry) => (entry === 'radar_listen' ? [1, 1] : undefined),
  // The radar makes the items (radar-grid.ts).
  poke: () => [],
  rests: 60,
};
