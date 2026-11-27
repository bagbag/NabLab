import { composeCompositionFrames, identityCompositionFrame, type CompositionFrame } from '../composition';
import { gravityConstant } from '../field';
import { pairContactRadius, resolvedMotions } from '../runtime/spatial-state';
import type { FieldGroupDefinition } from './field-document';

type Velocity = Readonly<{ x: number; y: number }>;
export type GravityOrbitSpeed = 'circular' | 'escape';
type OrbitPlan =
  | Readonly<{ center: string; circular: Velocity; escape: Velocity }>
  | Readonly<{ reason: string }>;

/** Orbital speed from the authored state the Restart command uses. Pair gravity acts between siblings. */
export function gravityBody(root: FieldGroupDefinition, living: string, bodyId: string) {
  const parentOf = (
    group: FieldGroupDefinition,
    world: CompositionFrame,
    inLiving: boolean,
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
    const active = inLiving || group.id === living;
    if (active && group.children.some((child) => child.id === bodyId && child.enabled)) {
      return { group, size: frame.size };
    }
    for (const child of group.children) {
      if (child.kind === 'group') {
        const parent = parentOf(child, frame, active);
        if (parent) {
          return parent;
        }
      }
    }
  };
  const parent = parentOf(root, identityCompositionFrame, false);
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

export function gravityOrbitPlan(root: FieldGroupDefinition, living: string, bodyId: string): OrbitPlan {
  const target = gravityBody(root, living, bodyId);
  if (!target) {
    return { reason: 'Choose an enabled Gravity body in Living.' };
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
