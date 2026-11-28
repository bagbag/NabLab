import { resolveCompositionMotion, type ResolvedCompositionMotion } from '../composition';
import { defaultMotionSettings } from '../field';
import type {
  FieldDocument,
  FieldGroupDefinition,
  FieldObjectDefinition,
  ScalarFieldObject,
} from './field-document';
import { validateMainWorkspaceBindings, type MainWorkspace } from './field-workspace';
import type { ScalarDocument, ScalarFieldDefinition, ScalarGroupDefinition } from './scalar-document';
import { hasRemixableScalarFields, remixScalarDocument } from './scalar-remix';

type RemixProjection = Readonly<{ document: ScalarDocument }>;

function validateSeed(seed: number): void {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new Error('Remix seed must be an unsigned 32-bit integer');
  }
}

function scalarField(node: ScalarFieldObject): ScalarFieldDefinition {
  return {
    id: node.id,
    name: node.name,
    enabled: node.enabled,
    ...(node.motionKey === undefined ? {} : { motionKey: node.motionKey }),
    frame: node.frame,
    initialVelocity: node.initialVelocity,
    motion: node.motion,
    ...(node.domain === undefined ? {} : { domain: node.domain }),
    ...(node.orbit === undefined ? {} : { orbit: node.orbit }),
    ...(node.wander === undefined ? {} : { wander: node.wander }),
    kind: 'field',
    producer: node.producer,
    gain: node.gain,
    offset: node.offset,
  };
}

function scalarGroup(
  source: FieldGroupDefinition,
  children: readonly ScalarGroupDefinition['children'][number][],
): ScalarGroupDefinition {
  return {
    id: source.id,
    name: source.name,
    enabled: source.enabled,
    ...(source.motionKey === undefined ? {} : { motionKey: source.motionKey }),
    frame: source.frame,
    initialVelocity: source.initialVelocity,
    motion: source.motion,
    ...(source.domain === undefined ? {} : { domain: source.domain }),
    ...(source.orbit === undefined ? {} : { orbit: source.orbit }),
    ...(source.wander === undefined ? {} : { wander: source.wander }),
    kind: 'group',
    children,
    aggregate: null,
    memberMotion: source.memberMotion,
  };
}

function projection(document: FieldDocument, workspace: MainWorkspace): RemixProjection | undefined {
  validateMainWorkspaceBindings(document, workspace);
  const visit = (
    node: FieldObjectDefinition,
  ): ScalarGroupDefinition['children'][number] | ScalarFieldDefinition | undefined => {
    if (node.kind === 'field') {
      return scalarField(node);
    }
    if (node.kind !== 'group') {
      return undefined;
    }
    const children = node.children.flatMap((child) => {
      const projected = visit(child);
      return projected === undefined ? [] : [projected];
    });
    return children.length === 0 ? undefined : scalarGroup(node, children);
  };

  const root = visit(document.root);
  if (root?.kind !== 'group') {
    return undefined;
  }
  const firstField = (node: ScalarGroupDefinition): ScalarFieldDefinition | undefined => {
    for (const child of node.children) {
      if (child.kind === 'field') {
        return child;
      }
      const field = firstField(child);
      if (field) {
        return field;
      }
    }
    return undefined;
  };
  const selected = firstField(root);
  if (!selected) {
    return undefined;
  }
  return {
    document: {
      format: 'nablab',
      version: 1,
      root,
      selectedField: { object: selected.id, output: 'value' },
      samples: 2,
    },
  };
}

/** An empty selection means the whole scene. */
const scopeOf = (selection: readonly string[]): ReadonlySet<string> | undefined =>
  selection.length ? new Set(selection) : undefined;

/** Fields that stay put: their own motion and every ancestor's resolve to still. */
function stationaryFields(root: FieldGroupDefinition): ReadonlySet<string> {
  const result = new Set<string>();
  const visit = (group: FieldGroupDefinition, inherited: ResolvedCompositionMotion, still: boolean): void => {
    const members = resolveCompositionMotion(group.memberMotion, inherited);
    for (const child of group.children) {
      const childStill = still && resolveCompositionMotion(child.motion, members).mode === 'still';
      if (child.kind === 'group') {
        visit(child, members, childStill);
      } else if (childStill) {
        result.add(child.id);
      }
    }
  };
  visit(
    root,
    { mode: 'still', settings: defaultMotionSettings },
    resolveCompositionMotion(root.motion, { mode: 'still', settings: defaultMotionSettings }).mode ===
      'still',
  );
  return result;
}

/** Eligibility follows the scene and the selection; mixed-family siblings are ignored by the scalar owner. */
export function hasRemixableFieldScalars(
  document: FieldDocument,
  workspace: MainWorkspace,
  selection: readonly string[] = [],
): boolean {
  const scalarProjection = projection(document, workspace);
  return (
    scalarProjection !== undefined && hasRemixableScalarFields(scalarProjection.document, scopeOf(selection))
  );
}

/**
 * Mutate: vary the selection (else the scene) by `amount` with the scalar owner's seeded rules. Strength and
 * softness vary on every field; size and position only on stationary ones.
 */
export function remixFieldDocument(
  document: FieldDocument,
  workspace: MainWorkspace,
  seed: number,
  options: Readonly<{ amount: number; selection?: readonly string[] }>,
): FieldDocument {
  validateSeed(seed);
  const scope = scopeOf(options.selection ?? []);
  const scalarProjection = projection(document, workspace);
  if (!scalarProjection || !hasRemixableScalarFields(scalarProjection.document, scope)) {
    return document;
  }
  const remixed = remixScalarDocument(scalarProjection.document, seed, {
    amount: options.amount,
    ...(scope ? { scope } : {}),
    stationary: stationaryFields(document.root),
  });
  const replacements = new Map<string, ScalarFieldDefinition>();
  const collect = (node: ScalarGroupDefinition): void => {
    for (const child of node.children) {
      if (child.kind === 'group') {
        collect(child);
      } else {
        replacements.set(child.id, child);
      }
    }
  };
  collect(remixed.root);

  const rewrite = (node: FieldObjectDefinition): FieldObjectDefinition => {
    if (node.kind === 'field') {
      const changed = replacements.get(node.id);
      if (
        !changed ||
        (changed.gain === node.gain && changed.producer === node.producer && changed.frame === node.frame)
      ) {
        return node;
      }
      return { ...node, gain: changed.gain, producer: changed.producer, frame: changed.frame };
    }
    if (node.kind !== 'group') {
      return node;
    }
    const children = node.children.map(rewrite);
    return children.some((child, index) => child !== node.children[index]) ? { ...node, children } : node;
  };
  const root = rewrite(document.root);
  return root === document.root ? document : { ...document, root: root as FieldGroupDefinition };
}
