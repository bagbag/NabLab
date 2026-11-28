import type { FieldGeneration } from '../model/field-generation';
import CustomWorker from './custom-input-worker.ts?worker';

export type CustomTicket = Readonly<{ id: number; generation: FieldGeneration }>;
export type CustomFailure = Readonly<{ ticket: CustomTicket | null; message: string; sourceId?: string }>;

type Notice =
  | { kind: 'connected' }
  | ({ kind: 'started' | 'finished' } & CustomTicket)
  | ({ kind: 'source-started'; sourceId: string } & CustomTicket)
  | ({ kind: 'source-finished'; sourceId: string } & CustomTicket)
  | { kind: 'connection-error'; message: string };

function validTicket(ticket: CustomTicket): boolean {
  return (
    Number.isSafeInteger(ticket.id) &&
    ticket.id >= 0 &&
    !!ticket.generation &&
    [ticket.generation.session, ticket.generation.document, ticket.generation.update].every(
      (value) => Number.isSafeInteger(value) && value >= 0,
    )
  );
}

function sameTicket(a: CustomTicket, b: CustomTicket): boolean {
  return (
    a.id === b.id &&
    a.generation.session === b.generation.session &&
    a.generation.document === b.generation.document &&
    a.generation.update === b.generation.update
  );
}

/** Main owns termination; the returned port goes directly to the field session. */
export class CustomInputSupervisor {
  private worker: Worker | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private active: CustomTicket | null = null;
  private activeSourceId: string | undefined;
  private disposed = false;

  constructor(
    private readonly onFailure: (failure: CustomFailure) => void,
    private readonly timeoutMs = 2000,
  ) {
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new Error('Custom timeout must be finite and positive');
    }
  }

  get connected(): boolean {
    return this.worker !== null;
  }

  connect(): MessagePort {
    if (this.disposed) {
      throw new Error('Custom evaluator is disposed');
    }
    if (this.worker) {
      throw new Error('Custom evaluator already has an execution connection');
    }
    const channel = new MessageChannel();
    let worker: Worker;
    try {
      worker = new CustomWorker();
      this.worker = worker;
      worker.onmessage = (event: MessageEvent<Notice>) => {
        if (this.worker !== worker) {
          return;
        }
        const notice = event.data;
        if (notice?.kind === 'connected') {
          return;
        }
        if (notice?.kind === 'connection-error') {
          this.fail(notice.message);
          return;
        }
        if (!notice || !validTicket(notice)) {
          this.fail('Invalid custom evaluator notice');
          return;
        }
        if (notice.kind === 'started') {
          if (this.active) {
            this.fail('Overlapping custom input jobs');
            return;
          }
          this.active = { id: notice.id, generation: notice.generation };
          this.activeSourceId = undefined;
          this.timer = setTimeout(() => this.fail('Custom JavaScript timed out'), this.timeoutMs);
        } else if (notice.kind === 'source-started') {
          if (
            !this.active ||
            !sameTicket(this.active, notice) ||
            typeof notice.sourceId !== 'string' ||
            !notice.sourceId
          ) {
            this.fail('Custom source does not match the active field generation');
            return;
          }
          this.activeSourceId = notice.sourceId;
        } else if (notice.kind === 'source-finished') {
          if (
            !this.active ||
            !sameTicket(this.active, notice) ||
            typeof notice.sourceId !== 'string' ||
            notice.sourceId !== this.activeSourceId
          ) {
            this.fail('Custom source completion does not match the active field generation');
            return;
          }
          this.activeSourceId = undefined;
        } else if (notice.kind === 'finished') {
          if (!this.active || !sameTicket(this.active, notice)) {
            this.fail('Custom completion does not match the active field generation');
            return;
          }
          this.clearTimer();
          this.active = null;
          this.activeSourceId = undefined;
        } else {
          this.fail('Invalid custom evaluator notice');
        }
      };
      worker.onerror = (event) => {
        event.preventDefault();
        if (this.worker === worker) {
          this.fail(event.message || 'Custom evaluator crashed');
        }
      };
      worker.onmessageerror = () => {
        if (this.worker === worker) {
          this.fail('Custom evaluator message could not be read');
        }
      };
      worker.postMessage({ kind: 'connect', port: channel.port2 }, [channel.port2]);
      return channel.port1;
    } catch (error) {
      channel.port1.close();
      channel.port2.close();
      this.release();
      throw error;
    }
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
    }
    this.timer = null;
  }

  private release(): void {
    this.clearTimer();
    const worker = this.worker;
    this.worker = null;
    this.active = null;
    this.activeSourceId = undefined;
    if (worker) {
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      worker.terminate();
    }
  }

  private fail(message: string): void {
    const ticket = this.active;
    const sourceId = this.activeSourceId;
    this.release();
    this.onFailure({ ticket, message, ...(sourceId ? { sourceId } : {}) });
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.release();
  }
}
