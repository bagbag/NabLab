import soundWgsl from '../../fields/grid-sound.wgsl?raw';
import { gridBandCells, type GridDefinition } from '../../model/grid-field';
import { thunderBolt } from '../../model/thunder-bolt';
import { firstStrike, strikeEvery, thunderMetres } from '../../model/thunder-scene';
import type { GridSolverRecord } from '../grid-webgpu';
import { waveStabilityLimit } from './wave';

const number = (value: number) => (Number.isInteger(value) ? `${value}.0` : String(value));
const reach = 60;
const bolt = `
const SOUND_METRES = ${number(thunderMetres)};
const SOUND_PIECES = ${thunderBolt.length}u;
const SOUND_BOLT_LOW = vec2f(${number(Math.min(...thunderBolt.flatMap(([a, , c]) => [a, c])) - reach)}, ${-reach}.0);
const SOUND_BOLT_HIGH = vec2f(${number(Math.max(...thunderBolt.flatMap(([a, , c]) => [a, c])) + reach)}, ${number(Math.max(...thunderBolt.flatMap(([, b, , d]) => [b, d])) + reach)});
const sound_bolt = array<vec4f, SOUND_PIECES>(${thunderBolt.map(([a, b, c, d]) => `vec4f(${[a, b, c, d].map(number).join()})`).join()});
const sound_energy = array<f32, SOUND_PIECES>(${thunderBolt.map(([, , , , energy]) => number(energy)).join()});
`;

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
  wgsl: `${bolt}\n${soundWgsl}`,
  components: 1,
  planes: 3,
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
  // A strike: metres from the picture's middle to its foot.
  poke: (definition, cell) => [corner(definition)[0] + (cell.x * thunderMetres) / definition.size, 0, 0, 0],
  drops: ({ params }, from, to) => {
    const next = firstStrike + strikeEvery * Math.max(0, Math.ceil((from - firstStrike) / strikeEvery));
    return next < to ? [{ x: params.strikeX, y: 0, amplitude: 1 }] : [];
  },
};
