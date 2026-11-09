import { expect, test } from 'vite-plus/test';

import { withFollowedOutputs } from '../app/output-choices';
import type { FieldDocument, FieldGroupDefinition, FieldObjectDefinition } from '../model/field-document';
import {
  applyFieldEdits,
  combineAmplitudeGroupOperations,
  combineAmplitudeGroupRefusal,
} from '../model/field-edits';
import { fieldRefKey } from '../model/field-output';
import { decodeFieldRecipe, encodeFieldRecipe } from '../model/field-recipe';
import { createCoherentOrbitalScene, createFieldScene, createGridScene } from '../model/field-scenes';
import { activeViews, type MainWorkspace } from '../model/field-workspace';

const scene = createCoherentOrbitalScene();
const living = scene.document.root.children[1] as FieldGroupDefinition;
const parentId = living.children[0].id,
  groupId = 'orbital-superposition';

function find(document: FieldDocument, id: string): FieldGroupDefinition {
  const visit = (node: FieldObjectDefinition): FieldObjectDefinition | undefined =>
    node.id === id ? node : node.kind === 'group' ? node.children.map(visit).find(Boolean) : undefined;
  return visit(document.root) as FieldGroupDefinition;
}

const toDensities = combineAmplitudeGroupOperations(scene.document, groupId, 'incoherent-density');

test('the switch to densities changes the group and drops the parent read', () => {
  expect(toDensities.map((operation) => operation.kind)).toEqual(['replace-aggregate', 'replace-aggregate']);
  const { document } = applyFieldEdits(scene.document, toDensities);
  expect(find(document, groupId).aggregate?.kind).toBe('incoherent-density');
  expect(find(document, parentId).aggregate).not.toHaveProperty('childOutputs');
});

test('the switch and its inverse admit in either operation order and restore the document', () => {
  for (const order of [toDensities, toDensities.toReversed()]) {
    const applied = applyFieldEdits(scene.document, order);
    const undone = applyFieldEdits(applied.document, applied.inverse.toReversed());
    expect(undone.document).toEqual(scene.document);
    const undoneForward = applyFieldEdits(applied.document, applied.inverse);
    expect(undoneForward.document).toEqual(scene.document);
  }
});

test('the switch back to amplitudes restores the parent read', () => {
  const { document } = applyFieldEdits(scene.document, toDensities);
  const back = combineAmplitudeGroupOperations(document, groupId, 'coherent-amplitude');
  expect(applyFieldEdits(document, back).document).toEqual(scene.document);
  expect(combineAmplitudeGroupOperations(scene.document, groupId, 'coherent-amplitude')).toEqual([]);
});

test('a group alone is refused at the edit when its parent cannot read the new kind', () => {
  const [onlyGroup] = toDensities;
  expect(() => applyFieldEdits(scene.document, [onlyGroup])).toThrow('exposes');
});

test('a density group inside an amplitude group is refused at the edit, naming the group', () => {
  const inner = find(scene.document, groupId);
  const outer: FieldGroupDefinition = {
    ...inner,
    id: 'outer',
    name: 'Outer',
    children: [inner],
    aggregate: { kind: 'coherent-amplitude', units: 'a0^-3/2' },
  };
  const root = scene.document.root,
    livingNode = root.children[1] as FieldGroupDefinition,
    scalarParent = livingNode.children[0] as FieldGroupDefinition;
  const nested: FieldDocument = {
    ...scene.document,
    root: {
      ...root,
      children: [
        root.children[0],
        {
          ...livingNode,
          children: [
            {
              ...scalarParent,
              children: [outer],
              aggregate: {
                ...scalarParent.aggregate!,
                childOutputs: {
                  outer: { kind: 'scalar', output: 'amplitude', projection: { kind: 'density' } },
                },
              } as FieldGroupDefinition['aggregate'],
            },
          ],
        },
      ],
    },
  };
  const operations = combineAmplitudeGroupOperations(nested, groupId, 'incoherent-density');
  expect(operations).toHaveLength(1);
  expect(() => applyFieldEdits(nested, operations)).toThrow("Group 'outer'");
});

test('a scalar aggregate cannot be replaced by an amplitude one', () => {
  expect(() =>
    applyFieldEdits(scene.document, [
      {
        kind: 'replace-aggregate',
        target: parentId,
        aggregate: { kind: 'coherent-amplitude', units: 'a0^-3/2' },
      },
    ]),
  ).toThrow('keeps its aggregate family');
});

const inspecting = (workspace: MainWorkspace, id: number): MainWorkspace => ({
  ...workspace,
  modes: {
    ...workspace.modes,
    living: { ...workspace.modes.living, inspectedCell: { view: id, cell: [1, 1] } },
  },
});

test('views follow the group between phase x density and density, clearing an inspected cell', () => {
  const switched = applyFieldEdits(scene.document, toDensities);
  const view = activeViews(scene.workspace)[0];
  expect(view.binding.kind).toBe('phase-density');

  const onDensity = withFollowedOutputs(scene.workspace, switched.document);
  const shown = activeViews(onDensity)[0].binding;
  expect(shown.kind).toBe('scalar');
  expect(fieldRefKey(shown.output)).toBe(fieldRefKey({ object: groupId, kind: 'scalar', output: 'density' }));

  // Back: the inspected cell on the density view would be invalid on the phase x density view.
  const back = withFollowedOutputs(
    inspecting(onDensity, view.id),
    applyFieldEdits(switched.document, switched.inverse).document,
  );
  expect(activeViews(back)[0].binding.kind).toBe('phase-density');
  expect(back.modes.living.inspectedCell).toBeNull();

  // Nothing to follow: the same workspace comes back.
  expect(withFollowedOutputs(scene.workspace, scene.document)).toBe(scene.workspace);
});

test('a switched recipe round trips through the codec', () => {
  const { document } = applyFieldEdits(scene.document, toDensities);
  const decoded = decodeFieldRecipe(
    encodeFieldRecipe(document, withFollowedOutputs(scene.workspace, document)),
  );
  expect(decoded.document).toEqual(document);
});

test('a refused Combine switch names its own cause', () => {
  const signed = createFieldScene('orbital-signed').document;
  expect(combineAmplitudeGroupRefusal(signed, 'orbital-3d', 'incoherent-density')).toContain(
    'the group above reads',
  );
  const grid = createGridScene('grid-double-slit').document;
  expect(combineAmplitudeGroupRefusal(grid, 'grid-double-slit-emitters', 'incoherent-density')).toContain(
    'Not available: the grid ‘Wave grid’ reads this group as its Emitters input',
  );
});

test('a grid input other than emitters bound to the group is named as the cause', () => {
  const grid = createGridScene('grid-double-slit').document;
  const livingGroup = grid.root.children[1] as FieldGroupDefinition;
  const rename = (node: FieldObjectDefinition): FieldObjectDefinition =>
    node.kind === 'group'
      ? { ...node, id: `dens-${node.id}`, children: node.children.map(rename) }
      : { ...node, id: `dens-${node.id}` };
  const emitters = livingGroup.children.find(
    (child) => child.id === 'grid-double-slit-emitters',
  ) as FieldGroupDefinition;
  const dens = {
    ...(rename(emitters) as FieldGroupDefinition),
    id: 'dens',
    aggregate: { ...emitters.aggregate!, kind: 'incoherent-density' },
  } as FieldGroupDefinition;
  const gridNode = livingGroup.children.find((child) => child.kind === 'grid') as FieldObjectDefinition & {
    kind: 'grid';
  };
  const bound = {
    ...grid,
    root: {
      ...grid.root,
      children: [
        grid.root.children[0],
        {
          ...livingGroup,
          children: [
            {
              ...gridNode,
              grid: {
                ...gridNode.grid,
                inputs: { ...gridNode.grid.inputs, walls: { object: 'dens', mapping: {} } },
              },
            },
            ...livingGroup.children.filter((child) => child !== gridNode),
            dens,
          ],
        },
      ],
    },
  } as FieldDocument;
  expect(combineAmplitudeGroupRefusal(bound, 'dens', 'coherent-amplitude')).toBe(
    'Not available: the grid ‘Wave grid’ reads this group as its Walls input',
  );
});
