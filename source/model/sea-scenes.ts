import type { Look } from '../looks';
import type { FieldGroupDefinition, FieldObjectDefinition } from './field-document';
import type { FieldRef } from './field-output';
import { defaultGridDefinition } from './grid-field';
import { microphoneAt } from './microphone';
import { scalarObjectDefaults, type ShapeProducer } from './scalar-document';
import type { SceneSlider, ScenePlay } from './scene-play';

const swell: SceneSlider = {
  label: 'Swell',
  role: '@grid.params.swellHeight',
  range: [0, 0.02],
  ends: ['calm', 'stormy'],
};
const swellFrom: SceneSlider = {
  label: 'Swell direction',
  role: '@grid.params.swellDirection',
  range: [-45, 45],
  unit: '°',
};
const swellPeriod: SceneSlider = {
  label: 'Between waves',
  role: '@grid.params.swellPeriod',
  range: [0.5, 1.6],
  unit: 's',
};
const tide: SceneSlider = {
  label: 'Sea level',
  role: '@grid.params.seaLevel',
  range: [-0.015, 0.015],
  ends: ['low', 'high'],
};

/** Where the microphone of an open sea starts: over its middle. */
export const seaMicrophone = { x: 0.5, y: 0.5 } as const;

export const seaSceneCatalogue = [
  {
    id: 'water-island',
    fixed: ['coast'],
    name: 'Waves round a low island',
    group: 'Water',
    tryThis: 'Drag the reef to change where the swell breaks. Drag the microphone to a breaking wave.',
    play: { sliders: [swell, swellFrom, swellPeriod, tide] } satisfies ScenePlay,
  },
  {
    id: 'water-beach',
    fixed: ['coast'],
    name: 'Waves on a beach',
    group: 'Water',
    tryThis:
      'Drag the breakwater, the sandbar or a rock into the surf. Drag the microphone to where it breaks.',
    play: { sliders: [swell, swellFrom, swellPeriod, tide] } satisfies ScenePlay,
  },
  {
    id: 'water-rotating-tank',
    fixed: ['tank'],
    name: 'Rotating tank',
    group: 'Water',
    tryThis:
      'Watch each drop wind the dye into a whirl that stays. Slow the spin to still, and the waves just slosh across.',
    play: {
      sliders: [
        { label: 'Spin', role: '@grid.params.f0', range: [0, 8], ends: ['still', 'fast'] },
        { label: 'Drop size', role: '@grid.params.dropWidth', range: [0.04, 0.14], ends: ['small', 'large'] },
      ],
      drop: true,
    } satisfies ScenePlay,
  },
] as const;

export type SeaSceneId = (typeof seaSceneCatalogue)[number]['id'];

type Frame = Readonly<{ x: number; y: number; rotation?: number }>;

/**
 * A shape whose value is a bed height: `top` along its centre line (a circle's centre), falling `slope` per world unit
 * outwards. Its own outline, `half` from the centre, only gives the pointer something to hold.
 */
function bump(
  id: string,
  name: string,
  { x, y, rotation = 0 }: Frame,
  half: number,
  top: number,
  slope: number,
  length?: number,
): FieldObjectDefinition {
  const producer: ShapeProducer =
    length === undefined
      ? { kind: 'shape', shape: 'circle' }
      : { kind: 'shape', shape: 'capsule', aspect: length / 2 / half };
  return {
    ...scalarObjectDefaults(id),
    name,
    frame: { x, y, size: half, rotation },
    motion: { mode: 'still' },
    kind: 'field',
    gain: slope,
    offset: top / slope - half,
    producer,
  };
}

/** Land beyond a straight shoreline: a box whose near edge is the shore, rising `slope` per world unit inland. */
function shore(
  id: string,
  name: string,
  [left, right, from, to]: readonly [number, number, number, number],
  slope: number,
): FieldObjectDefinition {
  const half = (to - from) / 2;
  return {
    ...scalarObjectDefaults(id),
    name,
    frame: { x: (left + right) / 2, y: (from + to) / 2, size: half, rotation: 0 },
    motion: { mode: 'still' },
    kind: 'field',
    gain: slope,
    offset: 0,
    producer: { kind: 'shape', shape: 'box', aspect: (right - left) / 2 / half },
  };
}

/** The highest of several bed heights, rounded where they meet over `width` of height and bent by noise. */
function land(
  id: string,
  name: string,
  children: readonly FieldObjectDefinition[],
  width: number,
  warp?: Readonly<{ strength: number; scale: number }>,
): FieldGroupDefinition {
  return {
    ...scalarObjectDefaults(id),
    name,
    motion: { mode: 'still' },
    kind: 'group',
    memberMotion: { mode: 'still' },
    aggregate: {
      kind: 'scalar',
      method: 'union',
      units: 'world',
      gain: 1,
      offset: 0,
      blend: { width, profile: 'cubic' },
      // Speed 0: a coast that stands still.
      ...(warp && { warp: { ...warp, speed: 0 } }),
    },
    children,
  };
}

function bay(): FieldGroupDefinition {
  // Two shorelines, right and top, rounded into one curved bay; the headland is where the top one ends.
  const coast = land(
    'coast',
    'Coast',
    [
      shore('beach', 'Beach', [1.06, 2.6, -1.6, 2.6], 0.07),
      shore('north-shore', 'North shore', [0.45, 2.6, -1.6, 0.03], 0.1),
      bump('headland', 'Headland', { x: 0.36, y: -0.02, rotation: 0.35 }, 0.07, 0.04, 0.32, 0.3),
      bump('point', 'Point', { x: 0.98, y: 1.1, rotation: -0.5 }, 0.05, 0.022, 0.25, 0.22),
    ],
    0.03,
    { strength: 0.09, scale: 0.3 },
  );
  return {
    ...land(
      'ground',
      'Ground',
      [
        coast,
        bump('sandbar', 'Sandbar', { x: 0.84, y: 0.5, rotation: 1.35 }, 0.04, -0.005, 0.12, 0.4),
        bump('rock-a', 'Rock', { x: 0.27, y: 0.2 }, 0.03, 0.034, 1.1),
        bump('rock-b', 'Rock', { x: 0.2, y: 0.14 }, 0.02, 0.024, 1.1),
        bump('rock-c', 'Rock', { x: 0.6, y: 0.72 }, 0.03, 0.036, 1.1),
        bump('breakwater', 'Breakwater', { x: 0.84, y: 0.83, rotation: 0.9 }, 0.022, 0.03, 1.1, 0.24),
      ],
      0.004,
      { strength: 0.018, scale: 0.07 },
    ),
    appearance: 'beach',
  };
}

function atoll(): FieldGroupDefinition {
  const island = land(
    'coast',
    'Island',
    [
      bump('beach', 'Beach', { x: 0.5, y: 0.52, rotation: 0.4 }, 0.1, 0.012, 0.09, 0.3),
      bump('hill', 'Hill', { x: 0.52, y: 0.51, rotation: 0.4 }, 0.07, 0.03, 0.2, 0.22),
    ],
    0.012,
    { strength: 0.09, scale: 0.22 },
  );
  return {
    ...land(
      'ground',
      'Ground',
      [
        island,
        bump('reef', 'Reef', { x: 0.27, y: 0.68, rotation: 1.9 }, 0.03, -0.004, 0.16, 0.18),
        bump('rock-a', 'Rock', { x: 0.33, y: 0.33 }, 0.025, 0.03, 1.1),
      ],
      0.004,
      { strength: 0.018, scale: 0.07 },
    ),
    appearance: 'beach',
  };
}

/** Real water with its foam; Height, Depth and Speed are one Look away. */
const seaLook: Look = {
  layers: [{ kind: 'field', draw: 'sea' }],
  scales: [{ quantity: { from: 'view' }, palette: 'berlin' }],
  frame: { objects: 'skins', readout: true },
};

export type SeaScene = Readonly<{ objects: readonly FieldObjectDefinition[]; shown: FieldRef; look: Look }>;

/** A wide sea with open edges, in about the shape of a 16:9 view. */
function openSea(id: SeaSceneId, ground: FieldGroupDefinition, direction: number): SeaScene {
  const definition = defaultGridDefinition('shallow-water');
  const grid: FieldObjectDefinition = {
    ...scalarObjectDefaults(`${id}-grid`),
    name: 'Water grid',
    motion: { mode: 'still' },
    kind: 'grid',
    grid: {
      ...definition,
      extent: { width: 2.1, height: 1.16 },
      edges: 'open',
      params: {
        ...definition.params,
        depthMargin: 0.03,
        dropWidth: 0.03,
        advection: 1,
        drag: 0.01,
        swellHeight: 0.01,
        swellPeriod: 0.8,
        swellDirection: direction,
      },
      inputs: { ground: { object: ground.id, mapping: { level: 0, scale: 1, deepest: 0.075 } } },
    },
  };
  return {
    objects: [grid, ground, microphoneAt(seaMicrophone.x, seaMicrophone.y)],
    shown: { object: grid.id, output: 'value' },
    look: seaLook,
  };
}

/** Shallow water in a round tank that spins once in 2.5 s; the camera turns with it. */
function rotatingTank(id: SeaSceneId): SeaScene {
  const definition = defaultGridDefinition('shallow-water');
  const tank: FieldObjectDefinition = {
    ...scalarObjectDefaults('tank'),
    name: 'Tank',
    frame: { x: 0.5, y: 0.5, size: 0.52, rotation: 0 },
    motion: { mode: 'still' },
    kind: 'field',
    gain: -1,
    offset: 0,
    producer: { kind: 'shape', shape: 'circle' },
    appearance: 'turntable',
  };
  const grid: FieldObjectDefinition = {
    ...scalarObjectDefaults(`${id}-grid`),
    name: 'Water grid',
    motion: { mode: 'still' },
    kind: 'grid',
    grid: {
      ...definition,
      size: 384,
      extent: { width: 1.16, height: 1.16 },
      edges: 'reflect',
      params: {
        ...definition.params,
        depthMargin: 0.04,
        dropWidth: 0.08,
        f0: 5,
        advection: 1,
        drag: 0.02,
        dye: 1,
        dropEvery: 2.5,
      },
      // The bed climbs from the floor to the waterline within four cells: a wall.
      inputs: { ground: { object: tank.id, mapping: { level: 0, scale: 10, deepest: 0.1 } } },
    },
  };
  return { objects: [grid, tank], shown: { object: grid.id, output: 'value' }, look: seaLook };
}

export function seaScene(id: SeaSceneId): SeaScene {
  switch (id) {
    case 'water-beach':
      return openSea(id, bay(), -14);
    case 'water-island':
      return openSea(id, atoll(), -8);
    case 'water-rotating-tank':
      return rotatingTank(id);
  }
}
