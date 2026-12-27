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
});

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
  // Where air of the ground's dampness turns to cloud (480 m), and the lowest that its shreds hang.
  CLOUD: '0.48',
  DECK: '0.33',
  // The surroundings are held outside this radius, and turn as one inside the core at the start.
  RIM: '0.65',
  CORE: '0.35',
  VISCOSITY: '0.00002',
  // How many times thicker the air is under the lid, which stops what would come back down.
  LID: '10.0',
  // Cold air's own weight: about 10 °C.
  WEIGHT: '0.05',
  // The ground wind that lifts dust (36 m/s), how fast dust falls, how it thins out and how turbulence mixes it.
  LIFTS: '0.45',
  FALLS: '0.05',
  THINS: '0.6',
  STIRS: '0.028',
  // For a sheet of the roof, a rail, a bale, straw and boards: the wind that tears it off and the speed at which it falls.
  HOLDS: 'array(0.46, 0.50, 0.60, 0.34, 0.55)',
  SINKS: 'array(0.11, 0.13, 0.28, 0.03, 0.12)',
  // The share of the wind that throws a loose thing up, and that of the eddies too small for the cells.
  LIFT_OFF: '0.25',
  EDDIES: '0.35',
  // The low sun: from the left, a little behind the whirlwind.
  SUN: 'vec3f(-0.894, 0.422, 0.150)',
  // Sides of the block of noise and of the map of the strongest wind.
  NOISE: '128.0',
  MARKS: '128',
});
const names = Object.entries(tornadoNumbers).map(([name, value]) => `const ${name} = ${value};\n`);
/** The numbers above a shader's own text. */
export const tornadoShader = (wgsl: string) => names.join('') + wgsl;

/** Set: the radius of the wood that a click lays down. */
export const woodRadius = 0.45;

/** How far the storm may stand from the middle of the land, and the fastest it goes (22 m/s). */
const tornadoReach = 0.42;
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
/** The eye's distance from the middle of the land, and the half height of the picture a unit away. */
const away = 0.85,
  half = 0.42;
/**
 * The eye stands on the plain; tipping the picture back lifts it to just under the cloud. A real perspective: with
 * parallel lines of sight, as in the other tilted scenes, there is no horizon.
 */
export function tornadoEye({ camera, raster, pixelsPerWorld, center }: ViewTransform): TornadoEye {
  const { turn, pitch } = camera.tilt ?? { turn: 0, pitch: 0 },
    risen = 1 - Math.min(1, pitch / tiltPitchLimit),
    [cos, sin] = [Math.cos(turn), Math.sin(turn)],
    high = 0.014 + 0.3 * risen,
    look = 0.19 - 0.17 * risen,
    long = Math.hypot(away, look - high),
    // Along the ground and up, of the line of sight.
    [level, climb] = [away / long, (look - high) / long],
    tall = half / camera.zoom,
    wide = (tall * raster.cssWidth) / raster.cssHeight,
    right: Vector = [cos * wide, sin * wide, 0],
    up: Vector = [sin * climb * tall, -cos * climb * tall, level * tall],
    // A moved view and panels at the side slide the picture, as a shifted lens does.
    aside = 1 - (2 * (center.x - (camera.x - 0.5) * pixelsPerWorld)) / raster.cssWidth,
    over = (2 * (center.y - (camera.y - 0.5) * pixelsPerWorld)) / raster.cssHeight - 1,
    ahead = [-sin * level, cos * level, climb].map(
      (value, k) => value + aside * right[k] + over * up[k],
    ) as unknown as Vector;
  return { eye: [away * sin, -away * cos, high], ahead, right, up, pixel: (2 * tall) / raster.height };
}

/**
 * The place on the land under a pixel; over the horizon, the one below it as far away as the middle. From the plain a
 * pixel more is a hundred metres, so what is clicked on the funnel or at its foot is meant for the storm.
 */
export function tornadoGround(view: ViewTransform, css: ViewPoint, storm?: ViewPoint): ViewPoint {
  const { eye, ahead, right, up } = tornadoEye(view),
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
const nearest = -0.32;
export function tornadoPlace({ x, y }: ViewPoint): ViewPoint {
  const over = Math.max(1, Math.hypot(x, y) / tornadoReach);
  return { x: x / over, y: Math.max(nearest, y / over) };
}

/** Where the storm goes when the hand drags it: aside with the pointer, and nearer as the pointer comes down. */
export function tornadoDrag(view: ViewTransform, start: ViewPoint, moved: ViewPoint): ViewPoint {
  const turn = view.camera.tilt?.turn ?? 0,
    each = (2 * half * away) / view.camera.zoom / view.raster.cssHeight,
    [aside, nearer] = [moved.x * each, 2 * moved.y * each],
    x = start.x + aside * Math.cos(turn) + nearer * Math.sin(turn),
    y = start.y + aside * Math.sin(turn) - nearer * Math.cos(turn);
  return tornadoPlace({ x, y });
}

/** The land lies over the scene's square, 2 heights wide, with y away from the first view. */
export const landToWorld = ({ x, y }: ViewPoint): ViewPoint => ({ x: 0.5 + x / 2, y: 0.5 - y / 2 });
export const worldToLand = ({ x, y }: ViewPoint): ViewPoint => ({ x: 2 * x - 1, y: 1 - 2 * y });
