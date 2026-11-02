import type { CompositionFrame, CompositionMotion } from '../composition';
import type { OrbitPath, WanderRegion } from '../field';

export type SpatialObjectBase = Readonly<{
  id: string;
  name: string;
  enabled: boolean;
  frame: CompositionFrame;
  initialVelocity: Readonly<{ x: number; y: number }>;
  motion: CompositionMotion;
  domain?: CompositionFrame;
  orbit?: OrbitPath;
  wander?: WanderRegion;
}>;
