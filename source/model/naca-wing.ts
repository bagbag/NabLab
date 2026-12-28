import type { GridDefinition } from './grid-field';

/**
 * The NACA 0012 of the wind tunnel, one of the most measured wing sections there is. The solver works out its skin by itself
 * (`wing_` in fields/grid-lbm.wgsl); a grid without a chord has none.
 */
export const sectionThickness = 0.12;
/** Where along the chord it turns: the quarter chord, about which the air barely twists it. */
export const pivotShare = 0.25;
/** Where that pivot stands from the middle of the tunnel, in the grid's units. */
export const pivotPlace = { x: -0.2, y: 0 } as const;
/** The tilts its scene offers, in degrees; positive lifts the nose. */
export const wingTilts = { min: -6, max: 28 } as const;

export const holdsWing = ({ solver, params }: GridDefinition) => solver === 'lbm' && params.chord > 0;

/** Half the thickness at a share of the chord, in chords, with a closed trailing edge (Abbott and von Doenhoff, 1959). */
export const halfThickness = (x: number) =>
  5 *
  sectionThickness *
  (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x ** 2 + 0.2843 * x ** 3 - 0.1036 * x ** 4);

const stations = 60;
/** The edge in chords from the pivot, y down: the upper side from the nose, then the lower side back. */
export const sectionOutline: readonly Readonly<{ x: number; y: number }>[] = [-1, 1].flatMap((side) => {
  const points = Array.from({ length: stations + 1 }, (_, k) => {
    // Closer towards the ends, where the nose is round.
    const share = 0.5 * (1 - Math.cos((Math.PI * k) / stations));
    return { x: share - pivotShare, y: side * Math.max(0, halfThickness(share)) };
  });
  return side < 0 ? points : points.reverse();
});

/** Which way the skin faces at a share of the chord, from the wing outwards; `side` is -1 above. */
export function skinNormal(share: number, side: 1 | -1): Readonly<{ x: number; y: number }> {
  const step = 0.002,
    from = Math.max(0, share - step),
    slope = (halfThickness(Math.min(1, share + step)) - halfThickness(from)) / (share + step - from),
    length = Math.hypot(1, slope);
  return share === 0 ? { x: -1, y: 0 } : { x: -slope / length, y: side / length };
}

/** The pressure holes, at shares of the chord: 14 above, 13 below; the one in the nose serves both. */
const holeShares = [0, 0.02, 0.05, 0.1, 0.16, 0.23, 0.31, 0.4, 0.49, 0.58, 0.67, 0.76, 0.85, 0.93];
export type SkinPlace = Readonly<{
  share: number;
  side: 1 | -1;
  x: number;
  y: number;
  nx: number;
  ny: number;
}>;
const onSkin = (share: number, side: 1 | -1): SkinPlace => {
  const { x: nx, y: ny } = skinNormal(share, side);
  return { share, side, x: share - pivotShare, y: side * halfThickness(share), nx, ny };
};
export const wingHoles: readonly SkinPlace[] = [
  ...holeShares.map((share) => onSkin(share, -1)),
  ...holeShares.slice(1).map((share) => onSkin(share, 1)),
];
/** The threads glued to the upper side. */
export const wingTufts: readonly SkinPlace[] = [0.16, 0.29, 0.42, 0.55, 0.68, 0.81, 0.94].map((share) =>
  onSkin(share, -1),
);

/** A place in chords from the pivot as the wing turns it, in the grid's units from the pivot. */
export function turnedPlace(
  chord: number,
  degrees: number,
  { x, y }: Readonly<{ x: number; y: number }>,
): Readonly<{ x: number; y: number }> {
  const angle = (degrees * Math.PI) / 180,
    cos = Math.cos(angle),
    sin = Math.sin(angle);
  return { x: chord * (cos * x - sin * y), y: chord * (sin * x + cos * y) };
}
