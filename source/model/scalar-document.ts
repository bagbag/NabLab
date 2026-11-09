import type { CompositionMotion } from '../composition';
import { shapeCombineMethods, sourceFormulas, type CombineMethod } from '../field';
import { shapeKinds } from '../fields/shape-field';
import { paletteDefaultBounds } from '../looks';
import { fieldPalettes, paletteValidateRange } from '../palettes';
import { ambiguityRules, type AmbiguityRule, type FieldRef, type ScalarSelection } from './field-output';
import { validateScalarProbeWorkspace, type ScalarProbeWorkspace } from './scalar-probes';
import {
  migrateSavedMotion,
  validateSpatialObjectBase,
  validateCompositionMotion,
  type SpatialObjectBase,
} from './spatial-document';

export type ScalarFieldRef = FieldRef<ScalarSelection & Readonly<{ output: 'value' }>>;
export type ScalarObjectBase = SpatialObjectBase;
export type ScalarProducer =
  | Readonly<{ kind: 'influence'; formula: string; code: string; softness: number }>
  | Readonly<{ kind: 'painted'; samples: number; values: readonly number[] }>
  | ShapeProducer;
/** A shape's signed depth in world units; `aspect` is width over height (shape-field.ts). */
export type ShapeProducer =
  | Readonly<{ kind: 'shape'; shape: 'circle' }>
  | Readonly<{ kind: 'shape'; shape: 'box' | 'capsule'; aspect: number }>;
export type ScalarFieldDefinition = ScalarObjectBase &
  Readonly<{
    kind: 'field';
    producer: ScalarProducer;
    gain: number;
    offset: number;
  }>;
export type ScalarGroupDefinition = ScalarObjectBase &
  Readonly<{
    kind: 'group';
    children: readonly ScalarObjectDefinition[];
    aggregate: Readonly<{ kind: 'scalar'; method: CombineMethod; gain: number; offset: number }> | null;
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
export type ScalarWorkspace = Readonly<{
  palette: string;
  shading: 'heatmap' | 'fill' | 'none';
  threshold: Readonly<{
    level: number;
    min: number;
    max: number;
    automatic: boolean;
    averagingSeconds: number;
  }>;
  contour: boolean;
  ambiguity: AmbiguityRule;
  speed: number;
  playing: boolean;
  grid?: boolean;
  values?: boolean;
  fixedColorBounds?: Readonly<{ min: number; max: number }>;
  probes?: ScalarProbeWorkspace;
}>;
export type ScalarRecipe = Readonly<{
  format: 'nablab';
  version: 1;
  scene: Omit<ScalarDocument, 'format' | 'version'>;
  workspace: ScalarWorkspace;
}>;

export function validateScalarWorkspace(workspace: ScalarWorkspace): void {
  if (
    !workspace ||
    !fieldPalettes.some((palette) => palette.kind === 'sequential' && palette.id === workspace.palette) ||
    !['heatmap', 'fill', 'none'].includes(workspace.shading) ||
    !ambiguityRules.includes(workspace.ambiguity) ||
    typeof workspace.contour !== 'boolean' ||
    typeof workspace.playing !== 'boolean'
  ) {
    throw new Error('Unsupported scalar workspace settings');
  }
  const threshold = workspace.threshold;
  if (
    !threshold ||
    ![threshold.level, threshold.min, threshold.max, threshold.averagingSeconds].every(Number.isFinite) ||
    threshold.min >= threshold.max ||
    threshold.level < threshold.min ||
    threshold.level > threshold.max ||
    typeof threshold.automatic !== 'boolean' ||
    threshold.averagingSeconds < 0 ||
    threshold.averagingSeconds > 3
  ) {
    throw new Error('Invalid saved threshold settings');
  }
  if (!Number.isFinite(workspace.speed) || workspace.speed < 0.1 || workspace.speed > 3) {
    throw new Error('Saved speed must be in [0.1, 3]');
  }
  if (workspace.grid !== undefined && typeof workspace.grid !== 'boolean') {
    throw new Error('Saved grid visibility must be boolean');
  }
  if (workspace.values !== undefined && typeof workspace.values !== 'boolean') {
    throw new Error('Saved sample-value visibility must be boolean');
  }
  if (workspace.fixedColorBounds !== undefined) {
    if (!workspace.fixedColorBounds) {
      throw new Error('Invalid fixed color bounds');
    }
    paletteValidateRange(workspace.fixedColorBounds.min, workspace.fixedColorBounds.max);
  }
  if (workspace.probes !== undefined) {
    validateScalarProbeWorkspace(workspace.probes);
  }
}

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
}

/**
 * Owner of the Living budget, enforced by the v2 document validator, structural edits and the v1 scene
 * validator. It lives here because field-document imports this file; the v1 check stays for its early
 * 'Scene exceeds' rejection on decode, remix and migration. paintedValues allows one 1025-sample-a-side grid.
 */
export const livingLimits = { content: 128, depth: 32, fieldObjects: 32, paintedValues: 1025 ** 2 } as const;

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
  let leaves = 0;
  let paintedSamples = 0;
  const visit = (node: ScalarObjectDefinition, depth: number): void => {
    if (!node || typeof node !== 'object' || objects.has(node)) {
      throw new Error('Scene must be a single-parent tree without cycles');
    }
    objects.add(node);
    if (depth > livingLimits.depth || objects.size > livingLimits.content) {
      throw new Error('Scene exceeds its depth/object budget');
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
      if (++leaves > livingLimits.fieldObjects) {
        throw new Error(`Scene exceeds ${livingLimits.fieldObjects} field objects`);
      }
      finite(node.gain, 'Field gain');
      finite(node.offset, 'Field offset');
      const producer = node.producer;
      if (producer?.kind === 'painted' && Array.isArray(producer.values)) {
        paintedSamples += producer.values.length;
        if (paintedSamples > livingLimits.paintedValues) {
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
  if (!selection || selection.kind !== 'scalar' || selection.output !== 'value') {
    throw new Error('Invalid selected field output');
  }
  const selected = ids.get(selection.object);
  if (!selected || (selected.kind === 'group' && !selected.aggregate)) {
    throw new Error('Selected object has no scalar output');
  }
}

export function decodeScalarRecipe(text: string): Readonly<{
  document: ScalarDocument;
  workspace: ScalarWorkspace;
  customCode: readonly { id: string; code: string }[];
}> {
  if (new TextEncoder().encode(text).byteLength > maxRecipeBytes) {
    throw new Error('Recipe exceeds 64 MiB');
  }
  return decodeScalarRecipeValue(JSON.parse(text));
}

/** Shared version dispatch parses once; structural validation never evaluates custom code. */
export function decodeScalarRecipeValue(value: unknown): Readonly<{
  document: ScalarDocument;
  workspace: ScalarWorkspace;
  customCode: readonly { id: string; code: string }[];
}> {
  const recipe = value as ScalarRecipe;
  if (!recipe || recipe.format !== 'nablab' || recipe.version !== 1) {
    throw new Error('Unsupported nablab recipe format/version');
  }
  if (!recipe.scene) {
    throw new Error('Recipe requires a scene definition');
  }
  migrateSavedMotion(recipe.scene.root);
  const document: ScalarDocument = { ...recipe.scene, format: recipe.format, version: recipe.version };
  validateScalarDocument(document);
  validateScalarWorkspace(recipe.workspace);
  const workspace: ScalarWorkspace = {
    ...recipe.workspace,
    grid: recipe.workspace.grid ?? false,
    values: recipe.workspace.values ?? false,
    fixedColorBounds: recipe.workspace.fixedColorBounds ?? paletteDefaultBounds(recipe.workspace.palette),
  };
  const customCode: { id: string; code: string }[] = [];
  const visit = (node: ScalarObjectDefinition): void => {
    if (node.kind === 'group') {
      node.children.forEach(visit);
    } else if (node.producer.kind === 'influence' && node.producer.formula === 'custom') {
      customCode.push({ id: node.id, code: node.producer.code });
    }
  };
  visit(document.root);
  return { document, workspace, customCode };
}

export function scalarObjectDefaults(id: string): ScalarObjectBase {
  return {
    id,
    name: id,
    enabled: true,
    frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
    initialVelocity: { x: 0, y: 0 },
    motion: { mode: 'inherit' },
  };
}
