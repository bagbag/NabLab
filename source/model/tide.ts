import { gravityConstant } from '../field';
import type { SpatialRuntimeState } from '../runtime/spatial-state';
import type { FieldGroupDefinition, ScalarFieldObject } from './field-document';
import type { FieldEditOperation } from './field-edits';
import type { ViewPoint } from './view-transform';

/** The planet's radius, in which the scene counts distances. */
export const tidePlanetRadius = 0.09;
/** A moon of 19 loose pieces: one in the middle, 6 and 12 round it, held together by their own pull alone. */
export const pieceCore = 0.0085;
const moonMass = 0.018,
  moonRadius = 5 * pieceCore;
const pieces = Array.from({ length: 25 }, (_, at) => {
  const across = Math.floor(at / 5) - 2,
    up = (at % 5) - 2;
  return { x: across + up / 2, y: (up * Math.sqrt(3)) / 2 };
}).filter(({ x, y }) => Math.hypot(x, y) < 2.1);

/**
 * How far from a planet a moon of loose pieces, which keeps one side to it, comes apart: there the planet pulls the
 * near pieces away, and swings the far ones off, as hard as the moon's own pull holds them (Roche's limit for gravel).
 */
export const tidalLimit = (planet: number): number => moonRadius * Math.cbrt((3 * planet) / moonMass);

export function tidalSystem(root: FieldGroupDefinition) {
  for (const group of root.children) {
    if (group.kind === 'group' && group.appearance === 'tidal-moon') {
      const bodies = group.children.filter(
          (node): node is ScalarFieldObject => node.kind === 'field' && node.enabled,
        ),
        planet = bodies.find(({ appearance }) => appearance === 'gravity-planet'),
        moon = bodies.filter(({ appearance }) => appearance === 'small-body');
      return planet && moon.length ? { group, planet, moon } : undefined;
    }
  }
  return undefined;
}
export type TidalSystem = NonNullable<ReturnType<typeof tidalSystem>>;

const middleOf = (points: readonly ViewPoint[]): ViewPoint => ({
  x: points.reduce((sum, { x }) => sum + x, 0) / points.length,
  y: points.reduce((sum, { y }) => sum + y, 0) / points.length,
});

/** Where the moon starts, seen from the planet. */
export function moonStart({ planet, moon }: TidalSystem) {
  const middle = middleOf(moon.map(({ frame }) => frame)),
    x = middle.x - planet.frame.x,
    y = middle.y - planet.frame.y;
  return { distance: Math.hypot(x, y), angle: Math.atan2(y, x) };
}

/** A whole moon on a round orbit, turning as it goes round so that it keeps one side to the planet. */
export function moonPieces(planet: ViewPoint, mass: number, distance: number, angle: number) {
  const turn = Math.sqrt((gravityConstant * mass) / distance ** 3),
    cos = Math.cos(angle),
    sin = Math.sin(angle);
  return pieces.map((piece) => {
    const out = distance + 2.02 * pieceCore * piece.x,
      along = 2.02 * pieceCore * piece.y,
      x = out * cos - along * sin,
      y = out * sin + along * cos;
    return {
      frame: { x: planet.x + x, y: planet.y + y, size: pieceCore, rotation: 0 },
      initialVelocity: { x: -turn * y, y: turn * x },
      // The side to the planet, the middle and the far side, which make the two arms.
      side: piece.x < -0.4 ? ('near' as const) : piece.x > 0.4 ? ('far' as const) : ('middle' as const),
    };
  });
}
export const pieceMass = moonMass / pieces.length;

/** How hard the planet pulls the moon apart where it starts, in the moon's own pull. */
export const tideAtStart = (system: TidalSystem): number =>
  (tidalLimit(system.planet.gain) / moonStart(system).distance) ** 3;

/** Nearer than this the moon would start in the planet. */
export const nearestMoon = 1.6 * tidePlanetRadius;
/** Puts the whole moon on a round orbit at this distance, for a planet of this mass. */
export function setMoon(
  system: TidalSystem,
  { mass = system.planet.gain, ...to }: Readonly<{ distance?: number; angle?: number; mass?: number }>,
): readonly FieldEditOperation[] {
  const { distance, angle } = { ...moonStart(system), ...to },
    starts = moonPieces(system.planet.frame, mass, Math.max(nearestMoon, distance), angle);
  return system.moon.flatMap(({ id }, at) =>
    starts[at]
      ? [
          {
            kind: 'patch-spatial-transform' as const,
            target: id,
            patch: {
              frame: { x: starts[at].frame.x, y: starts[at].frame.y },
              initialVelocity: starts[at].initialVelocity,
            },
          },
        ]
      : [],
  );
}

/** How many pieces the biggest lump has: those that touch, or nearly. */
export function biggestLump(
  moon: readonly Readonly<{ id: string }>[],
  poses: SpatialRuntimeState['poses'],
): number {
  const left = new Set(moon.map(({ id }) => id));
  let biggest = 0;
  for (const first of left) {
    left.delete(first);
    const lump = [first];
    for (const id of lump) {
      const { x, y } = poses[id].frame;
      for (const other of left) {
        const { frame } = poses[other];
        if (Math.hypot(frame.x - x, frame.y - y) < 3.2 * pieceCore) {
          left.delete(other);
          lump.push(other);
        }
      }
    }
    biggest = Math.max(biggest, lump.length);
  }
  return biggest;
}
