import type { ScalarDocument } from '../model/scalar-document';
import type { FieldGeneration } from './custom-input';
import { CustomInputSupervisor } from './custom-supervisor';
import ExecutionWorker from './scalar-execution-worker.ts?worker';
import type { ScalarGpuCapabilities, ScalarGpuView } from './scalar-gpu';
import { sameFieldGeneration } from './scalar-session-protocol';
import type {
  ScalarSessionCommand,
  ScalarSessionCommit,
  ScalarSessionErrorCode,
  ScalarSessionEvent,
  ScalarSessionFailure,
  ScalarSessionGather,
  ScalarSessionCellInspection,
  ScalarSessionReply,
  ScalarSessionRequest,
  ScalarSessionViewResult,
} from './scalar-session-protocol';
export type {
  ScalarSessionCommit,
  ScalarSessionEvent,
  ScalarSessionGather,
  ScalarSessionViewResult,
  ScalarSessionCellInspection,
} from './scalar-session-protocol';

export class ScalarSessionError extends Error {
  constructor(
    readonly code: ScalarSessionErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ScalarSessionError';
  }
}
export type ScalarSessionOptions = Readonly<{
  onEvent?: (event: ScalarSessionEvent) => void;
  customTimeoutMs?: number;
}>;
type Result =
  | ScalarSessionCommit
  | ScalarSessionGather
  | ScalarSessionViewResult
  | ScalarSessionCellInspection;
let nextSession = 0;

/** One transferred surface and one execution owner. Busy commands reject rather than accumulating work. */
export class ScalarSession {
  readonly ready: Promise<ScalarGpuCapabilities>;
  private readonly session = ++nextSession;
  private readonly worker: Worker;
  private supervisor: CustomInputSupervisor;
  private connection = 0;
  private sequence = 0;
  private disposed = false;
  private generation: FieldGeneration = { session: this.session, document: 0, tick: 0 };
  private pending: {
    id: number;
    expected: FieldGeneration;
    resolve: (result: Result) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  } | null = null;
  private readyResolve!: (value: ScalarGpuCapabilities) => void;
  private readyReject!: (reason: Error) => void;
  private readyTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    canvas: HTMLCanvasElement,
    private readonly options: ScalarSessionOptions = {},
  ) {
    const timeout = options.customTimeoutMs ?? 2000;
    if (!Number.isFinite(timeout) || timeout <= 0 || timeout > 10000) {
      throw new ScalarSessionError(
        'capability',
        'Custom timeout must be greater than zero and at most 10000 ms',
      );
    }
    if (typeof canvas.transferControlToOffscreen !== 'function') {
      throw new ScalarSessionError(
        'capability',
        'OffscreenCanvas transfer is required; update your browser. Recipe editing remains available.',
      );
    }
    this.ready = new Promise((resolve, reject) => {
      this.readyResolve = resolve;
      this.readyReject = reject;
    });
    // Disposal before callers await ready must not produce an unhandled rejection.
    void this.ready.catch(() => {});
    this.supervisor = this.createSupervisor();
    let worker: Worker | undefined;
    try {
      worker = new ExecutionWorker();
      this.worker = worker;
      worker.onmessage = (event: MessageEvent<ScalarSessionReply>) => this.receive(event.data);
      worker.onerror = (event) => {
        event.preventDefault();
        this.fail({ code: 'execution', message: event.message || 'GPU execution worker crashed' });
      };
      worker.onmessageerror = () =>
        this.fail({ code: 'execution', message: 'GPU execution reply could not be read' });
      const surface = canvas.transferControlToOffscreen();
      this.send({ kind: 'init', session: this.session, canvas: surface }, [surface]);
      this.readyTimer = setTimeout(
        () =>
          this.fail({
            code: 'capability',
            message:
              'GPU initialization timed out; reload the surface to retry. Recipe editing remains available.',
          }),
        15000,
      );
    } catch (error) {
      worker?.terminate();
      this.supervisor.dispose();
      this.disposed = true;
      this.readyReject(
        new ScalarSessionError(
          'capability',
          `GPU bootstrap failed: ${error instanceof Error ? error.message : String(error)}. Use a fresh canvas or reload the surface to retry; recipe editing remains available.`,
        ),
      );
      // Retain a settled ready result even when transfer or worker creation fails.
      this.worker = worker!;
    }
  }

  replace(document: ScalarDocument): Promise<ScalarSessionCommit> {
    return this.command({ kind: 'replace', document });
  }
  edit(document: ScalarDocument): Promise<ScalarSessionCommit> {
    return this.command({ kind: 'edit', document });
  }
  advance(ticks = 1): Promise<ScalarSessionCommit> {
    return this.command({ kind: 'advance', ticks });
  }
  setView(view: ScalarGpuView): Promise<ScalarSessionViewResult> {
    return this.command({ kind: 'view', view });
  }
  gather(points: readonly (readonly [number, number])[]): Promise<ScalarSessionGather> {
    return this.command({ kind: 'gather', points });
  }

  inspectCell(cell: readonly [number, number]): Promise<ScalarSessionCellInspection> {
    return this.command({ kind: 'inspect-cell', cell });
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
  private send(request: ScalarSessionRequest, transfer: Transferable[] = []): void {
    this.worker.postMessage(request, transfer);
  }
  private emit(event: ScalarSessionEvent): void {
    // An observer cannot prevent settlement of execution promises.
    try {
      this.options.onEvent?.(event);
    } catch (error) {
      console.error('Scalar session observer failed', error);
    }
  }
  private async command<T extends Result>(command: ScalarSessionCommand): Promise<T> {
    if (this.disposed) {
      throw new ScalarSessionError('disposed', 'Scalar session is disposed');
    }
    if (this.pending) {
      throw new ScalarSessionError('busy', 'Scalar session is busy; await the active command');
    }
    // Reserve synchronously, including during initialization.
    const snapshot = structuredClone(command);
    const id = ++this.sequence;
    const result = new Promise<Result>((resolve, reject) => {
      const timer = setTimeout(
        () =>
          this.fail({
            code: 'execution',
            message:
              'GPU execution stopped responding; execution is paused. Reload the surface and explicitly reset the recipe.',
          }),
        15000,
      );
      const expected: FieldGeneration = {
        session: this.session,
        document: this.generation.document + (command.kind === 'replace' || command.kind === 'edit' ? 1 : 0),
        tick:
          command.kind === 'replace'
            ? 0
            : this.generation.tick + (command.kind === 'advance' ? command.ticks : 0),
      };
      this.pending = { id, expected, resolve, reject, timer };
    });
    void this.ready.then(
      () => {
        if (this.disposed || this.pending?.id !== id) {
          return;
        }
        try {
          this.send({ kind: 'command', session: this.session, id, command: snapshot });
        } catch (error) {
          this.settle(undefined, error instanceof Error ? error : new Error(String(error)));
        }
      },
      (error) => this.settle(undefined, error),
    );
    return result as Promise<T>;
  }
  private settle(result?: Result, error?: Error): void {
    const pending = this.pending;
    this.pending = null;
    if (!pending) {
      return;
    }
    clearTimeout(pending.timer);
    if (error) {
      pending.reject(error);
    } else {
      pending.resolve(result!);
    }
  }
  private receive(reply: ScalarSessionReply): void {
    if (this.disposed || !reply || reply.session !== this.session) {
      return;
    }
    if (reply.kind === 'disposed') {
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
          this.send({ kind: 'custom-port', session: this.session, connection: reply.connection, port }, [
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
          connection: reply.connection,
          message: String(error),
        });
      }
      return;
    }
    if (reply.id !== this.pending?.id) {
      return;
    }
    if (reply.kind === 'rejected') {
      if (!sameFieldGeneration(reply.generation, this.generation)) {
        return;
      }
      this.emit({ kind: 'error', failure: reply.failure, generation: reply.generation });
      this.settle(undefined, new ScalarSessionError(reply.failure.code, reply.failure.message));
    } else if (reply.kind === 'result') {
      if (!sameFieldGeneration(reply.result?.generation, this.pending.expected)) {
        return;
      }
      this.generation = { ...reply.result.generation };
      if ('summary' in reply.result) {
        this.emit({ kind: 'commit', commit: reply.result });
      }
      this.settle(reply.result);
    }
  }
  private fail(failure: ScalarSessionFailure): void {
    if (this.disposed) {
      return;
    }
    this.emit({ kind: 'error', failure, generation: this.generation });
    this.shutdown(new ScalarSessionError(failure.code, failure.message));
  }
  private shutdown(error: Error): void {
    this.disposed = true;
    clearTimeout(this.readyTimer);
    this.readyReject(error);
    this.settle(undefined, error);
    this.supervisor.dispose();
    if (this.worker) {
      const worker = this.worker;
      const timer = setTimeout(() => worker.terminate(), 250);
      worker.onmessage = (event) => {
        if (event.data?.kind === 'disposed' && event.data.session === this.session) {
          clearTimeout(timer);
          worker.terminate();
        }
      };
      worker.onerror = null;
      worker.onmessageerror = null;
      try {
        this.send({ kind: 'dispose', session: this.session });
      } catch {
        clearTimeout(timer);
        worker.terminate();
      }
    }
  }
  dispose(): void {
    if (!this.disposed) {
      this.shutdown(new ScalarSessionError('disposed', 'Scalar session is disposed'));
    }
  }
}
