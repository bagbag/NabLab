import { expect, test } from 'vite-plus/test';

import { canCollectFieldEdit, FieldEditGesture } from '../app/field-edit-gesture';
import type { CompositionMotion } from '../composition';
import type { FieldDocument, FieldGroupDefinition, FieldObjectDefinition } from '../model/field-document';
import { applyFieldEdits, type FieldEditOperation } from '../model/field-edits';
import type { SpatialObjectBase } from '../model/spatial-document';

const still: CompositionMotion = { mode: 'still' };
const frame = { x: 0.5, y: 0.5, size: 1, rotation: 0 } as const;
const base = (id: string, name = id): SpatialObjectBase => ({
  id,
  name,
  enabled: true,
  frame,
  initialVelocity: { x: 0, y: 0 },
  motion: still,
});

function document(): FieldDocument {
  const scalar = (id: string, gain = 1): FieldObjectDefinition => ({
    ...base(id),
    kind: 'field',
    gain,
    offset: 0,
    producer: { kind: 'influence', formula: 'blob', softness: 0.2 },
  });
  const root: FieldGroupDefinition = {
    ...base('root'),
    kind: 'group',
    aggregate: null,
    memberMotion: still,
    children: [
      {
        ...base('paint'),
        kind: 'field',
        gain: 1,
        offset: 0,
        producer: { kind: 'painted', samples: 2, values: [0, 0, 0, 0] },
      },
      {
        ...base('content'),
        kind: 'group',
        memberMotion: still,
        aggregate: null,
        children: [
          scalar('a'),
          scalar('b', 2),
          {
            ...base('vector'),
            kind: 'vector-field',
            producer: { kind: 'velocity', kernel: 'uniform', strength: 1, scale: 1, seed: 1 },
          },
          {
            ...base('complex'),
            kind: 'complex-field',
            producer: {
              kind: 'complex-wave',
              geometry: 'plane',
              coefficient: [1, 0],
              wavenumber: 1,
              angularFrequency: 0,
            },
          },
        ],
      },
    ],
  };
  return { format: 'nablab', version: 3, root };
}

test('structural edits stay outside property gesture collection', () => {
  const initial = document(),
    branch = initial.root.children[1] as FieldGroupDefinition;
  const operations: FieldEditOperation[] = [
    { kind: 'insert-object', parent: branch.id, object: { ...branch.children[0], id: 'new-source' } },
    { kind: 'remove-object', target: 'a' },
  ];
  for (const operation of operations) {
    expect(canCollectFieldEdit(initial, [operation])).toBe(false);
    const result = applyFieldEdits(initial, [operation]),
      gesture = new FieldEditGesture('Property');
    expect(gesture.accept(initial, result.document, [operation], result.inverse)).toBe(false);
    expect(gesture.finish()).toBeUndefined();
  }
});

test('coalesces 1000 accepted scalar updates to one latest forward and exact undo/redo', () => {
  const initial = document(),
    gesture = new FieldEditGesture('Gain');
  let current = initial;
  for (let index = 0; index < 1000; index++) {
    const before = current,
      forward: FieldEditOperation[] = [
        { kind: 'patch-scalar-values', targets: ['a'], patch: { gain: index + 2 } },
      ],
      result = applyFieldEdits(before, forward);
    expect(gesture.accept(before, result.document, forward, result.inverse)).toBe(true);
    current = result.document;
  }
  const entry = gesture.finish();
  expect(entry).toMatchObject({ label: 'Gain' });
  expect(entry?.forward).toHaveLength(1);
  expect(entry?.inverse).toHaveLength(1);
  expect(applyFieldEdits(initial, entry!.forward).document).toStrictEqual(current);
  const undo = applyFieldEdits(current, entry!.inverse);
  expect(undo.document).toStrictEqual(initial);
  expect(applyFieldEdits(undo.document, entry!.forward).document).toStrictEqual(current);
});

test('multitarget inverse restores targets that were initially unchanged', () => {
  const initial = document(),
    gesture = new FieldEditGesture('Shared gain');
  let current = initial;
  const first: FieldEditOperation[] = [
    { kind: 'patch-scalar-values', targets: ['a', 'b'], patch: { gain: 2 } },
  ];
  let result = applyFieldEdits(current, first);
  expect(result.inverse).toEqual([{ kind: 'patch-scalar-values', targets: ['a'], patch: { gain: 1 } }]);
  expect(gesture.accept(current, result.document, first, result.inverse)).toBe(true);
  current = result.document;

  const latest: FieldEditOperation[] = [
    { kind: 'patch-scalar-values', targets: ['a', 'b'], patch: { gain: 3 } },
  ];
  result = applyFieldEdits(current, latest);
  expect(gesture.accept(current, result.document, latest, result.inverse)).toBe(true);
  current = result.document;
  const entry = gesture.finish()!;
  expect(applyFieldEdits(current, entry.inverse).document).toStrictEqual(initial);
  expect(applyFieldEdits(initial, entry.forward).document).toStrictEqual(current);
});

test('spatial gestures normalize both replay directions to net changed targets', () => {
  const original = document();
  const moveB = (node: FieldObjectDefinition): FieldObjectDefinition => {
    if (node.id === 'b') {
      return { ...node, frame: { ...node.frame, x: 0.7 } };
    }
    return node.kind === 'group' ? { ...node, children: node.children.map(moveB) } : node;
  };
  const initial: FieldDocument = {
    ...original,
    root: moveB(original.root) as FieldGroupDefinition,
  };
  const gesture = new FieldEditGesture('Move');
  let current = initial;
  const acceptX = (x: number): void => {
    const before = current;
    const forward: FieldEditOperation[] = ['a', 'b'].map((target) => ({
      kind: 'patch-spatial-transform',
      target,
      patch: { frame: { x } },
    }));
    const result = applyFieldEdits(before, forward);
    expect(gesture.accept(before, result.document, forward, result.inverse)).toBe(true);
    current = result.document;
  };
  acceptX(0.6);
  acceptX(0.5);
  const entry = gesture.finish()!;
  expect(entry.forward).toEqual([
    { kind: 'patch-spatial-transform', target: 'b', patch: { frame: { x: 0.5 } } },
  ]);
  expect(entry.inverse).toEqual([
    { kind: 'patch-spatial-transform', target: 'b', patch: { frame: { x: 0.7 } } },
  ]);
  const undone = applyFieldEdits(current, entry.inverse);
  expect(undone.document).toStrictEqual(initial);
  expect(undone.spatialTargets).toEqual(['b']);
  const redone = applyFieldEdits(undone.document, entry.forward);
  expect(redone.document).toStrictEqual(current);
  expect(redone.spatialTargets).toEqual(['b']);
});

test('coalesces vector and complex producer replacements without growing operation arrays', () => {
  const initial = document(),
    gesture = new FieldEditGesture('Producers');
  let current = initial;
  for (let index = 0; index < 25; index++) {
    const forward: FieldEditOperation[] = [
        {
          kind: 'replace-vector-producer',
          target: 'vector',
          producer: { kind: 'velocity', kernel: 'curl', strength: (index + 1) / 10, scale: 0.5, seed: index },
        },
        {
          kind: 'replace-complex-producer',
          target: 'complex',
          producer: {
            kind: 'complex-wave',
            geometry: 'plane',
            coefficient: [index + 1, -0.25],
            wavenumber: index + 2,
            angularFrequency: index * 0.5,
          },
        },
      ],
      result = applyFieldEdits(current, forward);
    expect(gesture.accept(current, result.document, forward, result.inverse)).toBe(true);
    current = result.document;
  }
  const entry = gesture.finish()!;
  expect(entry.forward).toHaveLength(2);
  expect(entry.inverse).toHaveLength(2);
  expect(applyFieldEdits(initial, entry.forward).document).toStrictEqual(current);
  expect(applyFieldEdits(current, entry.inverse).document).toStrictEqual(initial);
});

test('name and enable gestures preserve inverses', () => {
  const initial = document(),
    gesture = new FieldEditGesture('Edit object');
  let current = initial;
  const forward: FieldEditOperation[] = [
    { kind: 'rename-object', target: 'a', name: 'Renamed' },
    { kind: 'set-enabled', targets: ['a', 'b'], enabled: false },
  ];
  let result = applyFieldEdits(current, forward);
  expect(gesture.accept(current, result.document, forward, result.inverse)).toBe(true);
  current = result.document;
  const update: FieldEditOperation[] = [
    { kind: 'rename-object', target: 'a', name: 'Final name' },
    { kind: 'set-enabled', targets: ['a', 'b'], enabled: true },
  ];
  result = applyFieldEdits(current, update);
  expect(gesture.accept(current, result.document, update, result.inverse)).toBe(true);
  current = result.document;
  const entry = gesture.finish()!;
  expect(entry.forward).toEqual(update);
  expect(applyFieldEdits(current, entry.inverse).document).toStrictEqual(initial);
});

test('net no-op finishes empty and incompatible signatures leave the current gesture intact', () => {
  const initial = document(),
    gesture = new FieldEditGesture('Gain');
  let current = initial;
  const update = (operation: FieldEditOperation): boolean => {
    const result = applyFieldEdits(current, [operation]);
    const accepted = gesture.accept(current, result.document, [operation], result.inverse);
    if (accepted) {
      current = result.document;
    }
    return accepted;
  };
  expect(update({ kind: 'patch-scalar-values', targets: ['a'], patch: { gain: 2 } })).toBe(true);
  expect(update({ kind: 'patch-scalar-values', targets: ['a'], patch: { gain: 1 } })).toBe(true);
  expect(gesture.finish()).toBeUndefined();

  expect(update({ kind: 'patch-scalar-values', targets: ['a'], patch: { gain: 3 } })).toBe(true);
  expect(update({ kind: 'patch-scalar-values', targets: ['a'], patch: { offset: 1 } })).toBe(false);
  const entry = gesture.finish()!;
  expect(entry.forward).toEqual([{ kind: 'patch-scalar-values', targets: ['a'], patch: { gain: 3 } }]);
  expect(applyFieldEdits(current, entry.inverse).document).toStrictEqual(initial);
});

test('paint patches and trading a painting for another source do not enter this gesture owner', () => {
  const initial = document(),
    gesture = new FieldEditGesture('Paint'),
    paintPatch: FieldEditOperation = {
      kind: 'patch-painted-values',
      target: 'paint',
      patches: [{ address: { column: 0, row: 0 }, before: 0, after: 1 }],
    },
    paintedReplacement: FieldEditOperation = {
      kind: 'replace-scalar-producer',
      target: 'a',
      producer: { kind: 'painted', samples: 2, values: [0, 1, 0, 1] },
    };
  const paintResult = applyFieldEdits(initial, [paintPatch]);
  expect(gesture.accept(initial, paintResult.document, [paintPatch], paintResult.inverse)).toBe(false);
  const replaced = applyFieldEdits(initial, [paintedReplacement]);
  expect(gesture.accept(initial, replaced.document, [paintedReplacement], replaced.inverse)).toBe(false);
  const replacePainted: FieldEditOperation = {
      kind: 'replace-scalar-producer',
      target: 'paint',
      producer: { kind: 'influence', formula: 'blob', softness: 0.2 },
    },
    replacingPainted = applyFieldEdits(initial, [replacePainted]);
  expect(gesture.accept(initial, replacingPainted.document, [replacePainted], replacingPainted.inverse)).toBe(
    false,
  );
  expect(gesture.finish()).toBeUndefined();

  const bend = (value: number): FieldEditOperation => ({
    kind: 'replace-scalar-producer',
    target: 'paint',
    producer: { kind: 'painted', samples: 2, values: [0, value, 0, value] },
  });
  let current = initial;
  for (const operation of [bend(1), bend(2)]) {
    const next = applyFieldEdits(current, [operation]);
    expect(gesture.accept(current, next.document, [operation], next.inverse)).toBe(true);
    current = next.document;
  }
  const entry = gesture.finish()!;
  expect(entry.forward).toEqual([bend(2)]);
  expect(applyFieldEdits(current, entry.inverse).document).toStrictEqual(initial);
});

test('invalid accepted candidates are rejected by the model before the collector records them', () => {
  const initial = document(),
    gesture = new FieldEditGesture('Gain'),
    invalid: FieldEditOperation[] = [
      { kind: 'patch-scalar-values', targets: ['a'], patch: { gain: Number.NaN } },
    ];
  expect(() => applyFieldEdits(initial, invalid)).toThrow(/finite/);
  expect(gesture.finish()).toBeUndefined();
});
