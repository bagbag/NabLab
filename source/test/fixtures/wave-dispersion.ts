/** The 4th-order operator's symbol along one axis, in cell units: L e = −S(θ) e for e = cos(θ(i + ½)). */
const symbol4 = (theta: number) => (30 - 32 * Math.cos(theta) + 2 * Math.cos(2 * theta)) / 12;
/** The 2nd-order operator's symbol along one axis. */
const symbol2 = (theta: number) => 2 - 2 * Math.cos(theta);

/**
 * The 4-4 step's kick on a mode of `theta` per node along `axes` axes (1 on an axis, 2 on the diagonal) in a medium of
 * index `index`, as a multiple of the mode: ν² S4 − ν⁴ S2² / 12 with ν = courant / index.
 */
export function waveKick(courant: number, theta: number, axes = 1, index = 1): number {
  const nu2 = (courant / index) ** 2;
  return nu2 * axes * symbol4(theta) - (nu2 * nu2 * (axes * symbol2(theta)) ** 2) / 12;
}

/** The exact discrete dispersion: cos(ω dt) = 1 − kick / 2. Returns ω dt. */
export const waveOmegaDt = (courant: number, theta: number, axes = 1, index = 1) =>
  Math.acos(1 - waveKick(courant, theta, axes, index) / 2);
