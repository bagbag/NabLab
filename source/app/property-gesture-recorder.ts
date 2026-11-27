import type { FieldDocument, FieldObjectDefinition } from '../model/field-document';
import {
  fieldEditCustomCodeTargets,
  isPresentationEdit,
  type FieldEditOperation,
} from '../model/field-edits';
import type { FieldCustomCodeGrant } from '../runtime/field-session';
import type { PendingEdit, PropertyGesture } from './field-command-queue';
import { FieldEditGesture } from './field-edit-gesture';
import type { FieldHistory } from './field-history';

type AcceptedPropertyGesture = {
  gesture: PropertyGesture;
  collector: FieldEditGesture;
  before: FieldDocument;
  beforePermissions: ReadonlyMap<string, string>;
  after: FieldDocument;
  afterPermissions: ReadonlyMap<string, string>;
};

export type PropertyGestureHost = Readonly<{
  history: FieldHistory;
  /** The custom-code permissions in force at the call. */
  permissions: () => ReadonlyMap<string, string>;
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

  /** The custom-code grants an edit needs to replay against `document`, given the permissions held there. */
  codeGrants(
    operations: readonly FieldEditOperation[],
    document: FieldDocument,
    permissions: ReadonlyMap<string, string>,
  ): readonly FieldCustomCodeGrant[] {
    const targets = new Set(fieldEditCustomCodeTargets(operations));
    const grants: FieldCustomCodeGrant[] = [];
    const visit = (node: FieldObjectDefinition): void => {
      if (
        targets.has(node.id) &&
        node.kind === 'field' &&
        node.producer.kind === 'influence' &&
        node.producer.formula === 'custom' &&
        permissions.get(node.id) === node.producer.code
      ) {
        grants.push({ id: node.id, code: node.producer.code });
      }
      if (node.kind === 'group') {
        node.children.forEach(visit);
      }
    };
    if (targets.size) {
      visit(document.root);
    }
    return grants;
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
      this.host.history.record({
        ...entry,
        codeGrants: {
          forward: this.codeGrants(entry.forward, accepted.after, accepted.afterPermissions),
          inverse: this.codeGrants(entry.inverse, accepted.before, accepted.beforePermissions),
        },
      });
      this.host.recorded();
    }
  }

  /** Folds one accepted edit into its gesture; an edit outside any gesture records immediately. */
  record(
    edit: PendingEdit,
    before: FieldDocument,
    after: FieldDocument,
    inverse: readonly FieldEditOperation[],
    beforePermissions: ReadonlyMap<string, string>,
  ) {
    if (!inverse.length) {
      if (edit.gesture && this.accepted?.gesture === edit.gesture) {
        this.accepted.after = after;
        this.accepted.afterPermissions = this.host.permissions();
      }
      return;
    }
    const label = edit.operations.every(isPresentationEdit) ? 'Edit scene appearance' : 'Edit source';
    const gesture = edit.gesture ?? { key: label, label, scope: edit.scope };
    let accepted = this.accepted;
    if (
      accepted?.gesture !== gesture ||
      !accepted.collector.accept(before, after, edit.operations, inverse)
    ) {
      this.finish();
      accepted = {
        gesture,
        collector: new FieldEditGesture(gesture.label, gesture.scope),
        before,
        beforePermissions,
        after,
        afterPermissions: this.host.permissions(),
      };
      if (!accepted.collector.accept(before, after, edit.operations, inverse)) {
        throw Error('This edit requires its own history owner');
      }
      this.accepted = accepted;
    }
    accepted.after = after;
    accepted.afterPermissions = this.host.permissions();
    if (!edit.gesture) {
      this.finish();
    }
  }
}
