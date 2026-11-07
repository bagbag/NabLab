import { signal } from '@preact/signals';

import { sameFieldGeneration } from '../model/field-generation';
import { fieldRefKey, type FieldRef } from '../model/field-output';
import { requestedAnalysisSamples, type MainWorkspace, type ProbeWorkspace } from '../model/field-workspace';
import { appendScalarObservation, type ScalarObservation } from '../model/scalar-probes';
import type {
  FieldSessionCapturedObservation,
  FieldSessionCell,
  FieldSessionObservationStamp,
  FieldSessionObserveSpec,
  FieldSessionCommit,
  FieldSessionRecordingEvent,
} from '../runtime/field-session';
import { planFieldProbes, type FieldProbePlan, type FieldProbeRequest } from './field-probe-plan';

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
  policyRevision: (output: FieldRef) => number;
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
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Owns transient observations of the accepted field: probe readings, cell inspection and the point
 * recording consumer. Probe and cell captures alternate through one read so neither starves the other.
 * Each revision here guards a role-specific intent that can change at an unchanged field generation.
 */
export class ProbeCoordinator {
  readonly pointReading = signal<ScalarObservation | null>(null);
  readonly lineReading = signal<FieldProbePlan['lineReading']>(null);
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
  private pendingProbes = { point: false, line: false };
  private probeCapture: ProbeCapture | undefined;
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
      [workspace.probes.point, workspace.probes.line].some(
        (probe) =>
          probe?.output.kind === 'scalar' &&
          host
            .commit()
            ?.outputs.some(({ descriptor }) => fieldRefKey(descriptor.ref) === fieldRefKey(probe.output)),
      )
    );
  }
  /** Starting a recording takes one reading now rather than waiting for its first sample. */
  noteProbesIntent(previous: ProbeWorkspace, next: ProbeWorkspace) {
    if (!previous.recording && next.recording && next.point?.output.kind === 'scalar') {
      this.pendingProbes.point = true;
    }
  }
  requestCapture() {
    const { probes } = this.host.workspace();
    this.pendingProbes.point ||= probes.point?.output.kind === 'scalar';
    this.pendingProbes.line ||= probes.line?.output.kind === 'scalar';
  }
  /** Forgets readings and history. The controller queues the session-side recording reset. */
  clear() {
    this.probeRevision.point++;
    this.probeRevision.line++;
    this.probeCapture = undefined;
    this.pendingProbes = { point: false, line: false };
    this.pointReading.value = null;
    this.lineReading.value = null;
    this.pointHistory.value = [];
    this.recordingConsumerStream = undefined;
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
    return point ? JSON.stringify([fieldRefKey(point.output), point.position]) : undefined;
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
    const point = this.host.workspace().probes.point;
    if (!point) {
      return undefined;
    }
    const pointDescriptor = this.host
      .commit()
      ?.outputs.find(
        ({ descriptor }) => fieldRefKey(descriptor.ref) === fieldRefKey(point.output),
      )?.descriptor;
    return JSON.stringify([fieldRefKey(point.output), point.position, pointDescriptor ?? null]);
  }
  private recordingSelectionMatches(stream: FieldSessionRecordingEvent['stream']): boolean {
    const point = this.host.workspace().probes.point;
    if (
      !point ||
      fieldRefKey(point.output) !== fieldRefKey(stream.output) ||
      point.position[0] !== stream.point[0] ||
      point.position[1] !== stream.point[1]
    ) {
      return false;
    }
    const pointDescriptor = this.host
      .commit()
      ?.outputs.find(
        ({ descriptor }) => fieldRefKey(descriptor.ref) === fieldRefKey(point.output),
      )?.descriptor;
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
      stream.output.kind !== 'scalar' ||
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
      const probeDescriptor =
        probe &&
        commit?.outputs.find(({ descriptor }) => fieldRefKey(descriptor.ref) === fieldRefKey(probe.output))
          ?.descriptor;
      const key = probe
        ? JSON.stringify([
            workspace.experiments.active,
            commit && [commit.generation.session, commit.generation.document],
            fieldRefKey(probe.output),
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
        this.pendingProbes[role] = probe?.output.kind === 'scalar';
        // A source edit re-reads and keeps the last reading; a moved probe or another output or scene drops it.
        const held = JSON.stringify([
          workspace.experiments.active,
          commit?.generation.session,
          probe && fieldRefKey(probe.output),
          probe && ('position' in probe ? probe.position : [probe.start, probe.end]),
        ]);
        if (held === this.heldProbes[role]) {
          continue;
        }
        this.heldProbes[role] = held;
        if (role === 'point') {
          this.pointReading.value = null;
        } else {
          this.lineReading.value = null;
        }
      }
    }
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
    const plan = planFieldProbes({
      probes: selected,
      outputs: commit.outputs,
      generation: commit.generation,
      time: commit.time,
    });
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
    const request = workspace.modes[workspace.experiments.active].inspectedCell;
    const policy =
      request &&
      workspace.scalarPolicies.find(({ output }) => fieldRefKey(output) === fieldRefKey(request.output));
    return JSON.stringify([
      workspace.experiments.active,
      request,
      requestedAnalysisSamples(workspace),
      policy?.threshold,
      policy?.ambiguity,
    ]);
  }
  reconcileInspection() {
    const { host } = this,
      workspace = host.workspace(),
      commit = host.commit();
    const request = workspace.modes[workspace.experiments.active].inspectedCell;
    const requested =
      request &&
      commit?.outputs.find(({ descriptor }) => fieldRefKey(descriptor.ref) === fieldRefKey(request.output));
    const policy =
      request &&
      workspace.scalarPolicies.find(({ output }) => fieldRefKey(output) === fieldRefKey(request.output));
    if (!commit || !request || !requested || !policy) {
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
      host.policyRevision(request.output),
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
    const frame = JSON.stringify([commit.generation, key, workspace.camera, workspace.fixedGrid]);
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
    this.prepareProbeCapture();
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
    const output = cell ? inspection?.output : request!.output;
    const outputDescriptor = commit.outputs.find(
      ({ descriptor }) => output && fieldRefKey(descriptor.ref) === fieldRefKey(output),
    )?.descriptor;
    if (!output || !outputDescriptor) {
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
    const policyRevision = host.policyRevision(output);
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
            host.policyRevision(output),
          ])
      );
    };
    const token = {};
    this.probeRead = token;
    this.preferProbeCapture = !!cell;
    try {
      if (cell) {
        const policy = accepted.scalarPolicies.find(
          (entry) => fieldRefKey(entry.output) === fieldRefKey(output),
        );
        if (!policy) {
          throw Error('No accepted scalar policy for inspection');
        }
        const captured = await host.observe({
          kind: 'cell',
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
        this.acceptProbeSamples(captured, plan!, output, pointCurrent, lineCurrent);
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
      outputs: [{ descriptor: captured.descriptor }],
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
        this.lineReading.value = resolved.lineReading;
      }
    }
  }
}
