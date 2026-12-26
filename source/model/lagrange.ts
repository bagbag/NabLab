import { gravityConstant } from '../field';
import type { SpatialRuntimeState } from '../runtime/spatial-state';
import type { FieldGroupDefinition, FieldObjectDefinition, ScalarFieldObject } from './field-document';
import type { FieldEditOperation } from './field-edits';
import { scalarObjectDefaults } from './scalar-document';
import type { ViewPoint } from './view-transform';

/** Planet mass over Sun mass, where L4 and L5 stop holding: the planet's share of both is (1 - sqrt(23/27)) / 2. */
export const lagrangeLimit = 1 / 24.96;
/** How far the planet is from the Sun, in world units. */
const distance = 0.3;

type Mass = ViewPoint & Readonly<{ mass: number }>;
export type LagrangePoint = ViewPoint & Readonly<{ name: 'L1' | 'L2' | 'L3' | 'L4' | 'L5' }>;

/** The middle the two turn about. */
const balance = (a: Mass, b: Mass): ViewPoint => {
  const total = a.mass + b.mass;
  return { x: (a.x * a.mass + b.x * b.mass) / total, y: (a.y * a.mass + b.y * b.mass) / total };
};

/**
 * The five places where a small body turns with the planet: there the pull of both gives just the turn. L1 to L3 lie on
 * the line through both, where that balance is found by halving; L4 and L5 make equal triangles with them, L4 ahead
 * of a planet that goes round counter-clockwise on screen (y down).
 */
export function lagrangePoints(sun: Mass, planet: Mass): readonly LagrangePoint[] {
  const share = planet.mass / (sun.mass + planet.mass);
  // Along the line in units of the distance, 0 the middle: what turning needs less what the two pull.
  const lack = (x: number) => {
    const s = x + share,
      p = x - 1 + share;
    return x - ((1 - share) * Math.sign(s)) / (s * s) - (share * Math.sign(p)) / (p * p);
  };
  const zero = (low: number, high: number) => {
    for (let step = 0; step < 50; step++) {
      const middle = (low + high) / 2;
      if (lack(middle) < 0) {
        low = middle;
      } else {
        high = middle;
      }
    }
    return (low + high) / 2;
  };
  const near = 1e-6,
    dx = planet.x - sun.x,
    dy = planet.y - sun.y,
    middle = balance(sun, planet);
  const along = (name: LagrangePoint['name'], at: number) => ({
    name,
    x: middle.x + at * dx,
    y: middle.y + at * dy,
  });
  const corner = (name: LagrangePoint['name'], side: number) => ({
    name,
    x: sun.x + dx / 2 + side * dy * Math.sqrt(0.75),
    y: sun.y + dy / 2 - side * dx * Math.sqrt(0.75),
  });
  return [
    along('L1', zero(-share + near, 1 - share - near)),
    along('L2', zero(1 - share + near, 2)),
    along('L3', zero(-2, -share - near)),
    corner('L4', 1),
    corner('L5', -1),
  ];
}

const isBody = (node: FieldObjectDefinition): node is ScalarFieldObject => node.kind === 'field';
export type LagrangeSystem = Readonly<{
  /** The group whose members pull on each other. */
  group: FieldGroupDefinition;
  sun: ScalarFieldObject;
  planet: ScalarFieldObject;
}>;

/** The Sun and planet whose Lagrange points a scene shows. */
export function lagrangeSystem(root: FieldGroupDefinition): LagrangeSystem | undefined {
  if (root.appearance === 'lagrange-points') {
    const bodies = root.children.filter((node) => node.enabled).filter(isBody),
      sun = bodies.find(({ appearance }) => appearance === 'gravity-star'),
      planet = bodies.find(({ appearance }) => appearance === 'gravity-planet');
    return sun && planet && sun.gain > 0 && planet.gain > 0 ? { group: root, sun, planet } : undefined;
  }
  for (const child of root.children) {
    const found = child.kind === 'group' && lagrangeSystem(child);
    if (found) {
      return found;
    }
  }
  return undefined;
}

const bodyOf = ({ frame, gain }: ScalarFieldObject): Mass => ({ x: frame.x, y: frame.y, mass: gain });
/** The small bodies of the system: whatever has no mass. */
export const isTestBody = ({ group }: LagrangeSystem, id: string) =>
  group.children.some((node) => node.id === id && isBody(node) && node.gain === 0);

/** Radians a second, counter-clockwise on screen. */
const turnOf = (sun: Mass, planet: Mass) =>
  Math.sqrt(
    (gravityConstant * (sun.mass + planet.mass)) / Math.hypot(planet.x - sun.x, planet.y - sun.y) ** 3,
  );
/**
 * What a small body at `at` starts with: the speed at which the pull there bends its way into a round about the middle.
 * On the five points that is just the planet's turn. A body a little farther in or out goes a little faster or slower,
 * as real Trojans do; with the planet's own turn it would fall into a long ellipse and leave L4 within seconds.
 */
const roundSpeed = (sun: Mass, planet: Mass, at: ViewPoint) => {
  const middle = balance(sun, planet),
    x = at.x - middle.x,
    y = at.y - middle.y,
    far = Math.hypot(x, y);
  let inward = 0;
  for (const body of [sun, planet]) {
    const dx = at.x - body.x,
      dy = at.y - body.y;
    inward += (gravityConstant * body.mass * (dx * x + dy * y)) / Math.max(Math.hypot(dx, dy), 0.02) ** 3;
  }
  const rate = far ? Math.sqrt(Math.max(0, inward)) / far : 0;
  return { x: rate * y, y: -rate * x };
};
const rotated = (angle: number, { x, y }: ViewPoint): ViewPoint => ({
  x: x * Math.cos(angle) - y * Math.sin(angle),
  y: x * Math.sin(angle) + y * Math.cos(angle),
});

/** The pair as it runs now: its middle, how far it has turned since the start and how fast it turns. */
export function lagrangeNow({ sun, planet }: LagrangeSystem, poses: SpatialRuntimeState['poses']) {
  const s = { ...poses[sun.id].frame, mass: sun.gain },
    p = { ...poses[planet.id].frame, mass: planet.gain },
    x = p.x - s.x,
    y = p.y - s.y,
    vx = poses[planet.id].velocity.x - poses[sun.id].velocity.x,
    vy = poses[planet.id].velocity.y - poses[sun.id].velocity.y;
  return {
    sun: s,
    planet: p,
    middle: balance(s, p),
    angle: Math.atan2(y, x) - Math.atan2(planet.frame.y - sun.frame.y, planet.frame.x - sun.frame.x),
    /** Radians a second, clockwise on screen. */
    rate: (x * vy - y * vx) / (x * x + y * y),
  };
}

/** The start from which a small body, going round with the planet, is at `at` now. */
export function startTurning(system: LagrangeSystem, poses: SpatialRuntimeState['poses'], at: ViewPoint) {
  const now = lagrangeNow(system, poses),
    [sun, planet] = [bodyOf(system.sun), bodyOf(system.planet)],
    middle = balance(sun, planet),
    from = rotated(-now.angle, { x: at.x - now.middle.x, y: at.y - now.middle.y }),
    start = { x: middle.x + from.x, y: middle.y + from.y };
  return { frame: start, initialVelocity: roundSpeed(sun, planet, start) };
}

/**
 * Puts bodies that were given a new start where that start has turned to by now, so that a body let go beside the
 * planet is beside it both now and after a restart.
 */
export function turnStarts(
  root: FieldGroupDefinition,
  state: SpatialRuntimeState,
  ids: readonly string[],
): SpatialRuntimeState {
  const system = lagrangeSystem(root),
    bodies = system ? ids.filter((id) => isTestBody(system, id)) : [];
  if (!system || !bodies.length) {
    return state;
  }
  const { angle, middle: center } = lagrangeNow(system, state.poses),
    middle = balance(bodyOf(system.sun), bodyOf(system.planet)),
    poses = { ...state.poses };
  for (const { id, frame, initialVelocity } of system.group.children) {
    if (bodies.includes(id)) {
      const from = rotated(angle, { x: frame.x - middle.x, y: frame.y - middle.y });
      poses[id] = {
        ...poses[id],
        frame: { ...frame, x: center.x + from.x, y: center.y + from.y },
        velocity: rotated(angle, initialVelocity),
      };
    }
  }
  return { ...state, poses };
}

/** A small body let go so that it goes round with the planet. */
export function testBody(id: string, name: string, color: string): ScalarFieldObject {
  return {
    ...scalarObjectDefaults(id),
    name,
    frame: { x: 0.5, y: 0.5, size: 0.006, rotation: 0 },
    // Far beyond the picture, so one that is thrown out leaves instead of bouncing back.
    domain: { x: 0.5, y: 0.5, size: 8, rotation: 0 },
    appearance: 'small-body',
    kind: 'field',
    gain: 0,
    offset: 0,
    color,
    producer: { kind: 'influence', formula: 'well', softness: 1 },
  };
}

const starters = [
  { id: 'near-l1', name: 'Body near L1', at: 'L1', out: -0.004, ahead: 0 },
  { id: 'near-l2', name: 'Body near L2', at: 'L2', out: 0.004, ahead: 0 },
  { id: 'near-l3', name: 'Body near L3', at: 'L3', out: 0.01, ahead: 0 },
  // The other two swing round their points, which are 60 degrees from the planet.
  { id: 'leading', name: 'Leading Trojan', at: 'L4', out: 0, ahead: 0.07 },
  { id: 'trailing', name: 'Trailing Trojan', at: 'L5', out: 0, ahead: -0.07 },
  { id: 'leading-swing', name: 'Swinging leading Trojan', at: 'L4', out: 0, ahead: 0.3 },
  { id: 'trailing-swing', name: 'Swinging trailing Trojan', at: 'L5', out: 0, ahead: -0.3 },
] as const;

const staying = '#83d990',
  leaving = '#ffb35c';
/** A starter at L4 or L5 shows whether the planet is light enough to hold it, like the mark it is beside. */
export function starterColor({ sun, planet }: LagrangeSystem, id: string): string | undefined {
  const at = starters.find((starter) => starter.id === id)?.at;
  return at === 'L4' || at === 'L5'
    ? planet.gain / sun.gain < lagrangeLimit
      ? staying
      : leaving
    : undefined;
}

/**
 * Where everything starts for a planet of `ratio` Sun masses, the two weighing `total` together: they turn about the
 * middle of the picture, and every starter is beside its point.
 */
export function lagrangeStarts(ratio: number, total = 1.02) {
  const sun = { x: 0.5 - (distance * ratio) / (1 + ratio), y: 0.5, mass: total / (1 + ratio) },
    planet = { x: sun.x + distance, y: 0.5, mass: total - sun.mass },
    turn = turnOf(sun, planet),
    points = lagrangePoints(sun, planet);
  const rigid = ({ x, y }: ViewPoint) => ({
    frame: { x, y },
    initialVelocity: { x: turn * (y - 0.5), y: -turn * (x - 0.5) },
  });
  const start = (at: ViewPoint) => ({
    frame: { x: at.x, y: at.y },
    initialVelocity: roundSpeed(sun, planet, at),
  });
  return {
    sun: { mass: sun.mass, ...rigid(sun) },
    planet: { mass: planet.mass, ...rigid(planet) },
    swing: turn ** 2,
    start,
    bodies: starters.map(({ id, name, at, out, ahead }) => {
      const point = points.find((candidate) => candidate.name === at)!,
        x = point.x - 0.5,
        y = point.y - 0.5,
        reach = 1 + out / Math.hypot(x, y),
        off = rotated(-ahead, { x: x * reach, y: y * reach });
      return {
        id,
        name,
        color: at === 'L4' || at === 'L5' ? staying : leaving,
        ...start({ x: 0.5 + off.x, y: 0.5 + off.y }),
      };
    }),
  };
}

/** Makes the planet weigh `ratio` Suns and gives every body the start that belongs to it, those let go by hand included. */
export function setPlanetRatio(root: FieldGroupDefinition, ratio: number): readonly FieldEditOperation[] {
  const system = lagrangeSystem(root);
  if (!system) {
    return [];
  }
  const next = lagrangeStarts(ratio, system.sun.gain + system.planet.gain);
  const mass = (target: ScalarFieldObject, gain: number): FieldEditOperation => ({
    kind: 'patch-scalar-values',
    targets: [target.id],
    patch: { gain },
  });
  const place = (target: string, patch: ReturnType<typeof next.start>): FieldEditOperation => ({
    kind: 'patch-spatial-transform',
    target,
    patch: { frame: patch.frame, initialVelocity: patch.initialVelocity },
  });
  return [
    mass(system.sun, next.sun.mass),
    mass(system.planet, next.planet.mass),
    place(system.sun.id, next.sun),
    place(system.planet.id, next.planet),
    ...system.group.children
      .filter(({ id }) => isTestBody(system, id))
      .map(({ id, frame }) => place(id, next.bodies.find((body) => body.id === id) ?? next.start(frame))),
  ];
}

const mostDropped = 12;
/** Lets a small body go at `at` among those of the scene; past `most` by hand, the oldest goes. */
export function dropTestBody(
  root: FieldGroupDefinition,
  poses: SpatialRuntimeState['poses'],
  at: ViewPoint,
  id: string,
): readonly FieldEditOperation[] {
  const system = lagrangeSystem(root);
  if (!system) {
    return [];
  }
  const { frame, initialVelocity } = startTurning(system, poses, at),
    body = testBody(id, 'Small body', '#f4f1e8'),
    dropped = system.group.children.filter(
      (node) => isTestBody(system, node.id) && !starters.some((starter) => starter.id === node.id),
    );
  return [
    ...dropped
      .slice(0, Math.max(0, dropped.length + 1 - mostDropped))
      .map((node): FieldEditOperation => ({ kind: 'remove-object', target: node.id })),
    {
      kind: 'insert-object',
      parent: system.group.id,
      object: { ...body, frame: { ...body.frame, ...frame }, initialVelocity },
    },
  ];
}
