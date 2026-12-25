import type { FieldDocument } from '../model/field-document';
import { isPresentationEdit, type FieldEditOperation } from '../model/field-edits';
import type { PendingEdit, PropertyGesture } from './field-command-queue';
import { FieldEditGesture } from './field-edit-gesture';
import type { FieldHistory } from './field-history';

type AcceptedPropertyGesture = {
  gesture: PropertyGesture;
  collector: FieldEditGesture;
};

export type PropertyGestureHost = Readonly<{
  history: FieldHistory;
  /** A history entry was recorded. */
  recorded: () => void;
  /** A gesture's accepted edits were closed, whether or not they recorded anything: the edit is finished. */
  finished: () => void;
}>;

/** Owns authored-history recording: coalesces accepted property edits into one entry per gesture. */
export class PropertyGestureRecorder {
  private accepted: AcceptedPropertyGesture | undefined;

  constructor(private readonly host: PropertyGestureHost) {}

  /** The gesture whose accepted edits are still being collected. */
  get acceptedGesture(): PropertyGesture | undefined {
    return this.accepted?.gesture;
  }

  /** Closes the collected gesture into one history entry, if it changed anything. */
  finish() {
    const accepted = this.accepted;
    if (!accepted) {
      return;
    }
    this.accepted = undefined;
    this.host.finished();
    const entry = accepted.collector.finish();
    if (entry) {
      this.host.history.record(entry);
      this.host.recorded();
    }
  }

  /** Folds one accepted edit into its gesture; an edit outside any gesture records immediately. */
  record(
    edit: PendingEdit,
    before: FieldDocument,
    after: FieldDocument,
    inverse: readonly FieldEditOperation[],
  ) {
    if (!inverse.length) {
      return;
    }
    const label = edit.operations.every(isPresentationEdit) ? 'Edit scene appearance' : 'Edit source';
    const gesture = edit.gesture ?? { key: label, label };
    let accepted = this.accepted;
    if (
      accepted?.gesture !== gesture ||
      !accepted.collector.accept(before, after, edit.operations, inverse)
    ) {
      this.finish();
      accepted = { gesture, collector: new FieldEditGesture(gesture.label) };
      if (!accepted.collector.accept(before, after, edit.operations, inverse)) {
        throw Error('This edit requires its own history owner');
      }
      this.accepted = accepted;
    }
    if (!edit.gesture) {
      this.finish();
    }
  }
}
