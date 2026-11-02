import { advanceSourceTargets, defaultMotionSettings, type MotionActor, type OrbitPath, type WanderRegion } from '../field';
import { composeCompositionFrames, compositionTransformPoint, compositionTransformVector, identityCompositionFrame, inverseCompositionFrame,
  resolveCompositionMotion, snapCompositionMotionRoundoff, transformCompositionOrbit, transformCompositionWander, type CompositionFrame, type ResolvedCompositionMotion } from '../composition';
import { validateScalarDocument, type ScalarDocument, type ScalarGroupDefinition, type ScalarObjectDefinition } from '../model/scalar-document';

export type ObjectPose = Readonly<{ frame: CompositionFrame; velocity: Readonly<{ x: number; y: number }>; orbit?: OrbitPath; wander?: WanderRegion }>;
export type ScalarRuntimeState = Readonly<{ tick: number; time: number; poses: Readonly<Record<string, ObjectPose>> }>;

export function createScalarState(document: ScalarDocument): ScalarRuntimeState {
  validateScalarDocument(document);
  const poses: Record<string, ObjectPose> = Object.create(null);
  const visit = (node: ScalarObjectDefinition): void => {
    poses[node.id] = { frame: { ...node.frame }, velocity: { ...node.initialVelocity },
      ...(node.orbit ? { orbit: { ...node.orbit } } : {}), ...(node.wander ? { wander: { ...node.wander } } : {}) };
    if (node.kind === 'group') node.children.forEach(visit);
  };
  visit(document.root);
  return { tick: 0, time: 0, poses };
}

export function scalarWorldFrames(document: ScalarDocument, state: ScalarRuntimeState): ReadonlyMap<string, CompositionFrame> {
  const result = new Map<string, CompositionFrame>();
  const visit = (node: ScalarObjectDefinition, parent: CompositionFrame): void => {
    const pose = state.poses[node.id];
    if (!pose) throw new Error(`Missing runtime pose '${node.id}'`);
    const frame = composeCompositionFrames(parent, pose.frame);
    result.set(node.id, frame);
    if (node.kind === 'group') node.children.forEach(child => visit(child, frame));
  };
  visit(document.root, identityCompositionFrame);
  return result;
}

/** One fixed scene tick; all controllers read the same pre-tick snapshot. */
export function advanceScalarState(document: ScalarDocument, state: ScalarRuntimeState): ScalarRuntimeState {
  const poses: Record<string, ObjectPose> = { ...state.poses };
  const radius = (node: ScalarObjectDefinition): number => {
    const frame = state.poses[node.id].frame;
    if (node.kind === 'field') return frame.size;
    let extent = .05;
    for (const child of node.children) if (child.enabled) {
      const childFrame = state.poses[child.id].frame;
      extent = Math.max(extent, Math.hypot(childFrame.x - .5, childFrame.y - .5) + radius(child));
    }
    return frame.size * extent;
  };
  const actor = (node: ScalarObjectDefinition, domain: CompositionFrame): MotionActor => {
    const pose = state.poses[node.id], inverse = inverseCompositionFrame(domain);
    const point = compositionTransformPoint(inverse, pose.frame.x, pose.frame.y);
    const velocity = compositionTransformVector(inverse, pose.velocity.x, pose.velocity.y);
    const result = { id: node.id, name: node.name, x: point.x, y: point.y, vx: velocity.x, vy: velocity.y, radius: radius(node) / domain.size,
      ...(pose.orbit ? { orbit: transformCompositionOrbit(pose.orbit, inverse) } : {}),
      ...(pose.wander ? { wander: transformCompositionWander(pose.wander, inverse) } : {}) };
    snapCompositionMotionRoundoff(result);
    return result;
  };
  const visit = (group: ScalarGroupDefinition, inherited: ResolvedCompositionMotion): void => {
    if (!group.enabled) return;
    const members = resolveCompositionMotion(group.memberMotion, inherited), siblings = group.children.filter(node => node.enabled);
    for (const node of siblings) {
      const motion = resolveCompositionMotion(node.motion, members);
      if (motion.mode !== 'still') {
        const domain = node.domain ?? identityCompositionFrame;
        const actors = siblings.map(sibling => actor(sibling, domain)), index = siblings.indexOf(node);
        const next = advanceSourceTargets(actors, [index], 1 / 60, motion.mode, undefined, state.time, motion.settings)[index];
        const point = compositionTransformPoint(domain, next.x, next.y), velocity = compositionTransformVector(domain, next.vx, next.vy);
        poses[node.id] = { frame: { ...state.poses[node.id].frame, ...point }, velocity,
          ...(next.orbit ? { orbit: transformCompositionOrbit(next.orbit, domain) } : {}),
          ...(next.wander ? { wander: transformCompositionWander(next.wander, domain) } : {}) };
      }
      if (node.kind === 'group') visit(node, members);
    }
  };
  visit(document.root, { mode: 'still', settings: defaultMotionSettings });
  return { tick: state.tick + 1, time: (state.tick + 1) / 60, poses };
}
