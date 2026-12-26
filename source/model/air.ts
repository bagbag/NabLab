const gravity = 9.81;

/**
 * Real air on a Fluid grid, whose speeds are world units per scene second: `metres` is a world unit's size, and
 * `faster` how many times real time a scene second shows (below 1, slow motion). Speeds, lift and rates of one scene
 * all go through it, so they stay in step with each other.
 */
export function airScale(metres: number, faster = 1) {
  return {
    /** m/s of the air per world unit a scene second, which is what a speed slider multiplies by. */
    metresPerSecond: metres / faster,
    speed: (metresPerSecond: number) => (metresPerSecond * faster) / metres,
    /** Losses and fades, per real second. */
    rate: (perSecond: number) => perSecond * faster,
    /**
     * The Fluid's Buoyancy for a dye of 1 that is `kelvin` warmer than the air round it: g·(1 − T_around / T_warm), the
     * share of its weight the warm air lacks. For a room that is g·ΔT/T; a flame's stays below g, where g·ΔT/T would
     * reach several g.
     */
    lift: (kelvin: number, around = 295) => (gravity * (kelvin / (around + kelvin)) * faster ** 2) / metres,
  };
}
