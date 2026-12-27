import { viewWorldToCss, type ViewPoint, type ViewRaster, type ViewTransform } from './view-transform';

/** How the picture lies in the tilted view, kept with the camera. Angles are radians; `height` multiplies the scene's own. */
export type ViewTilt = Readonly<{
  turn: number;
  pitch: number;
  height: number;
  cloud?: TiltedCloud;
  /**
   * The scene stands in the round by itself: `height` means nothing, it is as large from every side, and it turns about
   * a point this many world units over the camera's place.
   */
  round?: number;
}>;
/** An atom's electron cloud, which a tilted orbital scene shows in the round instead of a relief. */
export type TiltedCloud = Readonly<{
  /** World units from the middle that the view shows at zoom 1, the scene's own (`scene-relief.ts`). */
  reach: number;
  /** How much of the electron the skin holds, of 1. */
  share: number;
  /** Nothing is cut out of it. */
  whole?: true;
  /** While it moves from the flat picture into the round or back: how far it is, below 1. */
  opened?: number;
}>;
export const cloudShareRange = Object.freeze({ min: 0.3, max: 0.98 });
/** The picture as it lies once tilted: turned a little, so that it reads as a surface at once. */
export const openingTilt: ViewTilt = Object.freeze({ turn: -0.14, pitch: 0.8, height: 1 });
/** An atom stands higher above the eye's level than a sheet: its cut faces the viewer. */
export const openingCloudTilt = Object.freeze({ turn: -0.55, pitch: 1.05, height: 1, share: 0.8 });
/** At the steepest the surface is still seen from above. */
export const tiltPitchLimit = 1.2;
export const tiltHeightRange = Object.freeze({ min: 0, max: 1.5 });

/** How a scene's shown value becomes a height. */
export type SceneRelief = Readonly<{
  /** World units of height per unit of the value; below zero, high values lie deep. */
  scale: number;
  /** World units a height never passes; it nears them softly. */
  limit: number;
  /** How strongly slopes are lit, over the light the picture already has. */
  light: number;
  /** The calm color around the surface, a dark shade of the scene's own. */
  around: string;
  /** World units between the lines that show the shape of a dark surface. */
  lines?: number;
  /** The value a wave swings about: a mark over a hollow stands at its level. */
  rest?: number;
  /** The picture brings its own heights, so any other view of the scene lies flat. */
  own?: boolean;
}>;

/** The heights of a drawn frame, read back from the GPU: raw values on a grid of `cell` CSS pixels over the flat view. */
export type ReliefMap = Readonly<{
  values: Float32Array;
  nx: number;
  ny: number;
  /** Values from one row to the next. */
  row: number;
  cell: number;
  view: ViewTransform;
  relief: SceneRelief;
  /** Counts the maps read back. */
  version: number;
}>;

/** A flat view laid on the tilted surface: see `tiltedView`. */
export type TiltedSurface = Readonly<{
  turn: Readonly<{ cos: number; sin: number }>;
  pitch: Readonly<{ cos: number; sin: number }>;
  /** The flat view's pixels per world unit, and how much smaller the tilted picture is drawn so that it fits. */
  flat: number;
  fit: number;
  /** The heights, behind a function: overlays turn a view into a key, and the map has 230,000 numbers. */
  map?: () => ReliefMap;
  version?: number;
  /** While something is dragged the pointer moves on this level instead of the surface, in world units. */
  level?: number;
}>;

/** The corners of a tilted picture may reach this much past the window, so that a sheet turned a little fills its width. */
const overhang = 1.18;

/** Of the window's shorter side, how much the cloud's reach takes from the middle. */
const cloudRoom = 0.4;

/** How much larger than the flat picture the tilted one is drawn. */
export function tiltFit(
  {
    raster,
    center,
    camera,
    pixelsPerWorld,
  }: Pick<ViewTransform, 'raster' | 'center' | 'camera' | 'pixelsPerWorld'>,
  tilt: ViewTilt,
): number {
  if (tilt.cloud) {
    // The same from every side, so nothing swells while it turns; on the way from flat it grows into it.
    const { reach, opened = 1 } = tilt.cloud,
      short = Math.min(raster.cssWidth, raster.cssHeight);
    return ((cloudRoom * short * camera.zoom) / (reach * pixelsPerWorld)) ** opened;
  }
  if (tilt.round !== undefined) {
    return 1;
  }
  const [cos, sin, flat] = [Math.cos(tilt.turn), Math.sin(tilt.turn), Math.cos(tilt.pitch)];
  // Flat it is drawn at its own size; it comes nearer while it tips.
  let reach = overhang + (1 - overhang) * Math.min(1, 1.5 * Math.sin(tilt.pitch));
  for (const x of [-center.x, raster.cssWidth - center.x]) {
    for (const y of [-center.y, raster.cssHeight - center.y]) {
      const across = x * cos - y * sin,
        down = (x * sin + y * cos) * flat;
      reach = Math.max(
        reach,
        across > 0 ? across / (raster.cssWidth - center.x) : -across / center.x,
        down > 0 ? down / (raster.cssHeight - center.y) : -down / center.y,
      );
    }
  }
  return overhang / reach;
}

/**
 * The outward sides of the quarter taken out of a cloud, along its axis. It opens toward the first view, a little to
 * the left, so that one of its two faces lies broad before the eye.
 */
export function cloudCut(axis: readonly [number, number, number]) {
  type Vector = readonly [number, number, number];
  const { turn, pitch } = openingCloudTilt,
    mix = (a: Vector, x: number, b: Vector, y: number) =>
      a.map((v, i) => v * x + b[i] * y) as unknown as Vector,
    dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
    across = (from: Vector) => {
      const rest = mix(from, 1, axis, -dot(from, axis));
      return mix(rest, 1 / (Math.hypot(...rest) || 1), rest, 0);
    },
    eye: Vector = [Math.sin(turn) * Math.sin(pitch), Math.cos(turn) * Math.sin(pitch), Math.cos(pitch)],
    right: Vector = [Math.cos(turn), -Math.sin(turn), 0],
    down: Vector = [Math.sin(turn) * Math.cos(pitch), Math.cos(turn) * Math.cos(pitch), -Math.sin(pitch)],
    // An axis that points at the eye shows its cut from the end; then the quarter opens downward.
    toward = across(Math.abs(dot(eye, axis)) < 0.95 ? eye : down),
    cross: Vector = [
      axis[1] * toward[2] - axis[2] * toward[1],
      axis[2] * toward[0] - axis[0] * toward[2],
      axis[0] * toward[1] - axis[1] * toward[0],
    ],
    aside = dot(cross, right) < 0 ? mix(cross, -1, cross, 0) : cross,
    side = (angle: number) => mix(toward, Math.cos(angle), aside, Math.sin(angle));
  return [side(Math.PI / 4 - 0.35), side(-Math.PI / 4 - 0.35)] as const;
}

/** From the flat picture's plane to the eye: across, down the picture and up from it, of length 1. */
export const tiltEye = ({ turn, pitch }: ViewTilt) =>
  [Math.sin(turn) * Math.sin(pitch), Math.cos(turn) * Math.sin(pitch), Math.cos(pitch)] as const;

/** Lays a flat view on the surface its camera's tilt asks for; without a tilt it stays as it is. */
export function tiltedView(view: ViewTransform, map?: ReliefMap): ViewTransform {
  const { tilt } = view.camera;
  if (!tilt) {
    return view;
  }
  const fit = tiltFit(view, tilt);
  return {
    ...view,
    pixelsPerWorld: view.pixelsPerWorld * fit,
    ...(tilt.round && {
      center: {
        x: view.center.x,
        y: view.center.y + tilt.round * view.pixelsPerWorld * Math.sin(tilt.pitch),
      },
    }),
    tilt: {
      turn: { cos: Math.cos(tilt.turn), sin: Math.sin(tilt.turn) },
      pitch: { cos: Math.cos(tilt.pitch), sin: Math.sin(tilt.pitch) },
      flat: view.pixelsPerWorld,
      fit,
      ...(map && { map: () => map, version: map.version }),
    },
  };
}

/** The view of a drag that starts at `css`: from there the pointer moves on a level, so waves do not shake it. */
export function levelView(view: ViewTransform, css: ViewPoint): ViewTransform {
  const { tilt } = view;
  return tilt ? { ...view, tilt: { ...tilt, level: surfaceUnder(view, tilt, css).height } } : view;
}

const heightOf = ({ scale, limit }: SceneRelief, value: number) => limit * Math.tanh((value * scale) / limit);

/** The surface's height over the picture's plane at a world point, in world units. */
export function reliefHeight(map: ReliefMap | undefined, world: ViewPoint): number {
  if (!map) {
    return 0;
  }
  const { values, nx, ny, row: stride, cell, view, relief } = map;
  const place = (at: number, last: number) => Math.max(0, Math.min(last, at / cell));
  const x = place(view.center.x + (world.x - view.camera.x) * view.pixelsPerWorld, nx - 1),
    y = place(view.center.y + (world.y - view.camera.y) * view.pixelsPerWorld, ny - 1),
    i = Math.min(nx - 2, Math.floor(x)),
    j = Math.min(ny - 2, Math.floor(y)),
    height = (k: number) => heightOf(relief, values[k]),
    row = (k: number) => height(k) + (height(k + 1) - height(k)) * (x - i),
    top = row(j * stride + i);
  return top + (row((j + 1) * stride + i) - top) * (y - j);
}

export function tiltedCss(view: ViewTransform, tilt: TiltedSurface, world: ViewPoint): ViewPoint {
  const x = (world.x - view.camera.x) * view.pixelsPerWorld,
    y = (world.y - view.camera.y) * view.pixelsPerWorld,
    height = (tilt.level ?? reliefHeight(tilt.map?.(), world)) * view.pixelsPerWorld;
  return {
    x: view.center.x + x * tilt.turn.cos - y * tilt.turn.sin,
    y: view.center.y + (x * tilt.turn.sin + y * tilt.turn.cos) * tilt.pitch.cos - height * tilt.pitch.sin,
  };
}

/** Where a mark at a world point is drawn: on the surface, but in the middle of the opening over a wave's hollow. */
export function surfaceMark(view: ViewTransform, world: ViewPoint): ViewPoint {
  const { tilt } = view,
    map = tilt?.map?.();
  if (!tilt || map?.relief.rest === undefined) {
    return viewWorldToCss(view, world);
  }
  return tiltedCss(
    view,
    { ...tilt, level: Math.max(heightOf(map.relief, map.relief.rest), reliefHeight(map, world)) },
    world,
  );
}

/**
 * A pole on the surface that ends `over` world units above where the surface before it hides it: its foot, where it
 * comes into sight, and its head. A flat view sees it from above.
 */
export function surfacePole(view: ViewTransform, world: ViewPoint, over: number) {
  const { tilt } = view;
  if (!tilt) {
    const foot = viewWorldToCss(view, world);
    return { foot, shown: foot, head: foot };
  }
  const map = tilt.map?.(),
    ground = reliefHeight(map, world),
    // The way to the eye climbs by this much for each unit along the ground.
    climb = tilt.pitch.cos / Math.max(tilt.pitch.sin, 1e-3),
    reach = (map?.relief.limit ?? 0) / climb,
    at = (level: number) => tiltedCss(view, { ...tilt, level }, world),
    steps = 64;
  let shown = ground;
  for (let step = 1; map && step <= steps; step++) {
    const away = (step / steps) * reach,
      before = { x: world.x + away * tilt.turn.sin, y: world.y + away * tilt.turn.cos };
    shown = Math.max(shown, reliefHeight(map, before) - away * climb);
  }
  return { foot: at(ground), shown: at(shown), head: at(shown + over) };
}

/** Steps the ray through a pixel is followed in before the crossing is narrowed down. */
const raySteps = 96;

/** The nearest point of the surface under a pixel. */
function surfaceUnder(
  view: ViewTransform,
  tilt: TiltedSurface,
  css: ViewPoint,
): Readonly<{ world: ViewPoint; height: number }> {
  const across = (css.x - view.center.x) / view.pixelsPerWorld,
    down = (css.y - view.center.y) / view.pixelsPerWorld;
  const at = (height: number) => {
    const away = (down + height * tilt.pitch.sin) / tilt.pitch.cos;
    return {
      x: view.camera.x + across * tilt.turn.cos + away * tilt.turn.sin,
      y: view.camera.y - across * tilt.turn.sin + away * tilt.turn.cos,
    };
  };
  const { level } = tilt,
    map = tilt.map?.();
  if (level !== undefined || !map) {
    return { world: at(level ?? 0), height: level ?? 0 };
  }
  const { limit } = map.relief,
    under = (height: number) => reliefHeight(map, at(height)) >= height;
  let high = limit,
    low = -limit;
  for (let step = 1; step <= raySteps; step++) {
    const next = limit * (1 - (2 * step) / raySteps);
    if (under(next)) {
      low = next;
      break;
    }
    high = next;
  }
  for (let halving = 0; halving < 12; halving++) {
    const middle = (high + low) / 2;
    if (under(middle)) {
      low = middle;
    } else {
      high = middle;
    }
  }
  return { world: at(low), height: low };
}

export const tiltedWorld = (view: ViewTransform, tilt: TiltedSurface, css: ViewPoint): ViewPoint =>
  surfaceUnder(view, tilt, css).world;

/** Whether a world point is in the picture, rather than beside the sheet it is laid on. */
export function onSheet({ camera, center, raster, tilt, pixelsPerWorld }: ViewTransform, world: ViewPoint) {
  const scale = tilt?.flat ?? pixelsPerWorld,
    x = center.x + (world.x - camera.x) * scale,
    y = center.y + (world.y - camera.y) * scale;
  return x >= 0 && y >= 0 && x <= raster.cssWidth && y <= raster.cssHeight;
}

/** A line of the world as it lies on the tilted surface, `at` its share from 0 to 1; a flat view draws its own shapes. */
export function surfaceLine(
  view: ViewTransform,
  at: (share: number) => ViewPoint,
  pieces = 96,
): readonly ViewPoint[] | undefined {
  const { tilt } = view;
  return tilt && Array.from({ length: pieces + 1 }, (_, i) => tiltedCss(view, tilt, at(i / pieces)));
}
export const surfaceEllipse = (
  view: ViewTransform,
  { x, y, rx, ry, rotation }: ViewPoint & Readonly<{ rx: number; ry: number; rotation: number }>,
) => {
  const cos = Math.cos(rotation),
    sin = Math.sin(rotation);
  return surfaceLine(view, (share) => {
    const across = rx * Math.cos(2 * Math.PI * share),
      down = ry * Math.sin(2 * Math.PI * share);
    return { x: x + across * cos - down * sin, y: y + across * sin + down * cos };
  });
};

/** Points of the height map across the longer side of the view: also the surface's mesh. */
export const reliefColumns = 640;
export function reliefGrid({ cssWidth, cssHeight }: ViewRaster) {
  const cell = Math.max(cssWidth, cssHeight) / reliefColumns;
  return { cell, nx: Math.ceil(cssWidth / cell) + 1, ny: Math.ceil(cssHeight / cell) + 1 };
}
