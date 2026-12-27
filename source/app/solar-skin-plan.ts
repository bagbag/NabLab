import {
  compositionTransformPoint,
  compositionTransformVector,
  type CompositionFrame,
  type ResolvedCompositionMotion,
} from '../composition';
import { gravityConstant } from '../field';
import type { FieldObjectDefinition, ScalarFieldObject } from '../model/field-document';
import { lagrangeSystem, starterColor } from '../model/lagrange';
import { surfaceEllipse } from '../model/view-tilt';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import {
  pairContactRadius,
  resolvedMotions,
  spatialStrength,
  type MotionGroup,
  type SpatialRuntimeState,
} from '../runtime/spatial-state';

type OrbitGuide = ViewPoint &
  Readonly<{ rx: number; ry: number; rotation: number; onSurface?: readonly ViewPoint[] }>;
export type SolarSkin = Readonly<{
  radius: number;
  mass: number;
  name: string;
  star: boolean;
  /** Too light to pull on the others: no guide shows the round it would make alone. */
  small?: true;
  /** In place of the body's own. */
  color?: string;
  /** A mass that gives no light: a black disc in a faint ring, wider with more mass. */
  dark?: true;
  orbit?: OrbitGuide;
}>;

/** World units, for mass 1. */
const darkBodyRadius = 0.028;

const isWell = (node: FieldObjectDefinition): node is ScalarFieldObject =>
  node.kind === 'field' && node.producer.kind === 'influence' && node.producer.formula === 'well';

/** The bound two-body ellipse from the authored relative position and velocity, before all bodies interact. */
function startingOrbit(
  star: ScalarFieldObject,
  planet: ScalarFieldObject,
  group: CompositionFrame,
  starMotion: ResolvedCompositionMotion,
  planetMotion: ResolvedCompositionMotion,
  view: ViewTransform,
): OrbitGuide | undefined {
  if (planetMotion.mode !== 'gravity' || (starMotion.mode !== 'gravity' && starMotion.mode !== 'still')) {
    return undefined;
  }
  const focus = compositionTransformPoint(group, star.frame.x, star.frame.y);
  const r = compositionTransformVector(group, planet.frame.x - star.frame.x, planet.frame.y - star.frame.y);
  const starVelocity = starMotion.mode === 'gravity' ? star.initialVelocity : { x: 0, y: 0 };
  const { x: vx, y: vy } = compositionTransformVector(
    group,
    planet.initialVelocity.x - starVelocity.x,
    planet.initialVelocity.y - starVelocity.y,
  );
  const distance = Math.hypot(r.x, r.y);
  const starFactor = starMotion.mode === 'gravity' ? starMotion.settings.forceStrength : 0;
  const mu =
    gravityConstant *
    (Math.abs(star.gain) * planetMotion.settings.forceStrength + Math.abs(planet.gain) * starFactor);
  if (distance <= 0 || mu <= 0) {
    return undefined;
  }
  const squareSpeed = vx * vx + vy * vy;
  const twiceEnergy = squareSpeed - (2 * mu) / distance;
  if (twiceEnergy >= 0) {
    return undefined;
  }
  const rx = -mu / twiceEnergy;
  const along = r.x * vx + r.y * vy;
  const eX = ((squareSpeed - mu / distance) * r.x - along * vx) / mu;
  const eY = ((squareSpeed - mu / distance) * r.y - along * vy) / mu;
  const eccentricity = Math.hypot(eX, eY);
  const core =
    Math.max(pairContactRadius(star, star.frame.size), pairContactRadius(planet, planet.frame.size)) *
    group.size;
  // A Kepler ellipse is valid only outside the pair's softened force region.
  if (!Number.isFinite(rx) || !Number.isFinite(eccentricity) || rx * (1 - eccentricity) <= core) {
    return undefined;
  }
  const middle = { x: focus.x - rx * eX, y: focus.y - rx * eY },
    ry = rx * Math.sqrt(1 - eccentricity * eccentricity),
    rotation = Math.atan2(eY, eX),
    onSurface = surfaceEllipse(view, { ...middle, rx, ry, rotation });
  return {
    ...viewWorldToCss(view, middle),
    rx: rx * view.pixelsPerWorld,
    ry: ry * view.pixelsPerWorld,
    rotation,
    ...(onSurface && { onSurface }),
  };
}

export function planSolarSkins(
  root: MotionGroup,
  enabled: ReadonlyMap<string, FieldObjectDefinition>,
  frames: ReadonlyMap<string, CompositionFrame>,
  state: SpatialRuntimeState,
  view: ViewTransform,
): ReadonlyMap<string, SolarSkin> {
  const bodies = new Map<string, SolarSkin>();
  for (const body of enabled.values()) {
    if (isWell(body) && body.appearance === 'dark-body') {
      const mass = Math.abs(spatialStrength(state, body.id, body.gain));
      bodies.set(body.id, {
        radius: Math.max(4, darkBodyRadius * Math.sqrt(mass) * view.pixelsPerWorld),
        mass,
        name: body.name,
        star: false,
        dark: true,
      });
    } else if (
      isWell(body) &&
      (body.appearance === 'gravity-star' ||
        body.appearance === 'gravity-planet' ||
        body.appearance === 'small-body')
    ) {
      const frame = frames.get(body.id)!;
      bodies.set(body.id, {
        radius: Math.max(4, pairContactRadius(body, frame.size) * view.pixelsPerWorld),
        mass: Math.abs(spatialStrength(state, body.id, body.gain)),
        name: body.name,
        star: body.appearance === 'gravity-star',
        ...(body.appearance === 'small-body' && { small: true }),
      });
    }
  }
  if (!bodies.size) {
    return bodies;
  }
  const motions = resolvedMotions(root);
  for (const group of enabled.values()) {
    // Lagrange points draw the planet's round themselves, about the middle the Sun turns about too.
    if (group.kind !== 'group') {
      continue;
    }
    const system = lagrangeSystem(group);
    if (system) {
      for (const { id } of group.children) {
        const skin = bodies.get(id),
          color = starterColor(system, id);
        if (skin && color) {
          bodies.set(id, { ...skin, color });
        }
      }
      continue;
    }
    const stars = group.children.filter(isWell).filter((body) => bodies.get(body.id)?.star);
    if (stars.length !== 1 || stars[0].gain === 0) {
      continue;
    }
    const starMotion = motions.get(stars[0].id)!;
    for (const body of group.children) {
      const skin = bodies.get(body.id);
      if (skin && !skin.star && !skin.small && isWell(body)) {
        const orbit = startingOrbit(
          stars[0],
          body,
          frames.get(group.id)!,
          starMotion,
          motions.get(body.id)!,
          view,
        );
        if (orbit) {
          bodies.set(body.id, { ...skin, orbit });
        }
      }
    }
  }
  return bodies;
}
