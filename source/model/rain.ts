import type { CompositionFrame } from '../composition';
import { dielectric, mie } from './mie';
import { clearEdges, viewWorldToCss, type ViewTransform } from './view-transform';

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

/** Widths in the table of drops, and the widest drop and hailstone in mm. */
export const rainSizes = 512;
export const widest = [10, 40] as const;
/**
 * What drops and hailstones of every width do to a wave: three numbers each, their echo as an amplitude whose square is the
 * sixth power of the width in mm of a small drop that echoes as much, and the area in mm² they take out of the beam.
 */
export function dropTable({ mm, water }: (typeof rainWaves)[number]): Float32Array<ArrayBuffer> {
  const table = new Float32Array(2 * 3 * rainSizes),
    unit = mm ** 2 / Math.sqrt(Math.PI ** 5 * dielectric(water));
  widest.forEach((most, kind) => {
    for (let k = 0; k < rainSizes; k++) {
      const { back, out } = mie((most * (k + 0.5)) / rainSizes, mm, kind ? ice : water);
      table.set([unit * back[0], unit * back[1], out], 3 * (kind * rainSizes + k));
    }
  });
  return table;
}

/** Rain in mm an hour that a weather service reads from an echo (Marshall and Palmer: Z = 200 R^1.6). */
export const rainRead = (echo: number): number => (echo / 200) ** (1 / 1.6);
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

/** The number that a shower's own shape is made from, one a float holds exactly. */
export const showerSeed = (id: string): number =>
  [...id].reduce((sum, letter) => (31 * sum + letter.charCodeAt(0)) % 1_000_003, 7);
