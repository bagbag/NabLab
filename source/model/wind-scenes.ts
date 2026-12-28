import type { Blend } from '../fields/shape-field';
import type { Look } from '../looks';
import type { FieldGroupDefinition, FieldObjectDefinition } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { wingTilts } from './naca-wing';
import { scalarObjectDefaults, type ShapeProducer } from './scalar-document';
import type { ScenePlay } from './scene-play';
import type { ObjectAppearance } from './scene-presentation';
import { smokeRakes, windLab } from './wind-lab';

const windGroup = 'Wind and liquids';
export const windSceneCatalogue = [
  {
    id: 'grid-lbm-wind-tunnel',
    name: 'Wind tunnel',
    group: windGroup,
    description:
      'A wing section bolted to a balance, 41 threads of smoke, 27 pressure holes. Blue air pulls on the skin, red air presses, and the balance adds both up to lift and drag. Past about 17 degrees the air leaves the upper side.',
    tryThis:
      'Tilt the wing and hold it still until the balance has measured it. Then find the tilt that lifts most for its drag.',
    play: {
      sliders: [
        {
          label: 'Tilt',
          role: '@grid.params.tilt',
          range: [wingTilts.min, wingTilts.max],
          unit: '°',
        },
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
    tryThis: 'Swap the post for a square, plate or wing. A bigger one beats slower.',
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
      'An Ahmed body, the plain car model that wind tunnels all over the world compare themselves with, follows a panel van on a moving belt. The balance weighs the drag of each.',
    tryThis: 'Wait for the mean, then take the car in front away and measure again.',
    play: {
      choices: [
        {
          label: 'Front',
          options: [
            { label: 'Panel van', of: 'front-van' },
            { label: 'Ahmed body', of: 'front-ahmed' },
          ],
        },
        {
          label: 'Rear',
          options: [
            { label: 'Panel van', of: 'rear-van' },
            { label: 'Ahmed body', of: 'rear-ahmed' },
          ],
        },
      ],
      switches: [{ label: 'Car in front', of: 'front' }],
      sliders: [],
    } satisfies ScenePlay,
  },
  {
    id: 'grid-lbm-spinning-ball',
    name: 'Curveball',
    group: windGroup,
    description:
      'A spinning ball drags the air around with it, and the air pushes back sideways: the Magnus effect.',
    tryThis: 'Spin the ball and watch it pull up. Spin fast and the swirls stop.',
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
const roadY = windLab.floor;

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
  /** What colours the air and its range, ± `span`: pressure in lattice units, swirl per second. The laboratory shows only smoke. */
  color?: Readonly<{ of: 'pressure' | 'swirl'; span: number }>;
  /** The heights the smoke enters between, and in how many lines. */
  smoke?: Readonly<{ from: number; to: number; lines: number }>;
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
  options: Readonly<{ appearance?: ObjectAppearance; enabled?: boolean; offset?: number }> = {},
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

/** All that lies on the near side of a straight cut through (x, y): a box far larger than any car, turned to face along `turn`. */
const beyond = (id: string, name: string, x: number, y: number, turn: number) =>
  shape(id, name, [x - Math.cos(turn), y - Math.sin(turn), 1, turn], {
    kind: 'shape',
    shape: 'box',
    aspect: 1,
  });
/** A box with rounded edges by its middle, half its length and height, and the radius. */
const rounded = (
  id: string,
  name: string,
  x: number,
  y: number,
  halfLength: number,
  halfHeight: number,
  radius: number,
) =>
  shape(
    id,
    name,
    [x, y, halfHeight - radius],
    { kind: 'shape', shape: 'box', aspect: (halfLength - radius) / (halfHeight - radius) },
    { offset: radius },
  );
/** The Ahmed body is 1.044 m long; the model 0.34. */
const ahmedScale = 0.34 / 1.044;

/**
 * One place on the road and the models that can stand there, nose to the wind, one switched on: a plain panel van and the
 * Ahmed body with its rear slanted by 25 degrees (Ahmed, Ramm and Faltin, SAE 840300, 1984). fields/field-wind.wgsl draws the
 * same shapes.
 */
function vehicle(id: string, name: string, x: number, shown: 'van' | 'ahmed') {
  const k = ahmedScale;
  // The gap under a car stays open: in two dimensions wheels or feet would dam the air, so they are only drawn.
  return group(
    id,
    name,
    [
      group(
        `${id}-van`,
        'Panel van',
        [
          rounded(`${id}-van-hull`, 'Hull', 0, -0.0885, 0.18, 0.0665, 0.012),
          group(`${id}-van-nose`, 'Nose', [
            beyond(`${id}-van-windscreen`, 'Windscreen', -0.15, -0.085, Math.atan2(-0.541, -0.841)),
            beyond(`${id}-van-bonnet`, 'Bonnet', -0.15, -0.085, Math.atan2(-0.917, -0.4)),
          ]),
        ],
        { method: 'intersection', appearance: 'wind-van', enabled: shown === 'van' },
      ),
      group(
        `${id}-ahmed`,
        'Ahmed body',
        [
          rounded(`${id}-ahmed-hull`, 'Hull', 0.25 * k, -0.194 * k, 0.772 * k, 0.144 * k, 0.1 * k),
          beyond(`${id}-ahmed-base`, 'Base', 0.522 * k, 0, 0),
          beyond(`${id}-ahmed-slant`, 'Slant', 0.522 * k, -0.244 * k, (-65 * Math.PI) / 180),
        ],
        { method: 'intersection', appearance: 'wind-ahmed', enabled: shown === 'ahmed' },
      ),
    ],
    { x, y: roadY },
  );
}

/** The width across the wind of the post and of the square and plate that can take its place. */
const postSize = 0.08;

const scenes: Readonly<Record<WindSceneId, () => Scene>> = {
  'grid-lbm-wind-tunnel': () => ({
    // The wing belongs to the tunnel (model/naca-wing.ts). It opens below the best tilt, which is to be found.
    bodies: [],
    length: 0.3,
    reynolds: 10_000,
    height: windLab.floor,
    // Its lift and drag were measured on these nodes.
    size: 384,
    params: { chord: 0.3, tilt: 4 },
    smoke: smokeRakes.wing,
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
    color: { of: 'swirl', span: 22 },
  }),
  'grid-lbm-car': () => ({
    bodies: [vehicle('front', 'Front', 0.2, 'van'), vehicle('rear', 'Rear', 0.74, 'ahmed')],
    length: 0.36,
    reynolds: 4000,
    height: roadY,
    params: { road: 1 },
    smoke: smokeRakes.cars,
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
    color: { of: 'pressure', span: 0.006 },
  }),
};

/** The tunnel's length: longer than a 16:9 picture is wide, so its two ends stay out of sight. */
const tunnelLength = 1.96;

/** The grid of a wind scene, the bodies in it, and its Look: smoke lines over what the air does. */
export function windSceneParts(
  id: WindSceneId,
): Readonly<{ grid: FieldObjectDefinition; obstacles?: FieldObjectDefinition; look: Look }> {
  const scene = scenes[id]();
  const height = scene.height ?? 1;
  const obstacles = scene.bodies.length ? group('obstacles', 'Obstacles', scene.bodies) : undefined;
  const definition = defaultGridDefinition('lbm');
  const quantity =
    scene.color?.of === 'swirl'
      ? ({ from: 'subject-object', output: 'value' } as const)
      : ({ from: 'subject-object', kind: 'scalar', output: 'named', name: 'pressure' } as const);
  const left = scene.color ? 0.5 - tunnelLength / 2 + 0.05 : windLab.rake + 0.018;
  const smoke = scene.smoke ?? { from: 0.01, to: height - 0.01, lines: 64 };
  return {
    ...(obstacles && { obstacles }),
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
        inputs: obstacles ? { obstacles: { object: obstacles.id, mapping: { level: 0 } } } : {},
      },
    },
    look: {
      layers: [
        ...(scene.color ? [{ kind: 'field' as const, quantity, draw: 'palette' as const }] : []),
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
          width: scene.color ? 2.4 : 1.5,
          opacity: scene.color ? 0.7 : 0.6,
          coloring: 'single',
          color: '#eaf2ff',
          glow: 0.12,
        },
      ],
      ...(scene.color && {
        scales: [
          {
            quantity,
            palette: 'berlin' as const,
            colorRange: 'fixed' as const,
            fixedBounds: { min: -scene.color.span, max: scene.color.span },
          },
        ],
        effects: { bloom: { field: 0.12, line: 1.2, threshold: 0.35, spread: 26 } },
      }),
      frame: { objects: 'skins', ...(scene.color && { readout: true, legend: true }) },
    },
  };
}
