import type { Look } from '../looks';
import { airScale } from './air';
import type { FieldDocument, FieldObjectDefinition } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { combine, object, type HeatScene } from './heat-shapes';
import { unitPace } from './house-unit';
import type { ScenePlay } from './scene-play';
import { windowResistance } from './window-scene';

/** The °C of a house's air for its grid's temperature, which holds from −1 to 2; the walls keep 20 °C. */
export const houseCelsius = { zero: 20, perUnit: 40 } as const;

/** From left to right and from the ground up, in metres from the foot of the house's left-hand wall. */
export type Metres = readonly [left: number, right: number, from: number, to: number];

/**
 * The house in metres. A cell is 3.125 cm and walls are 8 cells thick on whole blocks of 8 nodes, which the coarse
 * pressure correction (grid-fluid.wgsl) needs to keep the air of two rooms apart.
 */
export const houseLayout = {
  /** The air the grid holds: 4.5 m on both sides of the house and up to 12 m. */
  air: { left: -4.5, right: 15.5, top: 12 },
  width: 11,
  /** Metres of house behind and before the cut, which turn its flat picture into rooms and m³. */
  depth: 4,
  wall: 0.25,
  storeys: [
    { floor: 0, ceiling: 2.5 },
    { floor: 2.75, ceiling: 5.25 },
  ],
  stairs: [4.75, 6.25],
  roof: { left: -0.4, right: 11.4, eaves: 5.5, ridge: 8.6 },
  /**
   * The stove stands in the kitchen, lower than the window, and its pipe leaves the house under the sill. The chimney
   * stands clear of the wall: in section one on the wall, or in the house, would shut the window off from the open air.
   */
  chimney: { left: 12, right: 12.75, flue: [12.25, 12.5], top: 9.25 },
  stove: { left: 9.5, top: 1, fire: [9.75, 10.5, 0.25, 0.75], pipe: [10.5, 12.25, 0.25, 0.75] },
  /** Where steam rises: the shower's water and the pot on the hob. */
  shower: [7.1, 7.475, 3.5, 4.5],
  pot: [7.225, 7.6, 1.125, 1.25],
  /** Doors end this far above the floor, wider than a real one's gap, so that a few cells of air pass. */
  underDoor: 0.125,
  /**
   * The ventilation unit in the attic, larger than a real one, and its openings: fresh air comes in through the roof
   * and out in living room and bedroom; stale air goes from kitchen and bath through the roof farther along.
   */
  unit: {
    box: [4.2, 6.8, 5.78, 7.6],
    ports: {
      living: [0.75, 1, 2.375, 2.5],
      bedroom: [0.75, 1, 5.125, 5.25],
      kitchen: [10, 10.25, 2.375, 2.5],
      bath: [9.25, 9.5, 5.125, 5.25],
      intake: [3.5, 3.75, 7.875, 8.125],
      exhaust: [7.25, 7.5, 7.875, 8.125],
    },
  },
} as const;

/** What a room shows, and the air it is measured over. */
export const houseRooms = [
  { id: 'living', name: 'Living room', air: [0.25, 4.5, 0, 2.5] },
  { id: 'kitchen', name: 'Kitchen', air: [6.5, 10.75, 0, 2.5] },
  { id: 'bedroom', name: 'Bedroom', air: [0.25, 4.5, 2.75, 5.25] },
  { id: 'bath', name: 'Bath', air: [6.5, 10.75, 2.75, 5.25] },
] as const satisfies readonly Readonly<{ id: string; name: string; air: Metres }>[];
/** All its air, the stairwell included, in m² of the picture. */
export const houseArea = 10.5 * 5;

const { inside, glass, gap, outside } = windowResistance;
/** How much of the way from the room's to the outside temperature the face of two panes in a room is. */
const paneCold = inside / (inside + 2 * glass + gap + outside);
/**
 * The cold faces that water settles on: the line of each, and the way from them into the
 * room. The corner under the attic is badly insulated.
 */
export const houseColdFaces = [
  { id: 'window-living', line: [0.25, 0.25, 1, 2.25], into: [1, 0], cold: paneCold },
  { id: 'window-kitchen', line: [10.75, 10.75, 1, 2.25], into: [-1, 0], cold: paneCold },
  { id: 'window-bedroom', line: [0.25, 0.25, 3.75, 5], into: [1, 0], cold: paneCold },
  { id: 'corner', line: [0.25, 0.75, 5.25, 5.25], into: [0, -1], cold: 0.4 },
] as const satisfies readonly Readonly<{
  id: string;
  line: Metres;
  into: readonly [right: number, up: number];
  cold: number;
}>[];
/** What steams by a click, each a setting of the grid. */
export const houseSteam = [
  { id: 'shower', name: 'shower', at: [7, 8.35, 2.8, 4.75] },
  { id: 'pot', name: 'pot', at: [7.1, 7.7, 0.85, 1.3] },
] as const satisfies readonly Readonly<{ id: string; name: string; at: Metres }>[];

/** What opens and shuts, each an obstacle that is there while it is shut. */
export const houseOpenings = [
  { id: 'window-living', kind: 'window', name: 'Living-room window', gap: [0, 0.25, 1, 2.25] },
  { id: 'window-kitchen', kind: 'window', name: 'Kitchen window', gap: [10.75, 11, 1, 2.25] },
  { id: 'window-bedroom', kind: 'window', name: 'Bedroom window', gap: [0, 0.25, 3.75, 5] },
  { id: 'door-living', kind: 'door', name: 'Living-room door', gap: [4.5, 4.75, 0, 2] },
  { id: 'door-kitchen', kind: 'door', name: 'Kitchen door', gap: [6.25, 6.5, 0, 2] },
  { id: 'door-bedroom', kind: 'door', name: 'Bedroom door', gap: [4.5, 4.75, 2.75, 4.75] },
  { id: 'door-bath', kind: 'door', name: 'Bath door', gap: [6.25, 6.5, 2.75, 4.75] },
  { id: 'chimney-flap', kind: 'flap', name: 'Chimney flap', gap: [12.25, 12.5, 3, 3.25] },
] as const satisfies readonly Readonly<{ id: string; kind: string; name: string; gap: Metres }>[];
export type HouseOpening = (typeof houseOpenings)[number];
export const stoveFire = 'stove-fire';

const metres = 10;
/** The air moves in true time at its real speeds. */
const real = airScale(metres);
const size = 320;
/** The nodes lie half a cell off the metres' own marks, so that no edge falls on a node. */
const half = 0.5 / size;
const { air } = houseLayout;
/** The house's foot in world units, and back again. */
const foot = { x: 0.5 - (air.right + air.left) / 2 / metres, y: 0.5 + air.top / 2 / metres };
export const houseSpot = (x: number, up: number) => ({ x: foot.x + x / metres, y: foot.y - up / metres });
export const houseMetres = metres;

const piece = (
  id: string,
  name: string,
  shape: 'box' | 'triangle',
  [left, right, from, to]: Metres,
): FieldObjectDefinition => {
  const middle = houseSpot((left + right) / 2, (from + to) / 2);
  return {
    ...object(id, name, middle.x + half, middle.y + half, (to - from) / 2 / metres),
    kind: 'field',
    producer: { kind: 'shape', shape, aspect: (right - left) / (to - from) },
    gain: 1,
    offset: 0,
  };
};
const union = (id: string, name: string, pieces: readonly FieldObjectDefinition[]) =>
  combine(id, name, pieces, {
    kind: 'scalar',
    method: 'union',
    units: 'world',
    gain: 1,
    offset: 0,
    blend: { width: 0, profile: 'circular' },
  });

/** The walls round the openings of a line of the house, from `from` up to `to`. */
const wallPieces = (id: string, name: string, x: readonly [number, number], from: number, to: number) => {
  const gaps = houseOpenings
    .filter(({ kind, gap }) => kind !== 'flap' && gap[0] === x[0] && gap[2] >= from && gap[3] <= to)
    .map(({ gap }) => gap)
    .toSorted((a, b) => a[2] - b[2]);
  const ends = [from, ...gaps.flatMap((gap) => [gap[2], gap[3]]), to];
  return Array.from({ length: ends.length / 2 }, (_, k) => [ends[2 * k], ends[2 * k + 1]] as const)
    .filter(([low, high]) => high > low)
    .map(([low, high], k) => piece(`${id}-${k + 1}`, name, 'box', [...x, low, high]));
};
const { roof, chimney, stove } = houseLayout;
const [flueLeft, flueRight] = chimney.flue;
const [pipeStart, , pipeLow, pipeHigh] = stove.pipe;
const shell = [
  ...wallPieces('wall-left', 'Outer wall, left', [0, 0.25], 0, 5.5),
  ...wallPieces('wall-right', 'Outer wall, right', [10.75, 11], stove.top, 5.5),
  ...wallPieces('wall-stairs-left', 'Wall of the stairwell, left', [4.5, 4.75], 0, 5.25),
  ...wallPieces('wall-stairs-right', 'Wall of the stairwell, right', [6.25, 6.5], 0, 5.25),
  piece('floor-left', 'Floor, left', 'box', [0, 4.75, 2.5, 2.75]),
  piece('floor-right', 'Floor, right', 'box', [6.25, 11, 2.5, 2.75]),
  piece('ceiling', 'Ceiling', 'box', [0, 11, 5.25, 5.5]),
  piece('roof', 'Roof', 'triangle', [roof.left, roof.right, roof.eaves, roof.ridge]),
  piece('chimney-left', 'Chimney, left', 'box', [chimney.left, flueLeft, pipeHigh, chimney.top]),
  piece('chimney-right', 'Chimney, right', 'box', [flueRight, chimney.right, 0, chimney.top]),
  piece('stove-top', 'Stove and its pipe, top', 'box', [stove.left, flueLeft, pipeHigh, stove.top]),
  piece('stove-bottom', 'Stove, bottom', 'box', [stove.left, pipeStart, 0, stove.fire[2]]),
  piece('chimney-foot', 'Foot of the chimney', 'box', [pipeStart, flueRight, 0, pipeLow]),
];

const allShut = houseOpenings.filter(({ kind }) => kind !== 'door').map(({ id }) => id);
const allThings = [...houseOpenings.map(({ id }) => id), stoveFire];
const doors = houseOpenings.filter(({ kind }) => kind === 'door').map(({ id }) => id);
/** Everything shut but what is named and the inner doors, the fire out and no ventilation unit. */
const start = (
  label: string,
  open: readonly string[],
  outside: number,
  wind: number,
  tryThis: string,
  lit = false,
) => ({
  label,
  on: [...allShut.filter((id) => !open.includes(id)), ...(lit ? [stoveFire] : [])],
  sets: {
    '@grid.params.outside': outside,
    '@input:vents.mapping.speed': real.speed(wind),
    '@grid.params.unit': 0,
    '@grid.params.shower': 0,
    '@grid.params.pot': 0,
  },
  tryThis,
});
/** Air from a machine, behind shut windows and doors: it finds its way under the doors. */
const machine = {
  label: 'Ventilation unit',
  on: [...allShut, ...doors],
  sets: {
    '@grid.params.outside': 0,
    '@input:vents.mapping.speed': 0,
    '@grid.params.unit': 1,
    '@grid.params.shower': 0,
    '@grid.params.pot': 0,
    '@grid.params.fan': 120,
    '@grid.params.recovery': 1,
  },
  tryThis: `Fresh air enters left, stale leaves right, ${unitPace} times too fast. Switch heat recovery off: more heat is lost.`,
};
const starts = [
  start(
    'One window',
    [],
    0,
    0,
    'Click the living-room window at the left: cold fresh air runs in below, stale air leaves above.',
  ),
  start(
    'Draught',
    ['window-living', 'window-kitchen'],
    15,
    4,
    'Wind blows through both windows. Click one of them shut and the draught is gone.',
  ),
  start(
    'Up the stairs',
    ['window-living', 'window-bedroom'],
    0,
    0,
    'Cold air comes in below, warm air climbs the stairs and leaves above. Make it hotter outside than in and it turns round.',
  ),
  start(
    'Stove and chimney',
    ['window-living', 'chimney-flap'],
    5,
    0,
    'The fire draws fresh air through the whole house. Click the window shut: no air follows the smoke and the draught stops.',
    true,
  ),
  machine,
];

const withUnit = { role: '@grid.params.unit', value: 1 } as const;
const withoutUnit = { role: '@grid.params.unit', value: 0 } as const;

export const houseSceneId = 'house-airing';
export type HouseSceneId = typeof houseSceneId;
export const houseSceneCatalogue = {
  id: houseSceneId,
  name: 'Airing a house',
  group: 'Air and smoke',
  fixed: [
    'house-walls',
    'house-indoors',
    'house-fire',
    'house-wind',
    ...shell.map(({ id }) => id),
    ...allThings,
    'indoors-house',
    'indoors-pipe',
    'indoors-chimney',
    'wind-strip',
  ],
  description:
    'A house cut open. Its air starts stale; what comes in from outside is fresh, and each room counts how much of its air has been replaced. Warm air is lighter than cold: the taller the way from a low opening to a high one and the greater the difference in temperature, the harder it pulls. Wind pushes on one side and pulls on the other. The air moves at its real speeds, but in a flat picture every window, door and chimney is a slot as deep as the house, so it airs several times faster than a real one, and the stove burns far more. The walls keep 20 °C and warm the air again within a minute. Doors end 12 cm above the floor.',
  tryThis: 'Click windows, doors and the chimney flap to open or shut them. Shower and pot make steam.',
  play: {
    choices: [{ label: 'Start with', among: allThings, options: starts, replay: true }],
    sliders: [
      { label: 'Outside', role: '@grid.params.outside', range: [-15, 35], unit: '°C' },
      {
        label: 'Wind',
        role: '@input:vents.mapping.speed',
        range: [0, real.speed(8)],
        times: real.metresPerSecond,
        unit: 'm/s',
        when: withoutUnit,
      },
      { label: 'Humidity outside', role: '@grid.params.humidity', range: [20, 100], unit: '%' },
      { label: 'Fan', role: '@grid.params.fan', range: [60, 300], unit: 'm³/h', when: withUnit },
    ],
    switches: [
      { label: 'Heat recovery', role: '@grid.params.recovery', when: withUnit },
      { label: 'Fire in the stove', of: stoveFire, when: withoutUnit },
    ],
  } satisfies ScenePlay,
} as const;

const stale = { from: 'subject-object', output: 'named', kind: 'scalar', name: 'stale' } as const;

export function houseScene(): HeatScene {
  const grid = `${houseSceneId}-grid`;
  const defaults = defaultGridDefinition('house');
  const [opening] = starts;
  const shut = new Set<string>(opening.on);
  const walls = union('house-walls', 'Walls and what is shut', [
    ...shell,
    ...houseOpenings.map(({ id, name, kind, gap }) => ({
      ...piece(id, `${name}, shut`, 'box', [
        gap[0],
        gap[1],
        gap[2] + (kind === 'door' ? houseLayout.underDoor : 0),
        gap[3],
      ]),
      enabled: shut.has(id),
    })),
  ]);
  const indoors = union('house-indoors', 'Indoors', [
    piece('indoors-house', 'Rooms', 'box', [0, 11, -1, 5.25]),
    piece('indoors-pipe', 'Inside the pipe', 'box', [11, chimney.right, 0, stove.top]),
    piece('indoors-chimney', 'Inside the chimney', 'box', [chimney.left, chimney.right, 0, chimney.top]),
  ]);
  const fire = union('house-fire', 'Stove', [
    { ...piece(stoveFire, 'Fire', 'box', stove.fire), enabled: false },
  ]);
  const wind = union('house-wind', 'Wind', [
    piece('wind-strip', 'Where the wind comes from', 'box', [air.left - 1, air.left + 1, -1, air.top + 1]),
  ]);
  const look: Look = {
    layers: [
      { kind: 'field', quantity: stale, draw: 'palette' },
      {
        kind: 'ribbons',
        coloring: 'single',
        color: '#33566b',
        opacity: 0.35,
        count: 900,
        tail: 90,
        lifetime: 6,
      },
    ],
    scales: [
      { quantity: stale, palette: 'fresh-stale', colorRange: 'fixed', fixedBounds: { min: 0, max: 1 } },
    ],
    frame: { objects: 'skins' },
  };
  return {
    media: [walls, indoors, fire, wind],
    grid: {
      ...object(grid, 'House air', 0.5, 0.5, 1),
      kind: 'grid',
      appearance: 'house',
      grid: {
        ...defaults,
        size,
        extent: { width: (air.right - air.left) / metres, height: air.top / metres },
        params: {
          ...defaults.params,
          outside: opening.sets['@grid.params.outside'],
          stirSpeed: real.speed(2),
          dropWidth: 0.04,
          // Per unit of temperature, `houseCelsius.perUnit`, at the lift a kelvin gives.
          buoyancy: houseCelsius.perUnit * real.lift(1, 293),
        },
        inputs: {
          obstacles: { object: walls.id, mapping: { level: 0 } },
          vents: { object: wind.id, mapping: { speed: 0, direction: 0 } },
          indoors: { object: indoors.id, mapping: { mixing: 1 } },
          heat: { object: fire.id, mapping: { rate: 3 } },
        },
      },
    },
    look,
    camera: { x: 0.44, y: 0.63, zoom: 0.94 },
    bounds: { min: 5, max: 35 },
    wind: true,
  };
}

const enabledIn = (document: FieldDocument, group: string) => {
  const found = document.root.children.find(({ id }) => id === group);
  return new Set(
    found?.kind === 'group' ? found.children.filter(({ enabled }) => enabled).map(({ id }) => id) : [],
  );
};
/** Which openings are open now, by their ids. */
export function openIn(document: FieldDocument): ReadonlySet<string> {
  const shut = enabledIn(document, 'house-walls');
  return new Set(houseOpenings.map(({ id }) => id).filter((id) => !shut.has(id)));
}
export const isLit = (document: FieldDocument) => enabledIn(document, 'house-fire').has(stoveFire);
