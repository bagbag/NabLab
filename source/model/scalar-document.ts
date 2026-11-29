import type { CompositionMotion } from '../composition';
import { shapeCombineMethods, sourceFormulas, type CombineMethod } from '../field';
import { shapeKinds } from '../fields/shape-field';
import type { FieldRef, ScalarSelection, ScalarUnit } from './field-output';
import { kindOf } from './quantity';
import {
  validateSpatialObjectBase,
  validateCompositionMotion,
  type SpatialObjectBase,
} from './spatial-document';

export type ScalarFieldRef = FieldRef<ScalarSelection & Readonly<{ output: 'value' }>>;
export const defaultShapeSoftness = 0.01;
export type ScalarProducer =
  | Readonly<{ kind: 'influence'; formula: string; code: string; softness: number }>
  | Readonly<{ kind: 'painted'; samples: number; values: readonly number[] }>
  | ShapeProducer;
/** A shape's signed depth in world units; `aspect` is width over height (shape-field.ts). */
export type ShapeProducer =
  | Readonly<{ kind: 'shape'; shape: 'circle'; softness?: number }>
  | Readonly<{ kind: 'shape'; shape: 'box' | 'capsule'; aspect: number; softness?: number }>;
export type ScalarFieldDefinition = SpatialObjectBase &
  Readonly<{
    kind: 'field';
    producer: ScalarProducer;
    gain: number;
    offset: number;
  }>;
export type ScalarGroupDefinition = SpatialObjectBase &
  Readonly<{
    kind: 'group';
    children: readonly ScalarObjectDefinition[];
    aggregate: Readonly<{
      kind: 'scalar';
      method: CombineMethod;
      gain: number;
      offset: number;
      units?: ScalarUnit;
      softness?: number;
    }> | null;
    memberMotion: CompositionMotion;
  }>;
export type ScalarObjectDefinition = ScalarFieldDefinition | ScalarGroupDefinition;
export type ScalarDocument = Readonly<{
  format: 'nablab';
  version: 1;
  root: ScalarGroupDefinition;
  selectedField: ScalarFieldRef;
  samples: number;
}>;
const methods = new Set<CombineMethod>([
  'sum',
  'mean',
  'max',
  'min',
  'product',
  'rss',
  'subtract',
  'strongest',
  'saturate',
  ...shapeCombineMethods,
]);
const formulas = new Set(sourceFormulas.map((formula) => formula.id));
export const maxRecipeBytes = 64 * 1024 * 1024;

function finite(value: unknown, label: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${label} must be finite`);
  }
}

export function validateScalarProducer(producer: ScalarProducer): void {
  if (!producer) {
    throw new Error('Missing field producer');
  }
  if (producer.kind === 'influence') {
    if (producer.formula !== 'custom' && !formulas.has(producer.formula)) {
      throw new Error(`Unknown influence '${producer.formula}'`);
    }
    if (
      typeof producer.code !== 'string' ||
      producer.code.length > 256 * 1024 ||
      (producer.formula === 'custom' && !producer.code.trim())
    ) {
      throw new Error('Invalid custom code');
    }
    if (!Number.isFinite(producer.softness) || producer.softness <= 0) {
      throw new Error('Softness must be finite and positive');
    }
  } else if (producer.kind === 'painted') {
    if (
      !Number.isSafeInteger(producer.samples) ||
      producer.samples < 2 ||
      producer.samples > 1025 ||
      !Array.isArray(producer.values) ||
      producer.values.length !== producer.samples ** 2
    ) {
      throw new Error('Invalid painted sample layout');
    }
    for (const value of producer.values) {
      finite(value, 'Painted value');
    }
  } else if (producer.kind === 'shape') {
    if (producer.softness !== undefined) {
      validateShapeSoftness(producer.softness);
    }
    if (producer.shape === 'circle') {
      if ('aspect' in producer) {
        throw new Error('A circle has no aspect');
      }
    } else if (!shapeKinds.includes(producer.shape)) {
      throw new Error(`Unknown shape '${String(producer.shape)}'`);
    } else if (!Number.isFinite(producer.aspect) || producer.aspect <= 0) {
      throw new Error('Shape aspect must be finite and positive');
    }
  } else {
    throw new Error('Unknown field producer');
  }
}

export function validateScalarAggregate(aggregate: NonNullable<ScalarGroupDefinition['aggregate']>): void {
  if (!aggregate || aggregate.kind !== 'scalar' || !methods.has(aggregate.method)) {
    throw new Error('Invalid scalar aggregate');
  }
  finite(aggregate.gain, 'Group gain');
  finite(aggregate.offset, 'Group offset');
  if (aggregate.softness !== undefined) {
    if (aggregate.units !== 'world') {
      throw new Error('Only a world Shape group has softness');
    }
    validateShapeSoftness(aggregate.softness);
  }
}

export function validateShapeSoftness(value: number): void {
  const packed = Math.fround(value);
  if (!Number.isFinite(value) || value <= 0 || !Number.isFinite(packed) || packed <= 0) {
    throw new Error('Shape softness must be finite, positive and representable as Float32');
  }
}

/** Shared limits for scene admission and edits. The sample budget can hold one 1025-square Paint grid. */
export const fieldSceneLimits = { depth: 32, paintedValues: 1025 ** 2 } as const;

/** Structural validation never compiles imported custom code. */
export function validateScalarDocument(document: ScalarDocument): void {
  if (!document || document.format !== 'nablab' || document.version !== 1) {
    throw new Error('Unsupported nablab recipe format/version');
  }
  if (!Number.isSafeInteger(document.samples) || document.samples < 2 || document.samples > 1024) {
    throw new Error('Display samples must be 2–1024');
  }
  if (!document.root || document.root.kind !== 'group') {
    throw new Error('The scene root must be a group');
  }
  const ids = new Map<string, ScalarObjectDefinition>();
  const objects = new Set<ScalarObjectDefinition>();
  let paintedSamples = 0;
  const visit = (node: ScalarObjectDefinition, depth: number): void => {
    if (!node || typeof node !== 'object' || objects.has(node)) {
      throw new Error('Scene must be a single-parent tree without cycles');
    }
    objects.add(node);
    if (depth > fieldSceneLimits.depth) {
      throw new Error(`Scene cannot be nested beyond ${fieldSceneLimits.depth} levels`);
    }
    if (typeof node.id !== 'string' || !node.id || node.id.length > 128 || ids.has(node.id)) {
      throw new Error('Duplicate or invalid object id');
    }
    ids.set(node.id, node);
    validateSpatialObjectBase(node);
    // The motion owner checks the normalized envelope when that controller is activated.
    if (node.kind === 'group') {
      validateCompositionMotion(node.memberMotion);
      if (!Array.isArray(node.children)) {
        throw new Error('Group requires ordered children');
      }
      if (node.aggregate !== null) {
        validateScalarAggregate(node.aggregate);
      }
      for (const child of node.children) {
        visit(child, depth + 1);
      }
      if (
        node.aggregate &&
        node.children.some((child) => child.kind === 'group' && child.aggregate === null)
      ) {
        throw new Error('A scalar aggregate cannot consume an organization-only group');
      }
    } else if (node.kind === 'field') {
      finite(node.gain, 'Field gain');
      finite(node.offset, 'Field offset');
      const producer = node.producer;
      if (producer?.kind === 'painted' && Array.isArray(producer.values)) {
        paintedSamples += producer.values.length;
        if (paintedSamples > fieldSceneLimits.paintedValues) {
          throw new Error('Painted data exceeds the sample budget');
        }
      }
      validateScalarProducer(producer);
    } else {
      throw new Error('Unknown object kind');
    }
  };
  visit(document.root, 0);
  const root = document.root;
  if (
    root.frame.x !== 0.5 ||
    root.frame.y !== 0.5 ||
    root.frame.size !== 1 ||
    root.frame.rotation !== 0 ||
    root.motion.mode !== 'still'
  ) {
    throw new Error('Scene root requires the identity frame and Still own motion');
  }
  const selection = document.selectedField;
  if (!selection || kindOf(selection) !== 'scalar' || selection.output !== 'value') {
    throw new Error('Invalid selected field output');
  }
  const selected = ids.get(selection.object);
  if (!selected || (selected.kind === 'group' && !selected.aggregate)) {
    throw new Error('Selected object has no scalar output');
  }
}

export function scalarObjectDefaults(id: string): SpatialObjectBase {
  return {
    id,
    name: id,
    enabled: true,
    frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
    initialVelocity: { x: 0, y: 0 },
    motion: { mode: 'inherit' },
  };
}
