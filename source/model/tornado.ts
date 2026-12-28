import { tiltPitchLimit } from './view-tilt';
import type { ViewPoint, ViewTransform } from './view-transform';

/**
 * A whirlwind in a box of air that moves with its storm. Lengths are heights of the box, speeds what the updraft gives as
 * the scene opens, so that a time of 1 is `height / speed`, 12.5 s.
 */
export const tornadoScale = Object.freeze({
  /** Set: the air from the ground up to well inside the cloud, in metres, and the updraft's speed in m/s. */
  height: 1000,
  speed: 80,
  /** Cells a height; the box is twice as wide as high. */
  cells: 48,
  /** Fixed: how strong the whirlwind gets depends on it, and with a changing one the pressure would jump. */
  step: 1 / 75,
  /** Steps a scene second: the whirlwind runs ten times faster than a real one. */
  pace: 60,
  /** How many °C the coldest air is colder than that around it. */
  chill: 10,
});

/** The upright cut through the axis: half its width, and its height. */
export const tornadoCut = { half: 0.38, high: 0.7 } as const;

/**
 * What the shaders need to know, under their names. All of it is set but the buoyancy, which follows: rising or drawn into
 * low pressure, air cools by the same work, so it turns to cloud where g·height/speed² (z − CLOUD) − pressure > 0.
 */
export const tornadoNumbers = Object.freeze({
  ACROSS: `${2 * tornadoScale.cells}`,
  UP: `${tornadoScale.cells}`,
  CELLS: `${tornadoScale.cells}.0`,
  STEP: `${tornadoScale.step}`,
  BUOYANCY: `${(9.81 * tornadoScale.height) / tornadoScale.speed ** 2}`,
  // What a speed of 1 is in m/s, and a pressure of 1 in hPa at 1.2 kg/m³.
  SPEED: `${tornadoScale.speed}.0`,
  PRESSURE: `${(1.2 * tornadoScale.speed ** 2) / 100}`,
  // Where air of the ground's dampness turns to cloud (480 m); rain-cooled, damper air under the updraft does so 80 m lower.
  CLOUD: '0.48',
  DAMP: '0.12',
  // The round of air the picture follows cloud in, and half the width and the height of the cut through it.
  REACH: '0.62',
  CUT: `vec2f(${tornadoCut.half}, ${tornadoCut.high})`,
  // The surroundings are held outside this radius, and turn as one inside the core at the start.
  RIM: '0.65',
  CORE: '0.35',
  VISCOSITY: '0.00002',
  // How many times thicker the air is under the lid, which stops what would come back down.
  LID: '10.0',
  // The weight of the coldest air: `chill` in °C at 300 K.
  WEIGHT: '0.05',
  // The ground wind that lifts dust (36 m/s), how fast dust falls, how it thins out and how turbulence mixes it.
  LIFTS: '0.45',
  FALLS: '0.05',
  THINS: '0.6',
  STIRS: '0.028',
  // By `pieceKinds`: the wind that tears a thing off (the last, a frame of the power line, it breaks), 50 m/s being 0.62, and
  // the speed at which it falls.
  HOLDS: 'array(0.46, 0.50, 0.38, 0.34, 0.55, 0.42, 0.58, 0.66)',
  SINKS: 'array(0.11, 0.13, 0.28, 0.03, 0.12, 0.04, 0.16, 1.0)',
  // The wind that lays crop flat.
  FLATTENS: '0.40',
  // The share of the wind that throws a loose thing up, and that of the eddies too small for the cells.
  LIFT_OFF: '0.25',
  EDDIES: '0.35',
  // The low sun: from the left, a little behind the whirlwind.
  SUN: 'vec3f(-0.900, 0.424, 0.100)',
  // Sides of the block of noise and of the map of the strongest wind.
  NOISE: '128.0',
  MARKS: '128',
});
const names = Object.entries(tornadoNumbers).map(([name, value]) => `const ${name} = ${value};\n`);
/** One rule for picture, light and reading: how far a place is past its dew point, by its height, its low pressure and its way from the axis. */
const cloudRule = `
fn damp(p: vec2f) -> f32 { return DAMP * (1.0 - smoothstep(0.20, 0.33, length(p))); }
fn cloudy(p: vec3f, pull: f32) -> f32 { return BUOYANCY * (p.z - CLOUD) + pull + damp(p.xy); }
`;
/** The numbers and the rule for cloud above a shader's own text. */
export const tornadoShader = (wgsl: string) => names.join('') + cloudRule + wgsl;

/** The turning of the air around the storm as a speed times a distance in the box's units, by its circulation in m²/s. */
export const tornadoSpin = (circulation: number) =>
  circulation / (2 * Math.PI * tornadoScale.speed * tornadoScale.height);

/**
 * How hard the ground holds the wind in the lowest cells: the drag of a wind that grows with the logarithm of the height
 * over land of this roughness length in metres, spread over a cell. `keep = 1 / (1 + drag · step · speed)`.
 */
export const groundDrag = (roughness: number, cells: number = tornadoScale.cells) =>
  cells * (0.4 / Math.log(tornadoScale.height / (2 * cells) / roughness)) ** 2;

/** The two layers of cells the core is read in: one near the ground, and one where the funnel is whole, 52 and 135 m up. */
export const coreLayers = { low: 2, whole: 6 } as const;
export type StormCore = Readonly<{
  /** Where the pressure is lowest at the upper layer, from the storm's place, in heights of the box. */
  axis: readonly [number, number];
  /** How far from the axis the air turns fastest at the upper layer, in metres, and how fast on the mean round it, in m/s. */
  radius: number;
  turning: number;
  /** How fast the air on the axis rises at the lower layer, in m/s; below 0 it sinks. */
  rises: number;
}>;
/**
 * Finds the storm's axis in one layer of the computed air and goes round it. `wind` has four numbers a cell, its speeds at
 * the left, front and lower face; `below` and `above` are two such layers with the lower layer's cells between them.
 */
export function stormCore(
  pressure: Float32Array,
  wind: Float32Array,
  below: Float32Array,
  above: Float32Array,
): StormCore {
  const { cells, height, speed } = tornadoScale,
    across = 2 * cells;
  let around = 0;
  for (let i = 0; i < across; i++) {
    around += pressure[i] / across;
  }
  // The middle of the lowest pressure: its sixth power leaves out everything else.
  let sum = 0,
    x = 0,
    y = 0;
  for (let j = cells / 2; j < 1.5 * cells; j++) {
    for (let i = cells / 2; i < 1.5 * cells; i++) {
      const weight = Math.max(0, around - pressure[j * across + i]) ** 6;
      sum += weight;
      x += weight * i;
      y += weight * j;
    }
  }
  x = sum ? x / sum : cells - 0.5;
  y = sum ? y / sum : cells - 0.5;
  /** A speed between the cells, `k` of each four numbers. */
  const at = (of: Float32Array, k: number, x: number, y: number) => {
    const [i, j] = [Math.floor(x), Math.floor(y)],
      [f, g] = [x - i, y - j],
      o = 4 * (j * across + i) + k;
    return (
      (of[o] * (1 - f) + of[o + 4] * f) * (1 - g) +
      (of[o + 4 * across] * (1 - f) + of[o + 4 * across + 4] * f) * g
    );
  };
  let radius = 0,
    turning = 0;
  const ways = 48;
  for (let r = 0.5; r < cells / 3; r += 0.25) {
    let mean = 0;
    for (let n = 0; n < ways; n++) {
      const angle = (2 * Math.PI * n) / ways,
        [cos, sin] = [Math.cos(angle), Math.sin(angle)],
        [px, py] = [x + r * cos, y + r * sin];
      mean += (cos * at(wind, 1, px, py + 0.5) - sin * at(wind, 0, px + 0.5, py)) / ways;
    }
    if (mean > turning) {
      [radius, turning] = [r, mean];
    }
  }
  return {
    axis: [(x + 0.5) / cells - 1, (y + 0.5) / cells - 1],
    radius: (radius * height) / cells,
    turning: turning * speed,
    rises: (speed * (at(below, 2, x, y) + at(above, 2, x, y))) / 2,
  };
}

/** How far the storm may stand from the middle of the land, and the fastest it goes (22 m/s). */
const tornadoReach = 0.58;
export const tornadoGlide = 0.28;

type Vector = readonly [number, number, number];
export type TornadoEye = Readonly<{
  eye: Vector;
  /** To the middle of the picture, and from there to its right and its upper edge. */
  ahead: Vector;
  right: Vector;
  up: Vector;
  /** What a pixel of the screen covers a unit away. */
  pixel: number;
}>;
type Watch = Readonly<{
  /** What the eye goes round, from how far, how high it stands and how much higher tipping the picture back lifts it. */
  round: readonly [number, number];
  away: number;
  high: number;
  lift: number;
  /** How far apart the tufts of crop before it stand. */
  mesh: number;
}>;
/** Where the storm is watched from, by the setting `watch`: a rise beside the road 1.3 km off, or the farm at the height of a head. */
export const tornadoWatch: readonly Watch[] = [
  { round: [0, 0], away: 1.3, high: 0.019, lift: 0.3, mesh: 0.002 },
  { round: [0.08, -0.66], away: 0.19, high: 0.0024, lift: 0.12, mesh: 0.0009 },
];
/** The half height of the picture a unit away. */
const half = 0.4;
/**
 * The eye stands in the plain; tipping the picture back lifts it to just under the cloud. A real perspective: with
 * parallel lines of sight, as in the other tilted scenes, there is no horizon. The picture stays upright and slides up, as
 * with a shifted lens, so that poles and walls stand straight.
 */
export function tornadoEye({ camera, raster, pixelsPerWorld, center }: ViewTransform, watch = 0): TornadoEye {
  const { turn, pitch } = camera.tilt ?? { turn: 0, pitch: 0 },
    { round, away, high: stands, lift } = tornadoWatch[watch],
    risen = 1 - Math.min(1, pitch / tiltPitchLimit),
    [cos, sin] = [Math.cos(turn), Math.sin(turn)],
    high = stands + lift * risen,
    // Over the horizon at first, and down at the land in the end.
    slope = 0.24 - 0.47 * risen,
    tall = half / camera.zoom,
    wide = (tall * raster.cssWidth) / raster.cssHeight,
    right: Vector = [cos * wide, sin * wide, 0],
    up: Vector = [0, 0, tall],
    // A moved view and panels at the side slide it too.
    aside = 1 - (2 * (center.x - (camera.x - 0.5) * pixelsPerWorld)) / raster.cssWidth,
    over = (2 * (center.y - (camera.y - 0.5) * pixelsPerWorld)) / raster.cssHeight - 1,
    ahead = [-sin, cos, slope].map(
      (value, k) => value + aside * right[k] + over * up[k],
    ) as unknown as Vector;
  return {
    eye: [round[0] + away * sin, round[1] - away * cos, high],
    ahead,
    right,
    up,
    pixel: (2 * tall) / raster.height,
  };
}

/** Where a place shows, in CSS pixels, and how many of them a height of the box covers there. */
export function tornadoShown(view: ViewTransform, [x, y, z]: Vector, watch = 0) {
  const { eye, ahead, right, up } = tornadoEye(view, watch),
    dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
    q: Vector = [x - eye[0], y - eye[1], z - eye[2]],
    wide = Math.hypot(...right),
    // Along the ground, square to the picture.
    far = (q[1] * right[0] - q[0] * right[1]) / wide,
    aside = q.map((value, k) => value - far * ahead[k]) as unknown as Vector,
    { cssWidth, cssHeight } = view.raster;
  return {
    x: ((dot(aside, right) / wide ** 2 / far + 1) * cssWidth) / 2,
    y: ((1 - dot(aside, up) / up[2] ** 2 / far) * cssHeight) / 2,
    each: cssHeight / (2 * up[2] * far),
  };
}

/**
 * The place on the land under a pixel; over the horizon, the one below it as far away as the middle. From the plain a
 * pixel more is a hundred metres, so what is clicked on the funnel or at its foot is meant for the storm.
 */
export function tornadoGround(view: ViewTransform, css: ViewPoint, storm?: ViewPoint, watch = 0): ViewPoint {
  const { eye, ahead, right, up } = tornadoEye(view, watch),
    { away } = tornadoWatch[0],
    x = (2 * css.x) / view.raster.cssWidth - 1,
    y = 1 - (2 * css.y) / view.raster.cssHeight,
    way = ahead.map((value, k) => value + x * right[k] + y * up[k]),
    flat = Math.hypot(way[0], way[1]) || 1,
    far = way[2] < 0 ? Math.min((-eye[2] / way[2]) * flat, 2 * away) : away,
    within = (value: number) => Math.max(-0.95, Math.min(0.95, value));
  if (storm) {
    const [x, y] = [storm.x - eye[0], storm.y - eye[1]],
      past = Math.abs(x * way[1] - y * way[0]) / flat;
    if (past < 0.12 && far > 0.75 * Math.hypot(x, y)) {
      return storm;
    }
  }
  return { x: within(eye[0] + (way[0] / flat) * far), y: within(eye[1] + (way[1] / flat) * far) };
}

/** The nearest place the storm may stand: in front of the barn it would hide what it does to it. */
const nearest = -0.56;
export function tornadoPlace({ x, y }: ViewPoint): ViewPoint {
  const over = Math.max(1, Math.hypot(x, y) / tornadoReach);
  return { x: x / over, y: Math.max(nearest, y / over) };
}

/** Where the storm goes when the hand drags it: aside with the pointer, and nearer as the pointer comes down. */
export function tornadoDrag(view: ViewTransform, start: ViewPoint, moved: ViewPoint, watch = 0): ViewPoint {
  const turn = view.camera.tilt?.turn ?? 0,
    // From the farm the storm is about as far off as the farm is from the middle of the land.
    far = watch ? 0.85 : tornadoWatch[0].away,
    each = (2 * half * far) / view.camera.zoom / view.raster.cssHeight,
    [aside, nearer] = [moved.x * each, 2 * moved.y * each],
    x = start.x + aside * Math.cos(turn) + nearer * Math.sin(turn),
    y = start.y + aside * Math.sin(turn) - nearer * Math.cos(turn);
  return tornadoPlace({ x, y });
}

/** The land lies over the scene's square, 2 heights wide, with y away from the first view. */
export const landToWorld = ({ x, y }: ViewPoint): ViewPoint => ({ x: 0.5 + x / 2, y: 0.5 - y / 2 });
export const worldToLand = ({ x, y }: ViewPoint): ViewPoint => ({ x: 2 * x - 1, y: 1 - 2 * y });
