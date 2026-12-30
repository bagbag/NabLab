/**
 * The grip of wheels on rails: it falls the faster they slip (O. Polach, Creep forces in simulations of traction vehicles
 * running on adhesion limit, Wear 258, 2005, eq. 9 and 11). Where sand lies as he measured it on dry rail under a GM SD45X
 * at 16 to 32 km/h (his table 1). A bare rail keeps the shape and lowers it: how far is set for one in daily use, dry, and
 * for one that rain has just wetted (K. Six and others, Tribology International, 2016: peaks near 0.2, down to 0.06 at much slip).
 */
export const railGrip = {
  bare: { firm: 0.68, slides: 0.14, dry: 0.28, wet: 0.2, falls: 0.4, by: 0.6 },
  sand: { firm: 0.68, slides: 0.14, most: 0.4, falls: 0.44, by: 0.6 },
  /** By Hertz and Kalker for a wheel of 0.59 m under 51 kN: how steeply the grip grows with the creep, times its most. */
  steep: 137,
  /** Set: m/s below which slip counts as if at this speed. */
  slow: 1,
} as const;
/** N along the rail for a weight in N, while the rims run `slip` m/s faster than a train at this speed; `most` is the bare rail's, dry or wet. */
export function gripAt(
  weight: number,
  slip: number,
  speed: number,
  sand: number,
  steep: number = railGrip.steep,
  most: number = railGrip.bare.dry,
) {
  const { bare, sand: sanded, slow } = railGrip,
    w = Math.abs(slip),
    creep = w / Math.max(slow, Math.abs(speed)),
    of = ({ firm, slides, falls, by }: Omit<Record<keyof typeof sanded, number>, 'most'>, peak: number) => {
      const rubs = peak * ((1 - falls) * Math.exp(-by * w) + falls),
        e = (steep / rubs) * creep;
      return ((2 * rubs) / Math.PI) * ((firm * e) / (1 + (firm * e) ** 2) + Math.atan(slides * e));
    };
  return Math.sign(slip) * weight * ((1 - sand) * of(bare, most) + sand * of(sanded, sanded.most));
}

/** The most that the rails can bear at this speed, N: the top of that curve. */
export const gripLimit = (weight: number, speed: number, sand: number, steep?: number, most?: number) =>
  Math.max(...Array.from({ length: 40 }, (_, k) => gripAt(weight, 0.03 * (k + 1), speed, sand, steep, most)));
