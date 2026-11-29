import type { FieldDocument, FieldObjectDefinition } from '../model/field-document';
import { fieldOutputUnits } from '../model/field-document';
import { fieldRefKey, type FieldRef } from '../model/field-output';
import {
  activeViews,
  withSelectedOutput,
  withViewThresholdQuantity,
  type MainWorkspace,
} from '../model/field-workspace';
import { gridSolverRows } from '../model/grid-field';
import { kindOf } from '../model/quantity';
import type { OutputChoice } from './main-controls';

export function descendants(node: FieldObjectDefinition): FieldObjectDefinition[] {
  return [node, ...(node.kind === 'group' ? node.children.flatMap(descendants) : [])];
}

/** Speed, divergence and curl of a vector output, with the label each ends in. */
function vectorReadings(output: FieldRef): [FieldRef, string][] {
  return (['magnitude', 'divergence', 'curl'] as const).map((kind) => [
    { ...output, derive: [{ op: kind }] } as FieldRef,
    { magnitude: ' · speed', divergence: ' · divergence', curl: ' · curl' }[kind],
  ]);
}

function vectorDirection(output: FieldRef): [FieldRef, string] {
  return [{ ...output, derive: [{ op: 'direction' }] } as FieldRef, ' · direction'];
}

/** The Show picks of `nodes`, the first of each object being its default. */
export function outputChoices(nodes: readonly FieldObjectDefinition[]): OutputChoice[] {
  return nodes.flatMap((node) => {
    const add = (output: FieldRef, suffix = ''): OutputChoice => ({ label: `${node.name}${suffix}`, output });
    if (node.kind === 'field') {
      return node.producer.kind === 'shape'
        ? [
            add({ object: node.id, output: 'value' }, ' · signed depth'),
            add(
              { object: node.id, output: 'value', derive: [{ op: 'shape-influence' }] },
              ' · shape as influence',
            ),
          ]
        : [add({ object: node.id, output: 'value' })];
    }
    if (node.kind === 'vector-field' || (node.kind === 'group' && node.aggregate?.kind === 'velocity-sum')) {
      const velocity: FieldRef = { object: node.id, output: 'velocity', meaning: 'velocity' };
      return [
        add(velocity, ' · velocity'),
        ...vectorReadings(velocity).map(([ref, suffix]) => add(ref, suffix)),
        add(...vectorDirection(velocity)),
      ];
    }
    if (node.kind === 'grid') {
      // A row's Flow also offers its readings (the named vectors of Poisson do not).
      return gridSolverRows[node.grid.solver].outputs.flatMap(({ selection, label }) => {
        const output = { ...selection, object: node.id } as FieldRef;
        if (kindOf(selection) !== 'vector') {
          return [add(output, ` · ${label}`)];
        }
        const [direction, suffix] = vectorDirection(output);
        return [
          add(output, ` · ${label}`),
          ...vectorReadings(output).map(([ref, reading]) => add(ref, ` · ${label}${reading}`)),
          add(direction, ` · ${label}${suffix}`),
        ];
      });
    }
    if (node.kind === 'group' && node.aggregate === null) {
      return [];
    }
    const hasOrbitalAmplitude =
      (node.kind === 'complex-field' && node.producer.kind === 'orbital') ||
      (node.kind === 'group' &&
        node.aggregate?.kind === 'coherent-amplitude' &&
        node.aggregate.units === 'a0^-3/2');
    if (node.kind === 'group' && node.aggregate?.kind !== 'coherent-amplitude') {
      const raw = [
        add(
          {
            object: node.id,
            output: node.aggregate?.kind === 'incoherent-density' ? 'density' : 'value',
          },
          node.aggregate?.kind === 'scalar' && node.aggregate.units === 'world' ? ' · signed depth' : '',
        ),
      ];
      return node.aggregate?.kind === 'scalar' && node.aggregate.units === 'world'
        ? [
            ...raw,
            add(
              { object: node.id, output: 'value', derive: [{ op: 'shape-influence' }] },
              ' · shape as influence',
            ),
          ]
        : raw;
    }
    return [
      add({ object: node.id, output: 'amplitude' }, ' · phase × density'),
      add({ object: node.id, output: 'amplitude', derive: [{ op: 'density' }] }, ' · density'),
      ...(hasOrbitalAmplitude
        ? [
            add(
              { object: node.id, output: 'amplitude', derive: [{ op: 'density-influence' }] },
              ' · density as influence',
            ),
          ]
        : []),
      add({ object: node.id, output: 'amplitude', derive: [{ op: 'phase' }] }, ' · phase'),
      add(
        {
          object: node.id,
          output: 'amplitude',
          derive: [{ op: 'signed-amplitude', referencePhase: 0 }],
        },
        ' · signed amplitude',
      ),
    ];
  });
}

/**
 * Moves each view of the active mode whose output `document` no longer offers to its object's first Show
 * pick, so an edit that changes an object's outputs (fx-3r6's Combine and its Undo) passes the session's binding
 * check. A view of a removed object stays: removal has its own cleanup.
 */
export function withFollowedOutputs(workspace: MainWorkspace, document: FieldDocument): MainWorkspace {
  const nodes = new Map(descendants(document.root).map((node) => [node.id, node]));
  let followed = workspace;
  for (const view of activeViews(workspace)) {
    if (view.thresholdQuantity) {
      try {
        fieldOutputUnits(nodes, view.thresholdQuantity);
      } catch {
        followed = withViewThresholdQuantity(followed, [view.id]);
      }
    }
    const output = view.subject,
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
