import type { Place } from './solid-shapes';
import { tiltPitchLimit } from './view-tilt';
import type { ViewRaster, ViewTransform } from './view-transform';

/**
 * An eye that looks level at a scene of solid bodies and can go round it. The picture slides up and down as with a shifted
 * lens, so that upright things stand upright; from the front, all that lies in the scene's own plane, z = 0, shows just
 * where the flat view has it. Metres, y up, z toward the eye.
 */
export type SolidStand = Readonly<{
  /** The middle it goes round, and how far off and how high it stands. */
  middle: Place;
  away: number;
  high: number;
  /** How much higher it gets when the view is tipped. */
  lift: number;
  /** How far round it goes to either side, and where it stands before it is turned: 0 is straight in front. */
  turns: number;
  facing?: number;
  /** How many times larger than a machine of ten metres it all is: how deep shadows reach, how wide corners are dark. */
  large?: number;
  /** The sun: the way to it, what its shadows are drawn round, and half their picture across and up, in metres. */
  sun: Readonly<{ way: Place; middle: Place; across: number; up: number }>;
}>;
/** Where the flat view has the middle, in CSS pixels, and how many of them a metre covers. */
export type FlatStand = Readonly<{ x: number; y: number; scale: number }>;
export type SolidEye = Readonly<{
  at: Place;
  right: Place;
  ahead: Place;
  middle: readonly [number, number];
  reach: number;
}>;

export function solidEye({ camera }: ViewTransform, flat: FlatStand, stand: SolidStand): SolidEye {
  const turn = (stand.facing ?? 0) + Math.max(-stand.turns, Math.min(stand.turns, camera.tilt?.turn ?? 0)),
    [sin, cos] = [Math.sin(turn), Math.cos(turn)],
    { middle, away, lift } = stand,
    high = stand.high + lift * (1 - (camera.tilt?.pitch ?? tiltPitchLimit) / tiltPitchLimit),
    reach = flat.scale * away;
  return {
    at: [middle[0] + away * sin, high, middle[2] + away * cos],
    right: [cos, 0, -sin],
    ahead: [-sin, 0, -cos],
    middle: [flat.x, flat.y + ((middle[1] - high) * reach) / away],
    reach,
  };
}
/** Where a place shows, in CSS pixels, and how many of them a metre covers there: labels and handles follow it. */
export function solidShown({ at, right, ahead, middle, reach }: SolidEye, p: Place) {
  const d = p.map((value, k) => value - at[k]),
    dot = (way: Place) => d[0] * way[0] + d[1] * way[1] + d[2] * way[2],
    each = reach / dot(ahead);
  return { x: middle[0] + each * dot(right), y: middle[1] - each * d[1], each };
}
/** The place on the plane z that shows at a CSS pixel. */
export function solidMeets({ at, right, ahead, middle, reach }: SolidEye, x: number, y: number, z: number) {
  const way = ahead.map(
      (value, k) => value + ((x - middle[0]) * right[k] - (k === 1 ? y - middle[1] : 0)) / reach,
    ),
    far = (z - at[2]) / way[2];
  return { x: at[0] + far * way[0], y: at[1] + far * way[1] };
}
/** Pixels of the picture for one of the window, along each side: fine bars and rivets need two in every CSS pixel, where that is not too many. */
export const solidFineness = ({ width, height, cssWidth }: ViewRaster) =>
  width / cssWidth < 1.5 && Math.max(width, height) <= 2600 ? 2 : 1;
/** The shader's `Eye`, in pixels of the picture; `corner` is where the window has its left upper one, in its own pixels. */
export function solidEyeWords(
  eye: SolidEye,
  raster: ViewRaster,
  { sun, large = 1 }: SolidStand,
  seconds: number,
  corner: readonly [number, number] = [0, 0],
) {
  const fine = solidFineness(raster),
    dense = (fine * raster.width) / raster.cssWidth,
    long = Math.hypot(...sun.way),
    [x, y, z] = sun.way.map((value) => value / long),
    flat = Math.hypot(x, z),
    across = [z / flat, 0, -x / flat],
    up = [-(x * y) / flat, flat, -(z * y) / flat];
  return new Float32Array([
    ...eye.at,
    seconds,
    ...eye.right,
    eye.reach * dense,
    ...eye.ahead,
    fine,
    eye.middle[0] * dense,
    eye.middle[1] * dense,
    fine * raster.width,
    fine * raster.height,
    ...across.map((value) => value / sun.across),
    corner[0],
    ...up.map((value) => value / sun.up),
    corner[1],
    x,
    y,
    z,
    0.02 / large,
    ...sun.middle,
    large,
  ]);
}
