import houseWgsl from '../../fields/grid-house.wgsl?raw';
import type { GridDefinition } from '../../model/grid-field';
import {
  houseCelsius,
  houseColdFaces,
  houseLayout,
  houseMetres,
  houseSpot,
  type Metres,
} from '../../model/house-scene';
import { unitPace, unitStreams } from '../../model/house-unit';
import { airPressure, magnus, saturation, vapourShare } from '../../model/humidity';
import type { GridSolverRecord } from '../grid-webgpu';
import { fluidSequence, fluidSlice, fluidSolver } from './fluid';

/** The fluid's own terms for a house: the air outside, and the wind with it, has the outside temperature. */
function asFluid(definition: GridDefinition): GridDefinition {
  const outside = (definition.params.outside - houseCelsius.zero) / houseCelsius.perUnit,
    { vents } = definition.inputs;
  return {
    ...definition,
    params: { ...definition.params, inflow: 0, dyeFade: 0, surroundings: outside },
    inputs: {
      leaks: { object: '', mapping: { outside } },
      ...(vents && { vents: { ...vents, mapping: { ...vents.mapping, supply: outside } } }),
    },
  };
}

/** Water passes between a cold face and the air before it at this rate, in 1/s. */
const settling = 2;
/** The most water that stays on a cold face, in g per kg of a cell's air: more would run down. */
const film = 40;
/** How fast small swirls spread water through a room's air, in m²/s: without them a damp layer stays at the ceiling. */
const mixing = 0.003;
/** °C of the steam's air, and how fast a shower and a boiling pot fill the air they stand in, in g per kg and second. */
const steam = { celsius: 36, shower: 9, pot: 25 };

/** A box of the house in world units off the grid's middle: its left and upper edges, then its right and lower. */
const placed = ([left, right, from, to]: Metres) => {
  const { x: x0, y: y0 } = houseSpot(left, to),
    { x: x1, y: y1 } = houseSpot(right, from);
  return `vec4f(${[x0, y0, x1, y1].map((at) => (at - 0.5).toFixed(6)).join(', ')})`;
};
const constants = [
  `const HOUSE_ZERO = ${houseCelsius.zero.toFixed(1)};`,
  `const HOUSE_PER_UNIT = ${houseCelsius.perUnit.toFixed(1)};`,
  ...Object.entries(houseLayout.unit.ports).map(
    ([name, port]) => `const HOUSE_${name.toUpperCase()} = ${placed(port)};`,
  ),
  `const HOUSE_SHOWER = ${placed(houseLayout.shower)};`,
  `const HOUSE_POT = ${placed(houseLayout.pot)};`,
  `const HOUSE_STEAM = ${steam.celsius.toFixed(1)};`,
  `const HOUSE_SETTLING = ${settling.toFixed(1)};`,
  'const HOUSE_REACH = 8;',
  `const HOUSE_FILM = ${film.toFixed(1)};`,
  `const HOUSE_METRES = ${houseMetres.toFixed(1)};`,
  `const HOUSE_MIXING = ${mixing};`,
  `const HOUSE_FACES = ${houseColdFaces.length};`,
  `const HOUSE_FACE = array(${houseColdFaces.map(({ line }) => placed(line)).join(', ')});`,
  `const HOUSE_FACE_INTO = array(${houseColdFaces.map(({ into: [right, up] }) => `vec2i(${right}, ${-up})`).join(', ')});`,
  `const HOUSE_FACE_COLD = array(${houseColdFaces.map(({ cold }) => cold.toFixed(4)).join(', ')});`,
  `const MAGNUS_SCALE = ${magnus.scale};`,
  `const MAGNUS_RISE = ${magnus.rise};`,
  `const MAGNUS_OFFSET = ${magnus.offset};`,
  `const AIR_PRESSURE = ${airPressure};`,
  `const VAPOUR_SHARE = ${vapourShare.toFixed(1)};`,
].join('\n');

/** The fluid's passes, and three more for the ventilation unit and for what else is carried (fields/grid-house.wgsl). */
export const houseSolver: GridSolverRecord = {
  ...fluidSolver,
  wgsl: `${constants}\n${fluidSolver.wgsl}\n${houseWgsl}`,
  // The pressure, then the latest stale air and vapour, then those of the slice before.
  planes: 5,
  pack: (definition) => {
    const { params } = definition;
    return Float32Array.from([
      ...fluidSolver.pack(asFluid(definition), 0),
      Math.exp(-definition.params.warming * fluidSlice(definition)),
      params.unit ? (unitPace * params.fan) / 3600 / houseLayout.depth / houseMetres ** 2 : 0,
      unitStreams(params.fan, params.recovery === 1, 0, 0).share,
      (params.humidity / 100) * saturation(params.outside),
      params.shower * steam.shower,
      params.pot * steam.pot,
    ]);
  },
  medium: [
    'v - m.x',
    'min(m.x * max(v, 0.0), 1.0)',
    // Without a wind the strip that drives it would hold the air still.
    'select(0.0, 1.0, v > 0.0 && m.x > 0.0)',
    'select(m.x, 0.0, v > 0.0)',
    'select(0.0, m.x, v > 0.0)',
  ],
  entries: {
    ...fluidSolver.entries,
    init: 'house_init',
    output: 'house_output',
    extra: [...fluidSolver.entries.extra!, 'house_carry', 'house_keep', 'house_ports'],
  },
  sequence: (definition) => {
    const [advect, divergence, ...rest] = fluidSequence(definition);
    return [advect, 'house_carry', 'house_keep', divergence, 'house_ports', ...rest];
  },
};
