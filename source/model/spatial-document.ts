import { validateCompositionFrame, type CompositionFrame, type CompositionMotion } from '../composition';
import {
  clumpDamping,
  clumpSoftness,
  defaultMotionSettings,
  isMotionCollision,
  isMotionRelease,
  motionSettingBounds,
  type MotionMode,
  type OrbitPath,
  type WanderRegion,
} from '../field';

export type SpatialTransformPatch = Readonly<{
  frame?: Readonly<Partial<CompositionFrame>>;
  orbitCenter?: Readonly<Pick<OrbitPath, 'cx' | 'cy'>>;
  wanderCenter?: Readonly<Pick<WanderRegion, 'cx' | 'cy'>>;
  /** The starting velocity in the parent's units, set by the velocity arrow (fx-b4e7k). */
  initialVelocity?: Readonly<{ x: number; y: number }>;
}>;

export type SpatialObjectBase = Readonly<{
  id: string;
  motionKey?: string;
  name: string;
  enabled: boolean;
  frame: CompositionFrame;
  initialVelocity: Readonly<{ x: number; y: number }>;
  motion: CompositionMotion;
  domain?: CompositionFrame;
  orbit?: OrbitPath;
  wander?: WanderRegion;
}>;

const motions = new Set<MotionMode | 'inherit'>([
  'inherit',
  'still',
  'drift',
  'attract',
  'repel',
  'orbit',
  'cursor',
  'gravity',
  'coulomb',
  'vortex',
  'flow',
  'wander',
  'turbulent',
]);

/**
 * Saved trees before Gravity (fx-r9c): Collapse becomes Gravity with clump damping and no collision, its blob members
 * (the object itself, or a group's children) taking the clump softness as Holes does, so its masses still swarm
 * into a clump (fx-hco7y); settings saved before the pair-law settings take their defaults. Mutates the parsed
 * value before admission.
 */
export function migrateSavedMotion(node: unknown): void {
  const object = node as Record<string, unknown> | null;
  if (!object || typeof object !== 'object') {
    return;
  }
  for (const key of ['motion', 'memberMotion']) {
    const binding = object[key] as { mode?: unknown; settings?: Record<string, unknown> } | undefined;
    if (!binding || typeof binding !== 'object') {
      continue;
    }
    if (binding.settings && typeof binding.settings === 'object') {
      binding.settings = { ...defaultMotionSettings, ...binding.settings };
    }
    if (binding.mode === 'collapse') {
      binding.mode = 'gravity';
      binding.settings = {
        ...defaultMotionSettings,
        ...binding.settings,
        collision: 'off',
        damping: clumpDamping,
      };
      const members = key === 'motion' ? [object] : Array.isArray(object.children) ? object.children : [];
      for (const member of members) {
        const producer = (member as { producer?: Record<string, unknown> } | null)?.producer;
        if (
          producer?.kind === 'influence' &&
          typeof producer.formula === 'string' &&
          typeof producer.softness === 'number'
        ) {
          producer.softness = clumpSoftness(producer.formula, producer.softness);
        }
      }
    }
  }
  if (Array.isArray(object.children)) {
    object.children.forEach(migrateSavedMotion);
  }
}

export function validateCompositionMotion(binding: CompositionMotion): void {
  if (!binding || !motions.has(binding.mode)) {
    throw new Error('Invalid motion binding');
  }
  if (binding.settings !== undefined) {
    for (const [key, min, max] of motionSettingBounds) {
      const value = binding.settings[key];
      if (!Number.isFinite(value) || value < min || value > max) {
        throw new Error(`Invalid motion setting '${key}'`);
      }
    }
    if (!isMotionCollision(binding.settings.collision)) {
      throw new Error(`Invalid motion setting 'collision'`);
    }
    if (!isMotionRelease(binding.settings.release)) {
      throw new Error(`Invalid motion setting 'release'`);
    }
  }
}

function finite(value: unknown, label: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${label} must be finite`);
  }
}

export function validateSpatialObjectBase(node: SpatialObjectBase): void {
  if (!node || typeof node.id !== 'string' || !node.id || node.id.length > 128) {
    throw new Error('Invalid object id');
  }
  if (typeof node.name !== 'string' || node.name.length > 256 || typeof node.enabled !== 'boolean') {
    throw new Error(`Invalid object metadata '${node.id}'`);
  }
  if (
    node.motionKey !== undefined &&
    (typeof node.motionKey !== 'string' || !node.motionKey || node.motionKey.length > 128)
  ) {
    throw new Error('Invalid motion identity key');
  }
  validateCompositionFrame(node.frame);
  if (!node.initialVelocity) {
    throw new Error(`Missing initial velocity '${node.id}'`);
  }
  finite(node.initialVelocity.x, 'Initial x velocity');
  finite(node.initialVelocity.y, 'Initial y velocity');
  validateCompositionMotion(node.motion);
  if (node.domain !== undefined) {
    validateCompositionFrame(node.domain);
  }
  if (node.orbit) {
    for (const key of ['cx', 'cy', 'rx', 'ry', 'angle', 'phase', 'speed'] as const) {
      finite(node.orbit[key], `Orbit ${key}`);
    }
    if (node.orbit.rx < 0 || node.orbit.ry < 0) {
      throw new Error('Orbit radii must be nonnegative');
    }
  }
  if (node.wander) {
    for (const key of ['cx', 'cy', 'inner', 'outer', 'rate'] as const) {
      finite(node.wander[key], `Wander ${key}`);
    }
    if (node.wander.inner < 0 || node.wander.outer <= node.wander.inner || node.wander.rate < 0) {
      throw new Error('Invalid wander region');
    }
  }
}
