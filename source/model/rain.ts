import type { CompositionFrame } from '../composition';
import { dielectric, mie } from './mie';
import { melting, meltSteps, wetFlake } from './snow';
import { clearEdges, viewWorldToCss, type ViewPoint, type ViewTransform } from './view-transform';

/** Kilometres that the weather radar sees in every direction, and those of a world unit. */
export const rainReach = 60;
export const rainKm = 2 * rainReach;
/** Directions of its beam, a degree apart, and steps of 250 m along each. */
export const rainRays = 360;
export const rainGates = 240;
/** Showers it takes at once. */
export const mostShowers = 12;

/** The waves a weather radar uses, in mm, and the refractive index of water at 10 °C at each (Liebe et al. 1991). */
export const rainWaves = [
  { cm: 3, mm: 32, water: [7.853, 2.387] },
  { cm: 5, mm: 50, water: [8.517, 1.783] },
] as const;
/** Of ice, which hardly depends on the wave (Gunn and East 1954; its small loss makes no difference here). */
const ice = [1.78, 0.0024] as const;

/** Seconds from one pulse to the next that it hears a direction with. */
export const pulseSeconds = 1e-3;
/**
 * The antenna's height over its ground and that of 0 °C, in metres, half the beam's width up and down in radians, and the
 * metres after whose square over them the round Earth has sunk away below the beam, which the air bends a little down.
 */
export const rainBeam = { tower: 40, freezing: 1700, half: 0.0062, bend: 1.7e7 } as const;
/** Where the wind goes, east and south: with the clouds. */
export const windward = [0.97, 0.243] as const;
/** Height in metres of a beam at a distance in km, by its tilt in degrees; `aside` is in half widths off its middle. */
export const beamHeight = (km: number, tilt: number, aside = 0): number => {
  const metres = 1e3 * km;
  return rainBeam.tower + metres * ((tilt * Math.PI) / 180 + aside * rainBeam.half + metres / rainBeam.bend);
};

/** Widths in the table of drops, and the widest drop and hailstone in mm. */
export const rainSizes = 512;
export const widest = [10, 40] as const;
const tables = new Map<number, Float32Array<ArrayBuffer>>();
/** Rows of the table: rain, hail, then drops while they are still snow, by how deep below 0 °C. */
export const rainRows = 2 + meltSteps;
/**
 * What drops, hailstones and melting flakes of every width do to a wave: three numbers each, their echo as an amplitude
 * whose square is the sixth power of the width in mm of a small drop that echoes as much, and the area in mm² they take out
 * of the beam. A flake goes by the width of its drop, and counts as many times as there are more of it in the air.
 */
export function dropTable(wave: (typeof rainWaves)[number]): Float32Array<ArrayBuffer> {
  const known = tables.get(wave.mm);
  if (known) {
    return known;
  }
  const { mm, water } = wave,
    table = new Float32Array(3 * rainRows * rainSizes),
    unit = mm ** 2 / Math.sqrt(Math.PI ** 5 * dielectric(water)),
    put = (row: number, k: number, { back, out }: ReturnType<typeof mie>, many = 1) =>
      table.set(
        [unit * Math.sqrt(many) * back[0], unit * Math.sqrt(many) * back[1], many * out],
        3 * (row * rainSizes + k),
      );
  for (let k = 0; k < rainSizes; k++) {
    const [drop, stone] = widest.map((most) => (most * (k + 0.5)) / rainSizes);
    const whole = mie(drop, mm, water);
    put(0, k, whole);
    put(1, k, mie(stone, mm, ice));
    melting(drop).forEach((wet, deep) => {
      if (wet === 1) {
        put(2 + deep, k, whole);
        return;
      }
      const flake = wetFlake(drop, wet, water, ice);
      put(2 + deep, k, mie(flake.width, mm, flake.index), flake.many);
    });
  }
  tables.set(mm, table);
  return table;
}

/** The echo in dBZ that a weather service takes for so much rain. */
export const rainDbz = (mm: number): number => 10 * Math.log10(200 * mm ** 1.6);
/** Rain in mm an hour that a weather service reads from an echo (Marshall and Palmer: Z = 200 R^1.6). */
export const rainRead = (echo: number): number => (echo / 200) ** (1 / 1.6);
/** What the radar heard at a place in km east (x) and south (y) of it: its echo in dBZ, and m/s away from the radar. */
export function rainHeard(
  echo: Float32Array,
  { x, y }: ViewPoint,
): Readonly<{ dbz: number; speed: number }> | undefined {
  const cell = (ray: number, gate: number) =>
      4 * (((ray + rainRays) % rainRays) * rainGates + Math.max(0, Math.min(rainGates - 1, gate))),
    ray = ((Math.atan2(x, -y) / (2 * Math.PI) + 1) % 1) * rainRays - 0.5,
    gate = (Math.hypot(x, y) / rainReach) * rainGates - 0.5,
    [i, j] = [Math.floor(ray), Math.floor(gate)],
    here = cell(Math.round(ray), Math.round(gate));
  // A cell holds the scene second it was heard, too.
  if (gate > rainGates - 0.5 || !echo[here + 1]) {
    return undefined;
  }
  // Evened out as the map is (`heard_at` in fields/field-storm.wgsl). Speeds next to each other may have flipped, so theirs is not.
  let [loud, all] = [0, 0];
  for (let a = -1; a <= 2; a++) {
    for (let b = -2; b <= 3; b++) {
      const weight = Math.exp(-1.1 * (i + a - ray) ** 2 - 0.42 * (j + b - gate) ** 2);
      loud += weight * Math.log10(Math.max(echo[cell(i + a, j + b)], 0.02));
      all += weight;
    }
  }
  return { dbz: (10 * loud) / all, speed: echo[here + 2] };
}
/** The map's colours, each from an amount of rain in mm an hour on. */
export const rainColours = [
  [0.2, '#8fd3e8'],
  [0.5, '#4f9fe6'],
  [1, '#2f62d0'],
  [2, '#38b25a'],
  [5, '#1f8a3d'],
  [10, '#f0dc46'],
  [20, '#f59a32'],
  [40, '#e6402f'],
  [80, '#c02a9a'],
] as const satisfies readonly (readonly [from: number, colour: string])[];

/** The map's colours for wind, each from a speed in m/s on: below 0 the rain comes, above it goes. */
export const windColours = [
  [-99, '#a9f5b4'],
  [-8, '#35c565'],
  [-5, '#1c7f42'],
  [-3, '#164a30'],
  [-1, '#87919a'],
  [1, '#5c1d26'],
  [3, '#a32733'],
  [5, '#e4473f'],
  [8, '#ffb09a'],
] as const satisfies readonly (readonly [from: number, colour: string])[];

/** World units beside the land that the radar's screen takes. */
export const rainScreen = 0.9;
/** The radar's screen, a panel beside the land, and the round map in it, in CSS pixels. */
export function rainMap(view: ViewTransform, { x, y, size }: Pick<CompositionFrame, 'x' | 'y' | 'size'>) {
  const clear = clearEdges(view.raster),
    right = clear.right - 8,
    // Beside the land, but never narrower than one can read, however the view is zoomed.
    beside = Math.min(viewWorldToCss(view, { x: x + size / 2, y }).x + 28, right - 340),
    left = Math.max(clear.left + 8, beside),
    radius = Math.max(60, Math.min((right - left) / 2 - 18, (clear.bottom - clear.top - 150) / 2)),
    width = 2 * radius + 36;
  return {
    left,
    top: clear.top,
    width,
    radius,
    middle: { x: left + width / 2, y: clear.top + 52 + radius },
    height: 2 * radius + 142,
  };
}

/** How much shorter the land looks from west to east where one sees it from the east and above, north to the right. */
export const rainSlant = 0.55;
type Slanted = Pick<CompositionFrame, 'x' | 'y' | 'size'>;
/** Where a place in km east (x) and south (y) of the radar lies in that view, in the world of its grid, and back. */
export const slantedPlace = ({ x, y, size }: Slanted, km: ViewPoint): ViewPoint => ({
  x: x - (km.y * size) / rainKm,
  y: y + (rainSlant * km.x * size) / rainKm,
});
export const slantedKm = ({ x, y, size }: Slanted, place: ViewPoint): ViewPoint => ({
  x: ((place.y - y) * rainKm) / (rainSlant * size),
  y: ((x - place.x) * rainKm) / size,
});

/** The number that a shower's own shape is made from, one a float holds exactly. */
export const showerSeed = (id: string): number =>
  [...id].reduce((sum, letter) => (31 * sum + letter.charCodeAt(0)) % 1_000_003, 7);
