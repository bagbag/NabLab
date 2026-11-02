type FieldSamplerEstimate = { min: number; max: number; snapshots: number; samples: number };

function createFieldSampler(code: string, timeoutMs = 2000): {
  readonly lastWorkerMs: number | null;
  sample(sources: FieldSource[], n: number, method: CombineMethod, t?: number): Promise<number[][] | null>;
  pick(sources: FieldSource[], x: number, y: number, t?: number): Promise<string | null>;
  mix(sources: FieldSource[], n: number, t?: number, mode?: SourceColorMixMode): Promise<Uint8ClampedArray | null>;
  phase(sources: FieldSource[], n: number, t?: number): Promise<SourcePhaseField | null>;
  estimate(sources: FieldSource[], method: CombineMethod, t?: number, seed?: number): Promise<FieldSamplerEstimate | null>;
  dispose(): void;
} {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new Error('Sampling timeout must be finite and positive');
  type RequestParameters = { t: number } & (
    { kind?: 'sample'; n: number; method: CombineMethod } |
    { kind: 'pick'; x: number; y: number } |
    { kind: 'mix'; n: number; mode: SourceColorMixMode } |
    { kind: 'phase'; n: number } |
    { kind: 'estimate'; method: CombineMethod; seed: number }
  );
  type Request = RequestParameters & { id: number; sources: Omit<FieldSource, 'evaluate'>[] };
  type Result = ({ kind: 'sample'; field: number[][] } | { kind: 'pick'; sourceId: string | null } | { kind: 'mix'; pixels: Uint8ClampedArray } | { kind: 'phase'; phase: SourcePhaseField } | { kind: 'estimate'; estimate: FieldSamplerEstimate }) & { workMs?: unknown };
  type Job = {
    request: Request;
    obsolete: boolean;
    resolve(value: Result | null): void;
    reject(error: Error): void;
  };
  let worker: Worker | null = null;
  let url: string | null = null;
  let running: Job | null = null;
  let pending: Job | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let nextId = 0;
  let disposed = false;
  let lastWorkerMs: number | null = null;

  const releaseWorker = (): void => {
    const previous = worker;
    worker = null;
    if (previous) {
      previous.onmessage = null;
      previous.onerror = null;
      previous.onmessageerror = null;
      previous.terminate();
    }
    if (url !== null) { URL.revokeObjectURL(url); url = null; }
  };

  const finish = (result: Result | null, error?: Error, replace = false): void => {
    const job = running;
    if (!job) return;
    running = null;
    if (timer !== null) { clearTimeout(timer); timer = null; }
    if (replace) releaseWorker();
    if (pending) job.resolve(null);
    else if (error) job.reject(error);
    else {
      if (result && !job.obsolete) lastWorkerMs = typeof result.workMs === 'number' && Number.isFinite(result.workMs) && result.workMs >= 0 ? result.workMs : null;
      job.resolve(result);
    }
    start();
  };

  const start = (): void => {
    if (disposed || running || !pending) return;
    running = pending;
    pending = null;
    const job = running;
    try {
      if (!worker) {
        url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
        const instance = new Worker(url);
        worker = instance;
        instance.onmessage = (event: MessageEvent<{ id: number; field?: Float64Array; sourceId?: string | null; pixels?: Uint8ClampedArray; phase?: SourcePhaseField; estimate?: FieldSamplerEstimate; workMs?: unknown; error?: string }>): void => {
          if (worker !== instance || !running || event.data?.id !== running.request.id) return;
          if (typeof event.data.error === 'string') finish(null, new Error(event.data.error));
          else if (running.request.kind === 'pick' && (event.data.sourceId === null || typeof event.data.sourceId === 'string')) {
            finish({ kind: 'pick', sourceId: event.data.sourceId, workMs: event.data.workMs });
          } else if (running.request.kind === 'mix' && event.data.pixels instanceof Uint8ClampedArray && event.data.pixels.length === running.request.n * running.request.n * 4) {
            finish({ kind: 'mix', pixels: event.data.pixels, workMs: event.data.workMs });
          } else if (running.request.kind === 'phase' && event.data.phase?.angles instanceof Float32Array && event.data.phase.weights instanceof Float32Array && event.data.phase.angles.length === running.request.n * running.request.n && event.data.phase.weights.length === running.request.n * running.request.n) {
            finish({ kind: 'phase', phase: event.data.phase, workMs: event.data.workMs });
          } else if (running.request.kind === 'estimate' && event.data.estimate && Number.isFinite(event.data.estimate.min) && Number.isFinite(event.data.estimate.max) && event.data.estimate.min <= event.data.estimate.max && event.data.estimate.snapshots === 100 && event.data.estimate.samples === 96100) {
            finish({ kind: 'estimate', estimate: event.data.estimate, workMs: event.data.workMs });
          } else if ((running.request.kind === undefined || running.request.kind === 'sample') && event.data.field instanceof Float64Array && event.data.field.length === running.request.n * running.request.n) {
            if (running.obsolete) { finish(null);return; }
            const n = running.request.n, field = new Array<number[]>(n);
            for (let row = 0; row < n; row++) {
              const values = new Array<number>(n),offset=row*n;
              for(let column=0;column<n;column++){
                const value=event.data.field[offset+column];
                if(!Number.isFinite(value)){finish(null,new Error('Sampling worker returned an invalid result'),true);return;}
                values[column]=value;
              }
              field[row] = values;
            }
            finish({ kind: 'sample', field, workMs: event.data.workMs });
          } else finish(null, new Error('Sampling worker returned an invalid result'), true);
        };
        instance.onerror = (event: ErrorEvent): void => {
          if (worker !== instance) return;
          event.preventDefault();
          finish(null, new Error(`Sampling worker failed: ${event.message || 'unknown error'}`), true);
        };
        instance.onmessageerror = (): void => {
          if (worker !== instance) return;
          finish(null, new Error('Cannot deserialize sampling worker result'), true);
        };
      }
      const instance = worker;
      timer = setTimeout(() => {
        if (worker !== instance || running !== job) return;
        finish(null, new Error(`Field sampling timed out after ${timeoutMs} ms`), true);
      }, timeoutMs);
      instance.postMessage(job.request);
    } catch (error) {
      finish(null, new Error(`Cannot start field sampling: ${error instanceof Error ? error.message : String(error)}`), true);
    }
  };

  const enqueue = (sources: FieldSource[], parameters: RequestParameters): Promise<Result | null> => {
    if (disposed) return Promise.resolve(null);
    // Settling an obsolete promise does not cancel its worker's watchdog.
    if (running) { running.obsolete = true;running.resolve(null); }
    pending?.resolve(null);
    pending = null;
    return new Promise((resolve, reject) => {
      try {
        const snapshot = sources.map(source => ({
          id: source.id, name: source.name, x: source.x, y: source.y,
          vx: source.vx, vy: source.vy, radius: source.radius,
          strength: source.strength, shape: source.shape, code: source.code,
          ...(source.softness === undefined ? {} : { softness: source.softness }),
          ...(source.color === undefined ? {} : { color: source.color }),
        }));
        pending = { request: { ...parameters, id: ++nextId, sources: snapshot }, obsolete: false, resolve, reject };
        start();
      } catch (error) {
        reject(new Error(`Cannot serialize field sources: ${error instanceof Error ? error.message : String(error)}`));
      }
    });
  };

  return {
    get lastWorkerMs() { return lastWorkerMs; },
    sample(sources, n, method, t = 0) {
      return enqueue(sources, { n, method, t }).then(result => result?.kind === 'sample' ? result.field : null);
    },
    pick(sources, x, y, t = 0) {
      return enqueue(sources, { kind: 'pick', x, y, t }).then(result => result?.kind === 'pick' ? result.sourceId : null);
    },
    mix(sources, n, t = 0, mode = 'weighted') {
      return enqueue(sources, { kind: 'mix', n, t, mode }).then(result => result?.kind === 'mix' ? result.pixels : null);
    },
    phase(sources, n, t = 0) {
      return enqueue(sources, { kind: 'phase', n, t }).then(result => result?.kind === 'phase' ? result.phase : null);
    },
    estimate(sources, method, t = 0, seed = 7123) {
      return enqueue(sources, { kind: 'estimate', method, t, seed }).then(result => result?.kind === 'estimate' ? result.estimate : null);
    },
    dispose() {
      disposed = true;
      if (timer !== null) { clearTimeout(timer); timer = null; }
      running?.resolve(null);
      pending?.resolve(null);
      running = null;
      pending = null;
      releaseWorker();
    },
  };
}
