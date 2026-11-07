import { expect, test } from 'vite-plus/test';

import type { PendingEdit, PropertyGesture } from '../app/field-command-queue';
import { FieldHistory } from '../app/field-history';
import { initialMainRecipe } from '../app/main-controller';
import { PropertyGestureRecorder } from '../app/property-gesture-recorder';
import type { FieldDocument, FieldGroupDefinition, FieldObjectDefinition } from '../model/field-document';
import { applyFieldEdits, type FieldEditOperation } from '../model/field-edits';

const frame = { x: 0.5, y: 0.5, size: 1, rotation: 0 } as const;
const base = (id: string) => ({
  id,
  name: id,
  enabled: true,
  frame,
  initialVelocity: { x: 0, y: 0 },
  motion: { mode: 'still' } as const,
});
const code = '(x,y)=>x+y';
const workspace = initialMainRecipe().workspace;
const source = (id: string): FieldObjectDefinition => ({
  ...base(id),
  kind: 'field',
  gain: 1,
  offset: 0,
  producer: { kind: 'influence', formula: 'custom', code, softness: 0.2 },
});
const initial: FieldDocument = {
  format: 'field-explorer',
  version: 2,
  root: {
    ...base('root'),
    kind: 'group',
    aggregate: null,
    memberMotion: { mode: 'still' },
    children: [
      {
        ...base('paint'),
        kind: 'field',
        gain: 1,
        offset: 0,
        producer: { kind: 'painted', samples: 2, values: [0, 0, 0, 0] },
      },
      {
        ...base('living'),
        kind: 'group',
        aggregate: null,
        memberMotion: { mode: 'still' },
        children: [source('a')],
      },
    ],
  } satisfies FieldGroupDefinition,
};

function setup(permissions: ReadonlyMap<string, string> = new Map()) {
  const history = new FieldHistory();
  let recorded = 0,
    finished = 0;
  const recorder = new PropertyGestureRecorder({
    history,
    permissions: () => permissions,
    recorded: () => recorded++,
    finished: () => finished++,
  });
  let document = initial;
  const gain = (value: number, gesture?: PropertyGesture) => {
    const operations: FieldEditOperation[] = [
        { kind: 'patch-scalar-values', targets: ['a'], patch: { gain: value } },
      ],
      result = applyFieldEdits(document, operations),
      edit: PendingEdit = {
        kind: 'edit',
        operations,
        activate: false,
        scope: 'living',
        history: 'record',
        ...(gesture ? { gesture } : {}),
        workspace,
        revision: 0,
        waiters: [],
      };
    recorder.record(edit, document, result.document, result.inverse, permissions);
    document = result.document;
  };
  return { history, recorder, gain, recorded: () => recorded, finished: () => finished };
}

test('accepted edits of one gesture record a single history entry when it finishes', () => {
  const { history, recorder, gain, recorded } = setup();
  const gesture: PropertyGesture = { key: 'gain', label: 'Gain', scope: 'living' };
  gain(2, gesture);
  gain(3, gesture);
  expect(recorder.acceptedGesture).toBe(gesture);
  expect(history.peekUndo('living')).toBeUndefined();
  recorder.finish();
  expect(recorder.acceptedGesture).toBeUndefined();
  expect(recorded()).toBe(1);
  const entry = history.peekUndo('living')!.entry;
  expect(entry).toMatchObject({ label: 'Gain', scope: 'living' });
  expect(entry.forward).toEqual([{ kind: 'patch-scalar-values', targets: ['a'], patch: { gain: 3 } }]);
});

test('a gesture is finished only when it closes, so Auto re-fits to the field once and never mid-drag', () => {
  const { recorder, gain, finished } = setup();
  const gesture: PropertyGesture = { key: 'gain', label: 'Gain', scope: 'living' };
  gain(2, gesture);
  gain(3, gesture);
  expect(finished()).toBe(0);
  recorder.finish();
  expect(finished()).toBe(1);
  recorder.finish();
  expect(finished()).toBe(1);
  gain(4);
  expect(finished()).toBe(2);
});

test('an edit outside a gesture records immediately as Edit source', () => {
  const { history, recorder, gain, recorded } = setup();
  gain(2);
  expect(recorder.acceptedGesture).toBeUndefined();
  expect(recorded()).toBe(1);
  expect(history.peekUndo('living')!.entry.label).toBe('Edit source');
});

test('a different gesture closes the previous one into its own entry', () => {
  const { history, recorder, gain, recorded } = setup();
  gain(2, { key: 'first', label: 'First', scope: 'living' });
  gain(3, { key: 'second', label: 'Second', scope: 'living' });
  expect(recorded()).toBe(1);
  expect(history.peekUndo('living')!.entry.label).toBe('First');
  recorder.finish();
  expect(history.peekUndo('living')!.entry.label).toBe('Second');
});

test('code grants carry only targeted custom code that the permissions still match', () => {
  const { recorder } = setup();
  const operations: FieldEditOperation[] = [
    { kind: 'patch-scalar-values', targets: ['a'], patch: { gain: 2 } },
  ];
  expect(recorder.codeGrants(operations, initial, new Map())).toEqual([]);
  expect(recorder.codeGrants(operations, initial, new Map([['a', 'other']]))).toEqual([]);
  expect(recorder.codeGrants(operations, initial, new Map([['a', code]]))).toEqual([]);
  const custom: FieldEditOperation[] = [
    { kind: 'patch-scalar-influence', targets: ['a'], patch: { customCode: code } },
  ];
  expect(recorder.codeGrants(custom, initial, new Map([['a', code]]))).toEqual([{ id: 'a', code }]);
  expect(recorder.codeGrants(custom, initial, new Map([['a', 'other']]))).toEqual([]);
});
