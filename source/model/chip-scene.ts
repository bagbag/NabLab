import { defaultGridDefinition } from './grid-field';
import { box, cover, everywhere, object, sum, thermalLook, type Box, type HeatScene } from './heat-shapes';
import type { ScenePlay } from './scene-play';

export const chipSceneCatalogue = {
  id: 'grid-heat-sink-fins',
  name: 'Chip with a fan',
  group: 'Reaction-diffusion grid',
  fixed: ['chip-metal', 'chip-core', 'fins-in-the-wind'],
  description:
    'A computer chip under its heat sink, cut open and seen by a thermal camera. The heat spreads through the metal and up the fins, where the fan’s air takes it away. The chip is modelled as a very hot core behind a layer that lets a set power through.',
  tryThis: 'Raise the load until the chip is too hot, then turn up the fan.',
  play: {
    sliders: [
      { label: 'Load', role: '@input:held.mapping.scale', range: [10, 200], unit: 'W' },
      { label: 'Fan', role: '@input:cooling.mapping.gain', range: [0.15, 0.6], unit: '%', times: 100 / 0.6 },
    ],
  } satisfies ScenePlay,
} as const;

/** An odd number to the world unit puts the nodes half a cell from the middle, so edges on whole cells fall between them. */
const size = 129;
export const chipCell = 1 / size;
const cell = chipCell;
const cells = (...edges: Box): Box => [edges[0] * cell, edges[1] * cell, edges[2] * cell, edges[3] * cell];
const fin = { count: 9, width: 6, pitch: 11, top: -32, bottom: 6 } as const;
/** In world units from the middle of the grid; temperatures are in °C. */
export const chipLayout = {
  fins: Array.from({ length: fin.count }, (_, k) => {
    const left = (k - (fin.count - 1) / 2) * fin.pitch - fin.width / 2;
    return cells(left, fin.top, left + fin.width, fin.bottom);
  }),
  base: cells(-47, fin.bottom, 47, 18),
  chip: cells(-25, 18, 25, 24),
  /** The layer that lets the power through, and the hot core behind it. */
  barrier: cells(-25, 24, 25, 26),
  core: cells(-25, 26, 25, 30),
  width: 104 * cell,
  height: 72 * cell,
  room: 20,
  /** A chip slows itself down here to stay whole. */
  tooHot: 95,
} as const;
/** The core's °C per watt of load, so high that the chip's own temperature hardly changes the power. */
export const corePerWatt = 20;
/** The barrier's conductivity relative to the metal's. */
export const barrierConductivity = 0.0006;

export function chipScene(): HeatScene {
  const { fins, base, chip, barrier, core, width, height, room } = chipLayout;
  const finBoxes = (id: string) => fins.map((at, k) => box(`${id}-${k + 1}`, `Fin ${k + 1}`, at));
  // One minus the conductivity; the offset comes before the gain. Nothing conducts outside the metal.
  const metal = sum(
    'chip-metal',
    'Heat sink and chip',
    [
      cover('heat-sink', 'Heat sink', [...finBoxes('fin'), box('heat-sink-base', 'Base', base)]),
      cover('chip', 'Chip', [box('chip-package', 'Chip', chip), box('chip-heart', 'Core', core)]),
      cover('chip-barrier', 'Barrier', [box('chip-barrier-layer', 'Barrier', barrier)], barrierConductivity),
    ],
    { gain: -1, offset: -1 },
  );
  const heart = cover('chip-core', 'Core temperature', [box('chip-core-held', 'Core', core)], corePerWatt);
  const wind = cover('fins-in-the-wind', 'Fins in the wind', finBoxes('cooled-fin'));
  const start = everywhere('starting-air', 'Starting air');
  const defaults = defaultGridDefinition('heat');
  const bounds = { min: room, max: 120 };
  return {
    media: [metal, heart, wind, start],
    grid: {
      ...object('grid-heat-sink-fins-grid', 'Heat sink', 0.5, 0.5, 1),
      kind: 'grid',
      appearance: 'heat-sink',
      grid: {
        ...defaults,
        size,
        extent: { width, height },
        params: { ...defaults.params, diffusivity: 0.04 },
        inputs: {
          conductivity: { object: metal.id, mapping: { gain: -1, min: 0, max: 1 } },
          held: { object: heart.id, mapping: { level: corePerWatt / 2, scale: 80 } },
          cooling: { object: wind.id, mapping: { gain: 0.3, max: 0.6, ambient: room } },
          initial: { object: start.id, mapping: { scale: room } },
          // Little stored heat, so the metal warms within seconds.
          capacity: { object: start.id, mapping: { gain: -0.5, min: 0.5, max: 1 } },
        },
      },
    },
    look: thermalLook(bounds),
    camera: { x: 0.41, y: 0.44, zoom: 1.02 },
    bounds,
  };
}
