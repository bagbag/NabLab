import { sourceFormulas, motionSettingBounds, type CombineMethod, type MotionMode, type OrbitPath, type WanderRegion } from '../field';
import { validateCompositionFrame, type CompositionFrame, type CompositionMotion } from '../composition';
import { fieldPalettes, paletteValidateRange } from '../palettes';
import { paletteDefaultBounds } from '../looks';
import { validateScalarProbeWorkspace, type ScalarProbeWorkspace } from './scalar-probes';

export type ScalarFieldRef = Readonly<{ object: string; output: 'value'; kind: 'scalar' }>;
export type ScalarObjectBase = Readonly<{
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
export type ScalarProducer =
  | Readonly<{ kind: 'influence'; formula: string; code: string; softness: number }>
  | Readonly<{ kind: 'painted'; samples: number; values: readonly number[] }>;
export type ScalarFieldDefinition = ScalarObjectBase & Readonly<{
  kind: 'field'; producer: ScalarProducer; gain: number; offset: number;
}>;
export type ScalarGroupDefinition = ScalarObjectBase & Readonly<{
  kind: 'group'; children: readonly ScalarObjectDefinition[];
  aggregate: Readonly<{ kind: 'scalar'; method: CombineMethod; gain: number; offset: number }> | null;
  memberMotion: CompositionMotion;
}>;
export type ScalarObjectDefinition = ScalarFieldDefinition | ScalarGroupDefinition;
export type ScalarDocument = Readonly<{
  format: 'field-explorer'; version: 1;
  root: ScalarGroupDefinition;
  selectedField: ScalarFieldRef;
  samples: number;
}>;
export type ScalarWorkspace = Readonly<{
  palette: string;
  shading: 'heatmap' | 'fill' | 'none';
  threshold: Readonly<{ level: number; min: number; max: number; automatic: boolean; averagingSeconds: number }>;
  contour: boolean;
  ambiguity: 'center' | 'high' | 'low';
  speed: number;
  playing: boolean;
  grid?: boolean;
  values?: boolean;
  fixedColorBounds?: Readonly<{ min: number; max: number }>;
  probes?: ScalarProbeWorkspace;
}>;
export type ScalarRecipe = Readonly<{
  format: 'field-explorer'; version: 1;
  scene: Omit<ScalarDocument, 'format' | 'version'>;
  workspace: ScalarWorkspace;
}>;

export function defaultScalarWorkspace(): ScalarWorkspace {
  return { palette: 'viridis', shading: 'heatmap', threshold: { level: .5, min: 0, max: 1, automatic: true, averagingSeconds: 1 },
    contour: true, ambiguity: 'center', speed: 1, playing: true, grid: false, values: false, fixedColorBounds: paletteDefaultBounds('viridis') };
}

export function validateScalarWorkspace(workspace: ScalarWorkspace): void {
  if (!workspace || !fieldPalettes.some(palette => palette.kind === 'sequential' && palette.id === workspace.palette)
      || !['heatmap', 'fill', 'none'].includes(workspace.shading) || !['center', 'high', 'low'].includes(workspace.ambiguity)
      || typeof workspace.contour !== 'boolean' || typeof workspace.playing !== 'boolean') throw new Error('Unsupported scalar workspace settings');
  const threshold = workspace.threshold;
  if (!threshold || ![threshold.level, threshold.min, threshold.max, threshold.averagingSeconds].every(Number.isFinite)
      || threshold.min >= threshold.max || threshold.level < threshold.min || threshold.level > threshold.max
      || typeof threshold.automatic !== 'boolean' || threshold.averagingSeconds < 0 || threshold.averagingSeconds > 3) throw new Error('Invalid saved threshold settings');
  if (!Number.isFinite(workspace.speed) || workspace.speed < .1 || workspace.speed > 3) throw new Error('Saved speed must be in [0.1, 3]');
  if (workspace.grid !== undefined && typeof workspace.grid !== 'boolean') throw new Error('Saved grid visibility must be boolean');
  if (workspace.values !== undefined && typeof workspace.values !== 'boolean') throw new Error('Saved sample-value visibility must be boolean');
  if (workspace.fixedColorBounds !== undefined) {
    if (!workspace.fixedColorBounds) throw new Error('Invalid fixed color bounds');
    paletteValidateRange(workspace.fixedColorBounds.min, workspace.fixedColorBounds.max);
  }
  if (workspace.probes !== undefined) validateScalarProbeWorkspace(workspace.probes);
}

const methods = new Set<CombineMethod>(['sum', 'mean', 'max', 'min', 'product', 'rss', 'subtract']);
const motions = new Set<MotionMode | 'inherit'>(['inherit', 'still', 'drift', 'attract', 'repel', 'orbit', 'cursor', 'collapse', 'vortex', 'flow', 'wander', 'turbulent']);
const formulas = new Set(sourceFormulas.map(formula => formula.id));
const maxRecipeBytes = 64 * 1024 * 1024;

function finite(value: unknown, label: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${label} must be finite`);
}

function validateMotion(binding: CompositionMotion): void {
  if (!binding || !motions.has(binding.mode)) throw new Error('Invalid motion binding');
  if (binding.settings !== undefined) {
    for (const [key, min, max] of motionSettingBounds) {
      const value = binding.settings[key];
      if (!Number.isFinite(value) || value < min || value > max) throw new Error(`Invalid motion setting '${key}'`);
    }
  }
}

/** Structural validation never compiles imported custom code. */
export function validateScalarDocument(document: ScalarDocument): void {
  if (!document || document.format !== 'field-explorer' || document.version !== 1) throw new Error('Unsupported field-explorer recipe format/version');
  if (!Number.isSafeInteger(document.samples) || document.samples < 2 || document.samples > 1024) throw new Error('Display samples must be 2–1024');
  if (!document.root || document.root.kind !== 'group') throw new Error('The scene root must be a group');
  const ids = new Map<string, ScalarObjectDefinition>();
  const objects = new Set<ScalarObjectDefinition>();
  let leaves = 0;
  let paintedSamples = 0;
  const visit = (node: ScalarObjectDefinition, depth: number): void => {
    if (!node || typeof node !== 'object' || objects.has(node)) throw new Error('Scene must be a single-parent tree without cycles');
    objects.add(node);
    if (depth > 32 || objects.size > 128) throw new Error('Scene exceeds its depth/object budget');
    if (typeof node.id !== 'string' || !node.id || node.id.length > 128 || ids.has(node.id)) throw new Error('Duplicate or invalid object id');
    ids.set(node.id, node);
    if (typeof node.name !== 'string' || node.name.length > 256 || typeof node.enabled !== 'boolean') throw new Error(`Invalid object metadata '${node.id}'`);
    validateCompositionFrame(node.frame);
    if (!node.initialVelocity) throw new Error(`Missing initial velocity '${node.id}'`);
    finite(node.initialVelocity.x, 'Initial x velocity'); finite(node.initialVelocity.y, 'Initial y velocity');
    validateMotion(node.motion);
    if (node.domain !== undefined) validateCompositionFrame(node.domain);
    if (node.orbit) {
      for (const key of ['cx', 'cy', 'rx', 'ry', 'angle', 'phase', 'speed'] as const) finite(node.orbit[key], `Orbit ${key}`);
      if (node.orbit.rx < 0 || node.orbit.ry < 0) throw new Error('Orbit radii must be nonnegative');
    }
    if (node.wander) {
      for (const key of ['cx', 'cy', 'inner', 'outer', 'rate'] as const) finite(node.wander[key], `Wander ${key}`);
      if (node.wander.inner < 0 || node.wander.outer <= node.wander.inner || node.wander.rate < 0) throw new Error('Invalid wander region');
    }
    // The motion owner checks the normalized envelope when that controller is activated.
    if (node.kind === 'group') {
      validateMotion(node.memberMotion);
      if (!Array.isArray(node.children)) throw new Error('Group requires ordered children');
      if (node.aggregate !== null) {
        if (!node.aggregate || node.aggregate.kind !== 'scalar' || !methods.has(node.aggregate.method)) throw new Error('Invalid scalar aggregate');
        finite(node.aggregate.gain, 'Group gain'); finite(node.aggregate.offset, 'Group offset');
      }
      for (const child of node.children) visit(child, depth + 1);
      if (node.aggregate && node.children.some(child => child.kind === 'group' && child.aggregate === null)) {
        throw new Error('A scalar aggregate cannot consume an organization-only group');
      }
    } else if (node.kind === 'field') {
      if (++leaves > 32) throw new Error('Scene exceeds 32 field objects');
      finite(node.gain, 'Field gain'); finite(node.offset, 'Field offset');
      const producer = node.producer;
      if (!producer) throw new Error('Missing field producer');
      if (producer.kind === 'influence') {
        if (producer.formula !== 'custom' && !formulas.has(producer.formula)) throw new Error(`Unknown influence '${producer.formula}'`);
        if (typeof producer.code !== 'string' || producer.code.length > 256 * 1024 || (producer.formula === 'custom' && !producer.code.trim())) throw new Error('Invalid custom code');
        if (!Number.isFinite(producer.softness) || producer.softness <= 0) throw new Error('Softness must be finite and positive');
      } else if (producer.kind === 'painted') {
        if (!Number.isSafeInteger(producer.samples) || producer.samples < 2 || producer.samples > 1024
            || !Array.isArray(producer.values) || producer.values.length !== producer.samples ** 2) throw new Error('Invalid painted sample layout');
        paintedSamples += producer.values.length;
        if (paintedSamples > 1024 ** 2) throw new Error('Painted data exceeds the sample budget');
        for (const value of producer.values) {
          finite(value, 'Painted value');
          if (Math.abs(value) > 1e6) throw new Error('Painted value exceeds the contribution limit');
        }
      } else throw new Error('Unknown field producer');
    } else throw new Error('Unknown object kind');
  };
  visit(document.root, 0);
  const root = document.root;
  if (root.frame.x !== .5 || root.frame.y !== .5 || root.frame.size !== 1 || root.frame.rotation !== 0 || root.motion.mode !== 'still') {
    throw new Error('Scene root requires the identity frame and Still own motion');
  }
  const selection = document.selectedField;
  if (!selection || selection.kind !== 'scalar' || selection.output !== 'value') throw new Error('Invalid selected field output');
  const selected = ids.get(selection.object);
  if (!selected || (selected.kind === 'group' && !selected.aggregate)) throw new Error('Selected object has no scalar output');
}

export function encodeScalarRecipe(document: ScalarDocument, workspace: ScalarWorkspace = defaultScalarWorkspace()): string {
  validateScalarDocument(document);
  validateScalarWorkspace(workspace);
  const { format, version, ...scene } = document;
  const text = JSON.stringify({ format, version, scene, workspace } satisfies ScalarRecipe);
  if (new TextEncoder().encode(text).byteLength > maxRecipeBytes) throw new Error('Recipe exceeds 64 MiB');
  return text;
}

export function decodeScalarRecipe(text: string): Readonly<{ document: ScalarDocument; workspace: ScalarWorkspace; customCode: readonly { id: string; code: string }[] }> {
  if (new TextEncoder().encode(text).byteLength > maxRecipeBytes) throw new Error('Recipe exceeds 64 MiB');
  const recipe = JSON.parse(text) as ScalarRecipe;
  if (!recipe || recipe.format !== 'field-explorer' || recipe.version !== 1) throw new Error('Unsupported field-explorer recipe format/version');
  if (!recipe.scene) throw new Error('Recipe requires a scene definition');
  const document: ScalarDocument = { ...recipe.scene, format: recipe.format, version: recipe.version };
  validateScalarDocument(document);
  validateScalarWorkspace(recipe.workspace);
  const workspace: ScalarWorkspace = { ...recipe.workspace, grid: recipe.workspace.grid ?? false, values: recipe.workspace.values ?? false,
    fixedColorBounds: recipe.workspace.fixedColorBounds ?? paletteDefaultBounds(recipe.workspace.palette) };
  const customCode: { id: string; code: string }[] = [];
  const visit = (node: ScalarObjectDefinition): void => {
    if (node.kind === 'group') node.children.forEach(visit);
    else if (node.producer.kind === 'influence' && node.producer.formula === 'custom') customCode.push({ id: node.id, code: node.producer.code });
  };
  visit(document.root);
  return { document, workspace, customCode };
}

export function scalarObjectDefaults(id: string): ScalarObjectBase {
  return { id, name: id, enabled: true, frame: { x: .5, y: .5, size: 1, rotation: 0 }, initialVelocity: { x: 0, y: 0 }, motion: { mode: 'inherit' } };
}

export function createGaussianDocument(): ScalarDocument {
  const group: ScalarGroupDefinition = { ...scalarObjectDefaults('moving'), kind: 'group', name: 'Moving group',
    initialVelocity: { x: .065, y: -.035 }, motion: { mode: 'drift' }, memberMotion: { mode: 'still' },
    aggregate: { kind: 'scalar', method: 'sum', gain: 1, offset: 0 }, children: [
      { ...scalarObjectDefaults('blob'), kind: 'field', name: 'Gaussian', frame: { x: .5, y: .5, size: .18, rotation: 0 },
        gain: 1, offset: 0, producer: { kind: 'influence', formula: 'blob', code: '', softness: .12 } },
    ] };
  return { format: 'field-explorer', version: 1, samples: 64, selectedField: { object: 'root', output: 'value', kind: 'scalar' },
    root: { ...scalarObjectDefaults('root'), kind: 'group', name: 'Field', motion: { mode: 'still' }, memberMotion: { mode: 'still' },
      aggregate: { kind: 'scalar', method: 'sum', gain: 1, offset: 0 }, children: [group] } };
}

export function createPaintedSaddleDocument(): ScalarDocument {
  const base = createGaussianDocument();
  return { ...base, samples: 2, root: { ...base.root, children: [
    { ...scalarObjectDefaults('painted'), kind: 'field', name: 'Painted saddle', motion: { mode: 'still' }, gain: 1, offset: 0,
      producer: { kind: 'painted', samples: 2, values: [1, 0, 0, 1] } },
  ] } };
}
