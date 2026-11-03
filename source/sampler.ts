import { isSourceColorMixMode } from './colors.ts';
import type { SourceColorMixMode, SourcePhaseField } from './colors.ts';
import type {
  CompositionFrame,
  CompositionMotion,
  CompositionNode,
  GroupNode,
  SourceNode,
  SerializedCompositionNode,
  SerializedGroupNode,
} from './composition.ts';
import type { CombineMethod, FieldSource } from './field.ts';
import type { FieldEstimateOptions } from './ranges.ts';
export type CompositionEstimateOptions = { mode: 'typical' | 'stress'; speed: number };

export type FieldSamplerEstimate = { min: number; max: number; snapshots: number; samples: number };

export function createFieldSampler(
  code: string | (() => Worker),
  timeoutMs = 2000,
): {
  readonly lastWorkerMs: number | null;
  sample(sources: FieldSource[], n: number, method: CombineMethod, t?: number): Promise<number[][] | null>;
  pick(sources: FieldSource[], x: number, y: number, t?: number): Promise<string | null>;
  mix(
    sources: FieldSource[],
    n: number,
    t?: number,
    mode?: SourceColorMixMode,
  ): Promise<Uint8ClampedArray | null>;
  phase(sources: FieldSource[], n: number, t?: number): Promise<SourcePhaseField | null>;
  estimate(
    sources: FieldSource[],
    method: CombineMethod,
    t?: number,
    seed?: number,
    options?: FieldEstimateOptions,
  ): Promise<FieldSamplerEstimate | null>;
  sampleTree(root: GroupNode, n: number, t?: number, preview?: string): Promise<number[][] | null>;
  pickTree(root: GroupNode, x: number, y: number, t?: number, preview?: string): Promise<string | null>;
  mixTree(
    root: GroupNode,
    n: number,
    t?: number,
    mode?: SourceColorMixMode,
    preview?: string,
  ): Promise<Uint8ClampedArray | null>;
  phaseTree(root: GroupNode, n: number, t?: number, preview?: string): Promise<SourcePhaseField | null>;
  estimateTree(
    root: GroupNode,
    t?: number,
    seed?: number,
    options?: CompositionEstimateOptions,
    preview?: string,
  ): Promise<FieldSamplerEstimate | null>;
  dispose(): void;
} {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error('Sampling timeout must be finite and positive');
  }
  type RequestParameters = { t: number; preview?: string } & (
    | { kind?: 'sample'; n: number; method?: CombineMethod }
    | { kind: 'pick'; x: number; y: number }
    | { kind: 'mix'; n: number; mode: SourceColorMixMode }
    | { kind: 'phase'; n: number }
    | {
        kind: 'estimate';
        method?: CombineMethod;
        seed: number;
        options?: FieldEstimateOptions | CompositionEstimateOptions;
      }
  );
  type Request = RequestParameters & {
    id: number;
    sources?: Omit<FieldSource, 'evaluate'>[];
    root?: SerializedGroupNode;
  };
  type Result = (
    | { kind: 'sample'; field: number[][] }
    | { kind: 'pick'; sourceId: string | null }
    | { kind: 'mix'; pixels: Uint8ClampedArray }
    | { kind: 'phase'; phase: SourcePhaseField }
    | { kind: 'estimate'; estimate: FieldSamplerEstimate }
  ) & { workMs?: unknown };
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
    if (url !== null) {
      URL.revokeObjectURL(url);
      url = null;
    }
  };

  const finish = (result: Result | null, error?: Error, replace = false): void => {
    const job = running;
    if (!job) {
      return;
    }
    running = null;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (replace) {
      releaseWorker();
    }
    if (pending) {
      job.resolve(null);
    } else if (error) {
      job.reject(error);
    } else {
      if (result && !job.obsolete) {
        lastWorkerMs =
          typeof result.workMs === 'number' && Number.isFinite(result.workMs) && result.workMs >= 0
            ? result.workMs
            : null;
      }
      job.resolve(result);
    }
    start();
  };

  const start = (): void => {
    if (disposed || running || !pending) {
      return;
    }
    running = pending;
    pending = null;
    const job = running;
    try {
      if (!worker) {
        let instance: Worker;
        if (typeof code === 'string') {
          url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
          instance = new Worker(url);
        } else {
          instance = code();
        }
        worker = instance;
        instance.onmessage = (
          event: MessageEvent<{
            id: number;
            field?: Float64Array;
            sourceId?: string | null;
            pixels?: Uint8ClampedArray;
            phase?: SourcePhaseField;
            estimate?: FieldSamplerEstimate;
            workMs?: unknown;
            error?: string;
          }>,
        ): void => {
          if (worker !== instance || !running || event.data?.id !== running.request.id) {
            return;
          }
          if (typeof event.data.error === 'string') {
            finish(null, new Error(event.data.error));
          } else if (
            running.request.kind === 'pick' &&
            (event.data.sourceId === null || typeof event.data.sourceId === 'string')
          ) {
            finish({ kind: 'pick', sourceId: event.data.sourceId, workMs: event.data.workMs });
          } else if (
            running.request.kind === 'mix' &&
            event.data.pixels instanceof Uint8ClampedArray &&
            event.data.pixels.length === running.request.n * running.request.n * 4
          ) {
            finish({ kind: 'mix', pixels: event.data.pixels, workMs: event.data.workMs });
          } else if (
            running.request.kind === 'phase' &&
            event.data.phase?.angles instanceof Float32Array &&
            event.data.phase.weights instanceof Float32Array &&
            event.data.phase.angles.length === running.request.n * running.request.n &&
            event.data.phase.weights.length === running.request.n * running.request.n
          ) {
            finish({ kind: 'phase', phase: event.data.phase, workMs: event.data.workMs });
          } else if (
            running.request.kind === 'estimate' &&
            event.data.estimate &&
            Number.isFinite(event.data.estimate.min) &&
            Number.isFinite(event.data.estimate.max) &&
            event.data.estimate.min <= event.data.estimate.max &&
            event.data.estimate.snapshots === 100 &&
            event.data.estimate.samples === 96100
          ) {
            finish({ kind: 'estimate', estimate: event.data.estimate, workMs: event.data.workMs });
          } else if (
            (running.request.kind === undefined || running.request.kind === 'sample') &&
            event.data.field instanceof Float64Array &&
            event.data.field.length === running.request.n * running.request.n
          ) {
            if (running.obsolete) {
              finish(null);
              return;
            }
            const n = running.request.n,
              field = new Array<number[]>(n);
            for (let row = 0; row < n; row++) {
              const values = new Array<number>(n),
                offset = row * n;
              for (let column = 0; column < n; column++) {
                const value = event.data.field[offset + column];
                if (!Number.isFinite(value)) {
                  finish(null, new Error('Sampling worker returned an invalid result'), true);
                  return;
                }
                values[column] = value;
              }
              field[row] = values;
            }
            finish({ kind: 'sample', field, workMs: event.data.workMs });
          } else {
            finish(null, new Error('Sampling worker returned an invalid result'), true);
          }
        };
        instance.onerror = (event: ErrorEvent): void => {
          if (worker !== instance) {
            return;
          }
          event.preventDefault();
          finish(null, new Error(`Sampling worker failed: ${event.message || 'unknown error'}`), true);
        };
        instance.onmessageerror = (): void => {
          if (worker !== instance) {
            return;
          }
          finish(null, new Error('Cannot deserialize sampling worker result'), true);
        };
      }
      const instance = worker;
      timer = setTimeout(() => {
        if (worker !== instance || running !== job) {
          return;
        }
        finish(null, new Error(`Field sampling timed out after ${timeoutMs} ms`), true);
      }, timeoutMs);
      instance.postMessage(job.request);
    } catch (error) {
      finish(
        null,
        new Error(`Cannot start field sampling: ${error instanceof Error ? error.message : String(error)}`),
        true,
      );
    }
  };

  const enqueue = (
    input: FieldSource[] | GroupNode,
    parameters: RequestParameters,
  ): Promise<Result | null> => {
    if (disposed) {
      return Promise.resolve(null);
    }
    // Settling an obsolete promise does not cancel its worker's watchdog.
    if (running) {
      running.obsolete = true;
      running.resolve(null);
    }
    pending?.resolve(null);
    pending = null;
    return new Promise((resolve, reject) => {
      try {
        const options =
          parameters.kind === 'estimate' && parameters.options
            ? {
                mode: parameters.options.mode,
                speed: parameters.options.speed,
                ...('motion' in parameters.options
                  ? { motion: parameters.options.motion, settings: { ...parameters.options.settings } }
                  : {}),
              }
            : undefined;
        const typical = options?.mode === 'typical';
        const snapshotSource = (source: FieldSource, metadata = typical): Omit<FieldSource, 'evaluate'> => ({
          id: source.id,
          name: source.name,
          x: source.x,
          y: source.y,
          vx: source.vx,
          vy: source.vy,
          radius: source.radius,
          strength: source.strength,
          shape: source.shape,
          code: source.code,
          ...(source.softness === undefined ? {} : { softness: source.softness }),
          ...(source.offset === undefined ? {} : { offset: source.offset }),
          ...(source.enabled === undefined ? {} : { enabled: source.enabled }),
          ...(source.color === undefined ? {} : { color: source.color }),
          ...(source.rotation === undefined ? {} : { rotation: source.rotation }),
          ...(metadata && source.orbit !== undefined ? { orbit: { ...source.orbit } } : {}),
          ...(metadata && source.wander !== undefined ? { wander: { ...source.wander } } : {}),
        });
        const frame = (value: CompositionFrame): CompositionFrame => ({
          x: value.x,
          y: value.y,
          size: value.size,
          rotation: value.rotation,
        });
        const motion = (value: CompositionMotion): CompositionMotion => ({
          mode: value.mode,
          ...(value.settings === undefined ? {} : { settings: { ...value.settings } }),
        });
        const seen = new Set<CompositionNode>();
        const snapshotTree = (node: CompositionNode): SerializedCompositionNode => {
          if (!node || seen.has(node)) {
            throw new Error('Composition must be a tree without shared nodes or cycles');
          }
          seen.add(node);
          const metadata = {
            ...(node.domain === undefined ? {} : { domain: frame(node.domain) }),
            ...(node.motion === undefined ? {} : { motion: motion(node.motion) }),
          };
          if (node.kind === 'source') {
            return { ...snapshotSource(node, true), ...metadata, kind: 'source' };
          }
          if (node.kind !== 'group') {
            throw new Error('Unknown composition node kind');
          }
          return {
            kind: 'group',
            id: node.id,
            name: node.name,
            method: node.method,
            x: node.x,
            y: node.y,
            vx: node.vx,
            vy: node.vy,
            size: node.size,
            rotation: node.rotation,
            strength: node.strength,
            offset: node.offset,
            ...(node.enabled === undefined ? {} : { enabled: node.enabled }),
            ...(node.orbit === undefined ? {} : { orbit: { ...node.orbit } }),
            ...(node.wander === undefined ? {} : { wander: { ...node.wander } }),
            ...metadata,
            motion: motion(node.motion),
            memberMotion: motion(node.memberMotion),
            children: node.children.map(snapshotTree),
          };
        };
        const payload = Array.isArray(input)
          ? { sources: input.map((source) => snapshotSource(source)) }
          : { root: snapshotTree(input) as SerializedGroupNode };
        pending = {
          request: { ...parameters, ...(options === undefined ? {} : { options }), id: ++nextId, ...payload },
          obsolete: false,
          resolve,
          reject,
        };
        start();
      } catch (error) {
        reject(
          new Error(
            `Cannot serialize field sources: ${error instanceof Error ? error.message : String(error)}`,
          ),
        );
      }
    });
  };

  return {
    get lastWorkerMs() {
      return lastWorkerMs;
    },
    sample(sources, n, method, t = 0) {
      return enqueue(sources, { n, method, t }).then((result) =>
        result?.kind === 'sample' ? result.field : null,
      );
    },
    pick(sources, x, y, t = 0) {
      return enqueue(sources, { kind: 'pick', x, y, t }).then((result) =>
        result?.kind === 'pick' ? result.sourceId : null,
      );
    },
    mix(sources, n, t = 0, mode = 'weighted') {
      if (!isSourceColorMixMode(mode)) {
        return Promise.reject(new Error(`Unknown color mix mode '${mode}'`));
      }
      return enqueue(sources, { kind: 'mix', n, t, mode }).then((result) =>
        result?.kind === 'mix' ? result.pixels : null,
      );
    },
    phase(sources, n, t = 0) {
      return enqueue(sources, { kind: 'phase', n, t }).then((result) =>
        result?.kind === 'phase' ? result.phase : null,
      );
    },
    estimate(sources, method, t = 0, seed = 7123, options) {
      return enqueue(sources, {
        kind: 'estimate',
        method,
        t,
        seed,
        ...(options === undefined ? {} : { options }),
      }).then((result) => (result?.kind === 'estimate' ? result.estimate : null));
    },
    sampleTree(root, n, t = 0, preview) {
      return enqueue(root, { n, t, ...(preview === undefined ? {} : { preview }) }).then((result) =>
        result?.kind === 'sample' ? result.field : null,
      );
    },
    pickTree(root, x, y, t = 0, preview) {
      return enqueue(root, { kind: 'pick', x, y, t, ...(preview === undefined ? {} : { preview }) }).then(
        (result) => (result?.kind === 'pick' ? result.sourceId : null),
      );
    },
    mixTree(root, n, t = 0, mode = 'weighted', preview) {
      if (!isSourceColorMixMode(mode)) {
        return Promise.reject(new Error(`Unknown color mix mode '${mode}'`));
      }
      return enqueue(root, { kind: 'mix', n, t, mode, ...(preview === undefined ? {} : { preview }) }).then(
        (result) => (result?.kind === 'mix' ? result.pixels : null),
      );
    },
    phaseTree(root, n, t = 0, preview) {
      return enqueue(root, { kind: 'phase', n, t, ...(preview === undefined ? {} : { preview }) }).then(
        (result) => (result?.kind === 'phase' ? result.phase : null),
      );
    },
    estimateTree(root, t = 0, seed = 7123, options = { mode: 'stress', speed: 1 }, preview) {
      return enqueue(root, {
        kind: 'estimate',
        t,
        seed,
        options,
        ...(preview === undefined ? {} : { preview }),
      }).then((result) => (result?.kind === 'estimate' ? result.estimate : null));
    },
    dispose() {
      disposed = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      running?.resolve(null);
      pending?.resolve(null);
      running = null;
      pending = null;
      releaseWorker();
    },
  };
}
