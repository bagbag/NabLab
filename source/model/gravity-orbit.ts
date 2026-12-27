import { composeCompositionFrames, identityCompositionFrame, type CompositionFrame } from '../composition';
import { gravityConstant } from '../field';
import { pairContactRadius, resolvedMotions } from '../runtime/spatial-state';
import type { FieldGroupDefinition, FieldObjectDefinition, ScalarFieldObject } from './field-document';
import type { FieldEditOperation } from './field-edits';
import { scalarObjectDefaults } from './scalar-document';

type Velocity = Readonly<{ x: number; y: number }>;
export type GravityOrbitSpeed = 'circular' | 'escape';
type OrbitPlan =
  | Readonly<{ center: string; circular: Velocity; escape: Velocity }>
  | Readonly<{ reason: string }>;

/** Orbital speed from the authored state the Restart command uses. Pair gravity acts between siblings. */
export function gravityBody(root: FieldGroupDefinition, bodyId: string) {
  const parentOf = (
    group: FieldGroupDefinition,
    world: CompositionFrame,
  ):
    | {
        group: FieldGroupDefinition;
        size: number;
      }
    | undefined => {
    if (!group.enabled) {
      return;
    }
    const frame = composeCompositionFrames(world, group.frame);
    if (group.children.some((child) => child.id === bodyId && child.enabled)) {
      return { group, size: frame.size };
    }
    for (const child of group.children) {
      if (child.kind === 'group') {
        const parent = parentOf(child, frame);
        if (parent) {
          return parent;
        }
      }
    }
  };
  const parent = parentOf(root, identityCompositionFrame);
  const body = parent?.group.children.find(({ id }) => id === bodyId);
  if (!parent || body?.kind !== 'field' || body.producer.kind === 'painted') {
    return;
  }
  const motions = resolvedMotions(root);
  const motion = motions.get(body.id);
  if (motion?.mode === 'gravity') {
    return { parent, body, motion, motions };
  }
}

export function gravityOrbitPlan(root: FieldGroupDefinition, bodyId: string): OrbitPlan {
  const target = gravityBody(root, bodyId);
  if (!target) {
    return { reason: 'Choose an enabled Gravity body.' };
  }
  const { parent, body, motion, motions } = target;
  const strength = motion.settings.forceStrength;
  if (strength <= 0) {
    return { reason: 'The body needs positive Gravity force strength.' };
  }
  const centers = parent.group.children
    .flatMap((node) =>
      node.id !== body.id &&
      node.enabled &&
      node.kind === 'field' &&
      node.producer.kind !== 'painted' &&
      node.gain !== 0 &&
      motions.get(node.id)?.mode === 'still'
        ? [{ node, mass: Math.abs(node.gain) }]
        : [],
    )
    .toSorted((a, b) => b.mass - a.mass);
  const center = centers[0];
  if (!center) {
    return { reason: 'An enabled Still mass in the same group is required.' };
  }
  if (center.mass === centers[1]?.mass) {
    return { reason: 'The heaviest Still masses in this group have equal mass.' };
  }
  const x = body.frame.x - center.node.frame.x,
    y = body.frame.y - center.node.frame.y,
    radius = Math.hypot(x, y);
  const core = Math.max(
    pairContactRadius(body, body.frame.size),
    pairContactRadius(center.node, center.node.frame.size),
  );
  if (radius <= core) {
    return { reason: 'Move the body beyond the pair’s softened core to use orbital speed.' };
  }
  // The tangent is expressed in the parent's chart. Converting speed back from world units also divides by its scale.
  const speed = Math.sqrt((gravityConstant * center.mass * strength) / (radius * parent.size)) / parent.size;
  const escape = speed * Math.SQRT2;
  if (!Number.isFinite(speed) || !Number.isFinite(escape) || speed <= 0) {
    return { reason: 'The orbital speed is out of range for this size and mass.' };
  }
  // Preserve the authored sense of circulation, with counter-clockwise on screen as the neutral default.
  const turn = x * body.initialVelocity.y - y * body.initialVelocity.x > 0 ? 1 : -1;
  const tangent = { x: -turn * (y / radius), y: turn * (x / radius) };
  return {
    center: center.node.name,
    circular: { x: tangent.x * speed, y: tangent.y * speed },
    escape: { x: tangent.x * escape, y: tangent.y * escape },
  };
}

/** The group of the Gravity sandbox that takes a planet with each click. */
export const sandboxSystem = (root: FieldGroupDefinition) =>
  root.children.find(
    (node): node is FieldGroupDefinition =>
      node.kind === 'group' && node.enabled && node.id === 'gravity-sandbox-system',
  );

/** Beyond this many the oldest planet makes room. */
const mostPlanets = 12;
const planetColors = ['#7cc4f5', '#ffb35c', '#9be59b', '#f2a0c0', '#d9c68a'];
const isDropped = (node: FieldObjectDefinition): node is ScalarFieldObject =>
  node.kind === 'field' && node.appearance === 'gravity-planet';

/** Puts a planet at `at`, in the sandbox's own frame, on a round orbit about its star; none inside the star or without one. */
export function dropPlanet(
  root: FieldGroupDefinition,
  system: FieldGroupDefinition,
  at: Readonly<{ x: number; y: number }>,
  id: string,
): readonly FieldEditOperation[] {
  const dropped = system.children.filter(isDropped),
    last = dropped.at(-1),
    planet: FieldObjectDefinition = {
      ...scalarObjectDefaults(id),
      name: 'Planet',
      frame: { ...at, size: 0.012, rotation: 0 },
      kind: 'field',
      // A fiftieth of the star's mass: enough for two that meet to throw each other off course.
      gain: 0.1,
      offset: 0,
      color: planetColors[(planetColors.indexOf(String(last?.color)) + 1) % planetColors.length],
      appearance: 'gravity-planet',
      // Far beyond the picture, so one that is thrown out leaves instead of bouncing back.
      domain: { x: 0.5, y: 0.5, size: 8, rotation: 0 },
      producer: { kind: 'influence', formula: 'well', softness: 1 },
    },
    orbit = gravityOrbitPlan(
      {
        ...root,
        children: root.children.map((node) =>
          node === system ? { ...system, children: [...system.children, planet] } : node,
        ),
      },
      id,
    );
  if ('reason' in orbit) {
    return [];
  }
  return [
    ...dropped
      .slice(0, Math.max(0, dropped.length + 1 - mostPlanets))
      .map((node): FieldEditOperation => ({ kind: 'remove-object', target: node.id })),
    {
      kind: 'insert-object',
      parent: system.id,
      object: { ...planet, initialVelocity: orbit.circular },
    },
  ];
}
