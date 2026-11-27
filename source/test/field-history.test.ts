import { expect, test } from 'vite-plus/test';

import { FieldHistory, type FieldHistoryEntry } from '../app/field-history.ts';
import type { FieldObjectDefinition } from '../model/field-document.ts';
import type { FieldEditOperation, PaintValuePatch } from '../model/field-edits.ts';

function parameter(label: string, before = 1, after = 2): FieldHistoryEntry {
  return {
    label,
    scope: 'living',
    forward: [{ kind: 'patch-scalar-values', targets: ['field'], patch: { gain: after } }],
    inverse: [{ kind: 'patch-scalar-values', targets: ['field'], patch: { gain: before } }],
  };
}

function paint(label: string, before = 0, after = 1): FieldHistoryEntry {
  return {
    label,
    scope: 'painted',
    forward: [
      {
        kind: 'patch-painted-values',
        target: 'paint',
        patches: [{ address: { row: 0, column: 0 }, before, after }],
      },
    ],
    inverse: [
      {
        kind: 'patch-painted-values',
        target: 'paint',
        patches: [{ address: { row: 0, column: 0 }, before: after, after: before }],
      },
    ],
  };
}

function paintedField(id: string, samples: number): FieldObjectDefinition {
  return {
    id,
    name: id,
    enabled: true,
    frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
    initialVelocity: { x: 0, y: 0 },
    motion: { mode: 'still' },
    kind: 'field',
    gain: 1,
    offset: 0,
    producer: { kind: 'painted', samples, values: Array<number>(samples ** 2).fill(0) },
  };
}

function customField(id: string, code: string): FieldObjectDefinition {
  return {
    id,
    name: id,
    enabled: true,
    frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
    initialVelocity: { x: 0, y: 0 },
    motion: { mode: 'still' },
    kind: 'field',
    gain: 1,
    offset: 0,
    producer: { kind: 'influence', formula: 'custom', code, softness: 0.12 },
  };
}

function removeSubtree(
  label: string,
  object: FieldObjectDefinition,
  codeGrants?: FieldHistoryEntry['codeGrants'],
): FieldHistoryEntry {
  return {
    label,
    scope: 'living',
    forward: [{ kind: 'remove-object', target: object.id }],
    inverse: [{ kind: 'insert-object', parent: 'aggregate', object }],
    ...(codeGrants ? { codeGrants } : {}),
  };
}

test('one journal selects each scope independently and preserves dormant Painted entries across Living resets', () => {
  const history = new FieldHistory();
  history.record(paint('Stroke'));
  const painted = history.peekUndo('painted')!;
  history.record(parameter('Gain'));
  history.record(parameter('Gain again', 2, 3));
  const living = history.peekUndo('living')!;
  expect(living.entry.label).toBe('Gain again');
  expect(history.peekUndo('painted')).toBe(painted);
  expect(history.acceptUndo('living', living)).toBe(true);
  expect(history.peekUndo('living')?.entry.label).toBe('Gain');
  expect(history.peekRedo('living')?.entry).toBe(living.entry);
  history.clear('living');
  expect(history.peekUndo('living')).toBeUndefined();
  expect(history.peekRedo('living')).toBeUndefined();
  expect(history.peekUndo('painted')).toBe(painted);
  expect(history.acceptUndo('painted', painted)).toBe(true);
});

test('new records discard only that scope redo, and clear Painted preserves Living redo', () => {
  const history = new FieldHistory();
  history.record(paint('Stroke'));
  history.record(parameter('Gain'));
  history.acceptUndo('painted', history.peekUndo('painted')!);
  history.acceptUndo('living', history.peekUndo('living')!);
  const paintedRedo = history.peekRedo('painted')!;
  history.record(parameter('New gain', 1, 4));
  expect(history.peekRedo('living')).toBeUndefined();
  expect(history.peekRedo('painted')).toBe(paintedRedo);
  expect(history.acceptRedo('painted', paintedRedo)).toBe(true);
  history.acceptUndo('living', history.peekUndo('living')!);
  const livingRedo = history.peekRedo('living')!;
  history.clear('painted');
  expect(history.peekRedo('living')).toBe(livingRedo);
  expect(history.acceptRedo('living', livingRedo)).toBe(true);
});

test('a copied journal preserves both scopes and issues its own replay tokens', () => {
  const history = new FieldHistory();
  history.record(paint('Stroke'));
  history.record(parameter('Gain'));
  expect(history.acceptUndo('living', history.peekUndo('living')!)).toBe(true);
  const oldUndo = history.peekUndo('painted')!;
  const oldRedo = history.peekRedo('living')!;

  const restored = history.copy();
  expect(restored.acceptUndo('painted', oldUndo)).toBe(false);
  expect(restored.acceptRedo('living', oldRedo)).toBe(false);
  const undo = restored.peekUndo('painted')!;
  const redo = restored.peekRedo('living')!;
  expect(undo.entry).toBe(oldUndo.entry);
  expect(redo.entry).toBe(oldRedo.entry);
  expect(restored.acceptUndo('painted', undo)).toBe(true);
  expect(restored.acceptRedo('living', redo)).toBe(true);
  expect(history.peekUndo('painted')).toBe(oldUndo);
  expect(history.peekRedo('living')).toBe(oldRedo);
});

test('peek tokens are stable and changing the active scope cannot acknowledge the wrong action', () => {
  const history = new FieldHistory();
  history.record(paint('Stroke'));
  const token = history.peekUndo('painted')!;
  expect(history.peekUndo('painted')).toBe(token);
  expect(history.peekUndo('living')).toBeUndefined();
  expect(history.acceptUndo('living', token)).toBe(false);
  expect(history.peekUndo('painted')).toBe(token);
  expect(history.acceptUndo('painted', token)).toBe(true);
  const redo = history.peekRedo('painted')!;
  expect(history.acceptRedo('living', redo)).toBe(false);
  expect(history.peekRedo('painted')).toBe(redo);
});

test('a scope barrier rejects an in-flight token even after the same transaction is recorded again', () => {
  const history = new FieldHistory(),
    entry = paint('Stroke');
  history.record(entry);
  const old = history.peekUndo('painted')!;
  history.clear('painted');
  history.record(entry);
  const current = history.peekUndo('painted')!;
  expect(current.epoch).toBeGreaterThan(old.epoch);
  expect(current.entry).not.toBe(old.entry);
  expect(history.acceptUndo('painted', old)).toBe(false);
  history.acceptUndo('painted', current);
  const redo = history.peekRedo('painted')!;
  history.clear('painted');
  expect(history.acceptRedo('painted', redo)).toBe(false);
});

test('clearAll replaces both epochs and invalidates pending Undo and Redo tokens', () => {
  const history = new FieldHistory();
  history.record(paint('Stroke'));
  history.record(parameter('Gain'));
  history.acceptUndo('living', history.peekUndo('living')!);
  const undo = history.peekUndo('painted')!,
    redo = history.peekRedo('living')!;
  history.clearAll();
  expect(history.acceptUndo('painted', undo)).toBe(false);
  expect(history.acceptRedo('living', redo)).toBe(false);
  for (const scope of ['painted', 'living'] as const) {
    expect(history.peekUndo(scope)).toBeUndefined();
    expect(history.peekRedo(scope)).toBeUndefined();
  }
});

test('accepted moves and new same-scope records invalidate older tokens, including an Undo/Redo cycle', () => {
  const history = new FieldHistory();
  history.record(parameter('First'));
  const old = history.peekUndo('living')!;
  history.acceptUndo('living', old);
  expect(history.acceptUndo('living', old)).toBe(false);
  const redo = history.peekRedo('living')!;
  expect(history.acceptUndo('living', redo)).toBe(false);
  expect(history.acceptRedo('living', redo)).toBe(true);
  const fresh = history.peekUndo('living')!;
  expect(fresh.entry).toBe(old.entry);
  expect(fresh.epoch).toBeGreaterThan(old.epoch);
  expect(history.acceptUndo('living', old)).toBe(false);
  history.record(parameter('Second', 2, 3));
  expect(history.acceptUndo('living', fresh)).toBe(false);
  expect(history.peekUndo('living')?.entry.label).toBe('Second');
});

test('tokens from another journal or reconstructed from public fields cannot move history', () => {
  const history = new FieldHistory(),
    other = new FieldHistory(),
    entry = paint('Stroke');
  history.record(entry);
  other.record(entry);
  const token = history.peekUndo('painted')!;
  expect(other.acceptUndo('painted', token)).toBe(false);
  expect(history.acceptUndo('painted', { ...token })).toBe(false);
  expect(history.peekUndo('painted')).toBe(token);
});

test('caller publishes only after acceptance; rejected edits and failed Undo leave entries and redo intact', async () => {
  const history = new FieldHistory();
  history.record(parameter('Accepted'));
  history.acceptUndo('living', history.peekUndo('living')!);
  const redo = history.peekRedo('living')!;
  let accept!: () => void;
  const worker = new Promise<void>((resolve) => {
    accept = resolve;
  });
  const pending = worker.then(() => history.record(parameter('Next accepted')));
  expect(history.peekRedo('living')).toBe(redo);
  const rejected = Promise.reject(Error('Candidate rejected'));
  await expect(rejected.then(() => history.record(parameter('Rejected')))).rejects.toThrow(
    'Candidate rejected',
  );
  expect(history.peekRedo('living')).toBe(redo);
  accept();
  await expect(pending).resolves.toBe(true);
  expect(history.peekRedo('living')).toBeUndefined();
  const undo = history.peekUndo('living')!;
  await expect(
    Promise.reject(Error('Undo rejected')).then(() => history.acceptUndo('living', undo)),
  ).rejects.toThrow('Undo rejected');
  expect(history.peekUndo('living')).toBe(undo);
  expect(history.peekRedo('living')).toBeUndefined();
});

test('entries detach caller payloads and freeze nested operations and tokens', () => {
  const history = new FieldHistory(),
    targets = ['field'],
    patch = { gain: 0.12345678901234566 };
  history.record({
    label: 'Precise gain',
    scope: 'living',
    forward: [{ kind: 'patch-scalar-values', targets, patch }],
    inverse: parameter('Before').inverse,
  });
  const token = history.peekUndo('living')!;
  targets.push('unrelated');
  patch.gain = 7;
  const operation = token.entry.forward[0];
  expect(operation).toEqual({
    kind: 'patch-scalar-values',
    targets: ['field'],
    patch: { gain: 0.12345678901234566 },
  });
  expect(Object.isFrozen(token)).toBe(true);
  expect(Object.isFrozen(token.entry)).toBe(true);
  expect(Object.isFrozen(token.entry.forward)).toBe(true);
  expect(Object.isFrozen(operation)).toBe(true);
  if (operation.kind !== 'patch-scalar-values') {
    throw Error('Expected scalar patch');
  }
  expect(Object.isFrozen(operation.targets)).toBe(true);
  expect(Object.isFrozen(operation.patch)).toBe(true);
  expect(() => {
    (operation.patch as { gain: number }).gain = 5;
  }).toThrow(TypeError);
});

test('empty and unchanged transactions do not discard redo or invalidate a token', () => {
  const history = new FieldHistory();
  history.record(paint('Stroke'));
  history.acceptUndo('painted', history.peekUndo('painted')!);
  const token = history.peekRedo('painted')!;
  expect(history.record({ label: 'Empty', scope: 'painted', forward: [], inverse: [] })).toBe(false);
  expect(history.record(paint('Unchanged paint', 2, 2))).toBe(false);
  expect(history.record({ ...parameter('Unchanged gain', 2, 2), scope: 'painted' })).toBe(false);
  expect(history.peekRedo('painted')).toBe(token);
  expect(history.record(paint('Signed zero', 0, -0))).toBe(true);
  const operation = history.peekUndo('painted')!.entry.forward[0];
  if (operation.kind !== 'patch-painted-values') {
    throw Error('Expected paint patch');
  }
  expect(Object.is(operation.patches[0].after, -0)).toBe(true);
});

test('one-sided history input fails without changing the accepted journal', () => {
  const history = new FieldHistory();
  history.record(parameter('Gain'));
  const token = history.peekUndo('living')!;
  expect(() => history.record({ ...parameter('Missing inverse'), inverse: [] })).toThrow(
    'both forward and inverse',
  );
  expect(() => history.record({ ...parameter('Missing forward'), forward: [] })).toThrow(
    'both forward and inverse',
  );
  expect(history.peekUndo('living')).toBe(token);
});

test('entry retention is bounded to 100 per scope, including redo, without evicting dormant Painted history', () => {
  const history = new FieldHistory();
  history.record(paint('Dormant stroke'));
  const painted = history.peekUndo('painted')!;
  for (let i = 0; i <= 100; i++) {
    history.record(parameter(`Gain ${i}`, i, i + 1));
  }
  expect(history.peekUndo('painted')).toBe(painted);
  for (let i = 100; i >= 1; i--) {
    const token = history.peekUndo('living')!;
    expect(token.entry.label).toBe(`Gain ${i}`);
    expect(history.acceptUndo('living', token)).toBe(true);
  }
  expect(history.peekUndo('living')).toBeUndefined();
  for (let i = 1; i <= 100; i++) {
    const token = history.peekRedo('living')!;
    expect(token.entry.label).toBe(`Gain ${i}`);
    expect(history.acceptRedo('living', token)).toBe(true);
  }
  expect(history.peekRedo('living')).toBeUndefined();
  expect(history.peekUndo('painted')).toBe(painted);
});

test('code grants are copied, frozen, and pruned with their history entry', () => {
  const history = new FieldHistory(),
    grant = { id: 'field', code: '() => .25' },
    entry = {
      ...parameter('Approved custom edit'),
      codeGrants: { forward: [grant], inverse: [{ id: 'field', code: '() => .5' }] },
    };
  history.record(entry);
  grant.code = '() => .9';
  entry.codeGrants.inverse[0].code = '() => .8';
  const retained = history.peekUndo('living')!.entry;
  expect(retained.codeGrants).toEqual({
    forward: [{ id: 'field', code: '() => .25' }],
    inverse: [{ id: 'field', code: '() => .5' }],
  });
  expect(Object.isFrozen(retained.codeGrants)).toBe(true);
  expect(Object.isFrozen(retained.codeGrants!.forward)).toBe(true);
  expect(Object.isFrozen(retained.codeGrants!.forward[0])).toBe(true);

  for (let index = 0; index < 100; index++) {
    history.record({
      ...parameter(`Later ${index}`),
      codeGrants: { forward: [{ id: 'field', code: `() => ${index}` }], inverse: [] },
    });
  }
  expect(history.peekUndo('living')?.entry.label).toBe('Later 99');
  const retainedLabels = [];
  while (history.peekUndo('living')) {
    const token = history.peekUndo('living')!;
    retainedLabels.push(token.entry.label);
    history.acceptUndo('living', token);
  }
  expect(retainedLabels).toHaveLength(100);
  expect(retainedLabels).not.toContain('Approved custom edit');
  expect(history.peekRedo('living')?.entry.codeGrants?.forward[0].code).toBe('() => 0');
});

test('one oversized grant clears the scope instead of leaving history across an unretained edit', () => {
  const history = new FieldHistory();
  history.record(parameter('Earlier approved edit'));
  expect(
    history.record({
      ...parameter('Oversized approved edit'),
      codeGrants: { forward: [{ id: 'field', code: 'x'.repeat(1024 * 1024 + 1) }], inverse: [] },
    }),
  ).toBe(false);
  expect(history.peekUndo('living')).toBeUndefined();
  expect(history.peekRedo('living')).toBeUndefined();
});

test('the paint budget counts before/after pairs once and evicts only the oldest entries in that scope', () => {
  const history = new FieldHistory();
  history.record(parameter('Dormant Living'));
  const living = history.peekUndo('living')!;
  // Shared payloads keep this metadata-boundary test small; session edit admission is separate.
  const forward: PaintValuePatch = { address: { row: 0, column: 0 }, before: 0, after: 1 };
  const inverse: PaintValuePatch = { address: forward.address, before: 1, after: 0 };
  const batch = (patch: PaintValuePatch): FieldEditOperation[] => [
    {
      kind: 'patch-painted-values',
      target: 'paint',
      patches: Array<PaintValuePatch>(1024 * 1024).fill(patch),
    },
  ];
  expect(
    history.record({
      label: 'Full budget',
      scope: 'painted',
      forward: batch(forward),
      inverse: batch(inverse),
    }),
  ).toBe(true);
  const big = history.peekUndo('painted')!;
  expect(history.acceptUndo('painted', big)).toBe(true);
  expect(history.acceptRedo('painted', history.peekRedo('painted')!)).toBe(true);
  history.record(paint('One more address', 1, 2));
  expect(history.acceptUndo('painted', history.peekUndo('painted')!)).toBe(true);
  expect(history.peekUndo('painted')).toBeUndefined();
  expect(history.peekRedo('painted')?.entry.label).toBe('One more address');
  expect(history.peekUndo('living')).toBe(living);
}, 15000);

test('an accepted transaction larger than the budget is a scope-only barrier, not an unsafe gap in Undo', () => {
  const history = new FieldHistory();
  history.record(paint('Old stroke'));
  history.record(parameter('Living'));
  const old = history.peekUndo('painted')!,
    living = history.peekUndo('living')!;
  const patches = Array<PaintValuePatch>(1024 * 1024 + 1).fill({
    address: { row: 0, column: 0 },
    before: 0,
    after: 1,
  });
  const oversized = paint('Oversized');
  expect(
    history.record({ ...oversized, forward: [{ kind: 'patch-painted-values', target: 'paint', patches }] }),
  ).toBe(false);
  expect(history.peekUndo('painted')).toBeUndefined();
  expect(history.peekRedo('painted')).toBeUndefined();
  expect(history.acceptUndo('painted', old)).toBe(false);
  expect(history.peekUndo('living')).toBe(living);
}, 15000);

test('structural Paint snapshots share the existing retained paint-value budget across Undo and Redo', () => {
  const history = new FieldHistory(),
    samples = 800;
  expect(history.record(removeSubtree('Remove first painted field', paintedField('paint-1', samples)))).toBe(
    true,
  );
  expect(history.record(removeSubtree('Remove second painted field', paintedField('paint-2', samples)))).toBe(
    true,
  );

  const newest = history.peekUndo('living')!;
  expect(newest.entry.label).toBe('Remove second painted field');
  expect(newest.entry.inverse[0]).toMatchObject({
    kind: 'insert-object',
    object: { id: 'paint-2', producer: { kind: 'painted', values: { length: samples ** 2 } } },
  });
  expect(history.acceptUndo('living', newest)).toBe(true);
  expect(history.peekUndo('living')).toBeUndefined();
  expect(history.peekRedo('living')?.entry).toBe(newest.entry);

  expect(history.record(parameter('Replace the structural redo'))).toBe(true);
  expect(history.record(removeSubtree('Remove third painted field', paintedField('paint-3', samples)))).toBe(
    true,
  );
  expect(history.acceptUndo('living', history.peekUndo('living')!)).toBe(true);
  expect(history.peekUndo('living')?.entry.label).toBe('Replace the structural redo');
});

test('structural history counts unapproved custom source bytes and keeps approved inverse grants exact', () => {
  const history = new FieldHistory(),
    prefix = '() => 0 /*',
    suffix = '*/',
    code = `${prefix}${'x'.repeat(256 * 1024 - prefix.length - suffix.length)}${suffix}`;
  expect(code.length).toBe(256 * 1024);
  const object: FieldObjectDefinition = {
    id: 'custom-bundle',
    name: 'Custom bundle',
    enabled: true,
    frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
    initialVelocity: { x: 0, y: 0 },
    motion: { mode: 'still' },
    kind: 'group',
    memberMotion: { mode: 'still' },
    aggregate: { kind: 'scalar', method: 'sum', units: 'dimensionless', gain: 1, offset: 0 },
    children: Array.from({ length: 5 }, (_, index) => customField(`custom-${index}`, code)),
  };
  history.record(parameter('Earlier entry'));
  expect(history.record(removeSubtree('Remove unapproved custom subtree', object))).toBe(false);
  expect(history.peekUndo('living')).toBeUndefined();
  expect(history.peekRedo('living')).toBeUndefined();

  const bounded = new FieldHistory(),
    codeBundle = (id: string): FieldObjectDefinition => ({
      ...object,
      id,
      children: Array.from({ length: 3 }, (_, index) => customField(`${id}-${index}`, code)),
    });
  expect(bounded.record(removeSubtree('Remove first custom bundle', codeBundle('bundle-1')))).toBe(true);
  expect(bounded.record(removeSubtree('Remove second custom bundle', codeBundle('bundle-2')))).toBe(true);
  const retained = bounded.peekUndo('living')!;
  expect(retained.entry.label).toBe('Remove second custom bundle');
  expect(bounded.acceptUndo('living', retained)).toBe(true);
  expect(bounded.peekUndo('living')).toBeUndefined();

  const approvedCode = '() => .25',
    approved = customField('approved', approvedCode),
    entry = removeSubtree('Remove approved source', approved, {
      forward: [],
      inverse: [{ id: 'approved', code: approvedCode }],
    });
  expect(history.record(entry)).toBe(true);
  const undo = history.peekUndo('living')!;
  expect(undo.entry.inverse[0]).toMatchObject({
    kind: 'insert-object',
    object: { id: 'approved', producer: { kind: 'influence', formula: 'custom', code: approvedCode } },
  });
  expect(undo.entry.codeGrants?.inverse).toEqual([{ id: 'approved', code: approvedCode }]);
  expect(history.acceptUndo('living', undo)).toBe(true);
  const redo = history.peekRedo('living')!;
  expect(redo.entry.codeGrants?.inverse).toEqual([{ id: 'approved', code: approvedCode }]);
  expect(history.acceptRedo('living', redo)).toBe(true);
});
