import type { CompositionFrame } from '../composition';
import { validateScalarDocument, type ScalarDocument } from '../model/scalar-document';
import {
  advanceSpatialState,
  createSpatialState,
  spatialWorldFrames,
  type SpatialRuntimeState,
} from './spatial-state';

export type { ObjectPose } from './spatial-state';
export type ScalarRuntimeState = SpatialRuntimeState;

export function createScalarState(document: ScalarDocument): ScalarRuntimeState {
  validateScalarDocument(document);
  return createSpatialState(document.root);
}

export function scalarWorldFrames(
  document: ScalarDocument,
  state: ScalarRuntimeState,
): ReadonlyMap<string, CompositionFrame> {
  return spatialWorldFrames(document.root, state);
}

export function advanceScalarState(document: ScalarDocument, state: ScalarRuntimeState): ScalarRuntimeState {
  return advanceSpatialState(document.root, state);
}
