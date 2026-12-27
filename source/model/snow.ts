import { over, plus, scaled, times, type Complex } from './mie';

/** Metres below the level of 0 °C that flakes are followed, in steps; below that all is rain. */
export const meltStep = 40;
export const meltSteps = 28;

/** Speeds at which a drop falls (Atlas and Ulbrich 1977) and a dry flake of its mass (Locatelli and Hobbs 1974), in m/s. */
const dropFall = (width: number) => 3.78 * width ** 0.67,
  flakeFall = (width: number) => Math.min(dropFall(width), 0.8 * flakeWidth(width) ** 0.16);
/** Width in mm of a dry flake that melts to a drop of this width: its mass is 0.069 times its width squared (in kg and m). */
function flakeWidth(width: number) {
  return Math.max(1.03 * width, 1e3 * Math.sqrt(((Math.PI / 6) * 1e-6 * width ** 3) / 0.069));
}
/** The share of water that a flake holds, partly molten, and how it falls between flake and drop (Mitra et al. 1990). */
const fallOf = (width: number, wet: number) =>
  flakeFall(width) + (dropFall(width) - flakeFall(width)) * (0.246 * wet + 0.754 * wet ** 7);
/** Its density against water: it closes up evenly as it melts (Mitra et al. 1990). `flat` is its height against its width. */
const densityOf = (width: number, wet: number, flat = 1) => {
  const dry = Math.min(0.5, (width / flakeWidth(width)) ** 3 / flat);
  return dry + (1 - dry) * wet;
};

/**
 * How a flake that melts to a drop of this width falls through the layer: per step below 0 °C its share of water, from
 * nothing but the heat that air 0.6 °C warmer every 100 m, and the vapour settling on it, bring it on its way.
 */
export function melting(width: number): readonly number[] {
  const shares: number[] = [],
    fine = 4,
    mass = (Math.PI / 6) * 1e-6 * width ** 3,
    // What the wind of its fall adds to that heat, much as for a drop of its mass.
    wind = 0.86 * Math.sqrt((1e-3 * width * dropFall(width)) / 1.33e-5),
    carried = wind < 1 ? 1 + 0.14 * wind * wind : 0.86 + 0.28 * wind;
  let wet = 0;
  for (let deep = 0; deep < meltStep * meltSteps; deep += fine) {
    if (deep % meltStep === 0) {
      shares.push(wet);
    }
    const flat = 0.3 + 0.7 * wet,
      bent = Math.sqrt(1 - flat * flat),
      across = (1e-3 * width) / Math.cbrt(flat * densityOf(width, wet, flat)),
      // Of a flat ball, as in electricity.
      reach = ((0.8 + 0.2 * wet) * across * (bent < 0.01 ? 1 : bent / Math.asin(bent))) / 2,
      // Watts per metre and degree: 0.024 through the air and 0.018 from vapour.
      heat = 4 * Math.PI * reach * carried * 0.006 * (deep + fine / 2) * 0.042;
    wet = Math.min(1, wet + (fine * heat) / (fallOf(width, wet) * 3.34e5 * mass));
  }
  return shares;
}

/** Maxwell Garnett's rule for the square of an index: small balls that fill a share of what is around them. */
function mixed(around: Complex, balls: Complex, share: number): Complex {
  const part = scaled(over(plus(balls, scaled(around, -1)), plus(balls, scaled(around, 2))), share);
  return times(around, over(plus([1, 0], scaled(part, 2)), plus([1, 0], scaled(part, -1))));
}

/** Width in mm of the ball that a flake, so far molten, fills with its air. */
export const flakeBall = (width: number, wet: number) => width / Math.cbrt(densityOf(width, wet));
/**
 * The ball that stands for a flake, not yet all molten, in a wave: its width in mm and its index, and how many more there are of it in the
 * air than drops of its mass below, since it falls more slowly. Two rules bound a flake: water all through it with airy ice
 * inside, and air all through it with wet ice inside. Their middle comes nearest to measured layers.
 */
export function wetFlake(width: number, wet: number, water: Complex, ice: Complex) {
  const density = densityOf(width, wet),
    [liquid, solid] = [times(water, water), times(ice, ice)],
    waterPart = wet * density,
    icePart = ((1 - wet) * density) / 0.917,
    air = Math.max(0, 1 - waterPart - icePart),
    soaked = mixed(liquid, mixed(solid, [1, 0], air / (air + icePart)), 1 - waterPart),
    strewn = mixed([1, 0], mixed(liquid, solid, icePart / (waterPart + icePart)), 1 - air),
    [re, im] = scaled(plus(soaked, strewn), 0.5),
    size = Math.hypot(re, im);
  return {
    width: flakeBall(width, wet),
    index: [Math.sqrt((size + re) / 2), Math.sqrt((size - re) / 2)] as const,
    many: dropFall(width) / fallOf(width, wet),
  };
}
