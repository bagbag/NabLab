import { sourceColorHex } from '../colors';
import {
  identityCompositionFrame,
  resolveCompositionMotion,
  transformCompositionOrbit,
  type CompositionFrame,
  type ResolvedCompositionMotion,
} from '../composition';
import { defaultMotionSettings, type OrbitPath } from '../field';
import type { FieldDocument, FieldObjectDefinition } from '../model/field-document';
import { spatialWorldFrames, type SpatialRuntimeState } from '../runtime/spatial-state';

export type PlannedOrbitPath = Readonly<{
  id: string;
  orbit: Readonly<OrbitPath>;
  color: string;
}>;
export type OrbitPathPlanRequest = Readonly<{
  document: FieldDocument;
  spatial: SpatialRuntimeState;
}>;

/** Committed orbit geometry only; neither authors new paths nor advances motion. */
export function planOrbitPaths({ document, spatial }: OrbitPathPlanRequest): readonly PlannedOrbitPath[] {
  const frames = spatialWorldFrames(document.root, spatial);
  const paths: PlannedOrbitPath[] = [];
  const visit = (
    node: FieldObjectDefinition,
    parentFrame: CompositionFrame,
    inherited: ResolvedCompositionMotion,
  ): void => {
    if (!node.enabled) {
      return;
    }
    if (node.kind === 'group') {
      const members = resolveCompositionMotion(node.memberMotion, inherited);
      for (const child of node.children) {
        visit(child, frames.get(node.id)!, members);
      }
      return;
    }
    const motion = resolveCompositionMotion(node.motion, inherited);
    const orbit = spatial.poses[node.id].orbit;
    if (motion.mode === 'orbit' && orbit && orbit.rx > 0 && orbit.ry > 0) {
      // Runtime paths already include the motion domain and are stored in parent coordinates.
      paths.push({
        id: node.id,
        orbit: transformCompositionOrbit(orbit, parentFrame),
        color: sourceColorHex(node) + '70',
      });
    }
  };
  visit(document.root, identityCompositionFrame, { mode: 'still', settings: defaultMotionSettings });
  return paths;
}
