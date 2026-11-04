import { sourceColorHex } from '../colors';
import { createLook, paletteDefaultBounds, type LookSettings } from '../looks';
import type {
  FieldAggregate,
  FieldDocument,
  FieldGroupDefinition,
  FieldObjectDefinition,
} from './field-document';
import { allocateFieldIds, remapFieldRef, remapFieldSubtree } from './field-ids';
import type { DecodedFieldRecipe } from './field-recipe';
import {
  copyMainWorkspace,
  defaultMainWorkspace,
  defaultScalarOutputPolicy,
  validateMainWorkspaceBindings,
  type MainWorkspace,
} from './field-workspace';
import {
  validateScalarDocument,
  validateScalarWorkspace,
  type decodeScalarRecipe,
  type ScalarObjectDefinition,
  type ScalarFieldDefinition,
  type ScalarWorkspace,
} from './scalar-document';

type ScalarImport = ReturnType<typeof decodeScalarRecipe>;

function importedLook(saved: ScalarWorkspace): LookSettings {
  // Borrow canonical appearance defaults only; imported provenance never adopts this catalog identity.
  const look = createLook('color-field');
  return {
    ...look,
    shading: saved.shading === 'fill' ? 'solid' : saved.shading === 'none' ? 'shadingNone' : 'heatmap',
    palette: saved.palette,
    colorRange: 'fixed',
    fixedColorBounds: { ...(saved.fixedColorBounds ?? paletteDefaultBounds(saved.palette)) },
    overlays: {
      ...look.overlays,
      contour: saved.contour,
      grid: saved.grid ?? false,
      values: saved.values ?? false,
    },
  };
}

/** Pure authored import. The caller retains history ownership and stages customCode before execution.
 * reservedIds protects ids held by history; discarded Living definitions alone reserve nothing.
 */
export function migrateScalarRecipe(
  imported: ScalarImport,
  retainedDocument: FieldDocument,
  retainedWorkspace: MainWorkspace,
  reservedIds: ReadonlySet<string> = new Set(),
): DecodedFieldRecipe {
  validateScalarDocument(imported.document);
  validateScalarWorkspace(imported.workspace);
  validateMainWorkspaceBindings(retainedDocument, retainedWorkspace);

  const retained = copyMainWorkspace(retainedWorkspace);
  const painted = retainedDocument.root.children.find((node) => node.id === retained.experiments.painted)!;
  const living = retainedDocument.root.children.find(
    (node) => node.id === retained.experiments.living,
  )! as FieldGroupDefinition;
  const blocked = new Set([retainedDocument.root.id, painted.id, living.id, ...reservedIds]);
  const incomingIds = new Set<string>();
  const visit = (node: ScalarObjectDefinition): void => {
    incomingIds.add(node.id);
    if (node.kind === 'group') {
      node.children.forEach(visit);
    }
  };
  visit(imported.document.root);
  const remapped = allocateFieldIds([...incomingIds], blocked);
  const customCode: { id: string; code: string }[] = [];
  const convert = (node: ScalarObjectDefinition): FieldObjectDefinition => {
    // Clone only incoming authored data; the retained large Painted payload stays resident.
    const { id: originalId, ...authored } = structuredClone(
      node.kind === 'group' ? { ...node, children: [] } : node,
    );
    const spatial = { ...authored, id: originalId, motionKey: node.motionKey ?? originalId };
    if (node.kind === 'field') {
      if (node.producer.kind === 'influence' && node.producer.formula === 'custom') {
        customCode.push({ id: remapped.get(originalId)!, code: node.producer.code });
      }
      return {
        ...spatial,
        kind: 'field',
        producer: (authored as Omit<ScalarFieldDefinition, 'id'>).producer,
        gain: node.gain,
        offset: node.offset,
        color: sourceColorHex(node),
      };
    }
    const aggregate = node.aggregate as FieldAggregate | null;
    return {
      ...spatial,
      kind: 'group',
      memberMotion: structuredClone(node.memberMotion),
      children: node.children.map(convert),
      aggregate:
        aggregate === null
          ? null
          : {
              ...structuredClone(aggregate),
              kind: 'scalar',
              units: 'dimensionless',
              method: node.aggregate!.method,
              gain: node.aggregate!.gain,
              offset: node.aggregate!.offset,
              ...(aggregate.childOutputs === undefined
                ? {}
                : { childOutputs: structuredClone(aggregate.childOutputs) }),
            },
    };
  };
  const root = remapFieldSubtree(convert(imported.document.root) as FieldGroupDefinition, remapped);
  const document: FieldDocument = {
    format: 'field-explorer',
    version: 2,
    root: {
      ...retainedDocument.root,
      children: retainedDocument.root.children.map((node) =>
        node === living ? { ...living, children: [root] } : node,
      ),
    },
  };
  const experiments = {
    painted: painted.id,
    living: living.id,
    scalarAggregate: imported.document.root.aggregate === null ? null : root.id,
  };
  const look = importedLook(imported.workspace);
  const output = remapFieldRef({ ...imported.document.selectedField }, remapped);
  const looks = { painted: retained.modes.painted.look, living: look };
  const defaults =
    experiments.scalarAggregate === null
      ? defaultMainWorkspace(experiments, looks, { kind: 'scalar', output })
      : defaultMainWorkspace(experiments, looks);
  const saved = imported.workspace,
    threshold = saved.threshold;
  const policy = {
    ...defaultScalarOutputPolicy(output),
    threshold: threshold.level,
    autoThreshold: threshold.automatic,
    averagingSeconds: threshold.averagingSeconds,
    bounds: { min: threshold.min, max: threshold.max },
    ambiguity: saved.ambiguity,
  };
  const workspace: MainWorkspace = {
    ...defaults,
    experiments: { ...experiments, active: 'living' },
    modes: {
      painted: retained.modes.painted,
      living: {
        ...defaults.modes.living,
        provenance: { kind: 'authored', origin: 'imported' },
        primary: { kind: 'scalar', output },
      },
    },
    preferredAnalysisSamples: imported.document.samples,
    playback: { playing: saved.playing, speed: saved.speed },
    scalarPolicies: [
      ...retained.scalarPolicies.filter((entry) => entry.output.object === painted.id),
      ...(experiments.scalarAggregate === null || output.object === root.id
        ? []
        : [defaultScalarOutputPolicy({ object: root.id, kind: 'scalar', output: 'value' })]),
      policy,
    ],
    probes: {
      point:
        saved.probes?.point == null ? null : { output: { ...output }, position: [...saved.probes.point] },
      line:
        saved.probes?.line == null
          ? null
          : {
              output: remapFieldRef({ ...output }, remapped),
              start: [...saved.probes.line[0]],
              end: [...saved.probes.line[1]],
            },
      recording: saved.probes?.recording ?? false,
    },
  };
  validateMainWorkspaceBindings(document, workspace);
  return { document, workspace, customCode };
}
