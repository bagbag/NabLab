import { defaultAutoTimes } from '../auto-threshold';
import type { CompositionFrame, CompositionMotion } from '../composition';
import type { ComplexProducer, Vec3 } from './complex-field';
import type { FieldDocument, FieldObjectDefinition, FieldAggregate } from './field-document';
import type { FieldSelection } from './field-output';
import { copyMainWorkspace, validateMainWorkspaceBindings, type MainWorkspace } from './field-workspace';
import { copyFlowDefinition } from './flow-field';
import { decodeScalarRecipeValue, maxRecipeBytes } from './scalar-document';
import type { SpatialObjectBase } from './spatial-document';

export type FieldRecipe = Readonly<{
  format: 'field-explorer';
  version: 2;
  scene: Omit<FieldDocument, 'format' | 'version'>;
  workspace: MainWorkspace;
}>;
export type DecodedFieldRecipe = Readonly<{
  document: FieldDocument;
  workspace: MainWorkspace;
  customCode: readonly Readonly<{ id: string; code: string }>[];
}>;
export type DecodedExplorerRecipe =
  | (Readonly<{ kind: 'field-v2' }> & DecodedFieldRecipe)
  | (Readonly<{ kind: 'scalar-v1' }> & ReturnType<typeof decodeScalarRecipeValue>);

const copyFrame = (frame: CompositionFrame): CompositionFrame => ({
  x: frame.x,
  y: frame.y,
  size: frame.size,
  rotation: frame.rotation,
});
const copyVec = (value: Vec3): Vec3 => [value[0], value[1], value[2]];
const copyMotion = (motion: CompositionMotion): CompositionMotion => ({
  mode: motion.mode,
  ...(motion.settings === undefined ? {} : { settings: { ...motion.settings } }),
});

function copySpatial(node: SpatialObjectBase): SpatialObjectBase {
  return {
    id: node.id,
    name: node.name,
    enabled: node.enabled,
    ...(node.motionKey === undefined ? {} : { motionKey: node.motionKey }),
    frame: copyFrame(node.frame),
    initialVelocity: { x: node.initialVelocity.x, y: node.initialVelocity.y },
    motion: copyMotion(node.motion),
    ...(node.domain === undefined ? {} : { domain: copyFrame(node.domain) }),
    ...(node.orbit === undefined
      ? {}
      : {
          orbit: {
            cx: node.orbit.cx,
            cy: node.orbit.cy,
            rx: node.orbit.rx,
            ry: node.orbit.ry,
            angle: node.orbit.angle,
            phase: node.orbit.phase,
            speed: node.orbit.speed,
          },
        }),
    ...(node.wander === undefined
      ? {}
      : {
          wander: {
            cx: node.wander.cx,
            cy: node.wander.cy,
            inner: node.wander.inner,
            outer: node.wander.outer,
            rate: node.wander.rate,
          },
        }),
  };
}

function copyComplex(producer: ComplexProducer): ComplexProducer {
  if (producer.kind === 'complex-wave') {
    return {
      kind: producer.kind,
      geometry: producer.geometry,
      coefficient: [...producer.coefficient],
      wavenumber: producer.wavenumber,
      angularFrequency: producer.angularFrequency,
    };
  }
  return {
    kind: producer.kind,
    modelTimeRate: producer.modelTimeRate,
    terms: producer.terms.map((term) => ({
      n: term.n,
      l: term.l,
      m: term.m,
      coefficient: [...term.coefficient],
    })),
    orientation: [
      copyVec(producer.orientation[0]),
      copyVec(producer.orientation[1]),
      copyVec(producer.orientation[2]),
    ],
    slice: {
      originBohr: copyVec(producer.slice.originBohr),
      right: copyVec(producer.slice.right),
      up: copyVec(producer.slice.up),
      bohrPerLocalUnit: producer.slice.bohrPerLocalUnit,
    },
  };
}

function copyAggregate(aggregate: FieldAggregate | null): FieldAggregate | null {
  if (aggregate === null) {
    return null;
  }
  const childOutputs =
    aggregate.childOutputs === undefined
      ? {}
      : {
          childOutputs: Object.fromEntries(
            Object.entries(aggregate.childOutputs).map(([id, selection]) => [id, copySelection(selection)]),
          ),
        };
  return aggregate.kind === 'scalar'
    ? {
        kind: 'scalar',
        method: aggregate.method,
        units: aggregate.units,
        gain: aggregate.gain,
        offset: aggregate.offset,
        ...childOutputs,
      }
    : { kind: aggregate.kind, units: aggregate.units, ...childOutputs };
}

function copySelection(selection: FieldSelection): FieldSelection {
  if (selection.kind === 'vector') {
    return { kind: 'vector', output: 'velocity', meaning: 'velocity' };
  }
  if (selection.kind === 'complex') {
    return { kind: 'complex', output: 'amplitude' };
  }
  if (selection.output === 'amplitude') {
    return { kind: 'scalar', output: 'amplitude', projection: { ...selection.projection } };
  }
  if (selection.output === 'velocity') {
    return { kind: 'scalar', output: 'velocity', projection: { kind: 'magnitude' } };
  }
  return { kind: 'scalar', output: selection.output };
}

/** Enumerate authored fields so runtime handles, caches and drafts never become recipe data. */
function copyObject(node: FieldObjectDefinition): FieldObjectDefinition {
  const spatial = copySpatial(node);
  switch (node.kind) {
    case 'group':
      return {
        ...spatial,
        kind: 'group',
        memberMotion: copyMotion(node.memberMotion),
        aggregate: copyAggregate(node.aggregate),
        children: node.children.map(copyObject),
      };
    case 'vector-field':
      return { ...spatial, kind: 'vector-field', ...copyFlowDefinition(node) };
    case 'complex-field':
      return { ...spatial, kind: 'complex-field', producer: copyComplex(node.producer) };
    case 'field': {
      const producer = node.producer;
      return {
        ...spatial,
        kind: 'field',
        gain: node.gain,
        offset: node.offset,
        ...(node.color === undefined ? {} : { color: node.color }),
        producer:
          producer.kind === 'influence'
            ? {
                kind: 'influence',
                formula: producer.formula,
                code: producer.code,
                softness: producer.softness,
              }
            : { kind: 'painted', samples: producer.samples, values: producer.values.slice() },
      };
    }
  }
}

function admittedRecipe(document: FieldDocument, workspace: MainWorkspace): DecodedFieldRecipe {
  validateMainWorkspaceBindings(document, workspace);
  const root = copyObject(document.root);
  if (root.kind !== 'group') {
    throw Error('Recipe requires a group root');
  }
  const canonical: FieldDocument = { format: 'field-explorer', version: 2, root };
  const customCode: { id: string; code: string }[] = [];
  const visit = (node: FieldObjectDefinition): void => {
    if (node.kind === 'group') {
      node.children.forEach(visit);
    } else if (
      node.kind === 'field' &&
      node.producer.kind === 'influence' &&
      node.producer.formula === 'custom'
    ) {
      customCode.push({ id: node.id, code: node.producer.code });
    }
  };
  visit(root);
  return { document: canonical, workspace: copyMainWorkspace(workspace), customCode };
}

export function encodeFieldRecipe(document: FieldDocument, workspace: MainWorkspace): string {
  const recipe = admittedRecipe(document, workspace);
  const text = JSON.stringify({
    format: 'field-explorer',
    version: 2,
    scene: { root: recipe.document.root },
    workspace: recipe.workspace,
  } satisfies FieldRecipe);
  if (new TextEncoder().encode(text).byteLength > maxRecipeBytes) {
    throw Error('Recipe exceeds 64 MiB');
  }
  return text;
}

function parseRecipe(text: string): unknown {
  if (new TextEncoder().encode(text).byteLength > maxRecipeBytes) {
    throw Error('Recipe exceeds 64 MiB');
  }
  return JSON.parse(text);
}

/** Recipes saved before the 'legacy-value' unit was retired (fx-i9w): its groups are plain dimensionless sums. */
function retireLegacyUnits(node: unknown): void {
  const object = node as { aggregate?: { units?: unknown } | null; children?: unknown } | null;
  if (!object || typeof object !== 'object') {
    return;
  }
  if (object.aggregate && object.aggregate.units === 'legacy-value') {
    object.aggregate.units = 'dimensionless';
  }
  if (Array.isArray(object.children)) {
    object.children.forEach(retireLegacyUnits);
  }
}

/** Recipes saved before Auto remembered (fx-ziiy): `averagingSeconds` is now `attackSeconds`; hold and memory take their defaults. */
function migrateAutoTimes(workspace: unknown): void {
  const policies = (workspace as { scalarPolicies?: unknown } | null)?.scalarPolicies;
  if (!Array.isArray(policies)) {
    return;
  }
  for (const policy of policies as Record<string, unknown>[]) {
    if (policy && typeof policy === 'object') {
      if ('averagingSeconds' in policy) {
        policy.attackSeconds ??= policy.averagingSeconds;
        delete policy.averagingSeconds;
      }
      policy.holdSeconds ??= defaultAutoTimes.holdSeconds;
      policy.memorySeconds ??= defaultAutoTimes.memorySeconds;
    }
  }
}

function decodeFieldRecipeValue(value: unknown): DecodedFieldRecipe {
  const recipe = value as FieldRecipe;
  if (!recipe || recipe.format !== 'field-explorer' || recipe.version !== 2 || !recipe.scene) {
    throw Error('Unsupported field recipe format/version');
  }
  retireLegacyUnits(recipe.scene.root);
  migrateAutoTimes(recipe.workspace);
  return admittedRecipe({ format: 'field-explorer', version: 2, root: recipe.scene.root }, recipe.workspace);
}

export function decodeFieldRecipe(text: string): DecodedFieldRecipe {
  return decodeFieldRecipeValue(parseRecipe(text));
}

/** Legacy imports remain distinguishable until the controller merges them with retained experiments. */
export function decodeExplorerRecipe(text: string): DecodedExplorerRecipe {
  const value = parseRecipe(text) as { format?: unknown; version?: unknown } | null;
  if (value?.format === 'field-explorer' && value.version === 1) {
    return { kind: 'scalar-v1', ...decodeScalarRecipeValue(value) };
  }
  return { kind: 'field-v2', ...decodeFieldRecipeValue(value) };
}
