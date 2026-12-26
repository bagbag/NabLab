import { advanceSpatialState, createSpatialState, pairContactRadius } from '../runtime/spatial-state';
import {
  sliceRateOf,
  type FieldDocument,
  type FieldGroupDefinition,
  type ScalarFieldObject,
} from './field-document';
import type { FieldEditOperation } from './field-edits';
import type { ViewPoint } from './view-transform';

/**
 * The Slingshot scene is to Jupiter's scale: its planet of 0.3 goes at 0.15 world units a second for Jupiter's
 * 13.07 km/s, and is as big as Jupiter (71492 km) with its real pull. A world unit is 2.8 million km, a second 9 hours.
 */
export const jupiter = { mass: 0.3, speed: 0.15, radius: 0.0257 } as const;
export const kmPerSecond = 13.07 / jupiter.speed;

export type FlybyPoint = Readonly<{
  time: number;
  probe: ViewPoint;
  planet: ViewPoint;
  /** In the picture, and as the planet sees it: world units a second. */
  speed: number;
  relative: number;
  distance: number;
}>;
export type Flyby = Readonly<{
  points: readonly FlybyPoint[];
  /** The probe as far from the planet again as it started, if the lap gets there. */
  after?: FlybyPoint;
  crashes: boolean;
}>;

export function flybySystem(root: FieldGroupDefinition) {
  for (const group of root.children) {
    if (group.kind === 'group' && group.appearance === 'flyby') {
      const body = (look: string) =>
          group.children.find(
            (node): node is ScalarFieldObject =>
              node.kind === 'field' && node.enabled && node.appearance === look,
          ),
        planet = body('gravity-planet'),
        probe = body('small-body');
      return planet && probe && { planet, probe };
    }
  }
  return undefined;
}

/** When the scene's probe passes the planet, in seconds from the start. */
const passing = 1.6;
/**
 * Lets the planet go at `speed` and gives the probe the start that looks the same from the planet, so that the pass and
 * its place stay and only what the planet's motion adds changes.
 */
export function setFlybySpeed(
  { planet, probe }: NonNullable<ReturnType<typeof flybySystem>>,
  speed: number,
): readonly FieldEditOperation[] {
  const { x, y } = planet.initialVelocity,
    // Never quite 0, which would lose the direction.
    by = Math.max(speed, 1e-6) / Math.hypot(x, y) - 1,
    more = { x: x * by, y: y * by };
  return [planet, probe].map(({ id, frame, initialVelocity }) => ({
    kind: 'patch-spatial-transform',
    target: id,
    patch: {
      frame: { x: frame.x - passing * more.x, y: frame.y - passing * more.y },
      initialVelocity: { x: initialVelocity.x + more.x, y: initialVelocity.y + more.y },
    },
  }));
}

/** One lap of a flyby (or 5 s where the scene does not repeat) from its start, on the running scene's own steps; `launch` is the probe's velocity being aimed. */
export function planFlyby(
  document: FieldDocument,
  loop: number | undefined,
  launch?: ViewPoint,
): Flyby | undefined {
  const bodies = flybySystem(document.root);
  if (!bodies) {
    return undefined;
  }
  const seconds = loop || 5,
    step = 1 / 60,
    points: FlybyPoint[] = [];
  let state = createSpatialState(document.root),
    closest = 0,
    after: FlybyPoint | undefined;
  if (launch) {
    const { probe } = bodies;
    state = {
      ...state,
      poses: { ...state.poses, [probe.id]: { ...state.poses[probe.id], velocity: launch } },
    };
  }
  while (state.time < seconds + step / 2) {
    const probe = state.poses[bodies.probe.id],
      planet = state.poses[bodies.planet.id],
      point = {
        time: state.time,
        probe: { x: probe.frame.x, y: probe.frame.y },
        planet: { x: planet.frame.x, y: planet.frame.y },
        speed: Math.hypot(probe.velocity.x, probe.velocity.y),
        relative: Math.hypot(probe.velocity.x - planet.velocity.x, probe.velocity.y - planet.velocity.y),
        distance: Math.hypot(probe.frame.x - planet.frame.x, probe.frame.y - planet.frame.y),
      };
    points.push(point);
    if (point.distance < points[closest].distance) {
      closest = points.length - 1;
    }
    if (!after && closest > 0 && point.distance >= points[0].distance) {
      // Between two steps, so that before and after compare at exactly the same distance.
      const last = points[points.length - 2],
        part = (points[0].distance - last.distance) / (point.distance - last.distance),
        between = (a: number, b: number) => a + part * (b - a),
        place = (a: ViewPoint, b: ViewPoint) => ({ x: between(a.x, b.x), y: between(a.y, b.y) });
      after = {
        time: between(last.time, point.time),
        probe: place(last.probe, point.probe),
        planet: place(last.planet, point.planet),
        speed: between(last.speed, point.speed),
        relative: between(last.relative, point.relative),
        distance: points[0].distance,
      };
    }
    state = advanceSpatialState(document.root, state, step, sliceRateOf(document));
  }
  return {
    points,
    after,
    crashes: points[closest].distance < pairContactRadius(bodies.planet, bodies.planet.frame.size),
  };
}
