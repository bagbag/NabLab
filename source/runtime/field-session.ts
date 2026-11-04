import type { FieldDocument } from '../model/field-document';
import type { FieldEditOperation } from '../model/field-edits';
import { sameFieldGeneration, type FieldGeneration } from '../model/field-generation';
import { fieldRefKey, validateFieldRef, type FieldRef } from '../model/field-output';
import type { MainWorkspace } from '../model/field-workspace';
import { measuredViewRaster, type ViewRaster } from '../model/view-transform';
import { CustomInputSupervisor } from './custom-supervisor';
import ExecutionWorker from './field-execution-worker.ts?worker';
import type {
  FieldSessionCapabilities,
  FieldSessionGpuTimingSample,
  FieldSessionCell,
  FieldSessionCommand,
  FieldSessionCommit,
  FieldSessionFrameSubmitted,
  FieldSessionPublication,
  FieldSessionRecordingResetResult,
  FieldScalarPolicyUpdate,
  FieldCustomCodeGrant,
  FieldSessionFailure,
  FieldSessionObservation,
  FieldSessionObserveSpec,
  FieldSessionCapturedObservation,
  FieldSessionRecordingEvent,
  FieldSessionReply,
  FieldSessionRequest,
  FieldSessionWorkspaceResult,
  FieldSurfaceId,
  FieldSubmittedView,
} from './field-session-protocol';
import type { FieldGpuScalarFrameIdentity, FieldGpuScalarFrameObservation } from './field-webgpu-queries';
import type { WorldCursor } from './spatial-state';

export class FieldSessionError extends Error {
  constructor(
    readonly code: FieldSessionFailure['code'],
    message: string,
  ) {
    super(message);
    this.name = 'FieldSessionError';
  }
}
export type FieldSessionEvent =
  | Readonly<{ kind: 'view-submitted'; view: FieldSubmittedView }>
  | Readonly<{ kind: 'gpu-timing'; sample: FieldSessionGpuTimingSample }>
  | Readonly<{ kind: 'commit'; commit: FieldSessionCommit }>
  | Readonly<{ kind: 'frame-submitted'; frame: FieldSessionFrameSubmitted }>
  | FieldSessionRecordingEvent
  | Readonly<{
      kind: 'scalar-controls';
      observation: FieldGpuScalarFrameObservation;
      readbackMs?: number;
    }>
  | Readonly<{
      kind: 'scalar-controls-error';
      identity: FieldGpuScalarFrameIdentity;
      revision: number;
      failure: FieldSessionFailure;
    }>
  | Readonly<{ kind: 'workspace'; workspace: FieldSessionWorkspaceResult }>
  | Readonly<{ kind: 'error' | 'context-lost'; failure: FieldSessionFailure; generation: FieldGeneration }>;
export type FieldSessionOptions = Readonly<{
  onEvent?: (event: FieldSessionEvent) => void;
  customTimeoutMs?: number;
}>;
type Result =
  | FieldSessionPublication
  | FieldSessionObservation
  | FieldSessionCell
  | FieldSessionWorkspaceResult
  | FieldSessionRecordingResetResult;
type Pending = {
  id?: number;
  command: FieldSessionCommand;
  expected: FieldGeneration;
  resolve: (result: Result) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  limit: ReturnType<typeof setTimeout>;
};
type PendingView = {
  surface: FieldSurfaceId;
  resolve: () => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};
type PendingObservation = {
  basisDocument: number;
  spec: FieldSessionObserveSpec;
  resolve: (observation: FieldSessionCapturedObservation) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};
// A command fails after this much silence from the worker; `busy` replies re-arm it.
const commandSilenceMs = 15000;
// A command fails this long after it starts, however often the worker reports busy.
const commandLimitMs = 120000;
const commandTimeoutFailure = {
  code: 'execution',
  message: 'Field execution stopped responding; reload the surface and explicitly reset the recipe',
} as const;
// The worker owns one full capture map at a time; mutation requests remain independent.
const maxPendingObservations = 1;
const finiteFloat32 = (value: number) =>
  Number.isFinite(value) && Number.isFinite(Math.fround(value)) && (value === 0 || Math.fround(value) !== 0);

function freezeRecordingValue<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) {
      freezeRecordingValue(child);
    }
    Object.freeze(value);
  }
  return value;
}
let nextSession = 0;

/** Main owns intent and watchdogs; the execution worker alone publishes scene state. */
export class FieldSession {
  readonly ready: Promise<FieldSessionCapabilities>;
  private readonly session = ++nextSession;
  private worker: Worker | undefined;
  private supervisor: CustomInputSupervisor;
  private connection = 0;
  private sequence = 0;
  private disposed = false;
  private generation: FieldGeneration = { session: this.session, document: 0, tick: 0 };
  private pending: Pending | undefined;
  private readonly views = new Map<number, PendingView>();
  private readonly observations = new Map<number, PendingObservation>();
  private readonly rasterRevisions = new Map<FieldSurfaceId, number>();
  private readyResolve!: (value: FieldSessionCapabilities) => void;
  private readyReject!: (reason: Error) => void;
  private readyTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    canvas: HTMLCanvasElement,
    private readonly options: FieldSessionOptions = {},
  ) {
    const timeout = options.customTimeoutMs ?? 2000;
    if (!Number.isFinite(timeout) || timeout <= 0 || timeout > 10000) {
      throw new FieldSessionError(
        'capability',
        'Custom timeout must be greater than zero and at most 10000 ms',
      );
    }
    if (typeof canvas.transferControlToOffscreen !== 'function') {
      throw new FieldSessionError('capability', 'OffscreenCanvas transfer is required');
    }
    this.ready = new Promise((resolve, reject) => {
      this.readyResolve = resolve;
      this.readyReject = reject;
    });
    void this.ready.catch(() => undefined);
    this.supervisor = this.createSupervisor();
    try {
      this.worker = new ExecutionWorker();
      this.worker.onmessage = (event: MessageEvent<FieldSessionReply>) => this.receive(event.data);
      this.worker.onerror = (event) => {
        event.preventDefault();
        this.fail({ code: 'execution', message: event.message || 'Field execution worker crashed' });
      };
      this.worker.onmessageerror = () =>
        this.fail({ code: 'execution', message: 'Field execution reply could not be read' });
      const surface = canvas.transferControlToOffscreen();
      this.send({ kind: 'init', session: this.session, canvas: surface }, [surface]);
      this.readyTimer = setTimeout(
        () =>
          this.fail({
            code: 'capability',
            message: 'GPU initialization timed out; use a fresh canvas to retry',
          }),
        15000,
      );
    } catch (error) {
      this.shutdown(
        new FieldSessionError(
          'capability',
          `Field bootstrap failed: ${error instanceof Error ? error.message : String(error)}; use a fresh canvas to retry`,
        ),
      );
    }
  }

  replace(
    document: FieldDocument,
    workspace: MainWorkspace,
    activateCustomCode: boolean,
    customCodeGrants?: readonly FieldCustomCodeGrant[],
  ): Promise<FieldSessionCommit> {
    return this.command({
      kind: 'replace',
      document,
      workspace,
      activateCustomCode,
      ...(customCodeGrants ? { customCodeGrants } : {}),
    });
  }
  edit(
    operations: readonly FieldEditOperation[],
    activateCustomCode = false,
    workspace?: MainWorkspace,
    customCodeGrants?: readonly FieldCustomCodeGrant[],
    spatialReplay?: 'restart-affected',
    policyUpdates?: readonly FieldScalarPolicyUpdate[],
  ): Promise<FieldSessionCommit> {
    return this.command({
      kind: 'edit',
      operations,
      activateCustomCode,
      ...(customCodeGrants ? { customCodeGrants } : {}),
      ...(workspace ? { workspace } : {}),
      ...(spatialReplay ? { spatialReplay } : {}),
      ...(policyUpdates?.length ? { policyUpdates } : {}),
    });
  }
  advance(ticks = 1, cursor?: WorldCursor): Promise<FieldSessionPublication> {
    return this.command({ kind: 'advance', ticks, ...(cursor ? { cursor } : {}) });
  }
  setWorkspace(
    workspace: MainWorkspace,
    policyUpdates?: readonly FieldScalarPolicyUpdate[],
  ): Promise<FieldSessionWorkspaceResult> {
    return this.command({
      kind: 'workspace',
      workspace,
      ...(policyUpdates?.length ? { policyUpdates } : {}),
    });
  }
  gather(
    output: FieldRef,
    latticeId: number,
    points: readonly (readonly [number, number])[],
  ): Promise<FieldSessionObservation> {
    return this.command({ kind: 'gather', output, latticeId, points });
  }
  gatherNodes(
    output: FieldRef,
    latticeId: number,
    points: readonly (readonly [number, number])[],
  ): Promise<FieldSessionObservation> {
    return this.command({ kind: 'gather', output, latticeId, points, coordinates: 'lattice' });
  }
  inspectCell(
    output: FieldRef,
    latticeId: number,
    cell: readonly [number, number],
    threshold: number,
    ambiguity: 'center' | 'high' | 'low',
  ): Promise<FieldSessionCell> {
    return this.command({ kind: 'inspect-cell', output, latticeId, cell, threshold, ambiguity });
  }
  async observe(spec: FieldSessionObserveSpec): Promise<FieldSessionCapturedObservation> {
    this.alive();
    const snapshot = structuredClone(spec),
      basisDocument = this.generation.document;
    let validOutput = false;
    if (snapshot && typeof snapshot === 'object') {
      try {
        validateFieldRef(snapshot.output);
        validOutput = true;
      } catch {
        // Rejected below as a request validation error.
      }
    }
    if (
      !snapshot ||
      typeof snapshot !== 'object' ||
      !['samples', 'cell'].includes(snapshot.kind) ||
      !validOutput ||
      !Number.isSafeInteger(snapshot.latticeId) ||
      snapshot.latticeId < 0 ||
      !Number.isSafeInteger(snapshot.policyRevision) ||
      snapshot.policyRevision < 0 ||
      !Number.isSafeInteger(snapshot.geometryRevision) ||
      snapshot.geometryRevision < 0 ||
      (snapshot.kind === 'samples' &&
        (!Array.isArray(snapshot.points) ||
          !['world', 'lattice'].includes(snapshot.coordinates) ||
          snapshot.points.some(
            (point) =>
              !Array.isArray(point) ||
              point.length !== 2 ||
              !point.every((value) =>
                snapshot.coordinates === 'world'
                  ? finiteFloat32(value)
                  : Number.isSafeInteger(value) && value >= 0,
              ),
          ))) ||
      (snapshot.kind === 'cell' &&
        (!Array.isArray(snapshot.cell) ||
          snapshot.cell.length !== 2 ||
          !snapshot.cell.every((value) => Number.isSafeInteger(value) && value >= 0) ||
          !['center', 'high', 'low'].includes(snapshot.ambiguity) ||
          !snapshot.thresholdPolicy ||
          !['effective', 'explicit'].includes(snapshot.thresholdPolicy.kind) ||
          (snapshot.thresholdPolicy.kind === 'explicit' &&
            !finiteFloat32(snapshot.thresholdPolicy.threshold))))
    ) {
      throw new FieldSessionError('observation', 'Invalid field observation request');
    }
    await this.ready;
    this.alive();
    if (this.observations.size >= maxPendingObservations) {
      throw new FieldSessionError('busy', 'Field observation capacity is full');
    }
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.settleObservation(
          id,
          undefined,
          new FieldSessionError('observation', 'Field observation stopped responding'),
        );
      }, 15000);
      this.observations.set(id, { basisDocument, spec: snapshot, resolve, reject, timer });
      try {
        this.send({ kind: 'observe', session: this.session, id, basisDocument, spec: snapshot });
      } catch (error) {
        this.settleObservation(id, undefined, error instanceof Error ? error : Error(String(error)));
      }
    });
  }

  async attachView(surface: FieldSurfaceId, canvas: HTMLCanvasElement): Promise<void> {
    await this.ready;
    this.alive();
    const transferred = canvas.transferControlToOffscreen();
    return this.viewCommand(surface, (id) =>
      this.send({ kind: 'attach-view', session: this.session, id, surface, canvas: transferred }, [
        transferred,
      ]),
    );
  }
  async detachView(surface: FieldSurfaceId): Promise<void> {
    await this.ready;
    this.alive();
    return this.viewCommand(surface, (id) =>
      this.send({ kind: 'detach-view', session: this.session, id, surface }),
    );
  }
  async resizeView(
    surface: FieldSurfaceId,
    size: ViewRaster | number,
    heightCss?: number,
    dpr?: number,
  ): Promise<void> {
    if (
      typeof size === 'number' &&
      ![size, heightCss, dpr].every(
        (value) => typeof value === 'number' && Number.isFinite(value) && value > 0,
      )
    ) {
      throw new FieldSessionError('view', 'View dimensions and DPR must be positive and finite');
    }
    const raster = typeof size === 'number' ? measuredViewRaster(size, heightCss!, dpr!) : { ...size };
    if (
      ![raster.cssWidth, raster.cssHeight].every((value) => Number.isFinite(value) && value > 0) ||
      ![raster.width, raster.height].every((value) => Number.isSafeInteger(value) && value > 0)
    ) {
      throw new FieldSessionError(
        'view',
        'View raster requires positive CSS and integer physical dimensions',
      );
    }
    const revision = (this.rasterRevisions.get(surface) ?? 0) + 1;
    this.rasterRevisions.set(surface, revision);
    await this.ready;
    this.alive();
    this.send({ kind: 'resize-view', session: this.session, surface, revision, raster });
  }
  /** A hidden surface keeps its attachment and raster but is not planned, so it costs no GPU time. */
  async setViewVisible(surface: FieldSurfaceId, visible: boolean): Promise<void> {
    await this.ready;
    this.alive();
    this.send({ kind: 'set-view-visible', session: this.session, surface, visible });
  }
  private viewCommand(surface: FieldSurfaceId, send: (id: number) => void): Promise<void> {
    if ([...this.views.values()].some((view) => view.surface === surface)) {
      return Promise.reject(new FieldSessionError('busy', 'View attachment is already pending'));
    }
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.views.delete(id);
        reject(new FieldSessionError('view', 'View attachment stopped responding'));
      }, 15000);
      this.views.set(id, { surface, resolve, reject, timer });
      try {
        send(id);
      } catch (error) {
        this.settleView(id, error instanceof Error ? error : Error(String(error)));
      }
    });
  }
  private alive(): void {
    if (this.disposed) {
      throw new FieldSessionError('disposed', 'Field session is disposed');
    }
  }
  private createSupervisor(): CustomInputSupervisor {
    return new CustomInputSupervisor((failure) => {
      if (!this.disposed) {
        this.send({
          kind: 'custom-failure',
          session: this.session,
          connection: this.connection,
          message: failure.message,
        });
      }
    }, this.options.customTimeoutMs ?? 2000);
  }
  private send(request: FieldSessionRequest, transfer: Transferable[] = []): void {
    this.worker!.postMessage(request, transfer);
  }
  private emit(event: FieldSessionEvent): void {
    try {
      this.options.onEvent?.(event);
    } catch (error) {
      console.error('Field session observer failed', error);
    }
  }
  private async command<T extends Result>(command: FieldSessionCommand): Promise<T> {
    this.alive();
    if (this.pending) {
      throw new FieldSessionError(
        'busy',
        'Field session is busy; coalesce intent until the active command settles',
      );
    }
    const snapshot = structuredClone(command),
      basis = { ...this.generation };
    let pending!: Pending;
    const result = new Promise<Result>((resolve, reject) => {
      const timer = this.armCommandSilence(),
        limit = setTimeout(() => this.fail(commandTimeoutFailure), commandLimitMs);
      pending = {
        command: snapshot,
        expected: {
          session: this.session,
          document: basis.document + (command.kind === 'replace' || command.kind === 'edit' ? 1 : 0),
          tick:
            command.kind === 'replace' ? 0 : basis.tick + (command.kind === 'advance' ? command.ticks : 0),
        },
        resolve,
        reject,
        timer,
        limit,
      };
      this.pending = pending;
    });
    void this.ready.then(
      () => {
        if (this.disposed || this.pending !== pending) {
          return;
        }
        const id = ++this.sequence;
        pending.id = id;
        try {
          this.send({ kind: 'command', session: this.session, id, basis, command: snapshot });
        } catch (error) {
          this.settle(undefined, error instanceof Error ? error : Error(String(error)));
        }
      },
      (error) => {
        if (this.pending === pending) {
          this.settle(undefined, error);
        }
      },
    );
    return result as Promise<T>;
  }
  private armCommandSilence(): ReturnType<typeof setTimeout> {
    return setTimeout(() => this.fail(commandTimeoutFailure), commandSilenceMs);
  }
  resetRecording(): Promise<FieldSessionRecordingResetResult> {
    return this.command({ kind: 'reset-recording' });
  }
  setProfiling(enabled: boolean): void {
    this.alive();
    this.send({ kind: 'request-profiling', session: this.session, enabled });
  }
  private settle(result?: Result, error?: Error): void {
    const pending = this.pending;
    this.pending = undefined;
    if (!pending) {
      return;
    }
    clearTimeout(pending.timer);
    clearTimeout(pending.limit);
    if (error) {
      pending.reject(error);
    } else {
      pending.resolve(result!);
    }
  }
  private settleView(id: number, error?: Error): void {
    const view = this.views.get(id);
    if (!view) {
      return;
    }
    clearTimeout(view.timer);
    this.views.delete(id);
    if (error) {
      view.reject(error);
    } else {
      view.resolve();
    }
  }
  private settleObservation(id: number, observation?: FieldSessionCapturedObservation, error?: Error): void {
    const pending = this.observations.get(id);
    if (!pending) {
      return;
    }
    clearTimeout(pending.timer);
    this.observations.delete(id);
    if (error) {
      pending.reject(error);
    } else {
      pending.resolve(observation!);
    }
  }
  private matchesObservation(
    observation: FieldSessionCapturedObservation,
    id: number,
    pending: PendingObservation,
  ): boolean {
    try {
      const { spec } = pending;
      if (
        observation.captureId !== id ||
        observation.generation.session !== this.session ||
        observation.generation.document !== pending.basisDocument ||
        !Number.isFinite(observation.time) ||
        observation.time < 0 ||
        observation.kind !== spec.kind ||
        observation.latticeId !== spec.latticeId ||
        observation.policyRevision !== spec.policyRevision ||
        observation.geometryRevision !== spec.geometryRevision ||
        fieldRefKey(observation.output) !== fieldRefKey(spec.output) ||
        fieldRefKey(observation.descriptor.ref) !== fieldRefKey(spec.output) ||
        observation.descriptor.lattice.id !== spec.latticeId
      ) {
        return false;
      }
      if (spec.kind === 'samples') {
        return (
          observation.kind === 'samples' &&
          Array.isArray(observation.samples) &&
          observation.samples.length === spec.points.length
        );
      }
      return (
        observation.kind === 'cell' &&
        Array.isArray(observation.cell) &&
        observation.cell.length === 2 &&
        observation.cell[0] === spec.cell[0] &&
        observation.cell[1] === spec.cell[1] &&
        observation.ambiguity === spec.ambiguity &&
        finiteFloat32(observation.threshold) &&
        (spec.thresholdPolicy.kind !== 'explicit' ||
          observation.threshold === Math.fround(spec.thresholdPolicy.threshold))
      );
    } catch {
      return false;
    }
  }
  private matchesResult(result: Result, pending: Pending): boolean {
    if (!sameFieldGeneration(result.generation, pending.expected)) {
      return false;
    }
    const command = pending.command;
    if (command.kind === 'gather' || command.kind === 'inspect-cell') {
      if (result.kind !== (command.kind === 'gather' ? 'gather' : 'cell')) {
        return false;
      }
      if (result.kind !== 'gather' && result.kind !== 'cell') {
        return false;
      }
      return (
        result.latticeId === command.latticeId &&
        fieldRefKey(result.output) === fieldRefKey(command.output) &&
        (command.kind !== 'inspect-cell' ||
          (result.kind === 'cell' &&
            result.threshold === command.threshold &&
            result.ambiguity === command.ambiguity &&
            result.cell[0] === command.cell[0] &&
            result.cell[1] === command.cell[1]))
      );
    }
    if (command.kind === 'advance') {
      return result.kind === 'commit' || result.kind === 'frame-submitted';
    }
    if (command.kind === 'reset-recording') {
      return (
        result.kind === 'recording-reset' &&
        Number.isSafeInteger(result.retiredThroughStreamId) &&
        result.retiredThroughStreamId >= 0
      );
    }
    return result.kind === (command.kind === 'workspace' ? 'workspace' : 'commit');
  }
  private receive(reply: FieldSessionReply): void {
    if (this.disposed || !reply || reply.session !== this.session) {
      return;
    }
    if (reply.kind === 'view-submitted') {
      if (reply.view.generation.session === this.session) {
        this.emit({ kind: 'view-submitted', view: reply.view });
      }
      return;
    }
    if (reply.kind === 'gpu-timing') {
      const sampleSession = reply.sample.stamp?.generation.session;
      if (sampleSession === undefined || sampleSession === this.session) {
        this.emit({ kind: 'gpu-timing', sample: reply.sample });
      }
      return;
    }
    if (reply.kind === 'ready') {
      clearTimeout(this.readyTimer);
      this.readyResolve(reply.capabilities);
      return;
    }
    if (reply.kind === 'init-error') {
      this.fail(reply.failure);
      return;
    }
    if (reply.kind === 'context-lost') {
      this.emit({ kind: 'context-lost', failure: reply.failure, generation: reply.generation });
      this.fail(reply.failure);
      return;
    }
    if (reply.kind === 'disposed') {
      return;
    }
    if (reply.kind === 'scalar-controls') {
      if (reply.observation.identity.generation.session === this.session) {
        this.emit({
          kind: 'scalar-controls',
          observation: reply.observation,
          ...(reply.readbackMs === undefined ? {} : { readbackMs: reply.readbackMs }),
        });
      }
      return;
    }
    if (reply.kind === 'scalar-controls-error') {
      if (reply.identity.generation.session === this.session) {
        this.emit({
          kind: 'scalar-controls-error',
          identity: reply.identity,
          revision: reply.revision,
          failure: reply.failure,
        });
      }
      return;
    }
    if (reply.kind === 'recording-batch') {
      const event = structuredClone({
        kind: reply.kind,
        ...(reply.readbackMs === undefined ? {} : { readbackMs: reply.readbackMs }),
        stream: reply.stream,
        observations: reply.observations,
        closed: reply.closed,
      });
      this.emit(freezeRecordingValue(event));
      return;
    }
    if (reply.kind === 'recording-error') {
      const event = structuredClone({
        kind: reply.kind,
        stream: reply.stream,
        throughSequence: reply.throughSequence,
        failure: reply.failure,
      });
      this.emit(freezeRecordingValue(event));
      return;
    }
    if (reply.kind === 'observation-error') {
      const pending = this.observations.get(reply.id);
      if (pending) {
        this.settleObservation(
          reply.id,
          undefined,
          new FieldSessionError(reply.failure.code, reply.failure.message),
        );
      }
      return;
    }
    if (reply.kind === 'observation-result') {
      const pending = this.observations.get(reply.id);
      if (pending) {
        if (this.matchesObservation(reply.observation, reply.id, pending)) {
          this.settleObservation(reply.id, reply.observation);
        } else {
          this.settleObservation(
            reply.id,
            undefined,
            new FieldSessionError('observation', 'Captured observation identity does not match its request'),
          );
        }
      }
      return;
    }
    if (reply.kind === 'view-error') {
      this.emit({ kind: 'error', generation: this.generation, failure: reply.failure });
      return;
    }
    if (reply.kind === 'busy') {
      const pending = this.pending;
      if (pending && pending.id === reply.id) {
        clearTimeout(pending.timer);
        pending.timer = this.armCommandSilence();
      }
      return;
    }
    if (reply.kind === 'view-ready') {
      if (this.views.get(reply.id)?.surface === reply.surface) {
        this.settleView(reply.id);
      }
      return;
    }
    if (reply.kind === 'drop-custom') {
      if (reply.connection === this.connection) {
        this.supervisor.dispose();
        this.supervisor = this.createSupervisor();
      }
      return;
    }
    if (reply.kind === 'need-custom') {
      if (!Number.isSafeInteger(reply.connection) || reply.connection <= this.connection) {
        return;
      }
      this.connection = reply.connection;
      try {
        const port = this.supervisor.connect();
        try {
          this.send({ kind: 'custom-port', session: this.session, connection: this.connection, port }, [
            port,
          ]);
        } catch (error) {
          port.close();
          throw error;
        }
      } catch (error) {
        this.send({
          kind: 'custom-failure',
          session: this.session,
          connection: this.connection,
          message: String(error),
        });
      }
      return;
    }
    if (reply.kind === 'rejected') {
      const error = new FieldSessionError(reply.failure.code, reply.failure.message);
      if (this.views.has(reply.id)) {
        this.settleView(reply.id, error);
        return;
      }
      if (
        reply.id !== this.pending?.id ||
        (!sameFieldGeneration(reply.generation, this.generation) && reply.failure.code !== 'stale-basis')
      ) {
        return;
      }
      this.settle(undefined, error);
      return;
    }
    if (
      reply.kind !== 'result' ||
      !this.pending ||
      reply.id !== this.pending.id ||
      !this.matchesResult(reply.result, this.pending)
    ) {
      return;
    }
    this.generation = { ...reply.result.generation };
    if (reply.result.kind === 'commit') {
      this.emit({ kind: 'commit', commit: reply.result });
    } else if (reply.result.kind === 'frame-submitted') {
      this.emit({ kind: 'frame-submitted', frame: reply.result });
    } else if (reply.result.kind === 'workspace') {
      this.emit({ kind: 'workspace', workspace: reply.result });
    }
    this.settle(reply.result);
  }
  private fail(failure: FieldSessionFailure): void {
    if (this.disposed) {
      return;
    }
    this.emit({ kind: 'error', failure, generation: this.generation });
    this.shutdown(new FieldSessionError(failure.code, failure.message));
  }
  private shutdown(error: Error): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    clearTimeout(this.readyTimer);
    this.readyReject(error);
    this.settle(undefined, error);
    for (const id of this.observations.keys()) {
      this.settleObservation(id, undefined, error);
    }
    for (const id of this.views.keys()) {
      this.settleView(id, error);
    }
    this.supervisor.dispose();
    const worker = this.worker;
    if (!worker) {
      return;
    }
    const timer = setTimeout(() => worker.terminate(), 250);
    worker.onmessage = (event) => {
      if (event.data?.kind === 'disposed' && event.data.session === this.session) {
        clearTimeout(timer);
        worker.terminate();
      }
    };
    worker.onerror = worker.onmessageerror = null;
    try {
      this.send({ kind: 'dispose', session: this.session });
    } catch {
      clearTimeout(timer);
      worker.terminate();
    }
  }
  dispose(): void {
    this.shutdown(new FieldSessionError('disposed', 'Field session is disposed'));
  }
}
