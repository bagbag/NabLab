import type { FieldEditOperation, PaintValuePatch } from '../model/field-edits.ts';
import type { ScalarProducer } from '../model/scalar-document.ts';
import { createPaintStroke, extendPaintStroke, finishPaintStroke } from './paint-stroke.ts';
import type { PaintPoint, PaintStroke } from './paint-stroke.ts';

export type PaintedProducer = Extract<ScalarProducer, { kind: 'painted' }>;
export type PaintControllerSnapshot = Readonly<{ target: string; producer: PaintedProducer }>;
export type PaintEdit = Extract<FieldEditOperation, { kind: 'patch-painted-values' }>;
export type ApplyPaintEdit = (edit: PaintEdit) => Promise<PaintedProducer>;
export type AcceptedPaintStroke = Readonly<{ forward: PaintEdit; inverse: PaintEdit }>;
export type PublishAcceptedPaintStroke = (stroke: AcceptedPaintStroke) => void;

type PointerIntent = Readonly<{ point: PaintPoint; brushValue: number }>;
type ActiveStroke = {
  committed: PaintStroke;
  pending: PointerIntent | undefined;
  finishing: boolean;
  sealing?: true;
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function retryableRejection(error: unknown): boolean {
  const code = error && typeof error === 'object' ? (error as { code?: unknown }).code : undefined;
  return code !== 'stale-basis' && code !== 'disposed' && code !== 'capability' && code !== 'context-lost';
}

function addressIndex(samples: number, patch: PaintValuePatch): number {
  const { column, row } = patch.address;
  if (
    !Number.isSafeInteger(column) ||
    !Number.isSafeInteger(row) ||
    column < 0 ||
    row < 0 ||
    column >= samples ||
    row >= samples
  ) {
    throw Error('Paint history address is outside the accepted grid');
  }
  if (!Number.isFinite(patch.before) || !Number.isFinite(patch.after)) {
    throw Error('Paint history values are invalid');
  }
  return row * samples + column;
}

function validateSnapshot(expected: PaintedProducer, actual: PaintedProducer): PaintedProducer {
  if (
    !actual ||
    actual.kind !== 'painted' ||
    actual.samples !== expected.samples ||
    !Array.isArray(actual.values) ||
    actual.values.length !== expected.values.length
  ) {
    throw Error('Paint edit returned an incompatible accepted producer');
  }
  // No copy: the accepted document is never mutated (edits build new arrays) and strokes only read it.
  // Copying here cost about 20% of each paint batch at 1025² (fx-zg7).
  return { kind: 'painted', samples: actual.samples, values: actual.values };
}

function validateAcceptedChanges(
  previous: PaintedProducer,
  next: PaintedProducer,
  patches: readonly PaintValuePatch[],
): void {
  const seen = new Set<number>();
  for (const patch of patches) {
    const index = addressIndex(previous.samples, patch);
    if (seen.has(index) || !Object.is(previous.values[index], patch.before)) {
      throw Error('Paint edit has a stale or repeated address');
    }
    if (!Object.is(next.values[index], patch.after)) {
      throw Error('Accepted painted producer does not match the requested patch');
    }
    seen.add(index);
  }
}

/** Painted gesture owner. The session accepts edits; the journal owns history. */
export class PaintController {
  private acceptedProducer: PaintedProducer;
  private readonly target: string;
  private readonly apply: ApplyPaintEdit;
  private active: ActiveStroke | undefined;
  private pumping: Promise<void> | undefined;
  private failure: { message: string; retryable: boolean } | undefined;
  private readonly publishAcceptedStroke: PublishAcceptedPaintStroke;

  constructor(
    initial: PaintControllerSnapshot,
    apply: ApplyPaintEdit,
    publishAcceptedStroke: PublishAcceptedPaintStroke,
  ) {
    if (!initial.target || initial.producer?.kind !== 'painted') {
      throw Error('Paint controller requires an admitted painted target');
    }
    this.target = initial.target;
    this.acceptedProducer = validateSnapshot(initial.producer, initial.producer);
    this.apply = apply;
    this.publishAcceptedStroke = publishAcceptedStroke;
  }

  get error(): string {
    return this.failure?.message ?? '';
  }

  get retryable(): boolean {
    return this.failure?.retryable ?? false;
  }

  get busy(): boolean {
    return this.active !== undefined || this.pumping !== undefined;
  }

  beginStroke(point: PaintPoint, brushValue: number): Promise<void> {
    if (this.busy) {
      throw Error('Paint controller is busy; finish or retry the current stroke first');
    }
    this.validateIntent(point, brushValue);
    this.failure = undefined;
    this.active = {
      committed: createPaintStroke(this.acceptedProducer.samples, this.acceptedProducer.values),
      pending: { point: { ...point }, brushValue },
      finishing: false,
    };
    return this.startPump();
  }

  moveStroke(point: PaintPoint, brushValue: number): Promise<void> {
    const active = this.active;
    if (!active || active.finishing) {
      throw Error('No open paint stroke accepts pointer movement');
    }
    this.validateIntent(point, brushValue);
    active.pending = { point: { ...point }, brushValue };
    if (!this.failure) {
      return this.startPump();
    }
    return Promise.resolve();
  }

  private validateIntent(point: PaintPoint, brushValue: number): void {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(brushValue)) {
      throw Error('Paint stroke values and coordinates must be finite');
    }
  }

  /** Include the final pointer-up position and publish history only after all edits are accepted. */
  async finishStroke(point: PaintPoint, brushValue: number): Promise<boolean> {
    const active = this.active;
    if (!active || active.finishing) {
      throw Error('No open paint stroke can be finished');
    }
    this.validateIntent(point, brushValue);
    active.pending = { point: { ...point }, brushValue };
    active.finishing = true;
    if (this.failure) {
      throw Error(this.failure.message);
    }
    await this.startPump();
    const error = this.error;
    if (error) {
      throw Error(error);
    }
    return this.active === undefined && this.lastFinishedChanged;
  }

  private lastFinishedChanged = false;

  /** Retry the retained latest pointer intent after a rejected numeric edit. */
  async retry(): Promise<void> {
    if (!this.active || !this.failure?.retryable) {
      throw Error('There is no retryable paint edit');
    }
    this.failure = undefined;
    await this.startPump();
    const error = this.error;
    if (error) {
      throw Error(error);
    }
  }

  /** End a failed gesture at its accepted prefix and publish that prefix as one journal transaction. */
  async endAcceptedPrefix(): Promise<boolean> {
    const active = this.active;
    if (!active || !this.failure) {
      throw Error('There is no failed paint stroke to end at its accepted prefix');
    }
    active.pending = undefined;
    active.finishing = true;
    this.failure = undefined;
    await this.startPump();
    const error = this.error;
    if (error) {
      throw Error(error);
    }
    return this.active === undefined && this.lastFinishedChanged;
  }

  /** Drop queued pointer input and let the one submitted patch settle before recording the accepted stroke. */
  async sealAcceptedPrefix(): Promise<void> {
    const active = this.active;
    if (!active) {
      return;
    }
    active.pending = undefined;
    active.finishing = true;
    active.sealing = true;
    this.failure = undefined;
    await this.startPump();
  }

  private startPump(): Promise<void> {
    if (this.pumping) {
      return this.pumping;
    }
    let pumping: Promise<void>;
    pumping = this.drain().finally(() => {
      if (this.pumping === pumping) {
        this.pumping = undefined;
      }
    });
    this.pumping = pumping;
    return pumping;
  }

  private async drain(): Promise<void> {
    while (true) {
      const active = this.active;
      if (!active) {
        break;
      }
      const intent = active.pending;
      if (!intent) {
        break;
      }
      active.pending = undefined;
      const candidate = extendPaintStroke(active.committed, intent.brushValue, intent.point);
      if (candidate.patches.length === 0) {
        active.committed = candidate.stroke;
        continue;
      }
      let result: PaintedProducer;
      try {
        result = await this.apply({
          kind: 'patch-painted-values',
          target: this.target,
          patches: candidate.patches,
        });
      } catch (error) {
        if (active.sealing) {
          break;
        }
        active.pending ??= intent;
        this.failure = { message: errorMessage(error), retryable: retryableRejection(error) };
        return;
      }
      let accepted: PaintedProducer;
      try {
        accepted = validateSnapshot(this.acceptedProducer, result);
        validateAcceptedChanges(this.acceptedProducer, accepted, candidate.patches);
      } catch (error) {
        if (active.sealing) {
          throw error;
        }
        active.pending ??= intent;
        this.failure = { message: errorMessage(error), retryable: false };
        return;
      }
      this.acceptedProducer = accepted;
      active.committed = candidate.stroke;
      this.failure = undefined;
    }
    if (this.active?.finishing && !this.active.pending) {
      const completed = finishPaintStroke(this.active.committed);
      this.lastFinishedChanged = completed.redo.length > 0;
      if (completed.redo.length > 0) {
        const operation = (patches: readonly PaintValuePatch[]): PaintEdit => ({
          kind: 'patch-painted-values',
          target: this.target,
          patches,
        });
        this.publishAcceptedStroke({
          forward: operation(completed.redo),
          inverse: operation(completed.undo),
        });
      }
      this.active = undefined;
    }
  }
}
