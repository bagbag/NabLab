/** Metres: the stretch the picture is made for, and how high the ground lies in it. Places are from its lower left corner. */
export const sandView = { width: 32, height: 20, ground: 1.4 } as const;
export const sandGravity = 9.81;
/** Stiffness of a touch over the density, in m²/s²: grains at the foot of a full silo then overlap by some 2 %. */
export const sandStiffness = 20_000;
/** What rolls is held by this share of its friction: it stands for the corners that round grains lack. */
export const sandRolling = 0.12;
/** Grains that wait to be poured. */
export const sandSpare = 2000;
export const sandPlaces = ['box', 'silo', 'heap'] as const;
export type SandPlace = (typeof sandPlaces)[number];

/** A wall with round ends: a line from `a` to `b` with a radius. Its order here is its number in fields/sand.wgsl. */
export const sandWalls = [
  'ground',
  'left',
  'right',
  'floorLeft',
  'floorRight',
  'plate',
  'slide',
  'hand',
] as const;
export type SandWall = (typeof sandWalls)[number];
type Line = readonly [ax: number, ay: number, bx: number, by: number, radius: number];
const thick = 0.12,
  far = 60;
/** How far the plate goes up and down and the wall of the box in and out. */
export const sandReach = { plate: [1, 16.5], slide: [13, 29] } as const;
export const handRadius = 0.8;

const upright = (x: number, from: number, to: number): Line => [x, from, x, to, thick];
/** The walls of a place, those it has. `outlet` is how wide a silo's floor is open. */
export function sandWallsOf(place: SandPlace, outlet: number): Readonly<Partial<Record<SandWall, Line>>> {
  const ground: Line = [-far, -thick, far, -thick, thick];
  if (place === 'box') {
    return {
      ground,
      left: upright(5 - thick, thick, 12),
      slide: upright(27 + thick, thick, 12),
      plate: [5 + thick, 14, 27 - thick, 14, thick],
    };
  }
  if (place === 'silo') {
    const { left, right, floor, top } = sandSilo,
      middle = (left + right) / 2,
      // Shut, the two halves meet.
      half = outlet / 2 + thick * Math.min(1, outlet / 0.2);
    return {
      ground,
      left: upright(left - thick, floor - thick, top),
      right: upright(right + thick, floor - thick, top),
      floorLeft: [left - thick, floor - thick, middle - half, floor - thick, thick],
      floorRight: [middle + half, floor - thick, right + thick, floor - thick, thick],
    };
  }
  return { ground };
}
/** `sinks`: how far its floor comes down as the sand settles. */
export const sandSilo = { left: 12.5, right: 19.5, floor: 6.4, top: 18.4, sinks: 0.12 } as const;

/** Load over a grain's radius that sets the colours of the forces: a low heap would stay dark on the scale of a full box. */
export const sandFringe: Readonly<Record<SandPlace, number>> = { box: 950, silo: 700, heap: 380 };

export type SandGrains = Readonly<{
  /** Places and radii of all grains; those from `laid` on wait to be poured. */
  x: Float64Array;
  y: Float64Array;
  radius: Float32Array;
  laid: number;
}>;
/**
 * Loose rows of grains between `sandWallsOf` that fall into place by themselves. `mean` is about their diameter; the
 * widest is 1.9 times the narrowest, so that they do not settle into a crystal. `high` is how high they lie at first.
 */
export function layGrains(place: SandPlace, mean: number, high?: number): SandGrains {
  let state = 7;
  const chance = () => (state = (state * 16_807) % 2_147_483_647) / 2_147_483_647;
  const { left, right, floor, sinks } = sandSilo,
    [from, to, foot] =
      place === 'box' ? [5, 27, 0] : place === 'silo' ? [left, right, floor + sinks] : [1, 31, 0],
    top = (x: number) =>
      place === 'box'
        ? (high ?? 10.5)
        : place === 'silo'
          ? floor + (high ?? 11.4)
          : 5 - 0.32 * Math.abs(x - 16),
    step = 1.13 * mean,
    x: number[] = [],
    y: number[] = [];
  for (let row = 0, up = foot + step / 2; up < 20; row++, up += 0.9 * step) {
    for (let across = from + step * (0.55 + 0.5 * (row & 1)); across < to - 0.5 * step; across += step) {
      if (up < top(across)) {
        x.push(across + 0.1 * step * (chance() - 0.5));
        y.push(up + 0.1 * step * (chance() - 0.5));
      }
    }
  }
  const laid = x.length,
    all = laid + sandSpare;
  return {
    x: Float64Array.from({ length: all }, (_, i) => x[i] ?? 0),
    y: Float64Array.from({ length: all }, (_, i) => y[i] ?? 0),
    radius: Float32Array.from({ length: all }, () => 0.5 * mean * (0.7 + 0.62 * chance() ** 1.3)),
    laid,
  };
}
/** The longest step in seconds that keeps the smallest grain of a size stable, with some to spare. */
export const sandStep = (mean: number) => 0.0011 * mean;
