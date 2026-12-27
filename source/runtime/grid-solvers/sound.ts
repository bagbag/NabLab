import soundWgsl from '../../fields/grid-sound.wgsl?raw';
import { gridBandCells, type GridDefinition } from '../../model/grid-field';
import { thunderMetres } from '../../model/thunder-scene';
import type { GridSolverRecord } from '../grid-webgpu';
import { heardSeconds, strikeRoom } from '../storm-grid';
import { waveStabilityLimit } from './wave';

export const soundSlice = ({ timeStep, size, params }: GridDefinition) =>
  (timeStep * waveStabilityLimit) / (params.speed * size);
/** Seconds after which 1/e of the latest change of pressure is left in the picture. */
const afterglow = 0.35;
/** Metres from the picture's middle to node column 0, and from the ground up to node row 0. */
const corner = (definition: GridDefinition) => {
  const { size, extent, params } = definition,
    outside = (gridBandCells(definition) - 0.5) / size;
  return [
    -(extent.width / 2 + outside) * thunderMetres,
    (extent.height / 2 + outside + params.ground) * thunderMetres,
  ] as const;
};

export const soundSolver: GridSolverRecord = {
  wgsl: soundWgsl,
  components: 1,
  planes: 10,
  slice: soundSlice,
  pack: (definition, band) => {
    const slice = soundSlice(definition),
      { size, params } = definition;
    return new Float32Array([
      (definition.timeStep * waveStabilityLimit) ** 2,
      slice,
      band ? (25 * params.speed * size) / band : 0,
      Math.exp(-slice / afterglow),
      thunderMetres / size,
      ...corner(definition),
      params.dropWidth * size,
    ]);
  },
  medium: ['v - m.x'],
  showsMedium: true,
  entries: { step: 'sound_step', poke: 'sound_poke', output: 'sound_output' },
  // The storm makes the items (storm-grid.ts).
  poke: () => [],
  pokeItems: strikeRoom,
  rests: heardSeconds,
};
