import { defaultGridDefinition } from './grid-field';
import { box, cover, disc, object, sum, type Box, type HeatScene } from './heat-shapes';
import type { ScenePlay } from './scene-play';

/** The fastest air the fan gives, in world units a second. */
export const fullFan = 0.8;
export const chipSceneCatalogue = {
  id: 'grid-heat-sink-fins',
  name: 'Chip with a fan',
  group: 'Reaction-diffusion grid',
  fixed: ['cooler', 'chip', 'board', 'pipes', 'chip-power'],
  description:
    'A computer chip under its cooler, cut open and seen by a thermal camera that also sees the air. Pipes carry the heat up to the fins, and the wind between the fins carries it away. From 95 °C on the chip slows itself down. Not to scale: the metal holds far less heat than real metal, so it warms in seconds.',
  tryThis:
    'Drag the ball of dust in front of the fins: less air gets through and the chip gets hot. Or pull the fan away.',
  play: {
    choices: [
      {
        label: 'Fins',
        options: [
          { label: 'Few', of: 'fins-few' },
          { label: 'Many', of: 'fins-many' },
          { label: 'Too many', of: 'fins-crowd' },
        ],
      },
    ],
    sliders: [
      { label: 'Load', role: '@input:source.mapping.power', range: [10, 200], unit: 'W' },
      {
        label: 'Fan',
        role: '@input:fan.mapping.speed',
        range: [0, fullFan],
        unit: '%',
        times: 100 / fullFan,
      },
    ],
  } satisfies ScenePlay,
} as const;

/** Nodes to a world unit. */
const size = 240;
const cell = 1 / size;
/** Holds the nodes from `left` and `top` up to but not `right` and `bottom`: its edges lie halfway between nodes. */
const cells = (...[left, top, right, bottom]: Box): Box => [
  (left - 0.5) * cell,
  (top - 0.5) * cell,
  (right - 0.5) * cell,
  (bottom - 0.5) * cell,
];
/** The cooler's middle, and half its fins' length. */
const [middle, half] = [-36, 54];
const stack = { top: -60, height: 123, thick: 3 } as const;
/** `count` fins spread evenly over the same height. */
const fins = (count: number) =>
  Array.from({ length: count }, (_, k) => {
    const top = stack.top + (k * (stack.height - stack.thick)) / (count - 1);
    return cells(middle - half, top, middle + half, top + stack.thick);
  });
const chip = cells(middle - 28, 92, middle + 28, 98);
/** In world units from the middle of the grid; temperatures are in °C. */
export const chipLayout = {
  fins: { 'fins-few': fins(7), 'fins-many': fins(13), 'fins-crowd': fins(25) },
  pipes: [-27, 27].map((x) => cells(middle + x - 4, stack.top, middle + x + 4, 92)),
  base: cells(middle - 36, 80, middle + 36, 92),
  chip,
  board: cells(-240, 98, 240, 106),
  fan: cells(middle - half - 16, stack.top - 4, middle - half - 2, stack.top + stack.height + 4),
  dust: { x: 96 * cell, y: 60 * cell, radius: 22 * cell },
  width: 480 * cell,
  height: 212 * cell,
  room: 20,
  /** The computer already runs: its metal starts as warm as the default settings leave it. */
  running: 67,
  /** Where the air is read as it leaves the fins. */
  out: { x: (middle + half + 16) * cell, y: 0 },
  /** From here on a chip slows itself down to stay whole. */
  tooHot: 95,
} as const;

export function chipScene(): HeatScene {
  const { pipes, base, board, fan, dust, width, height, room, running, tooHot } = chipLayout;
  const stacks = Object.entries(chipLayout.fins).map(([id, boxes]) => ({
    ...cover(
      id,
      `${boxes.length} fins`,
      boxes.map((at, k) => box(`${id}-${k + 1}`, `Fin ${k + 1}`, at)),
    ),
    enabled: id === 'fins-many',
  }));
  // What each solid conducts as a share of the metal.
  const solids = sum('solids', 'Solid things', [
    sum('cooler', 'Cooler', [...stacks, cover('cooler-base', 'Base', [box('base', 'Base plate', base)])]),
    cover('chip', 'Chip', [box('chip-die', 'Chip', chip)]),
    cover('board', 'Board', [box('board-plate', 'Board', board)], 0.004),
    cover('dust', 'Dust', [disc('dust-ball', 'Dust', 0.5 + dust.x, 0.5 + dust.y, dust.radius)], 0.02),
  ]);
  const behind = cover('pipes', 'Heat pipes', [
    ...pipes.map((at, k) => box(`pipe-${k + 1}`, `Pipe ${k + 1}`, at)),
    box('pipe-foot', 'Pipes in the base', base),
  ]);
  const area = (chip[2] - chip[0]) * (chip[3] - chip[1]);
  const power = cover('chip-power', 'Power', [box('chip-power-die', 'Chip', chip)], 1 / area);
  const wind = box('fan', 'Fan', fan);
  const blow = cover('wind', 'Wind of the fan', [wind]);
  const defaults = defaultGridDefinition('air');
  const bounds = { min: room, max: 100 };
  const temperature = { object: 'grid-heat-sink-fins-grid', output: 'value' } as const;
  return {
    media: [solids, behind, power, blow],
    grid: {
      ...object('grid-heat-sink-fins-grid', 'Air and heat', 0.5, 0.5, 1),
      kind: 'grid',
      appearance: 'heat-sink',
      grid: {
        ...defaults,
        size,
        extent: { width, height },
        params: { ...defaults.params, room, start: running },
        inputs: {
          solids: { object: solids.id, mapping: { conductivity: 75 } },
          behind: { object: behind.id, mapping: { conductivity: 75 } },
          source: { object: power.id, mapping: { power: 100, limit: tooHot } },
          fan: { object: blow.id, mapping: { speed: fullFan / 2, direction: 0 } },
        },
      },
    },
    look: {
      layers: [
        { kind: 'field', quantity: temperature, draw: 'palette' },
        { kind: 'ribbons', follow: 'true', coloring: 'single', color: '#cfe6ff', opacity: 0.4, count: 900 },
      ],
      scales: [
        { quantity: temperature, palette: 'thermal-camera', colorRange: 'fixed', fixedBounds: bounds },
      ],
      frame: { objects: 'skins', readout: true },
    },
    wind: true,
    camera: { x: 0.44, y: 0.49, zoom: 1.08 },
    bounds,
  };
}
