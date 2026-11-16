import { defaultAutoTimes } from '../auto-threshold';
import type { CompositionFrame, CompositionMotion } from '../composition';
import { copyEmitterProducer, type ComplexProducer, type Vec3 } from './complex-field';
import type { FieldDocument, FieldObjectDefinition, FieldAggregate } from './field-document';
import { fieldRefKey, type FieldRef, type FieldSelection } from './field-output';
import {
  copyMainWorkspace,
  defaultScalarPolicy,
  defaultViewSamples,
  validateMainWorkspaceBindings,
  type MainWorkspace,
} from './field-workspace';
import { copyFlowDefinition } from './flow-field';
import { copyGridDefinition, gridSolverRows } from './grid-field';
import { decodeScalarRecipeValue, maxRecipeBytes } from './scalar-document';
import { migrateSavedMotion, type SpatialObjectBase } from './spatial-document';
import { validateFieldSymmetry } from './symmetry';

export type FieldRecipe = Readonly<{
  format: 'nablab';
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
  if (producer.kind === 'emitter') {
    return copyEmitterProducer(producer);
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
        ...(aggregate.blend === undefined
          ? {}
          : { blend: { width: aggregate.blend.width, profile: aggregate.blend.profile } }),
        ...(aggregate.level === undefined ? {} : { level: aggregate.level }),
        ...childOutputs,
      }
    : { kind: aggregate.kind, units: aggregate.units, ...childOutputs };
}

function copySelection(selection: FieldSelection): FieldSelection {
  if (selection.kind === 'vector') {
    return selection.output === 'named'
      ? { kind: 'vector', output: 'named', name: selection.name }
      : { kind: 'vector', output: 'velocity', meaning: 'velocity' };
  }
  if (selection.kind === 'complex') {
    return { kind: 'complex', output: 'amplitude' };
  }
  if (selection.output === 'amplitude') {
    return { kind: 'scalar', output: 'amplitude', projection: { ...selection.projection } };
  }
  if (selection.output === 'velocity') {
    return { kind: 'scalar', output: 'velocity', projection: { kind: selection.projection.kind } };
  }
  if (selection.output === 'named') {
    return { kind: 'scalar', output: 'named', name: selection.name };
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
    case 'grid':
      return { ...spatial, kind: 'grid', grid: copyGridDefinition(node.grid) };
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
            : producer.kind === 'shape'
              ? producer.shape === 'circle'
                ? { kind: 'shape', shape: 'circle' }
                : { kind: 'shape', shape: producer.shape, aspect: producer.aspect }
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
  if (document.symmetry !== undefined) {
    validateFieldSymmetry(document.symmetry);
  }
  const canonical: FieldDocument = {
    format: 'nablab',
    version: 2,
    root,
    ...(document.symmetry
      ? { symmetry: { mirrors: document.symmetry.mirrors, twins: document.symmetry.twins } }
      : {}),
  };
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
    format: 'nablab',
    version: 2,
    scene: {
      root: recipe.document.root,
      ...(recipe.document.symmetry ? { symmetry: recipe.document.symmetry } : {}),
    },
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

/**
 * Recipes saved before the screen became the slice (fx-9ednq) carry `slice.right` and `slice.up`. They fold into the
 * one turn and the offset exactly: with S = [right, up, right × up] as columns, o' = Sᵀo and R' = R·S, so the
 * orbital's axes in the screen chart are R's rows dotted with S's columns.
 */
function foldSlicePlanes(node: unknown): void {
  const object = node as {
    producer?: { kind?: unknown; slice?: Record<string, unknown>; orientation?: unknown };
    children?: unknown;
  } | null;
  if (!object || typeof object !== 'object') {
    return;
  }
  const { producer } = object;
  if (
    producer?.kind === 'orbital' &&
    producer.slice &&
    ('right' in producer.slice || 'up' in producer.slice)
  ) {
    const { right, up, originBohr, ...rest } = producer.slice as { right: Vec3; up: Vec3; originBohr: Vec3 };
    const normal: Vec3 = [
      right[1] * up[2] - right[2] * up[1],
      right[2] * up[0] - right[0] * up[2],
      right[0] * up[1] - right[1] * up[0],
    ];
    const columns = [right, up, normal];
    const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    producer.slice = { ...rest, originBohr: columns.map((column) => dot(column, originBohr)) };
    producer.orientation = (producer.orientation as Vec3[]).map((axis) =>
      columns.map((column) => dot(axis, column)),
    );
  }
  if (Array.isArray(object.children)) {
    object.children.forEach(foldSlicePlanes);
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

/** Quantum grids saved before the detector screen, averaging and flux params (fx-htpl1, fx-gouyx, fx-sdgox) take their defaults. */
const quantumParamsAdded = ['screenX', 'fireRepeatedly', 'averaging', 'flux', 'solenoidX', 'solenoidY'];
function migrateQuantumParams(node: unknown): void {
  const object = node as { kind?: unknown; grid?: Raw | null; children?: unknown } | null;
  if (!object || typeof object !== 'object') {
    return;
  }
  const params = object.kind === 'grid' && object.grid?.solver === 'quantum' ? object.grid.params : undefined;
  if (params && typeof params === 'object') {
    for (const { key, initial } of gridSolverRows.quantum.params) {
      if (quantumParamsAdded.includes(key)) {
        (params as Raw)[key] ??= initial;
      }
    }
  }
  if (Array.isArray(object.children)) {
    object.children.forEach(migrateQuantumParams);
  }
}

type Raw = Record<string, unknown>;
/**
 * Workspaces saved before views (fx-3ti): A (id 0) takes `primary`, the mode's Look, its output's policy and the
 * global density, Fix grid and X-ray; B (id 1) takes `comparison` with the same Look, its `shadingOverride` as
 * shading. Policies no view shows go; an inspected cell or probe moves to the first view showing its output.
 */
function migrateViews(workspace: unknown): void {
  const saved = workspace as Raw | null;
  const modes = saved?.modes as Record<string, Raw> | undefined;
  if (!saved || !modes || typeof modes !== 'object') {
    return;
  }
  const policies = Array.isArray(saved.scalarPolicies) ? (saved.scalarPolicies as Raw[]) : [];
  const policyOf = (output: FieldRef) => {
    const found = policies.find((policy) => fieldRefKey(policy.output as FieldRef) === fieldRefKey(output));
    if (!found) {
      return defaultScalarPolicy();
    }
    const { output: _output, ...policy } = found;
    return policy;
  };
  const shared = {
    samples: saved.preferredAnalysisSamples ?? defaultViewSamples,
    ...(saved.fixedGrid === true ? { fixedGrid: true } : {}),
    ...(saved.xray === true ? { xray: true } : {}),
  };
  const firstShowing = (views: readonly Raw[], output: unknown) =>
    output && typeof output === 'object'
      ? views.find(
          (view) => fieldRefKey((view.binding as Raw).output as FieldRef) === fieldRefKey(output as FieldRef),
        )
      : undefined;
  for (const mode of Object.values(modes)) {
    if (!mode || typeof mode !== 'object' || !('primary' in mode)) {
      continue;
    }
    const { primary, comparison, look, lookId, inspectedCell, ...rest } = mode;
    const binding = (raw: unknown): Raw => {
      const { shadingOverride: _shading, ...kept } = raw as Raw;
      return kept.kind === 'scalar' ? { ...kept, policy: policyOf(kept.output as FieldRef) } : kept;
    };
    const views: Raw[] = [{ id: 0, binding: binding(primary), look, lookId, ...shared }];
    if (comparison && typeof comparison === 'object') {
      const shading = (comparison as Raw).shadingOverride,
        own = shading !== undefined && shading !== (look as Raw).shading;
      views.push({
        id: 1,
        binding: binding(comparison),
        look: own ? { ...(look as Raw), shading } : look,
        lookId: own ? 'custom' : lookId,
        ...shared,
      });
    }
    const cell = inspectedCell as Raw | null | undefined,
      cellView = cell ? firstShowing(views, cell.output) : undefined;
    Object.assign(mode, rest);
    for (const key of ['primary', 'comparison', 'look', 'lookId', 'inspectedCell']) {
      delete mode[key];
    }
    mode.views = views;
    mode.inspectedCell =
      cell && cellView && (cellView.binding as Raw).kind === 'scalar'
        ? { view: cellView.id, cell: cell.cell }
        : null;
  }
  const probes = saved.probes as Raw | undefined,
    active =
      modes[saved.experiments && (saved.experiments as Raw).active === 'painted' ? 'painted' : 'living'];
  if (probes && typeof probes === 'object' && active && Array.isArray(active.views)) {
    for (const key of ['point', 'line']) {
      const probe = probes[key] as Raw | null | undefined;
      if (probe && typeof probe === 'object' && 'output' in probe) {
        const view = firstShowing(active.views as Raw[], probe.output);
        const { output: _output, ...kept } = probe;
        probes[key] = view ? { view: view.id, ...kept } : null;
      }
    }
    if (probes.point === null) {
      probes.recording = false;
    }
  }
  for (const key of ['scalarPolicies', 'preferredAnalysisSamples', 'fixedGrid', 'xray']) {
    delete saved[key];
  }
}

function decodeFieldRecipeValue(value: unknown): DecodedFieldRecipe {
  const recipe = value as FieldRecipe;
  if (!recipe || recipe.format !== 'nablab' || recipe.version !== 2 || !recipe.scene) {
    throw Error('Unsupported field recipe format/version');
  }
  retireLegacyUnits(recipe.scene.root);
  foldSlicePlanes(recipe.scene.root);
  migrateSavedMotion(recipe.scene.root);
  migrateQuantumParams(recipe.scene.root);
  migrateAutoTimes(recipe.workspace);
  migrateViews(recipe.workspace);
  return admittedRecipe(
    {
      format: 'nablab',
      version: 2,
      root: recipe.scene.root,
      ...(recipe.scene.symmetry === undefined ? {} : { symmetry: recipe.scene.symmetry }),
    },
    recipe.workspace,
  );
}

export function decodeFieldRecipe(text: string): DecodedFieldRecipe {
  return decodeFieldRecipeValue(parseRecipe(text));
}

/** Legacy imports remain distinguishable until the controller merges them with retained experiments. */
export function decodeExplorerRecipe(text: string): DecodedExplorerRecipe {
  const value = parseRecipe(text) as { format?: unknown; version?: unknown } | null;
  if (value?.format === 'nablab' && value.version === 1) {
    return { kind: 'scalar-v1', ...decodeScalarRecipeValue(value) };
  }
  return { kind: 'field-v2', ...decodeFieldRecipeValue(value) };
}
