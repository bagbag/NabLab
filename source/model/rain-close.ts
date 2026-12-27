import type { CompositionFrame } from '../composition';
import { rainMap } from './rain';
import { clearEdges, type ViewTransform } from './view-transform';

/** The piece of the beam seen from near: nodes across and down, mm from one to the next, and how deep it is in mm. */
export const closeNodes = [192, 120] as const;
export const closeCell = 1.6;
const deep = 150;
/** Nodes around it that swallow what runs out. */
export const closeRim = 30;
/** Drops it holds at most. */
export const mostDrops = 256;
/** Cubic metres of air in it. */
export const closeAir = (closeNodes[0] * closeNodes[1] * closeCell ** 2 * deep) / 1e9;

/** A drop by its place in mm from the upper left corner, its width in mm, and how much of it is in the picture. */
export type NearDrop = Readonly<{ x: number; y: number; width: number; share: number }>;

/** Evenly scattered, 0 to 1, the same for the same numbers. */
const chance = (drop: number, what: number) => {
  const s = Math.sin(127.1 * drop + 311.7 * what + 1.3) * 43758.5453;
  return s - Math.floor(s);
};
/**
 * The drops that hang in the piece of beam in rain of `amount` mm an hour, as many and as wide as fields/rain-sum.wgsl
 * takes them. They fall some 800 times slower than they do, well behind the slowed wave,
 * and each drifts a little differently, as in gusty air.
 */
export function nearDrops({ amount, wide }: { amount: number; wide: number }, seconds: number): NearDrop[] {
  const slope = (4.1 * amount ** -0.21) / wide,
    count = Math.min(mostDrops, ((amount * slope ** 3.67) / 0.10531) * closeAir),
    beside = 40,
    along = (from: number, speed: number, long: number) => {
      const room = long + 2 * beside,
        at = (from * room + speed * seconds) % room;
      // It fades in and out beside the picture.
      return { at: at - beside, share: Math.min(1, at / 20, (room - at) / 20) };
    };
  return Array.from({ length: Math.ceil(count) }, (_, k) => {
    const width = Math.min(6, -Math.log(1 - chance(k, 0)) / slope),
      fall = 5 * width ** 0.67,
      x = along(chance(k, 1), 0.3 * fall + 2 + 5 * chance(k, 2), closeNodes[0] * closeCell),
      y = along(chance(k, 3), fall, closeNodes[1] * closeCell);
    return { x: x.at, y: y.at, width, share: Math.min(1, count - k) * x.share * y.share };
  });
}

/** The window of the close-up over the lower part of the land, in CSS pixels. */
export function closeWindow(view: ViewTransform, frame: Pick<CompositionFrame, 'x' | 'y' | 'size'>) {
  const clear = clearEdges(view.raster),
    left = clear.left + 12,
    width = Math.max(300, Math.min(760, 0.6 * (rainMap(view, frame).left - left))),
    wide = width - 24,
    high = (wide * closeNodes[1]) / closeNodes[0],
    trace = Math.max(48, 0.16 * wide),
    height = 40 + high + 34 + trace + 14,
    top = Math.max(clear.top, clear.bottom - 12 - height);
  return {
    left,
    top,
    width,
    height,
    picture: { left: left + 12, top: top + 40, width: wide, height: high },
    trace: { left: left + 12, top: top + 74 + high, width: wide, height: trace },
  };
}
