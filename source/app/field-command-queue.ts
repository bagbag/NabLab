import type { FieldDocument, FieldObjectDefinition } from '../model/field-document';
import type { FieldEditOperation } from '../model/field-edits';
import type { FieldRef } from '../model/field-output';
import type { MainWorkspace } from '../model/field-workspace';
import type { ProbePoint } from '../model/scalar-probes';
import type { FieldCustomCodeGrant, FieldSessionCommit } from '../runtime/field-session';
import type { FieldHistory, FieldHistoryScope } from './field-history';

/** `key` decides which drags merge into one step; `label` is the name Undo shows. */
export type PropertyGesture = {
  key: string;
  label: string;
  scope: FieldHistoryScope;
  /** The UI that may close this gesture on blur or unmount. */
  owner?: object;
};
export type Replacement = {
  document: FieldDocument;
  workspace: MainWorkspace;
  activate: boolean;
  customCodeGrants?: readonly FieldCustomCodeGrant[];
  carriedViews?: true;
  revision: number;
  scope: 'all' | 'living';
  /** A scene load from the catalogue, or a scene opened from a file; Reset follows it (fx-ljzav). */
  origin: 'preset' | 'file';
};
export type PendingHistory = {
  kind: 'history';
  scope: FieldHistoryScope;
  direction: 'undo' | 'redo';
  workspace: MainWorkspace;
  revision: number;
  settled: Promise<void>;
  settle: () => void;
};
export type PendingRecordingReset = { kind: 'recording-reset' };
export type PendingGridPoke = {
  kind: 'grid-poke';
  surface: number;
  session: number;
  document: number;
  output: FieldRef;
  grid: string;
  point: ProbePoint;
};
export type PendingEdit = {
  kind: 'edit';
  operations: readonly FieldEditOperation[];
  originControlIds?: string[];
  activate: boolean;
  scope: FieldHistoryScope;
  history: 'record' | 'preserve' | 'baseline' | 'structural';
  historyLabel?: string;
  paintedPreset?: string;
  gesture?: PropertyGesture;
  workspace: MainWorkspace;
  revision: number;
  key?: string;
  inspectedSetup?: Readonly<{ selected: string; anchor: string }>;
  waiters: {
    resolve: () => void;
    reject: (error: unknown) => void;
    acceptResult?: (result: FieldSessionCommit) => void;
  }[];
};
type PendingCommand = PendingEdit | PendingHistory | PendingRecordingReset | PendingGridPoke;

const maxPendingCommands = 128;

function sameEditSegment(a: PendingEdit, b: PendingEdit): boolean {
  return (
    a.activate === b.activate && a.scope === b.scope && a.history === b.history && a.gesture === b.gesture
  );
}
export function resolveEdits(edits: readonly PendingEdit[], result: FieldSessionCommit) {
  for (const edit of edits) {
    for (const waiter of edit.waiters) {
      waiter.acceptResult?.(result);
      waiter.resolve();
    }
  }
}
export function rejectEdits(edits: readonly PendingEdit[], error: unknown) {
  for (const edit of edits) {
    for (const waiter of edit.waiters) {
      waiter.reject(error);
    }
  }
}

/**
 * Owns what the controller's pump has not finished: the bounded FIFO with its edit coalescing and
 * batching rules, the replacement slots that outrank it, and the history replay in flight.
 * Executing a command and deciding what its acceptance means stay with the pump.
 */
export class FieldCommandQueue {
  private readonly commands: PendingCommand[] = [];
  private queuedReplacement: Replacement | undefined;
  private runningReplacement: Replacement | undefined;
  private runningHistory: PendingHistory | undefined;

  get length(): number {
    return this.commands.length;
  }
  get full(): boolean {
    return this.commands.length >= maxPendingCommands;
  }
  get head(): PendingCommand | undefined {
    return this.commands[0];
  }
  /** Callers check `full` first: each overflow reports differently. */
  push(command: PendingCommand) {
    this.commands.push(command);
  }
  shift() {
    this.commands.shift();
  }
  /**
   * Replaces the same-key edit in the trailing compatible segment, carrying its waiters, so a command
   * of another kind or an incompatible edit is never overtaken. False when an append would overflow.
   */
  enqueueEdit(entry: PendingEdit): boolean {
    let segmentStart = this.commands.length;
    while (segmentStart > 0) {
      const previous = this.commands[segmentStart - 1];
      if (previous.kind !== 'edit' || !sameEditSegment(previous, entry)) {
        break;
      }
      segmentStart--;
    }
    const { key } = entry;
    const previous =
      key && (entry.history !== 'record' || entry.gesture)
        ? this.commands.findIndex(
            (edit, index) => edit.kind === 'edit' && index >= segmentStart && edit.key === key,
          )
        : -1;
    if (previous >= 0) {
      const replaced = this.commands[previous];
      if (replaced.kind !== 'edit') {
        throw Error('Only pending edits can be coalesced');
      }
      entry.waiters.unshift(...replaced.waiters);
      entry.originControlIds = [
        ...new Set([...(replaced.originControlIds ?? []), ...(entry.originControlIds ?? [])]),
      ];
      this.commands[previous] = entry;
      return true;
    }
    if (this.full) {
      return false;
    }
    this.commands.push(entry);
    return true;
  }
  /**
   * Takes the head edit and the compatible edits that share one session command. Recorded and
   * structural edits run alone, since each owns its own history entry.
   */
  takeEditBatch(): PendingEdit[] {
    return this.commands.splice(0, this.editBatchLength()).map((command) => {
      if (command.kind !== 'edit') {
        throw Error('History is an edit coalescing boundary');
      }
      return command;
    });
  }
  /** The commands `takeEditBatch` would take now, left queued. */
  peekEditBatch(): readonly PendingEdit[] {
    return this.commands.slice(0, this.editBatchLength()).filter((command) => command.kind === 'edit');
  }
  /** How many commands `takeEditBatch` would take now. */
  private editBatchLength(): number {
    const first = this.commands[0];
    if (first?.kind !== 'edit') {
      throw Error('The queue head is not an edit');
    }
    const end = this.commands.findIndex(
      (edit, index) =>
        edit.kind !== 'edit' ||
        !sameEditSegment(edit, first) ||
        ((first.history === 'record' || first.history === 'structural') && index > 0),
    );
    return end < 0 ? this.commands.length : end;
  }
  /** Returns a taken batch to the head, for an edit that waits for its shaders. */
  putBack(edits: readonly PendingEdit[]) {
    this.commands.unshift(...edits);
  }
  /** Fails everything queued; the running command stays with the pump. */
  rejectAll(error: unknown, onRecordingResetDropped: () => void) {
    for (const command of this.commands.splice(0)) {
      if (command.kind === 'history') {
        this.settleHistory(command);
      } else if (command.kind === 'edit') {
        rejectEdits([command], error);
      } else if (command.kind === 'recording-reset') {
        onRecordingResetDropped();
      }
    }
  }
  hasEditInGesture(gesture: PropertyGesture): boolean {
    return this.commands.some((edit) => edit.kind === 'edit' && edit.gesture === gesture);
  }
  /** Objects queued commands will insert, whose ids a newly allocated object must avoid. */
  queuedInsertions(history: FieldHistory): readonly FieldObjectDefinition[] {
    const inserted: FieldObjectDefinition[] = [];
    const collect = (operations: readonly FieldEditOperation[]) => {
      for (const operation of operations) {
        if (operation.kind === 'insert-object') {
          inserted.push(operation.object);
        }
      }
    };
    for (const command of this.commands) {
      if (command.kind === 'edit') {
        collect(command.operations);
      } else if (command.kind === 'history') {
        const token =
          command.direction === 'undo' ? history.peekUndo(command.scope) : history.peekRedo(command.scope);
        collect(token?.entry[command.direction === 'undo' ? 'inverse' : 'forward'] ?? []);
      }
    }
    return inserted;
  }

  enqueueHistory(
    request: Pick<PendingHistory, 'scope' | 'direction' | 'workspace' | 'revision'>,
  ): PendingHistory {
    let settle!: () => void;
    const settled = new Promise<void>((resolve) => {
      settle = resolve;
    });
    const pending: PendingHistory = { kind: 'history', ...request, settled, settle };
    this.commands.push(pending);
    return pending;
  }
  startHistory(request: PendingHistory) {
    this.runningHistory = request;
  }
  /** Returns the running replay to the head, for a request that waits for its shaders; it is not settled. */
  putBackHistory(request: PendingHistory) {
    this.commands.unshift(request);
    if (this.runningHistory === request) {
      this.runningHistory = undefined;
    }
  }
  settleHistory(request: PendingHistory) {
    request.settle();
    if (this.runningHistory === request) {
      this.runningHistory = undefined;
    }
  }
  /** Replays a new stroke must wait for: it reads the scope's document once they settle. */
  outstandingHistory(scope: FieldHistoryScope): readonly Promise<void>[] {
    return [
      ...(this.runningHistory?.scope === scope ? [this.runningHistory.settled] : []),
      ...this.commands.flatMap((command) =>
        command.kind === 'history' && command.scope === scope ? [command.settled] : [],
      ),
    ];
  }

  get replacementQueued(): boolean {
    return !!this.queuedReplacement;
  }
  /** The newest document a replacement has asked for, if any is outstanding. */
  get latestReplacement(): Replacement | undefined {
    return this.queuedReplacement ?? this.runningReplacement;
  }
  queueReplacement(replacement: Replacement) {
    this.queuedReplacement = replacement;
  }
  takeReplacement(): Replacement | undefined {
    const replacement = this.queuedReplacement;
    this.queuedReplacement = undefined;
    return replacement;
  }
  setRunningReplacement(replacement: Replacement | undefined) {
    this.runningReplacement = replacement;
  }
}
