import { locoSizes } from './loco-sizes';

/** The room in which the fire's flow is calculated (fields/loco-fire.wgsl): firebox and combustion chamber as they are sawn through. */
const { firebox, tubes } = locoSizes,
  /** Cells along it, 4 cm each, set by looking; they are cubes, so the other counts follow. */
  across = 128,
  side = (firebox.end - firebox.back) / across,
  up = Math.ceil((firebox.crown[1] - firebox.grate[1]) / side),
  /** As deep as the flames are looked through (`flames` in fields/loco-fluids.wgsl); the walls stand a little farther back. */
  back = Math.ceil(0.95 / side),
  /** Free to the gas in all tubes of a kind, m²: 241 small ones, and 36 large ones with four pipes of the superheater in each. */
  small = 241 * Math.PI * tubes.small.bore ** 2,
  large = 36 * Math.PI * (tubes.large.bore ** 2 - 4 * tubes.loops.thick ** 2),
  /** Where the small ones begin and end on the tube plate, and where the large ones end. */
  low = Math.max(firebox.floor, tubes.small.lowest - tubes.small.apart / 2),
  between = tubes.small.lowest + (tubes.small.rows - 0.5) * tubes.small.apart,
  high = Math.min(firebox.crown[1], tubes.large.lowest + (tubes.large.rows - 0.5) * tubes.large.apart),
  /** m/s into the tubes of a kind for each m/s over the grate. */
  takes = (share: number, tall: number) =>
    ((share / (small + large)) * (firebox.front - firebox.back)) / tall,
  number = (value: number) => value.toFixed(6);
/** One more along x than there is room for: the tubes' ends. */
export const fireCells = [across + 1, up, back] as const;
/** Seconds of a step. */
export const fireStep = 1 / 60;
export const fireboxWords = `const FIRE_CELLS = vec3i(${fireCells.join(', ')});
const FIRE_CELL = ${number(side)};
const FIRE_LOW = vec3f(${number(firebox.back)}, ${number(firebox.crown[1] - up * side)}, ${number(-back * side)});
const FIRE_STEP = ${number(fireStep)};
// The light of all the flames for that of those calculated.
const FIRE_SHARE = ${number(firebox.deep / (back * side))};
const GRATE_AREA = ${number(firebox.area)};
const TUBES_LOW = ${number(low)};
const TUBES_BETWEEN = ${number(between)};
const TUBES_HIGH = ${number(high)};
const SMALL_TAKE = ${number(takes(small, between - low))};
const LARGE_TAKE = ${number(takes(large, high - between))};
`;
