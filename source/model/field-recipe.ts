import { copyCompositionMotion, type CompositionFrame } from '../composition';
import { copyEmitterProducer, type ComplexProducer, type Vec3 } from './complex-field';
import {
  validateSliceRate,
  fieldDocumentVersion,
  type FieldDocument,
  type FieldObjectDefinition,
  type FieldAggregate,
} from './field-document';
import type { FieldSelection } from './field-output';
import { copyMainWorkspace, validateMainWorkspaceBindings, type MainWorkspace } from './field-workspace';
import { copyFlowDefinition } from './flow-field';
import { copyGridDefinition } from './grid-field';
import { maxRecipeBytes } from './scalar-document';
import { copyDecorProp, copySceneCallout } from './scene-presentation';
import type { SpatialObjectBase } from './spatial-document';
import { validateFieldSymmetry } from './symmetry';

export type FieldRecipe = Readonly<{
  format: 'nablab';
  version: typeof fieldDocumentVersion;
  scene: Omit<FieldDocument, 'format' | 'version'>;
  workspace: Omit<MainWorkspace, 'tool'>;
}>;
export type DecodedFieldRecipe = Readonly<{
  document: FieldDocument;
  workspace: MainWorkspace;
  customCode: readonly Readonly<{ id: string; code: string }>[];
}>;

const copyFrame = (frame: CompositionFrame): CompositionFrame => ({
  x: frame.x,
  y: frame.y,
  size: frame.size,
  rotation: frame.rotation,
});
const copyVec = (value: Vec3): Vec3 => [value[0], value[1], value[2]];
function copySpatial(node: SpatialObjectBase): SpatialObjectBase {
  return {
    id: node.id,
    name: node.name,
    enabled: node.enabled,
    ...(node.motionKey === undefined ? {} : { motionKey: node.motionKey }),
    frame: copyFrame(node.frame),
    initialVelocity: { x: node.initialVelocity.x, y: node.initialVelocity.y },
    motion: copyCompositionMotion(node.motion),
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
        ...(aggregate.softness === undefined ? {} : { softness: aggregate.softness }),
        ...(aggregate.warp === undefined ? {} : { warp: { ...aggregate.warp } }),
        ...childOutputs,
      }
    : aggregate.kind === 'velocity-sum'
      ? { kind: 'velocity-sum' }
      : { kind: aggregate.kind, units: aggregate.units, ...childOutputs };
}

function copySelection(selection: FieldSelection): FieldSelection {
  if (selection.output === 'named') {
    return { kind: selection.kind, output: 'named', name: selection.name };
  }
  if (selection.output === 'velocity') {
    return selection.derive
      ? { output: 'velocity', derive: [{ op: selection.derive[0].op }] }
      : { output: 'velocity', meaning: 'velocity' };
  }
  if (selection.output === 'amplitude') {
    return selection.derive
      ? { output: 'amplitude', derive: [{ ...selection.derive[0] }] }
      : { output: 'amplitude' };
  }
  return selection.derive
    ? { output: selection.output, derive: [{ ...selection.derive[0] }] }
    : { output: selection.output };
}

/** Enumerate authored fields so runtime handles, caches and drafts never become recipe data. */
function copyObject(node: FieldObjectDefinition): FieldObjectDefinition {
  const spatial = {
    ...copySpatial(node),
    ...(node.appearance === undefined ? {} : { appearance: node.appearance }),
    ...(node.waveMaterial === undefined ? {} : { waveMaterial: node.waveMaterial }),
    ...(node.setupPresetId === undefined ? {} : { setupPresetId: node.setupPresetId }),
  };
  switch (node.kind) {
    case 'group':
      return {
        ...spatial,
        kind: 'group',
        memberMotion: copyCompositionMotion(node.memberMotion),
        aggregate: copyAggregate(node.aggregate),
        children: node.children.map(copyObject),
      };
    case 'vector-field':
      return { ...spatial, kind: 'vector-field', ...copyFlowDefinition(node) };
    case 'complex-field':
      return { ...spatial, kind: 'complex-field', producer: copyComplex(node.producer) };
    case 'grid':
      return {
        ...spatial,
        kind: 'grid',
        grid: copyGridDefinition(node.grid),
        ...(node.setupBoundTargetId === undefined ? {} : { setupBoundTargetId: node.setupBoundTargetId }),
      };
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
                ? {
                    kind: 'shape',
                    shape: 'circle',
                    ...(producer.softness === undefined ? {} : { softness: producer.softness }),
                  }
                : {
                    kind: 'shape',
                    shape: producer.shape,
                    aspect: producer.aspect,
                    ...(producer.softness === undefined ? {} : { softness: producer.softness }),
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
  if (document.symmetry !== undefined) {
    validateFieldSymmetry(document.symmetry);
  }
  if (document.sliceRate !== undefined) {
    validateSliceRate(document.sliceRate);
  }
  const canonical: FieldDocument = {
    format: 'nablab',
    version: fieldDocumentVersion,
    root,
    ...(document.symmetry
      ? { symmetry: { mirrors: document.symmetry.mirrors, twins: document.symmetry.twins } }
      : {}),
    ...(document.sliceRate === undefined ? {} : { sliceRate: document.sliceRate }),
    ...(document.props?.length ? { props: document.props.map(copyDecorProp) } : {}),
    ...(document.callouts?.length
      ? { callouts: document.callouts.map((callout) => copySceneCallout(callout)) }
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
  const { tool: _tool, ...savedWorkspace } = recipe.workspace;
  const text = JSON.stringify({
    format: 'nablab',
    version: fieldDocumentVersion,
    scene: {
      root: recipe.document.root,
      ...(recipe.document.symmetry ? { symmetry: recipe.document.symmetry } : {}),
      ...(recipe.document.sliceRate === undefined ? {} : { sliceRate: recipe.document.sliceRate }),
      ...(recipe.document.props === undefined ? {} : { props: recipe.document.props }),
      ...(recipe.document.callouts === undefined ? {} : { callouts: recipe.document.callouts }),
    },
    workspace: savedWorkspace,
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

export class OutdatedFieldRecipeError extends Error {}

function decodeFieldRecipeValue(value: unknown): DecodedFieldRecipe {
  const recipe = value as (Omit<FieldRecipe, 'version'> & { version?: unknown }) | null;
  if (
    recipe?.format === 'nablab' &&
    typeof recipe.version === 'number' &&
    recipe.version < fieldDocumentVersion
  ) {
    throw new OutdatedFieldRecipeError('Unsupported field recipe format/version');
  }
  if (!recipe || recipe.format !== 'nablab' || recipe.version !== fieldDocumentVersion || !recipe.scene) {
    throw Error('Unsupported field recipe format/version');
  }
  return admittedRecipe(
    {
      format: 'nablab',
      version: fieldDocumentVersion,
      root: recipe.scene.root,
      ...(recipe.scene.symmetry === undefined ? {} : { symmetry: recipe.scene.symmetry }),
      ...(recipe.scene.sliceRate === undefined ? {} : { sliceRate: recipe.scene.sliceRate }),
      ...(recipe.scene.props === undefined ? {} : { props: recipe.scene.props }),
      ...(recipe.scene.callouts === undefined ? {} : { callouts: recipe.scene.callouts }),
    },
    { ...recipe.workspace, tool: 'pan' },
  );
}

export function decodeFieldRecipe(text: string): DecodedFieldRecipe {
  return decodeFieldRecipeValue(parseRecipe(text));
}
