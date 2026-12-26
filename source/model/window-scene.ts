import { defaultGridDefinition } from './grid-field';
import { box, cover, everywhere, object, sum, thermalLook, type Box, type HeatScene } from './heat-shapes';
import type { ScenePlay } from './scene-play';

export const windowSceneCatalogue = {
  id: 'grid-heat-double-glazing',
  name: 'Window in winter',
  group: 'Reaction-diffusion grid',
  fixed: ['glazing', 'room-air', 'outside-air'],
  description:
    'One pane above, two panes with air between them below, cut open and seen by a thermal camera. The thin layer on each side of the glass stands for the still air that clings to it. Water condenses on glass colder than 6 °C and freezes below 0 °C.',
  tryThis: 'Make it colder outside and watch the glass.',
  play: {
    sliders: [
      { label: 'Outside', role: '@input:held.mapping.scale', range: [-20, 15], unit: '°C' },
      { label: 'Room', role: '@input:cooling.mapping.ambient', range: [15, 25], unit: '°C' },
    ],
    switches: [{ label: 'Air between panes', of: 'air-gap' }],
  } satisfies ScenePlay,
} as const;

/** Heat resistances in m²·K/W: the still air at the glass (ISO 6946), 4 mm of glass, and 16 mm of air between panes. */
export const windowResistance = { inside: 0.13, glass: 0.004, gap: 0.17, outside: 0.04 } as const;
type Layer = keyof typeof windowResistance;
const cellsAcross: Readonly<Record<Layer, number>> = { inside: 8, glass: 5, gap: 14, outside: 8 };
/** An odd number to the world unit puts the nodes half a cell from the middle, so edges on whole cells fall between them. */
const size = 81;
export const windowCell = 1 / size;
const cell = windowCell;
/** Where the still air of the room begins, left of the middle; the glass of both windows starts at the same place. */
const start = -20;

type Glazing = Readonly<{
  id: 'one' | 'two';
  name: string;
  /** Its layers from the room outwards. */
  layers: readonly Readonly<{ layer: Layer; box: Box }>[];
  /** All of them together. */
  box: Box;
  /** Just inside the glass that faces the room. */
  glass: readonly [number, number];
}>;
const glazing = (
  id: Glazing['id'],
  name: string,
  top: number,
  bottom: number,
  layers: readonly Layer[],
): Glazing => {
  let x = start;
  const boxes = layers.map((layer) => {
    const left = x;
    x += cellsAcross[layer];
    return { layer, box: [left * cell, top * cell, x * cell, bottom * cell] as const };
  });
  return {
    id,
    name,
    layers: boxes,
    box: [start * cell, top * cell, x * cell, bottom * cell],
    glass: [(start + cellsAcross.inside + 0.5) * cell, ((top + bottom) / 2) * cell],
  };
};
/** Both windows, in world units from the middle of the grid; temperatures are in °C. */
export const windowLayout = {
  windows: [
    glazing('one', 'One pane', -31, -3, ['inside', 'glass', 'outside']),
    glazing('two', 'Two panes', 3, 31, ['inside', 'glass', 'gap', 'glass', 'outside']),
  ],
  width: 48 * cell,
  height: 66 * cell,
  /** Air at 20 °C and 40% of its full humidity leaves water on anything colder. */
  dew: 6,
} as const;

/** Cells per unit of resistance, so a layer drawn at any width resists as the real one does. */
const conductivity = (layer: Layer) => cellsAcross[layer] / windowResistance[layer];

export function windowScene(): HeatScene {
  const { windows, width, height } = windowLayout;
  const [w, h] = [width / 2 + cell, height / 2 + cell];
  const layersOf = (wanted: Layer) =>
    windows.flatMap(({ id, name, layers }) =>
      layers.flatMap(({ layer, box: at }, k) =>
        layer === wanted ? [box(`${id}-${layer}-${k}`, name, at)] : [],
      ),
    );
  // Each part counts for what it conducts less than glass; the wall round the windows conducts nothing.
  const slower = (layer: Layer) => 1 - conductivity(layer) / conductivity('glass');
  const glazings = sum('glazing', 'Glazing', [
    cover('air-at-the-glass', 'Still air of the room', layersOf('inside'), slower('inside')),
    cover('air-gap', 'Air between the panes', layersOf('gap'), slower('gap')),
    cover('air-outside-the-glass', 'Still air outside', layersOf('outside'), slower('outside')),
    cover('wall', 'Wall', [
      box('wall-top', 'Lintel', [-w, -h, w, -31 * cell]),
      box('wall-middle', 'Wall between', [-w, -3 * cell, w, 3 * cell]),
      box('wall-bottom', 'Sill', [-w, 31 * cell, w, h]),
    ]),
  ]);
  const ends = ([, top, , bottom]: Box, left: number, right: number): Box => [left, top, right, bottom];
  const room = cover(
    'room-air',
    'Room',
    windows.map(({ id, name, box: at }) => box(`room-${id}`, name, ends(at, -w, at[0]))),
  );
  const outside = cover(
    'outside-air',
    'Outside',
    windows.map(({ id, name, box: at }) => box(`outside-${id}`, name, ends(at, at[2], w))),
  );
  // So quick a pull that the room's air stays at its temperature; the outside air is held at its own.
  const pull = 400;
  const start = everywhere('starting-air', 'Starting air');
  const defaults = defaultGridDefinition('heat');
  const bounds = { min: -20, max: 25 };
  return {
    media: [glazings, room, outside, start],
    grid: {
      ...object('grid-heat-double-glazing-grid', 'Windows', 0.5, 0.5, 1),
      kind: 'grid',
      appearance: 'window',
      grid: {
        ...defaults,
        size,
        extent: { width, height },
        params: { ...defaults.params, diffusivity: 0.05 },
        inputs: {
          conductivity: { object: glazings.id, mapping: { gain: -1, min: 0, max: 1 } },
          held: { object: outside.id, mapping: { level: 0.5, scale: -10 } },
          cooling: { object: room.id, mapping: { gain: pull, max: pull, ambient: 20 } },
          initial: { object: start.id, mapping: { scale: 20 } },
          // Little stored heat, so the windows settle within seconds.
          capacity: { object: start.id, mapping: { gain: -0.65, min: 0.35, max: 1 } },
        },
      },
    },
    look: thermalLook(bounds),
    camera: { x: 0.46, y: 0.5, zoom: 0.92 },
    bounds,
  };
}
