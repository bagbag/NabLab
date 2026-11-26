import { signal } from '@preact/signals';

import { sameFieldGeneration } from '../model/field-generation';
import { fieldRefKey, type FieldRef } from '../model/field-output';
import {
  activeView,
  viewSamples,
  type MainWorkspace,
  type ProbeWorkspace,
  subjectPolicy,
} from '../model/field-workspace';
import { kindOf } from '../model/quantity';
import { appendScalarObservation, type ProbePoint, type ScalarObservation } from '../model/scalar-probes';
import type { FieldPointContributions } from '../runtime/field-contributions';
import type {
  FieldSessionCapturedObservation,
  FieldSessionCell,
  FieldSessionObservationStamp,
  FieldSessionObserveSpec,
  FieldSessionCommit,
  FieldSessionRecordingEvent,
} from '../runtime/field-session';
import {
  planFieldProbes,
  publishedViewOutput,
  type FieldProbePlan,
  type FieldProbeRequest,
} from './field-probe-plan';

export type ProbeHost = Readonly<{
  workspace: () => MainWorkspace;
  acceptedWorkspace: () => MainWorkspace;
  commit: () => FieldSessionCommit | null;
  available: () => boolean;
  replacementPending: () => boolean;
  /** The controller's shared gate on observation reads; see MainController.observationsAdmitted. */
  observationsAdmitted: () => boolean;
  pumping: () => boolean;
  disposed: () => boolean;
  valueLabelsReading: () => boolean;
  captureValueLabels: () => void;
  policyRevision: (view: number, output: FieldRef) => number;
  observe: (spec: FieldSessionObserveSpec) => Promise<FieldSessionCapturedObservation>;
  recordReadback: (kind: string, milliseconds: number | undefined, time: number) => void;
  reportFailure: (message: string, status: string) => void;
}>;
type ProbeCapture = {
  probes: ProbeWorkspace;
  requests: FieldProbeRequest[];
  revision: { point: number; line: number };
};
type RecordingConsumerStream = {
  streamId: number;
  contextKey: string;
  lastSequence: number;
  closed: boolean;
};
type LineProfile = NonNullable<FieldProbePlan['lineReading']>;
export type LineReading = LineProfile & { readonly ghosts: readonly LineProfile[] };
/** Previous profiles kept behind the live one. */
const lineGhostCount = 4;
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Owns transient observations of the accepted field: probe readings, cell inspection and the point
 * recording consumer. Probe and cell captures alternate through one read so neither starves the other.
 * Each revision here guards a role-specific intent that can change at an unchanged field generation.
 */
export class ProbeCoordinator {
  readonly pointReading = signal<ScalarObservation | null>(null);
  /** The line profile with the few before it, oldest first; ghosts clear whenever the reading is dropped. */
  readonly lineReading = signal<LineReading | null>(null);
  /** The point probe's value split per source (fx-toqsa); null until read; empty terms where the probe has no split. */
  readonly pointContributions = signal<FieldPointContributions | null>(null);
  /** The value under the cursor target, momentary; null until read or where it cannot be read. */
  readonly cursorValue = signal<{ view: number; position: ProbePoint; value: number | null } | null>(null);
  readonly pointHistory = signal<readonly ScalarObservation[]>([]);
  readonly cell = signal<(FieldSessionCell & FieldSessionObservationStamp) | null>(null);
  private recordingConsumerStream: RecordingConsumerStream | undefined;
  private retiredRecordingStreamId = 0;
  private pendingRecordingResets = 0;
  private recordingResetFailed = false;
  private recordingResetFailureRevision = 0;
  private pendingRecordingResetError:
    | Extract<FieldSessionRecordingEvent, { kind: 'recording-error' }>
    | undefined;
  private recordingHistoryContextKey: string | undefined;
  private probeKeys: { point: string | undefined; line: string | undefined } = {
    point: undefined,
    line: undefined,
  };
  private probeRevision = { point: 0, line: 0 };
  private probeRead: object | undefined;
  private preferProbeCapture = false;
  /** A probe read just ran: the rows go next even though a line re-queued every frame has requests waiting. */
  private preferRows = false;
  private pendingProbes = { point: false, line: false };
  private contributionsWanted = false;
  private pendingContributions = false;
  private probeCapture: ProbeCapture | undefined;
  private pendingValue:
    | { view: number; position: ProbePoint; source?: 'threshold'; resolve: (value: number | null) => void }
    | undefined;
  /** The cursor chip's target (fx-n3qsh); one read takes the latest of it, armed by a move, a frame or a new field. */
  private cursorTarget: { view: number; position: ProbePoint } | undefined;
  private cursorArmed = false;
  private cursorGeneration: string | undefined;
  private cursorWentLast = false;
  private pendingCell: readonly [number, number] | undefined;
  private cellGeometryKey: string | undefined;
  private cellGeometryRevision = 0;
  private cellFrame: string | undefined;
  private heldCell: string | undefined;
  private heldProbes: Partial<Record<'point' | 'line', string>> = {};

  constructor(private readonly host: ProbeHost) {}

  get reading(): boolean {
    return !!this.probeRead;
  }
  get canCapture(): boolean {
    const { host } = this,
      workspace = host.workspace();
    return (
      host.available() &&
      !host.replacementPending() &&
      host.acceptedWorkspace().experiments.active === workspace.experiments.active &&
      [workspace.probes.point, workspace.probes.line].some((probe) => {
        const shown = probe && publishedViewOutput(workspace, host.commit()?.outputs, probe.view);
        return shown ? kindOf(shown.output) === 'scalar' && shown.descriptor !== undefined : false;
      })
    );
  }
  /** Starting a recording takes one reading now rather than waiting for its first sample. */
  noteProbesIntent(previous: ProbeWorkspace, next: ProbeWorkspace) {
    if (!previous.recording && next.recording && next.point && this.scalarProbe(next.point.view)) {
      this.pendingProbes.point = true;
    }
  }
  /** Probes read their view's current output (fx-bvtsb); only a scalar one has a value. */
  private shownOutput(view: number): FieldRef | undefined {
    return activeView(this.host.workspace(), view)?.subject;
  }
  private scalarProbe(view: number): boolean {
    const output = this.shownOutput(view);
    return output !== undefined && kindOf(output) === 'scalar';
  }
  requestCapture() {
    const { probes } = this.host.workspace();
    this.pendingProbes.point ||= !!probes.point && this.scalarProbe(probes.point.view);
    this.pendingProbes.line ||= !!probes.line && this.scalarProbe(probes.line.view);
  }
  /**
   * One GPU sample of the view's scalar output at a world point, taking the next probe turn and waiting on a
   * paused scene as probes do; it moves no probe. Null when the point cannot be read (a newer request, a
   * scene change or no scalar output).
   */
  readValueAt(view: number, position: ProbePoint, source?: 'threshold'): Promise<number | null> {
    this.pendingValue?.resolve(null);
    return new Promise((resolve) => {
      this.pendingValue = { view, position, source, resolve };
      void this.capture();
    });
  }
  /**
   * Reads the view's scalar output under the cursor for the chip, or stops with null. Unlike readValueAt it takes
   * a normal turn in the alternation, so a cursor that keeps moving starves no probe, and a newer target
   * replaces an unread one. It re-reads each frame while playing and after a new field generation.
   */
  watchCursor(target: { view: number; position: ProbePoint } | null) {
    this.cursorTarget = target ?? undefined;
    this.cursorArmed = !!target;
    if (target) {
      void this.capture();
    } else {
      this.cursorValue.value = null;
    }
  }
  /** Moves the next cursor read into the value slot unless it just had a turn and other reads wait. */
  private promoteCursor(commit: FieldSessionCommit) {
    const target = this.cursorTarget;
    if (
      !target ||
      !this.cursorArmed ||
      this.pendingValue ||
      (this.cursorWentLast &&
        (this.pendingCell ||
          this.pendingProbes.point ||
          this.pendingProbes.line ||
          this.probeCapture?.requests.length ||
          (this.pendingContributions && this.contributionsWanted)))
    ) {
      return;
    }
    this.cursorArmed = false;
    this.cursorWentLast = true;
    this.cursorGeneration = JSON.stringify(commit.generation);
    this.pendingValue = {
      ...target,
      resolve: (value) => {
        if (this.cursorTarget === target) {
          this.cursorValue.value = { ...target, value };
        }
      },
    };
  }
  /** Forgets readings and history. The controller queues the session-side recording reset. */
  clear() {
    this.probeRevision.point++;
    this.probeRevision.line++;
    this.probeCapture = undefined;
    this.pendingProbes = { point: false, line: false };
    this.pendingValue?.resolve(null);
    this.pendingValue = undefined;
    this.cursorValue.value = null;
    this.pointReading.value = null;
    this.pointContributions.value = null;
    this.pendingContributions = false;
    this.lineReading.value = null;
    this.pointHistory.value = [];
    this.recordingConsumerStream = undefined;
  }
  /** The Contributions panel is visible: it reads now, then every frame while playing (fx-tbj1x). */
  setContributionsWanted(wanted: boolean) {
    this.pendingContributions ||= wanted && !this.contributionsWanted;
    this.contributionsWanted = wanted;
  }
  /** One frame passed: playing refreshes the rows, a paused scene keeps them until placing, an edit or Capture. */
  frame() {
    const workspace = this.host.workspace(),
      playing = workspace.playback.playing;
    if (this.contributionsWanted && playing) {
      this.pendingContributions = true;
      // The probe panel shares the X-ray tab's visibility and needs the Inspect tool to show.
      const line = workspace.probes.line;
      if (workspace.tool === 'inspect' && line) {
        this.pendingProbes.line ||= this.scalarProbe(line.view);
      }
    }
    const commit = this.host.commit();
    if (
      this.cursorTarget &&
      commit &&
      (playing || JSON.stringify(commit.generation) !== this.cursorGeneration)
    ) {
      this.cursorArmed = true;
    }
  }
  /** After an accepted replacement, whose probe identities must not match the old scene's. */
  forgetContext() {
    this.probeKeys = { point: undefined, line: undefined };
    this.recordingConsumerStream = undefined;
    this.recordingHistoryContextKey = undefined;
  }
  /** True when moving the recorded point must retire the session's current recording stream. */
  recordedPointMoved(previous: ProbeWorkspace, next: ProbeWorkspace): boolean {
    return next.recording && this.pointProbeKey(previous.point) !== this.pointProbeKey(next.point);
  }
  private pointProbeKey(point: ProbeWorkspace['point']): string | undefined {
    return point ? JSON.stringify([point.view, point.position]) : undefined;
  }

  recordingResetQueued() {
    this.pendingRecordingResets++;
    this.recordingConsumerStream = undefined;
  }
  recordingResetRefused() {
    this.recordingResetFailed = true;
    this.recordingResetFailureRevision++;
    this.recordingFailure(
      'Too many pending edits; wait for the current edit to finish before clearing point history',
    );
  }
  recordingResetDropped() {
    this.pendingRecordingResets--;
    this.recordingResetFailed = true;
    this.recordingResetFailureRevision++;
  }
  /** Returns the failure revision to hand back to recordingResetAccepted. */
  recordingResetStarted(): number {
    return this.recordingResetFailureRevision;
  }
  recordingResetAccepted(retiredThroughStreamId: number, failureRevision: number) {
    this.retiredRecordingStreamId = Math.max(this.retiredRecordingStreamId, retiredThroughStreamId);
    this.recordingConsumerStream = undefined;
    this.pendingRecordingResets--;
    if (this.pendingRecordingResets === 0 && failureRevision === this.recordingResetFailureRevision) {
      this.recordingResetFailed = false;
      const pendingError = this.pendingRecordingResetError;
      this.pendingRecordingResetError = undefined;
      if (pendingError && pendingError.stream.streamId > this.retiredRecordingStreamId) {
        this.acceptRecordingEvent(pendingError);
      }
    }
  }
  recordingResetRejected(error: unknown) {
    this.pendingRecordingResets--;
    this.recordingResetFailed = true;
    this.recordingResetFailureRevision++;
    this.recordingFailure(`Could not reset point history: ${messageOf(error)}`);
  }
  private recordingContextKey(stream: FieldSessionRecordingEvent['stream']): string {
    return JSON.stringify([fieldRefKey(stream.output), stream.point, stream.descriptor]);
  }
  private currentRecordingContextKey(): string | undefined {
    const workspace = this.host.workspace(),
      point = workspace.probes.point,
      shown = point && publishedViewOutput(workspace, this.host.commit()?.outputs, point.view);
    if (!point || !shown) {
      return undefined;
    }
    return JSON.stringify([fieldRefKey(shown.output), point.position, shown.descriptor ?? null]);
  }
  private recordingSelectionMatches(stream: FieldSessionRecordingEvent['stream']): boolean {
    const workspace = this.host.workspace(),
      point = workspace.probes.point,
      shown = point && publishedViewOutput(workspace, this.host.commit()?.outputs, point.view);
    if (
      !point ||
      !shown ||
      fieldRefKey(shown.output) !== fieldRefKey(stream.output) ||
      point.position[0] !== stream.point[0] ||
      point.position[1] !== stream.point[1]
    ) {
      return false;
    }
    const pointDescriptor = shown.descriptor;
    return (
      !pointDescriptor ||
      this.recordingContextKey({ ...stream, descriptor: pointDescriptor }) ===
        this.recordingContextKey(stream)
    );
  }
  private recordingFailure(message: string) {
    this.host.reportFailure(message, 'Point recording unavailable');
  }
  acceptRecordingEvent(event: FieldSessionRecordingEvent) {
    if (this.pendingRecordingResets > 0) {
      if (
        event.kind === 'recording-error' &&
        (!this.pendingRecordingResetError ||
          event.stream.streamId > this.pendingRecordingResetError.stream.streamId)
      ) {
        this.pendingRecordingResetError = event;
      }
      return;
    }
    if (this.recordingResetFailed || event.stream.streamId <= this.retiredRecordingStreamId) {
      return;
    }
    const { stream } = event,
      contextKey = this.recordingContextKey(stream);
    if (this.recordingConsumerStream?.closed && this.recordingConsumerStream.streamId === stream.streamId) {
      return;
    }
    if (this.recordingConsumerStream?.streamId === stream.streamId) {
      if (this.recordingConsumerStream.contextKey !== contextKey) {
        this.recordingConsumerStream.closed = true;
        this.recordingFailure('Recording stream context changed without a new stream identity');
        return;
      }
    } else {
      this.recordingConsumerStream = {
        streamId: stream.streamId,
        contextKey,
        lastSequence: 0,
        closed: false,
      };
      if (this.recordingSelectionMatches(stream)) {
        if (this.recordingHistoryContextKey !== contextKey) {
          this.pointHistory.value = [];
        }
        this.recordingHistoryContextKey = contextKey;
      }
    }
    const state = this.recordingConsumerStream;
    if (event.kind === 'recording-error') {
      if (!Number.isSafeInteger(event.throughSequence) || event.throughSequence < state.lastSequence) {
        this.recordingFailure('Recording error has an invalid sequence boundary');
      } else {
        state.lastSequence = event.throughSequence;
        this.recordingFailure(event.failure.message);
      }
      state.closed = true;
      return;
    }
    if (
      kindOf(stream.output) !== 'scalar' ||
      fieldRefKey(stream.descriptor.ref) !== fieldRefKey(stream.output) ||
      stream.latticeId !== stream.descriptor.lattice.id
    ) {
      state.closed = true;
      this.recordingFailure('Recording batch does not identify a scalar output and lattice');
      return;
    }
    const selectionMatches = this.recordingSelectionMatches(stream);
    for (const observation of event.observations) {
      if (!Number.isSafeInteger(observation.sequence) || observation.sequence !== state.lastSequence + 1) {
        state.closed = true;
        this.recordingFailure('Recording batch skipped or repeated an observation sequence');
        return;
      }
      if (
        !Number.isFinite(observation.time) ||
        (observation.value !== null && !Number.isFinite(observation.value))
      ) {
        state.closed = true;
        this.recordingFailure('Recording batch contains an invalid observation');
        return;
      }
      state.lastSequence = observation.sequence;
      if (!selectionMatches) {
        continue;
      }
      if (this.recordingHistoryContextKey !== contextKey) {
        this.pointHistory.value = [];
        this.recordingHistoryContextKey = contextKey;
      }
      const captured: ScalarObservation = {
        generation: observation.generation,
        time: observation.time,
        value: observation.value,
      };
      this.pointHistory.value = appendScalarObservation(
        this.pointHistory.value,
        captured,
        !observation.fixedStep,
      );
      const current = this.pointReading.value;
      if (
        selectionMatches &&
        (!current ||
          observation.generation.session > current.generation.session ||
          (observation.generation.session === current.generation.session &&
            (observation.generation.document > current.generation.document ||
              (observation.generation.document === current.generation.document &&
                observation.generation.update >= current.generation.update))))
      ) {
        this.pointReading.value = captured;
      }
    }
    if (event.closed) {
      state.closed = true;
    }
  }
  reconcile() {
    const workspace = this.host.workspace(),
      commit = this.host.commit();
    const historyContextKey = this.currentRecordingContextKey();
    if (historyContextKey !== this.recordingHistoryContextKey) {
      this.pointHistory.value = [];
      this.recordingHistoryContextKey = historyContextKey;
    }
    for (const role of ['point', 'line'] as const) {
      const probe = workspace.probes[role];
      const shown = probe ? publishedViewOutput(workspace, commit?.outputs, probe.view) : undefined,
        probeDescriptor = shown?.descriptor;
      const key = probe
        ? JSON.stringify([
            workspace.experiments.active,
            commit && [commit.generation.session, commit.generation.document],
            probe.view,
            shown && fieldRefKey(shown.output),
            'position' in probe ? probe.position : [probe.start, probe.end],
            probeDescriptor && [
              probeDescriptor.units,
              probeDescriptor.lattice,
              probeDescriptor.reconstruction,
              probeDescriptor.outside,
            ],
          ])
        : undefined;
      if (key !== this.probeKeys[role]) {
        this.probeKeys[role] = key ?? undefined;
        this.probeRevision[role]++;
        this.pendingProbes[role] = shown !== undefined && kindOf(shown.output) === 'scalar';
        // A source edit re-reads and keeps the last reading; a moved probe or another output or scene drops it.
        const held = JSON.stringify([
          workspace.experiments.active,
          commit?.generation.session,
          shown && [probe!.view, fieldRefKey(shown.output)],
          probe && ('position' in probe ? probe.position : [probe.start, probe.end]),
        ]);
        if (held === this.heldProbes[role]) {
          continue;
        }
        this.heldProbes[role] = held;
        if (role === 'point') {
          this.pointReading.value = null;
          this.pointContributions.value = null;
        } else {
          this.lineReading.value = null;
        }
      }
    }
  }
  /** A profile of another moment keeps the one it replaces as a ghost; a repeat of the same moment adds none. */
  private acceptLine(profile: LineProfile | null) {
    const previous = this.lineReading.value;
    this.lineReading.value =
      profile &&
      ({
        ...profile,
        ghosts:
          previous && previous.time !== profile.time
            ? [...previous.ghosts, previous].slice(-lineGhostCount).map(({ time, generation, values }) => ({
                time,
                generation,
                values,
              }))
            : (previous?.ghosts ?? []),
      } satisfies LineReading);
  }
  private prepareProbeCapture() {
    const { host } = this,
      commit = host.commit();
    if (
      this.probeCapture ||
      !commit ||
      host.replacementPending() ||
      (!this.pendingProbes.point && !this.pendingProbes.line)
    ) {
      return;
    }
    const { probes } = host.acceptedWorkspace();
    const selected: ProbeWorkspace = {
      point: this.pendingProbes.point ? probes.point : null,
      line: this.pendingProbes.line ? probes.line : null,
      recording: false,
    };
    const accepted = host.acceptedWorkspace();
    const plan = planFieldProbes({
      probes: selected,
      viewOutput: (view) => publishedViewOutput(accepted, commit.outputs, view),
      outputs: commit.outputs,
      generation: commit.generation,
      time: commit.time,
    });
    this.pendingContributions ||= selected.point !== null;
    this.pendingProbes = { point: false, line: false };
    if (plan.requests.length) {
      this.probeCapture = {
        probes: selected,
        requests: [...plan.requests],
        revision: { ...this.probeRevision },
      };
    }
  }

  /** Re-reads the requested cell when inspection settings change; the shown cell clears only if the request moved. */
  noteInspectionIntent(previous: MainWorkspace, next: MainWorkspace) {
    const requested = (workspace: MainWorkspace) =>
      JSON.stringify([
        workspace.experiments.active,
        workspace.modes[workspace.experiments.active].inspectedCell,
      ]);
    if (requested(previous) !== requested(next)) {
      this.cell.value = null;
    }
    if (this.inspectionSettings(previous) !== this.inspectionSettings(next)) {
      this.pendingCell = next.modes[next.experiments.active].inspectedCell?.cell;
    }
  }
  private requestedCell(workspace: MainWorkspace): string {
    return JSON.stringify([
      workspace.experiments.active,
      workspace.modes[workspace.experiments.active].inspectedCell,
    ]);
  }
  inspect(cell: readonly [number, number]) {
    this.cell.value = null;
    this.pendingCell = cell;
  }
  dropPendingCell() {
    this.pendingCell = undefined;
  }
  private inspectionSettings(workspace: MainWorkspace): string {
    const request = workspace.modes[workspace.experiments.active].inspectedCell,
      view = request ? activeView(workspace, request.view) : undefined,
      policy = view && subjectPolicy(view);
    return JSON.stringify([
      workspace.experiments.active,
      request,
      view && [fieldRefKey(view.subject), viewSamples(workspace, view)],
      policy?.threshold,
      policy?.ambiguity,
    ]);
  }
  reconcileInspection() {
    const { host } = this,
      workspace = host.workspace(),
      commit = host.commit();
    const request = workspace.modes[workspace.experiments.active].inspectedCell;
    const shown = request ? publishedViewOutput(workspace, commit?.outputs, request.view) : undefined;
    const policy = shown && subjectPolicy(shown.view);
    const requested = shown?.descriptor && { descriptor: shown.descriptor };
    if (!commit || !request || !shown || !requested || !policy) {
      this.cell.value = null;
      this.heldCell = undefined;
      this.pendingCell = undefined;
      if (this.cellGeometryKey !== undefined) {
        this.cellGeometryRevision++;
      }
      this.cellGeometryKey = undefined;
      this.cellFrame = undefined;
      return;
    }
    const key = JSON.stringify([
      commit.generation.session,
      commit.generation.document,
      workspace.experiments.active,
      request,
      requested.descriptor,
      host.policyRevision(request.view, shown.output),
      policy.ambiguity,
    ]);
    if (key !== this.cellGeometryKey) {
      this.cellGeometryKey = key;
      this.cellGeometryRevision++;
      // The held cell is dropped only when it is no longer the requested one, in this session and output.
      const held = JSON.stringify([commit.generation.session, workspace.experiments.active, request]);
      if (held !== this.heldCell) {
        this.heldCell = held;
        this.cell.value = null;
      }
    }
    // The grid follows the view, so whether the cell is on it depends on the camera too.
    const frame = JSON.stringify([commit.generation, key, workspace.camera, shown.view.fixedGrid]);
    if (frame !== this.cellFrame) {
      this.cellFrame = frame;
      this.pendingCell = request.cell;
    }
  }

  /** Starts the next cell or probe read when the pump is quiet; each read re-enters on completion. */
  async capture() {
    const { host } = this;
    if (this.probeRead || host.valueLabelsReading() || host.pumping() || !host.observationsAdmitted()) {
      return;
    }
    const commit = host.commit();
    if (!commit) {
      return;
    }
    this.promoteCursor(commit);
    if (this.pendingValue) {
      await this.readValue(commit);
      return;
    }
    this.cursorWentLast = false;
    this.prepareProbeCapture();
    // Rows take the turn after a cell read or a probe read, so a cell or a line re-armed every frame cannot starve them.
    if (
      this.pendingContributions &&
      (!this.pendingCell || this.preferProbeCapture || this.preferRows) &&
      (!this.probeCapture?.requests.length || this.preferRows)
    ) {
      this.pendingContributions = false;
      this.preferProbeCapture = false;
      this.preferRows = false;
      if (this.contributionsWanted) {
        await this.readContributions(commit);
        return;
      }
    }
    const cell = this.probeCapture && this.preferProbeCapture ? undefined : this.pendingCell;
    if (cell) {
      this.pendingCell = undefined;
    }
    const accepted = host.acceptedWorkspace();
    const inspection = accepted.modes[accepted.experiments.active].inspectedCell;
    const plan = cell ? undefined : this.probeCapture;
    const request = plan?.requests.shift();
    if (!cell && !request) {
      if (plan) {
        this.probeCapture = undefined;
      }
      return;
    }
    const target = cell ? inspection?.view : request!.view;
    const shown = target === undefined ? undefined : publishedViewOutput(accepted, commit.outputs, target);
    const output =
      shown && (cell || fieldRefKey(shown.output) === fieldRefKey(request!.output))
        ? shown.output
        : undefined;
    const outputDescriptor = shown?.descriptor;
    if (target === undefined || !output || !outputDescriptor) {
      if (plan && !plan.requests.length) {
        this.probeCapture = undefined;
      }
      void this.capture();
      return;
    }
    const cellKey = this.cellGeometryKey,
      geometryRevision = this.cellGeometryRevision;
    const pointCurrent =
      !!request && request.pointIndex !== null && plan!.revision.point === this.probeRevision.point;
    const lineCurrent =
      !!request && request.lineIndices !== null && plan!.revision.line === this.probeRevision.line;
    if (
      request &&
      ((!pointCurrent && !lineCurrent) ||
        request.latticeId !== outputDescriptor.lattice.id ||
        request.generation.session !== commit.generation.session ||
        request.generation.document !== commit.generation.document)
    ) {
      if (!plan!.requests.length) {
        this.probeCapture = undefined;
      }
      void this.capture();
      return;
    }
    const policyRevision = host.policyRevision(target, output);
    const cellIntent = JSON.stringify([accepted.experiments.active, inspection, policyRevision]);
    const cellCurrent = () => {
      const workspace = host.workspace();
      return (
        this.cellGeometryKey === cellKey &&
        this.cellGeometryRevision === geometryRevision &&
        cellIntent ===
          JSON.stringify([
            workspace.experiments.active,
            workspace.modes[workspace.experiments.active].inspectedCell,
            host.policyRevision(target, output),
          ])
      );
    };
    const token = {};
    this.probeRead = token;
    this.preferProbeCapture = !!cell;
    this.preferRows = !cell;
    try {
      if (cell) {
        const policy = subjectPolicy(shown!.view);
        if (!policy) {
          throw Error('No accepted scalar policy for inspection');
        }
        const captured = await host.observe({
          kind: 'cell',
          view: target,
          output,
          latticeId: outputDescriptor.lattice.id,
          policyRevision,
          geometryRevision,
          cell,
          ambiguity: policy.ambiguity,
          thresholdPolicy: { kind: 'effective' },
        });
        host.recordReadback('cell', captured.readbackMs, captured.time);
        if (host.disposed() || host.replacementPending() || !cellCurrent()) {
          return;
        }
        this.acceptCell(captured, cell);
      } else {
        const captured = await host.observe({
          kind: 'samples',
          view: target,
          points: request!.points,
          output,
          latticeId: outputDescriptor.lattice.id,
          policyRevision,
          geometryRevision: Math.max(plan!.revision.point, plan!.revision.line),
        });
        host.recordReadback('probe', captured.readbackMs, captured.time);
        if (host.disposed() || host.replacementPending() || this.probeCapture !== plan) {
          return;
        }
        this.acceptProbeSamples(captured, plan!, target, output, pointCurrent, lineCurrent);
      }
    } catch (error) {
      if (
        !host.disposed() &&
        !host.replacementPending() &&
        (cell ? cellCurrent() : this.probeCapture === plan)
      ) {
        host.reportFailure(
          messageOf(error),
          cell ? 'Cell inspection unavailable' : 'Probe measurements unavailable',
        );
      }
    } finally {
      if (plan && this.probeCapture === plan && !plan.requests.length) {
        this.probeCapture = undefined;
      }
      if (this.probeRead === token) {
        this.probeRead = undefined;
      }
      host.captureValueLabels();
      void this.capture();
    }
  }
  /** The `readValueAt` read, resolved through the probe plan so it takes the value a probe there would show. */
  private async readValue(commit: FieldSessionCommit) {
    const { host } = this,
      request = this.pendingValue!,
      requestedView = activeView(host.workspace(), request.view),
      accepted = host.acceptedWorkspace(),
      probes: ProbeWorkspace = {
        point: { view: request.view, position: request.position },
        line: null,
        recording: false,
      };
    this.pendingValue = undefined;
    const shown = publishedViewOutput(accepted, commit.outputs, request.view, request.source);
    const gather =
      host.replacementPending() || !shown || kindOf(shown.output) !== 'scalar' || !shown.descriptor
        ? undefined
        : planFieldProbes({
            probes,
            viewOutput: (view) => publishedViewOutput(accepted, commit.outputs, view, request.source),
            outputs: commit.outputs,
            generation: commit.generation,
            time: commit.time,
          }).requests[0];
    if (!gather) {
      request.resolve(null);
      void this.capture();
      return;
    }
    const token = {};
    this.probeRead = token;
    let value: number | null = null;
    try {
      const captured = await host.observe({
        kind: 'samples',
        ...(request.source ? { source: request.source } : {}),
        view: request.view,
        points: gather.points,
        output: gather.output,
        latticeId: gather.latticeId,
        policyRevision: host.policyRevision(request.view, gather.output),
        geometryRevision: this.probeRevision.point,
      });
      host.recordReadback('probe', captured.readbackMs, captured.time);
      if (captured.kind !== 'samples') {
        throw Error('Value read requires captured samples');
      }
      const current = host.commit();
      const now =
        request.source === 'threshold'
          ? publishedViewOutput(host.workspace(), current?.outputs, request.view, request.source)
          : undefined;
      if (
        host.disposed() ||
        host.replacementPending() ||
        (request.source === 'threshold' &&
          (!now?.descriptor ||
            current?.generation.session !== captured.generation.session ||
            current?.generation.document !== captured.generation.document ||
            now.view !== requestedView ||
            fieldRefKey(now.output) !== fieldRefKey(captured.output) ||
            now.descriptor.lattice.id !== captured.latticeId ||
            host.policyRevision(request.view, now.output) !== captured.policyRevision))
      ) {
        // Resolves null below.
      } else if (
        !host.workspace().playback.playing &&
        !sameFieldGeneration(captured.generation, host.commit()!.generation)
      ) {
        // A paused scene waits for a read of its current generation.
        this.pendingValue ??= request;
        return;
      } else {
        const input = {
          probes,
          viewOutput: (id: number) => (id === request.view ? { output: gather.output, grid: '' } : undefined),
          outputs: [{ descriptor: captured.descriptor, grid: '' }],
          generation: captured.generation,
          time: captured.time,
        };
        const rebound = planFieldProbes(input).requests.find(
          (entry) => fieldRefKey(entry.output) === fieldRefKey(gather.output),
        );
        if (rebound) {
          const resolved = planFieldProbes({
            ...input,
            gathered: { request: rebound, result: { ...captured, kind: 'gather' } },
          });
          value = resolved.acceptedGather ? (resolved.pointReading?.value ?? null) : null;
        }
      }
    } catch (error) {
      const viewChanged =
        request.source === 'threshold' && activeView(host.workspace(), request.view) !== requestedView;
      if (!host.disposed() && !host.replacementPending() && !viewChanged) {
        host.reportFailure(messageOf(error), 'Probe measurements unavailable');
      }
    } finally {
      if (this.probeRead === token) {
        this.probeRead = undefined;
      }
      if (this.pendingValue !== request) {
        request.resolve(value);
      }
      host.captureValueLabels();
      void this.capture();
    }
  }
  /**
   * One point read of the probe's view with contributionsAt, taking the same turn as probe and cell reads. A
   * reading whose probe moved, changed output or was cleared meanwhile is dropped, as probe reads are.
   */
  private async readContributions(commit: FieldSessionCommit) {
    const { host } = this,
      accepted = host.acceptedWorkspace(),
      point = accepted.probes.point,
      shown = point && publishedViewOutput(accepted, commit.outputs, point.view);
    if (!point || !shown?.descriptor || kindOf(shown.output) !== 'scalar') {
      this.pointContributions.value = null;
      void this.capture();
      return;
    }
    const revision = this.probeRevision.point,
      token = {};
    this.probeRead = token;
    try {
      const captured = await host.observe({
        kind: 'samples',
        view: point.view,
        points: [point.position],
        contributionsAt: 0,
        output: shown.output,
        latticeId: shown.descriptor.lattice.id,
        policyRevision: host.policyRevision(point.view, shown.output),
        geometryRevision: revision,
      });
      host.recordReadback('contributions', captured.readbackMs, captured.time);
      if (host.disposed() || host.replacementPending() || revision !== this.probeRevision.point) {
        return;
      }
      if (captured.kind !== 'samples') {
        throw Error('Contributions read requires captured samples');
      }
      if (
        !host.workspace().playback.playing &&
        !sameFieldGeneration(captured.generation, host.commit()!.generation)
      ) {
        this.pendingContributions = true;
        return;
      }
      this.pointContributions.value = captured.contributions ?? null;
    } catch (error) {
      if (!host.disposed() && !host.replacementPending() && revision === this.probeRevision.point) {
        host.reportFailure(messageOf(error), 'Probe measurements unavailable');
      }
    } finally {
      if (this.probeRead === token) {
        this.probeRead = undefined;
      }
      host.captureValueLabels();
      void this.capture();
    }
  }
  private acceptCell(captured: FieldSessionCapturedObservation, cell: readonly [number, number]) {
    if (captured.kind !== 'cell') {
      throw Error('Cell inspection requires a captured cell');
    }
    if (
      !this.host.workspace().playback.playing &&
      !sameFieldGeneration(captured.generation, this.host.commit()!.generation)
    ) {
      this.pendingCell = cell;
      return;
    }
    this.cell.value = captured;
  }
  private acceptProbeSamples(
    captured: FieldSessionCapturedObservation,
    plan: ProbeCapture,
    view: number,
    output: FieldRef,
    pointCurrent: boolean,
    lineCurrent: boolean,
  ) {
    if (captured.kind !== 'samples') {
      throw Error('Probe capture requires captured samples');
    }
    if (
      !this.host.workspace().playback.playing &&
      !sameFieldGeneration(captured.generation, this.host.commit()!.generation)
    ) {
      this.pendingProbes.point ||= pointCurrent;
      this.pendingProbes.line ||= lineCurrent;
      return;
    }
    // Rebuild the existing plan at the capture's clock; never relabel an older result as the latest tick.
    const input = {
      probes: plan.probes,
      viewOutput: (id: number) => (id === view ? { output, grid: '' } : undefined),
      outputs: [{ descriptor: captured.descriptor, grid: '' }],
      generation: captured.generation,
      time: captured.time,
      pointHistory: this.pointHistory.value,
    };
    const rebound = planFieldProbes(input).requests.find(
      (entry) => fieldRefKey(entry.output) === fieldRefKey(output),
    );
    if (!rebound) {
      return;
    }
    const resolved = planFieldProbes({
      ...input,
      gathered: { request: rebound, result: { ...captured, kind: 'gather' } },
    });
    if (resolved.acceptedGather) {
      if (pointCurrent && plan.revision.point === this.probeRevision.point) {
        this.pointReading.value = resolved.pointReading;
      }
      if (lineCurrent && plan.revision.line === this.probeRevision.line) {
        this.acceptLine(resolved.lineReading);
      }
    }
  }
}
