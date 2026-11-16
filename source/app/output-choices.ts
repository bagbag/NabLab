import type { FieldDocument, FieldObjectDefinition } from '../model/field-document';
import { fieldOutputUnits } from '../model/field-document';
import { fieldRefKey, type FieldRef } from '../model/field-output';
import { activeViews, withSelectedOutput, type MainWorkspace } from '../model/field-workspace';
import { gridSolverRows } from '../model/grid-field';
import type { OutputChoice } from './main-controls';

export function descendants(node: FieldObjectDefinition): FieldObjectDefinition[] {
  return [node, ...(node.kind === 'group' ? node.children.flatMap(descendants) : [])];
}

/** Speed, divergence and curl of the object's `velocity` output, with the label each ends in. */
function velocityReadings(object: string): [FieldRef, string][] {
  return (['magnitude', 'divergence', 'curl'] as const).map((kind) => [
    { object, kind: 'scalar', output: 'velocity', projection: { kind } },
    { magnitude: ' · speed', divergence: ' · divergence', curl: ' · curl' }[kind],
  ]);
}

/** The Preview-output picks of `nodes`, the first of each object being its default. */
export function outputChoices(nodes: readonly FieldObjectDefinition[]): OutputChoice[] {
  return nodes.flatMap((node) => {
    const add = (output: FieldRef, suffix = ''): OutputChoice => ({ label: `${node.name}${suffix}`, output });
    if (node.kind === 'field') {
      return [add({ object: node.id, kind: 'scalar', output: 'value' })];
    }
    if (node.kind === 'vector-field') {
      return [
        add({ object: node.id, kind: 'vector', output: 'velocity', meaning: 'velocity' }, ' · velocity'),
        ...velocityReadings(node.id).map(([ref, suffix]) => add(ref, suffix)),
      ];
    }
    if (node.kind === 'grid') {
      // A row's Flow also offers its readings (the named vectors of Poisson do not).
      return gridSolverRows[node.grid.solver].outputs.flatMap(({ selection, label }) => [
        add({ ...selection, object: node.id }, ` · ${label}`),
        ...(selection.kind === 'vector' && selection.output === 'velocity'
          ? velocityReadings(node.id).map(([ref, suffix]) => add(ref, ` · ${label}${suffix}`))
          : []),
      ]);
    }
    if (node.kind === 'group' && node.aggregate === null) {
      return [];
    }
    if (node.kind === 'group' && node.aggregate?.kind !== 'coherent-amplitude') {
      return [
        add({
          object: node.id,
          kind: 'scalar',
          output: node.aggregate?.kind === 'incoherent-density' ? 'density' : 'value',
        }),
      ];
    }
    return [
      add({ object: node.id, kind: 'complex', output: 'amplitude' }, ' · phase × density'),
      add(
        { object: node.id, kind: 'scalar', output: 'amplitude', projection: { kind: 'density' } },
        ' · density',
      ),
      add(
        { object: node.id, kind: 'scalar', output: 'amplitude', projection: { kind: 'phase' } },
        ' · phase',
      ),
      add(
        {
          object: node.id,
          kind: 'scalar',
          output: 'amplitude',
          projection: { kind: 'signed-amplitude', referencePhase: 0 },
        },
        ' · signed amplitude',
      ),
    ];
  });
}

/**
 * Moves each view of the active mode whose output `document` no longer offers to its object's first Preview-output
 * pick, so an edit that changes an object's outputs (fx-3r6's Combine and its Undo) passes the session's binding
 * check. A view of a removed object stays: removal has its own cleanup.
 */
export function withFollowedOutputs(workspace: MainWorkspace, document: FieldDocument): MainWorkspace {
  const nodes = new Map(descendants(document.root).map((node) => [node.id, node]));
  let followed = workspace;
  for (const view of activeViews(workspace)) {
    const output = view.binding.output,
      node = nodes.get(output.object);
    if (!node) {
      continue;
    }
    try {
      fieldOutputUnits(nodes, output);
    } catch {
      const first = outputChoices([node])[0];
      if (first && fieldRefKey(first.output) !== fieldRefKey(output)) {
        followed = withSelectedOutput(followed, [view.id], first.output);
      }
    }
  }
  return followed;
}
