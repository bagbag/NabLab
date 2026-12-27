import type { Blend } from '../fields/shape-field';
import type { Look } from '../looks';
import type { FieldGroupDefinition, FieldObjectDefinition } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { scalarObjectDefaults, type ShapeProducer } from './scalar-document';
import type { ScenePlay } from './scene-play';
import type { ObjectAppearance } from './scene-presentation';

const windGroup = 'Lattice Boltzmann grid';
export const windSceneCatalogue = [
  {
    id: 'grid-lbm-wind-tunnel',
    name: 'Wind tunnel',
    group: windGroup,
    description: 'Smoke streams over a wing. Orange air pushes, blue air pulls, and the arrows add both up.',
    tryThis: 'Tilt the wing. Past about 12 degrees it gains little lift and much more drag.',
    play: {
      sliders: [
        { label: 'Tilt', role: 'rotation', of: 'wing', range: [-6, 28], unit: '°' },
        { label: 'Wind speed', role: '@grid.wind', range: [0.2, 0.55], ends: ['breeze', 'gale'] },
      ],
    } satisfies ScenePlay,
  },
  {
    id: 'grid-lbm-karman',
    name: 'Kármán street',
    group: windGroup,
    description:
      'A post in the wind sheds one swirl after the other, clockwise in blue, the other way in orange. Each pulls the post a little to its side, and that beat makes a wire hum in the wind. You hear it 250 times as high as it beats here.',
    tryThis: 'Swap the post for a square, a plate or a wing. Make it bigger to slow the beat.',
    play: {
      choices: [
        {
          label: 'Shape',
          options: [
            { label: 'Circle', of: 'post-circle' },
            { label: 'Square', of: 'post-square' },
            { label: 'Plate', of: 'post-plate' },
            { label: 'Wing', of: 'post-wing' },
          ],
        },
      ],
      sliders: [
        { label: 'Size', role: 'size', of: 'post', range: [0.4, 2], ends: ['thin', 'thick'] },
        { label: 'Wind speed', role: '@grid.wind', range: [0.2, 0.55], ends: ['breeze', 'gale'] },
      ],
    } satisfies ScenePlay,
  },
  {
    id: 'grid-lbm-car',
    name: 'Drafting cars',
    group: windGroup,
    description:
      'A smooth car hides behind a box van. Orange air pushes on a nose, blue air sucks at a tail.',
    tryThis:
      'Put a smooth car in front and watch the front drag fall. Close behind the van, the car has almost no drag.',
    play: {
      choices: [
        {
          label: 'Front',
          options: [
            { label: 'Box van', of: 'front-van' },
            { label: 'Smooth car', of: 'front-smooth' },
          ],
        },
        {
          label: 'Rear',
          options: [
            { label: 'Box van', of: 'rear-van' },
            { label: 'Smooth car', of: 'rear-smooth' },
          ],
        },
      ],
      sliders: [],
    } satisfies ScenePlay,
  },
  {
    id: 'grid-lbm-spinning-ball',
    name: 'Curveball',
    group: windGroup,
    description:
      'A spinning ball drags the air around with it, and the air pushes back sideways: the Magnus effect.',
    tryThis: 'Spin the ball and watch it pull upward. Spin it fast enough and the swirls behind it stop.',
    play: {
      sliders: [{ label: 'Spin', role: '@grid.params.spin', range: [0, 2.5], ends: ['still', 'fast'] }],
    } satisfies ScenePlay,
  },
] as const;
export type WindSceneId = (typeof windSceneCatalogue)[number]['id'];

/** The wind of every scene in world units a second: smoke crosses the picture in about four seconds. */
export const windSpeed = 0.42;
/** Its speed in lattice units; changing both together keeps the steps a second. */
export const windLatticeSpeed = 0.1;
/** The road the cars stand on, in the world's y: the tunnel ends there. */
const roadY = 0.86;

type Scene = Readonly<{
  bodies: readonly FieldObjectDefinition[];
  /** Re = wind · length / viscosity; the length also scales the lift and drag coefficients. */
  length: number;
  reynolds: number;
  height?: number;
  /** Nodes per unit of length. */
  size?: number;
  params?: Readonly<Record<string, number>>;
  smagorinsky?: number;
  color: 'pressure' | 'swirl';
  /** The colour range, ± this: pressure in lattice units, swirl per second. */
  span: number;
  /** The heights the smoke enters between, and in how many lines. */
  smoke?: Readonly<{ from: number; to: number; lines: number }>;
  /** Off where the colour scale would cover a body in a small window. */
  legend?: false;
}>;

const group = (
  id: string,
  name: string,
  children: readonly FieldObjectDefinition[],
  options: Readonly<{
    x?: number;
    y?: number;
    rotation?: number;
    method?: 'union' | 'intersection';
    blend?: Blend;
    appearance?: ObjectAppearance;
    enabled?: boolean;
  }> = {},
): FieldGroupDefinition => ({
  ...scalarObjectDefaults(id),
  name,
  enabled: options.enabled ?? true,
  frame: { x: options.x ?? 0.5, y: options.y ?? 0.5, size: 1, rotation: options.rotation ?? 0 },
  motion: { mode: 'still' },
  kind: 'group',
  aggregate: {
    kind: 'scalar',
    method: options.method ?? 'union',
    units: 'world',
    gain: 1,
    offset: 0,
    blend: options.blend ?? { width: 0, profile: 'circular' },
  },
  memberMotion: { mode: 'still' },
  children,
  ...(options.appearance && { appearance: options.appearance }),
});

/** A shape at (x, y) from the middle of its group. */
const shape = (
  id: string,
  name: string,
  [x, y, size, rotation = 0]: readonly [number, number, number, number?],
  producer: ShapeProducer,
  options: Readonly<{ appearance?: ObjectAppearance; enabled?: boolean }> = {},
): FieldObjectDefinition => ({
  ...scalarObjectDefaults(id),
  name,
  frame: { x: 0.5 + x, y: 0.5 + y, size, rotation },
  motion: { mode: 'still' },
  kind: 'field',
  gain: 1,
  offset: 0,
  producer,
  ...options,
});
const circle: ShapeProducer = { kind: 'shape', shape: 'circle' };

/**
 * A wing shaped like a NACA 4412: a round nose, and a body that is the intersection of the upper surface, a circle tangent
 * to the nose that meets the flat lower surface at the trailing edge, and a box whose bottom edge is that surface. The
 * quarter chord is the middle of the group, so the group's rotation is the tilt; positive lifts the nose.
 */
function wing(
  id: string,
  chord: number,
  options: Readonly<{ x?: number; y?: number; rotation: number; enabled?: boolean }>,
) {
  const s = chord / 0.2;
  return group(
    id,
    'Wing',
    [
      shape(`${id}-nose`, 'Nose', [-0.042 * s, -0.003 * s, 0.008 * s], circle),
      group(
        `${id}-body`,
        'Body',
        [
          shape(`${id}-upper`, 'Upper surface', [0.0339 * s, 0.3715 * s, 0.3901 * s], circle),
          shape(`${id}-lower`, 'Lower surface', [0.0601 * s, -0.0126 * s, 0.015 * s, -0.0256], {
            kind: 'shape',
            shape: 'box',
            aspect: 6.83,
          }),
        ],
        { method: 'intersection', blend: { width: 0.002 * s, profile: 'circular' } },
      ),
    ],
    { ...options, blend: { width: 0.003 * s, profile: 'circular' }, appearance: 'wind-wing' },
  );
}

/** One place on the road and the vehicles that can stand there, nose to the wind, one switched on. */
function vehicle(id: string, name: string, x: number, shown: 'van' | 'car') {
  const piece =
    (kind: 'capsule' | 'box') =>
    (
      part: string,
      label: string,
      x: number,
      y: number,
      halfLength: number,
      halfHeight: number,
      rotation = 0,
    ) =>
      shape(`${id}-${part}`, label, [x, y, halfHeight, rotation], {
        kind: 'shape',
        shape: kind,
        aspect: halfLength / halfHeight,
      });
  const capsule = piece('capsule');
  const box = piece('box');
  // The gap under a vehicle stays open: in two dimensions wheels would dam the air, so they are only drawn.
  return group(
    id,
    name,
    [
      group(
        `${id}-van`,
        'Box van',
        [
          box('van-load', 'Load', 0.03, -0.1, 0.15, 0.076),
          capsule('van-cab', 'Cab', -0.115, -0.062, 0.065, 0.038),
          box('van-floor', 'Floor', 0.03, -0.037, 0.15, 0.013),
        ],
        { blend: { width: 0.02, profile: 'circular' }, appearance: 'wind-van', enabled: shown === 'van' },
      ),
      group(
        `${id}-smooth`,
        'Smooth car',
        [
          capsule('car-body', 'Body', 0, -0.047, 0.18, 0.023),
          capsule('car-cabin', 'Cabin', 0, -0.08, 0.07, 0.022),
          capsule('car-windscreen', 'Windscreen', -0.07, -0.068, 0.05, 0.012, -0.42),
          capsule('car-fastback', 'Fastback', 0.09, -0.074, 0.085, 0.014, 0.28),
        ],
        { blend: { width: 0.03, profile: 'circular' }, appearance: 'wind-car', enabled: shown === 'car' },
      ),
    ],
    { x, y: roadY },
  );
}

/** The width across the wind of the post and of the square and plate that can take its place. */
const postSize = 0.08;

const scenes: Readonly<Record<WindSceneId, () => Scene>> = {
  'grid-lbm-wind-tunnel': () => ({
    bodies: [wing('wing', 0.42, { x: 0.3, rotation: (8 * Math.PI) / 180 })],
    length: 0.42,
    reynolds: 3000,
    // The smoke looks the same as on 512 nodes, for less than half the work.
    size: 384,
    color: 'pressure',
    span: 0.01,
  }),
  'grid-lbm-karman': () => ({
    bodies: [
      group(
        'post',
        'Post',
        [
          shape('post-circle', 'Circle', [0, 0, postSize / 2], circle, { appearance: 'wind-post' }),
          shape(
            'post-square',
            'Square',
            [0, 0, postSize / 2],
            { kind: 'shape', shape: 'box', aspect: 1 },
            { appearance: 'wind-post', enabled: false },
          ),
          shape(
            'post-plate',
            'Plate',
            [0, 0, postSize / 2],
            { kind: 'shape', shape: 'capsule', aspect: 0.14 },
            { appearance: 'wind-post', enabled: false },
          ),
          wing('post-wing', 0.2, { rotation: 0.38, enabled: false }),
        ],
        { x: 0.06 },
      ),
    ],
    length: postSize,
    reynolds: 150,
    smagorinsky: 0,
    // A fifth fewer steps than at 0.1: the drag moves by 0.3%, the Strouhal number by 1%.
    params: { latticeSpeed: 0.125 },
    color: 'swirl',
    span: 22,
  }),
  'grid-lbm-car': () => ({
    bodies: [vehicle('front', 'Front', 0.18, 'van'), vehicle('rear', 'Rear', 0.98, 'car')],
    length: 0.36,
    reynolds: 4000,
    height: roadY,
    params: { road: 1 },
    color: 'pressure',
    span: 0.035,
    smoke: { from: 0.24, to: roadY - 0.006, lines: 40 },
    legend: false,
  }),
  'grid-lbm-spinning-ball': () => ({
    bodies: [
      group(
        'ball',
        'Ball',
        [shape('ball-shape', 'Ball', [0, 0, 0.08], circle, { appearance: 'wind-ball' })],
        {
          x: 0.24,
        },
      ),
    ],
    length: 0.16,
    reynolds: 200,
    smagorinsky: 0,
    // The surface moves up to 2.5 times as fast as the wind, so the wind is slower on the lattice, and the grid coarser for it.
    size: 384,
    params: { spin: 1, latticeSpeed: 0.06 },
    color: 'pressure',
    span: 0.006,
  }),
};

/** The tunnel's length: longer than a 16:9 picture is wide, so its two ends stay out of sight. */
const tunnelLength = 1.96;

/** The grid of a wind scene, the bodies in it, and its Look: smoke lines over what the air does. */
export function windSceneParts(
  id: WindSceneId,
): Readonly<{ grid: FieldObjectDefinition; obstacles: FieldObjectDefinition; look: Look }> {
  const scene = scenes[id]();
  const height = scene.height ?? 1;
  const obstacles = group('obstacles', 'Obstacles', scene.bodies);
  const definition = defaultGridDefinition('lbm');
  const quantity =
    scene.color === 'swirl'
      ? ({ from: 'subject-object', output: 'value' } as const)
      : ({ from: 'subject-object', kind: 'scalar', output: 'named', name: 'pressure' } as const);
  const left = 0.5 - tunnelLength / 2 + 0.05;
  const smoke = scene.smoke ?? { from: 0.01, to: height - 0.01, lines: 64 };
  return {
    obstacles,
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Lattice Boltzmann grid',
      appearance: 'wind-tunnel',
      frame: { x: 0.5, y: height / 2, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...definition,
        size: scene.size ?? 512,
        extent: { width: tunnelLength, height },
        reynoldsLength: scene.length,
        params: {
          ...definition.params,
          latticeSpeed: windLatticeSpeed,
          inflow: windSpeed,
          viscosity: (windSpeed * scene.length) / scene.reynolds,
          smagorinsky: scene.smagorinsky ?? definition.params.smagorinsky,
          ...scene.params,
        },
        inputs: { obstacles: { object: obstacles.id, mapping: { level: 0 } } },
      },
    },
    look: {
      layers: [
        { kind: 'field', quantity, draw: 'palette' },
        {
          kind: 'ribbons',
          follow: 'smoke',
          start: 'line',
          line: [
            [left, smoke.from],
            [left, smoke.to],
          ],
          count: smoke.lines,
          lifetime: 9,
          width: 2.4,
          opacity: 0.7,
          coloring: 'single',
          color: '#eaf2ff',
          glow: 0.12,
        },
      ],
      scales: [
        {
          quantity,
          palette: 'berlin',
          colorRange: 'fixed',
          fixedBounds: { min: -scene.span, max: scene.span },
        },
      ],
      effects: { bloom: { field: 0.12, line: 1.2, threshold: 0.35, spread: 26 } },
      frame: { objects: 'skins', readout: true, ...(scene.legend !== false && { legend: true }) },
    },
  };
}
