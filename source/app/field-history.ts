import { sameCompositionValue } from '../composition.ts';
import type { FieldObjectDefinition } from '../model/field-document.ts';
import type { FieldEditOperation } from '../model/field-edits.ts';
import type { FieldCustomCodeGrant } from '../runtime/field-session.ts';

export type FieldHistoryEntry = Readonly<{
  label: string;
  forward: readonly FieldEditOperation[];
  inverse: readonly FieldEditOperation[];
  codeGrants?: Readonly<{
    forward: readonly FieldCustomCodeGrant[];
    inverse: readonly FieldCustomCodeGrant[];
  }>;
}>;
export type FieldHistoryToken = Readonly<{ entry: FieldHistoryEntry; epoch: number }>;

const maxHistoryEntries = 100;
export const maxHistoryPaintValues = 1024 * 1024;
const maxHistoryCodeGrantBytes = 1024 * 1024;
type Direction = 'undo' | 'redo';
type RetainedEntry = Readonly<{
  entry: FieldHistoryEntry;
  paintPatches: number;
  structuralPaintValues: number;
  codeGrantBytes: number;
  structuralCustomCodeBytes: number;
}>;
type Journal = {
  epoch: number;
  undo: RetainedEntry[];
  redo: RetainedEntry[];
  paintPatches: number;
  structuralPaintValues: number;
  codeGrantBytes: number;
  structuralCustomCodeBytes: number;
  undoToken?: FieldHistoryToken;
  redoToken?: FieldHistoryToken;
};

function structuralPayload(
  operations: readonly FieldEditOperation[],
  encoder: TextEncoder,
): Readonly<{ paintValues: number; customCodeBytes: number }> {
  let paintValues = 0,
    customCodeBytes = 0;
  const visit = (node: FieldObjectDefinition): void => {
    if (node.kind === 'group') {
      node.children.forEach(visit);
    } else if (node.kind === 'field') {
      if (node.producer.kind === 'painted') {
        paintValues += node.producer.values.length;
      } else if (node.producer.kind === 'influence' && node.producer.formula === 'custom') {
        customCodeBytes += encoder.encode(node.producer.code).byteLength;
      }
    }
  };
  for (const operation of operations) {
    if (operation.kind === 'insert-object') {
      visit(operation.object);
    } else if (operation.kind === 'replace-scalar-producer' && operation.producer.kind === 'painted') {
      paintValues += operation.producer.values.length;
    }
  }
  return { paintValues, customCodeBytes };
}

/** One journal for accepted authored edits; callers own execution. */
export class FieldHistory {
  private state: Journal = {
    epoch: 0,
    undo: [],
    redo: [],
    paintPatches: 0,
    structuralPaintValues: 0,
    codeGrantBytes: 0,
    structuralCustomCodeBytes: 0,
  };

  /** Carry accepted entries to a fresh owner while invalidating tokens from the retired journal. */
  copy(): FieldHistory {
    const copy = new FieldHistory();
    copy.state = {
      ...this.state,
      epoch: 0,
      undo: [...this.state.undo],
      redo: [...this.state.redo],
      undoToken: undefined,
      redoToken: undefined,
    };
    return copy;
  }

  /** Call only after acceptance. False means no retained entry, not a rejected session edit. */
  record(entry: FieldHistoryEntry): boolean {
    const [forward, inverse] = [entry.forward, entry.inverse].map((operations) =>
      operations.flatMap((operation): FieldEditOperation[] => {
        if (operation.kind !== 'patch-painted-values') {
          return [operation];
        }
        const patches = operation.patches.filter((patch) => !Object.is(patch.before, patch.after));
        return patches.length ? [{ ...operation, patches }] : [];
      }),
    );
    if (!forward.length && !inverse.length) {
      return false;
    }
    if (!forward.length || !inverse.length) {
      throw Error('History requires both forward and inverse edits');
    }
    if (sameCompositionValue(forward, inverse)) {
      return false;
    }

    // Before/after address pairs count once, as in the original compact stroke history.
    const paintPatches = Math.max(
      ...[forward, inverse].map((operations) =>
        operations.reduce(
          (count, operation) =>
            count + (operation.kind === 'patch-painted-values' ? operation.patches.length : 0),
          0,
        ),
      ),
    );
    const encoder = new TextEncoder(),
      codeGrantBytes = [entry.codeGrants?.forward ?? [], entry.codeGrants?.inverse ?? []]
        .flat()
        .reduce(
          (bytes, grant) =>
            bytes + encoder.encode(grant.id).byteLength + encoder.encode(grant.code).byteLength,
          0,
        ),
      structural = [forward, inverse].map((operations) => structuralPayload(operations, encoder)),
      structuralPaintValues = structural.reduce((sum, payload) => sum + payload.paintValues, 0),
      structuralCustomCodeBytes = structural.reduce((sum, payload) => sum + payload.customCodeBytes, 0);
    if (
      paintPatches + structuralPaintValues > maxHistoryPaintValues ||
      codeGrantBytes + structuralCustomCodeBytes > maxHistoryCodeGrantBytes
    ) {
      // The document already changed: older Undo cannot cross an unretained transaction.
      this.clear();
      return false;
    }

    const snapshot: FieldHistoryEntry = structuredClone({
      label: entry.label,
      forward,
      inverse,
      ...(entry.codeGrants
        ? {
            codeGrants: {
              forward: entry.codeGrants.forward.map(({ id, code }) => ({ id, code })),
              inverse: entry.codeGrants.inverse.map(({ id, code }) => ({ id, code })),
            },
          }
        : {}),
    });
    const pending: object[] = [snapshot];
    while (pending.length) {
      const value = pending.pop()!;
      if (Object.isFrozen(value)) {
        continue;
      }
      Object.freeze(value);
      for (const child of Object.values(value) as unknown[]) {
        if (child !== null && typeof child === 'object') {
          pending.push(child);
        }
      }
    }

    const state = this.state;
    for (const removed of state.redo) {
      state.paintPatches -= removed.paintPatches;
      state.structuralPaintValues -= removed.structuralPaintValues;
      state.codeGrantBytes -= removed.codeGrantBytes;
      state.structuralCustomCodeBytes -= removed.structuralCustomCodeBytes;
    }
    state.redo = [];
    state.undo.push({
      entry: snapshot,
      paintPatches,
      structuralPaintValues,
      codeGrantBytes,
      structuralCustomCodeBytes,
    });
    state.paintPatches += paintPatches;
    state.structuralPaintValues += structuralPaintValues;
    state.codeGrantBytes += codeGrantBytes;
    state.structuralCustomCodeBytes += structuralCustomCodeBytes;
    while (
      state.undo.length > maxHistoryEntries ||
      state.paintPatches + state.structuralPaintValues > maxHistoryPaintValues ||
      state.codeGrantBytes + state.structuralCustomCodeBytes > maxHistoryCodeGrantBytes
    ) {
      const removed = state.undo.shift()!;
      state.paintPatches -= removed.paintPatches;
      state.structuralPaintValues -= removed.structuralPaintValues;
      state.codeGrantBytes -= removed.codeGrantBytes;
      state.structuralCustomCodeBytes -= removed.structuralCustomCodeBytes;
    }
    this.invalidate(state);
    return true;
  }

  clear(): void {
    const state = this.state;
    state.undo = [];
    state.redo = [];
    state.paintPatches = 0;
    state.structuralPaintValues = 0;
    state.codeGrantBytes = 0;
    state.structuralCustomCodeBytes = 0;
    this.invalidate(state);
  }

  peekUndo(): FieldHistoryToken | undefined {
    return this.peek('undo');
  }

  peekRedo(): FieldHistoryToken | undefined {
    return this.peek('redo');
  }

  /** Move history only after the inverse batch is accepted. */
  acceptUndo(token: FieldHistoryToken): boolean {
    return this.accept(token, 'undo');
  }

  /** Move history only after the forward batch is accepted. */
  acceptRedo(token: FieldHistoryToken): boolean {
    return this.accept(token, 'redo');
  }

  private peek(direction: Direction): FieldHistoryToken | undefined {
    const state = this.state;
    const retained = state[direction].at(-1);
    if (!retained) {
      return undefined;
    }
    const key = direction === 'undo' ? 'undoToken' : 'redoToken';
    return (state[key] ??= Object.freeze({ entry: retained.entry, epoch: state.epoch }));
  }

  private accept(token: FieldHistoryToken, direction: Direction): boolean {
    const state = this.state;
    if (!token || token.epoch !== state.epoch || this.peek(direction) !== token) {
      return false;
    }
    const retained = state[direction].pop()!;
    state[direction === 'undo' ? 'redo' : 'undo'].push(retained);
    this.invalidate(state);
    return true;
  }

  private invalidate(state: Journal): void {
    state.epoch++;
    state.undoToken = undefined;
    state.redoToken = undefined;
  }
}
