/** A piston, its rod, a crank and a flywheel. Angles in radians, 0 with the piston at its far left; lengths in metres. */
export type Crank = {
  angle: number;
  /** Radians a second. */
  speed: number;
  readonly radius: number;
  readonly rod: number;
  /** kg m² of all that turns. */
  readonly inertia: number;
  /** kg that go to and fro with the piston: they lend the wheel their speed and take it back. */
  readonly slides: number;
  /** Rings and glands hold the piston with this force, N, the bearings the shaft with this torque, N m. */
  readonly rings: number;
  readonly bearings: number;
  /** Metal at rest holds this many times firmer. */
  readonly sticks: number;
};
type Rod = Pick<Crank, 'radius' | 'rod'>;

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

/** How that changes a radian on. */
function leverSlope({ radius, rod }: Rod, angle: number) {
  const across = radius * Math.sin(angle),
    along = radius * Math.cos(angle),
    reach = Math.sqrt(rod * rod - across * across);
  return along + (along * along - across * across) / reach + (across * along) ** 2 / reach ** 3;
}

/**
 * Turns the wheel under the forces on its pistons (to the right) and a braking torque; what the metal rubs away in heat is
 * the answer, in J. The first piston is on the crank, every other a quarter turn further on. `blocks` is a torque that only
 * holds, as brake blocks do. The angle has already moved on by speed x seconds: the gas felt the piston on that way.
 */
export function turnCrank(
  crank: Crank,
  forces: readonly number[],
  brake: number,
  seconds: number,
  blocks = 0,
) {
  const was = crank.speed,
    moving = Math.sign(was);
  let { inertia } = crank,
    drive = -brake,
    holds = crank.bearings + blocks;
  forces.forEach((force, k) => {
    const angle = crank.angle + (k * Math.PI) / 2,
      lever = leverOf(crank, angle);
    inertia += crank.slides * lever * lever;
    drive += force * lever - crank.slides * lever * leverSlope(crank, angle) * was * was;
    holds += crank.rings * Math.abs(lever);
  });
  if (!moving) {
    if (Math.abs(drive) > crank.sticks * holds) {
      crank.speed = ((drive - Math.sign(drive) * holds) / inertia) * seconds;
    }
    return 0;
  }
  const next = was + ((drive - moving * holds) / inertia) * seconds;
  // Friction stops metal, it never turns it back.
  crank.speed = next * moving <= 0 ? 0 : next;
  return holds * Math.abs(was) * seconds;
}
