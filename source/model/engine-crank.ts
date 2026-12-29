/** A piston, its rod and a crank. Angles in radians, 0 with the piston at its far left; lengths in metres. */
export type Rod = Readonly<{ radius: number; rod: number }>;

/** How far the piston is from its far left. */
export function pistonAt({ radius, rod }: Rod, angle: number) {
  const across = radius * Math.sin(angle);
  return radius * (1 - Math.cos(angle)) + rod - Math.sqrt(rod * rod - across * across);
}
/** Metres that the piston moves a radian: also the torque that a newton on it gives. */
export function leverOf({ radius, rod }: Rod, angle: number) {
  const across = radius * Math.sin(angle);
  return across + (across * radius * Math.cos(angle)) / Math.sqrt(rod * rod - across * across);
}
