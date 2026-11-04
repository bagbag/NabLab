import { expect, test } from 'vite-plus/test';

import { sourceColorHex } from '../colors';
import type { FieldGroupDefinition, FieldObjectDefinition } from '../model/field-document';
import { remapFieldRef, remapFieldSubtree, allocateFieldIds } from '../model/field-ids';
import type { FieldRef } from '../model/field-output';
import type { SpatialObjectBase } from '../model/spatial-document';

const frame = { x: 0.25, y: 0.75, size: 0.4, rotation: 0.125 } as const;
const base = (id: string, name = id): SpatialObjectBase => ({
  id,
  name,
  enabled: true,
  frame,
  initialVelocity: { x: 0.125, y: -0.25 },
  motion: { mode: 'drift' },
});

function subtree(): FieldGroupDefinition {
  const painted: FieldObjectDefinition = {
    ...base('painted'),
    kind: 'field',
    gain: 0.12345678901234566,
    offset: -0.23456789012345677,
    producer: { kind: 'painted', samples: 2, values: [0, 0.1, 0.2, 0.3] },
  };
  const explicit: FieldObjectDefinition = {
    ...base('explicit'),
    motionKey: 'stable-motion',
    kind: 'field',
    color: '#Aa22Cc',
    gain: 1,
    offset: 0,
    producer: { kind: 'influence', formula: 'custom', code: '() => 0.75', softness: 0.125 },
  };
  return {
    ...base('root'),
    kind: 'group',
    children: [painted, explicit],
    memberMotion: { mode: 'inherit' },
    aggregate: {
      kind: 'scalar',
      method: 'sum',
      units: 'dimensionless',
      gain: 1,
      offset: 0,
      childOutputs: {
        painted: { kind: 'scalar', output: 'value' },
        explicit: { kind: 'scalar', output: 'value' },
      },
    },
  };
}

test('allocates deterministic suffixes around reserved, incoming and duplicate ids', () => {
  const allocated = allocateFieldIds(
    ['paint', 'paint', 'paint~import-1', 'paint~import-2', 'living', 'living~import-1', 'stable'],
    new Set(['paint', 'paint~import-1', 'living']),
  );
  expect([...allocated]).toEqual([
    ['paint', 'paint~import-3'],
    ['paint~import-1', 'paint~import-1~import-1'],
    ['paint~import-2', 'paint~import-2'],
    ['living', 'living~import-2'],
    ['living~import-1', 'living~import-1'],
    ['stable', 'stable'],
  ]);
  expect(allocateFieldIds(['paint', 'paint~import-1'], new Set(['paint']))).toEqual(
    allocateFieldIds(['paint', 'paint~import-1'], new Set(['paint'])),
  );
});

test('keeps generated IDs within the model limit when truncating a colliding ID', () => {
  const id = 'x'.repeat(128),
    remapped = allocateFieldIds([id], new Set([id])).get(id)!;
  expect(remapped).toBe(`${'x'.repeat(119)}~import-1`);
  expect(remapped.length).toBe(128);
});

test('remaps subtree IDs, child-output keys, references, fallback color and implicit motion identity immutably', () => {
  const root = subtree(),
    before = structuredClone(root),
    ids = new Map([
      ['root', 'root~import-1'],
      ['painted', 'painted~import-1'],
      ['explicit', 'explicit~import-1'],
    ]),
    remapped = remapFieldSubtree(root, ids);
  expect(remapped.id).toBe('root~import-1');
  expect(remapped.frame).toBe(root.frame);
  expect(remapped.children.map((child) => child.id)).toEqual(['painted~import-1', 'explicit~import-1']);
  expect(remapped.aggregate?.childOutputs).toEqual({
    'painted~import-1': { kind: 'scalar', output: 'value' },
    'explicit~import-1': { kind: 'scalar', output: 'value' },
  });
  const [painted, explicit] = remapped.children;
  expect(painted.kind).toBe('field');
  if (painted.kind !== 'field' || explicit.kind !== 'field') {
    throw Error('Expected scalar fields');
  }
  expect(painted.color).toBe(sourceColorHex({ id: 'painted' }));
  expect(painted.motionKey).toBe('painted');
  expect(painted.frame).toBe(root.children[0].frame);
  expect(painted.producer).toBe(root.children[0].kind === 'field' ? root.children[0].producer : null);
  expect(explicit.color).toBe('#Aa22Cc');
  expect(explicit.motionKey).toBe('stable-motion');
  expect(explicit.producer).toBe(root.children[1].kind === 'field' ? root.children[1].producer : null);
  expect(root).toStrictEqual(before);

  const ref: FieldRef = {
      object: 'painted',
      kind: 'scalar',
      output: 'amplitude',
      projection: { kind: 'phase' },
    },
    remappedRef = remapFieldRef(ref, ids);
  expect(remappedRef).toEqual({ ...ref, object: 'painted~import-1' });
  expect(remappedRef.projection).toBe(ref.projection);
  expect(ref.object).toBe('painted');
});

test('identity mappings preserve subtree and reference objects', () => {
  const root = subtree(),
    ref: FieldRef = { object: 'painted', kind: 'scalar', output: 'value' };
  expect(
    remapFieldSubtree(
      root,
      new Map([
        ['root', 'root'],
        ['painted', 'painted'],
      ]),
    ),
  ).toBe(root);
  expect(remapFieldSubtree(root, new Map())).toBe(root);
  expect(remapFieldRef(ref, new Map([['painted', 'painted']]))).toBe(ref);
  expect(remapFieldRef(ref, new Map())).toBe(ref);
});

test('remaps only child-output keys whose IDs are mapped', () => {
  const root = subtree(),
    remapped = remapFieldSubtree(root, new Map([['painted', 'new-painted']]));
  expect(remapped.id).toBe(root.id);
  expect(remapped.aggregate?.childOutputs).toEqual({
    'new-painted': { kind: 'scalar', output: 'value' },
    explicit: { kind: 'scalar', output: 'value' },
  });
  expect(remapped.aggregate?.childOutputs).not.toBe(root.aggregate?.childOutputs);
});
