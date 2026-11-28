import { describe, expect, test, vi } from 'vite-plus/test';

import { FieldCommandQueue, type PendingEdit } from '../app/field-command-queue';
import { FieldHistory } from '../app/field-history';
import { initialMainRecipe } from '../app/main-controller';
import type { FieldEditOperation } from '../model/field-edits';

const { workspace } = initialMainRecipe();
const patch = (target: string): FieldEditOperation => ({
  kind: 'patch-scalar-values',
  targets: [target],
  patch: { gain: 1 },
});
function edit(overrides: Partial<PendingEdit> = {}): PendingEdit {
  return {
    kind: 'edit',
    operations: [patch('a')],
    activate: false,
    scope: 'living',
    history: 'preserve',
    workspace,
    revision: 0,
    waiters: [{ resolve: vi.fn(), reject: vi.fn() }],
    ...overrides,
  };
}
const object = (id: string) => ({ ...initialMainRecipe().document.root, id, children: [] });
const edits = (queue: FieldCommandQueue) => {
  const taken: PendingEdit[][] = [];
  while (queue.head?.kind === 'edit') {
    taken.push(queue.takeEditBatch());
  }
  return taken;
};

describe('edit coalescing', () => {
  test('a same-key edit replaces its pending entry in place and inherits its waiters', () => {
    const queue = new FieldCommandQueue(),
      first = edit({ key: 'k', operations: [patch('first')] }),
      other = edit({ key: 'other' }),
      second = edit({ key: 'k', operations: [patch('second')] });
    queue.enqueueEdit(first);
    queue.enqueueEdit(other);
    queue.enqueueEdit(second);
    expect(queue.length).toBe(2);
    expect(second.waiters).toEqual([...first.waiters, ...second.waiters.slice(1)]);
    expect(queue.takeEditBatch()).toEqual([second, other]);
  });
  test('coalescing preserves every initiating control for a later refusal ring', () => {
    const queue = new FieldCommandQueue();
    queue.enqueueEdit(edit({ key: 'size', originControlIds: ['size-a'] }));
    queue.enqueueEdit(edit({ key: 'size', originControlIds: ['size-b'] }));
    queue.enqueueEdit(edit({ originControlIds: ['edges'] }));
    expect(queue.takeEditBatch().flatMap(({ originControlIds }) => originControlIds ?? [])).toEqual([
      'size-a',
      'size-b',
      'edges',
    ]);
  });
  test('coalescing never reaches across a command of another kind', () => {
    const queue = new FieldCommandQueue();
    queue.enqueueEdit(edit({ key: 'k' }));
    queue.push({ kind: 'recording-reset' });
    queue.enqueueEdit(edit({ key: 'k' }));
    expect(queue.length).toBe(3);
  });
  test('coalescing never reaches across an incompatible edit', () => {
    const queue = new FieldCommandQueue();
    queue.enqueueEdit(edit({ key: 'k' }));
    queue.enqueueEdit(edit({ key: 'x', activate: true }));
    queue.enqueueEdit(edit({ key: 'k' }));
    expect(queue.length).toBe(3);
  });
  test('a recorded edit coalesces only inside a gesture', () => {
    const queue = new FieldCommandQueue(),
      gesture = { key: 'drag', label: 'Drag', scope: 'living' as const };
    queue.enqueueEdit(edit({ key: 'k', history: 'record' }));
    queue.enqueueEdit(edit({ key: 'k', history: 'record' }));
    expect(queue.length).toBe(2);
    queue.takeEditBatch();
    queue.takeEditBatch();
    queue.enqueueEdit(edit({ key: 'k', history: 'record', gesture }));
    queue.enqueueEdit(edit({ key: 'k', history: 'record', gesture }));
    expect(queue.length).toBe(1);
  });
  test('edits of different gestures neither coalesce nor batch together', () => {
    const queue = new FieldCommandQueue(),
      a = edit({ key: 'k', gesture: { key: 'a', label: 'A', scope: 'living' } }),
      b = edit({ key: 'k', gesture: { key: 'b', label: 'B', scope: 'living' } });
    queue.enqueueEdit(a);
    queue.enqueueEdit(b);
    expect(edits(queue)).toEqual([[a], [b]]);
  });
  test('the bound refuses an append but still admits a coalesce', () => {
    const queue = new FieldCommandQueue();
    queue.enqueueEdit(edit({ key: 'k' }));
    for (let index = 1; index < 128; index++) {
      expect(queue.enqueueEdit(edit())).toBe(true);
    }
    expect(queue.full).toBe(true);
    expect(queue.enqueueEdit(edit())).toBe(false);
    expect(queue.enqueueEdit(edit({ key: 'k' }))).toBe(true);
    expect(queue.length).toBe(128);
  });
});

describe('edit batches', () => {
  test('compatible unrecorded edits share one batch and stop at the first boundary', () => {
    const queue = new FieldCommandQueue(),
      a = edit(),
      b = edit(),
      activated = edit({ activate: true });
    [a, b, activated].forEach((entry) => queue.enqueueEdit(entry));
    expect(edits(queue)).toEqual([[a, b], [activated]]);
  });
  test('recorded and structural edits each run alone', () => {
    for (const history of ['record', 'structural'] as const) {
      const queue = new FieldCommandQueue(),
        a = edit({ history }),
        b = edit({ history });
      [a, b].forEach((entry) => queue.enqueueEdit(entry));
      expect(edits(queue)).toEqual([[a], [b]]);
    }
  });
  test('a history request ends the batch ahead of it', () => {
    const queue = new FieldCommandQueue(),
      a = edit();
    queue.enqueueEdit(a);
    queue.enqueueHistory({ scope: 'living', direction: 'undo', workspace, revision: 0 });
    queue.enqueueEdit(edit());
    expect(queue.takeEditBatch()).toEqual([a]);
    expect(queue.head?.kind).toBe('history');
  });
});

describe('settlement', () => {
  test('rejecting the queue fails edits, settles history and reports dropped resets', async () => {
    const queue = new FieldCommandQueue(),
      pending = edit(),
      dropped = vi.fn(),
      error = new Error('superseded');
    queue.enqueueEdit(pending);
    const history = queue.enqueueHistory({ scope: 'living', direction: 'redo', workspace, revision: 0 });
    queue.push({ kind: 'recording-reset' });
    queue.rejectAll(error, dropped);
    expect(queue.length).toBe(0);
    expect(pending.waiters[0].reject).toHaveBeenCalledWith(error);
    expect(dropped).toHaveBeenCalledOnce();
    await expect(history.settled).resolves.toBeUndefined();
  });
  test('a stroke waits on the running and the queued replays of its own scope only', async () => {
    const queue = new FieldCommandQueue();
    const running = queue.enqueueHistory({ scope: 'painted', direction: 'undo', workspace, revision: 0 });
    queue.shift();
    queue.startHistory(running);
    const queued = queue.enqueueHistory({ scope: 'painted', direction: 'redo', workspace, revision: 0 });
    queue.enqueueHistory({ scope: 'living', direction: 'undo', workspace, revision: 0 });
    const outstanding = queue.outstandingHistory('painted');
    expect(outstanding).toHaveLength(2);
    expect(outstanding[0]).toBe(running.settled);
    expect(outstanding[1]).toBe(queued.settled);
    queue.settleHistory(running);
    const remaining = queue.outstandingHistory('painted');
    expect(remaining).toHaveLength(1);
    expect(remaining[0]).toBe(queued.settled);
  });
});

test('allocation avoids ids that queued inserts and queued history replays will create', () => {
  const queue = new FieldCommandQueue(),
    history = new FieldHistory();
  history.record({
    label: 'Remove',
    scope: 'living',
    forward: [{ kind: 'remove-object', target: 'undo' }],
    inverse: [{ kind: 'insert-object', parent: 'p', object: object('undo') }],
  });
  queue.enqueueEdit(edit({ operations: [{ kind: 'insert-object', parent: 'p', object: object('queued') }] }));
  queue.enqueueHistory({ scope: 'living', direction: 'undo', workspace, revision: 0 });
  expect(queue.queuedInsertions(history).map(({ id }) => id)).toEqual(['queued', 'undo']);
});
