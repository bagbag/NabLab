import {
  validateScalarDocument,
  type ScalarDocument,
  type ScalarObjectDefinition,
} from '../model/scalar-document';
import { type CustomInputReply, type CustomInputResult, type FieldGeneration } from './custom-input';
import { createScalarGpu, type ScalarGpu, type ScalarGpuView } from './scalar-gpu';
import { lowerScalarDocument } from './scalar-plan';
import {
  sameFieldGeneration,
  type ScalarSessionCommand,
  type ScalarSessionErrorCode,
  type ScalarSessionFailure,
  type ScalarSessionReply,
  type ScalarSessionRequest,
} from './scalar-session-protocol';
import { advanceScalarState, createScalarState, type ScalarRuntimeState } from './scalar-state';

const owner = self as unknown as DedicatedWorkerGlobalScope;
let session = -1,
  disposed = false,
  lost = false,
  busy = false,
  lastId = 0;
let gpu: ScalarGpu | undefined, document: ScalarDocument | undefined, state: ScalarRuntimeState | undefined;
let generation: FieldGeneration = { session: 0, document: 0, tick: 0 };
let view: ScalarGpuView | undefined;
let customPort: MessagePort | undefined,
  connection = 0;
let recycled: CustomInputResult['inputs'] = [];
let customPending:
  | {
      id: number;
      generation: FieldGeneration;
      resolve: (value: CustomInputResult) => void;
      reject: (reason: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  | undefined;

class ExecutionError extends Error {
  constructor(
    readonly code: ScalarSessionErrorCode,
    message: string,
  ) {
    super(message);
  }
}
function post(reply: ScalarSessionReply, transfer: Transferable[] = []): void {
  if (!disposed) {
    owner.postMessage(reply, transfer);
  }
}
function failure(error: unknown, code: ScalarSessionErrorCode = 'execution'): ScalarSessionFailure {
  return {
    code: error instanceof ExecutionError ? error.code : code,
    message: error instanceof Error ? error.message : String(error),
  };
}
function dropCustom(message: string): void {
  customPort?.close();
  customPort = undefined;
  recycled = [];
  const pending = customPending;
  customPending = undefined;
  if (pending) {
    clearTimeout(pending.timer);
    pending.reject(new Error(message));
  }
  post({ kind: 'drop-custom', session, connection });
}
function receiveCustom(reply: CustomInputReply): void {
  const pending = customPending;
  if (
    !pending ||
    !reply ||
    reply.id !== pending.id ||
    !sameFieldGeneration(reply.generation, pending.generation)
  ) {
    return;
  }
  if (reply.kind !== 'result' && reply.kind !== 'error') {
    dropCustom('Malformed custom input reply');
    return;
  }
  customPending = undefined;
  clearTimeout(pending.timer);
  if (reply.kind === 'error') {
    pending.reject(new Error(reply.message));
  } else {
    pending.resolve(reply);
  }
}
function sendCustom(): void {
  if (!customPending || !customPort || !candidateCustom) {
    return;
  }
  const { custom, samples, time } = candidateCustom;
  const inputs = custom.map((input) => {
    const buffer = recycled.find(
      (previous) => previous.id === input.id && previous.values.byteLength === samples * samples * 4,
    )?.values.buffer;
    return buffer ? { ...input, buffer } : input;
  });
  recycled = [];
  try {
    customPort.postMessage(
      { id: customPending.id, generation: customPending.generation, samples, time, inputs },
      inputs.flatMap((input) => (input.buffer ? [input.buffer] : [])),
    );
  } catch (error) {
    dropCustom(String(error));
  }
}
let candidateCustom:
  | { custom: ReturnType<typeof lowerScalarDocument>['custom']; samples: number; time: number }
  | undefined;
function evaluateCustom(
  id: number,
  target: FieldGeneration,
  custom: ReturnType<typeof lowerScalarDocument>['custom'],
  samples: number,
  time: number,
): Promise<CustomInputResult> {
  candidateCustom = { custom, samples, time };
  return new Promise<CustomInputResult>((resolve, reject) => {
    // Covers lost ports and missing started notices as well as an evaluator hang.
    const timer = setTimeout(
      () => dropCustom('Custom evaluator connection timed out; the candidate was rejected'),
      12000,
    );
    customPending = { id, generation: target, resolve, reject, timer };
    if (customPort) {
      sendCustom();
    } else {
      connection++;
      post({ kind: 'need-custom', session, connection });
    }
  }).finally(() => {
    candidateCustom = undefined;
  });
}

/** Only property edits with unchanged runtime initialization and ownership preserve evolving poses. */
function checkParameterEdit(previous: ScalarDocument, next: ScalarDocument): void {
  const signature = (node: ScalarObjectDefinition): unknown => ({
    id: node.id,
    kind: node.kind,
    frame: node.frame,
    initialVelocity: node.initialVelocity,
    motion: node.motion,
    domain: node.domain,
    orbit: node.orbit,
    wander: node.wander,
    ...(node.kind === 'group'
      ? { memberMotion: node.memberMotion, children: node.children.map(signature) }
      : {}),
  });
  // Values here are validated plain serializable recipe data; normalize object key order.
  const canonical = (value: unknown): string =>
    JSON.stringify(value, (_key, item) =>
      item && typeof item === 'object' && !Array.isArray(item)
        ? Object.fromEntries(Object.entries(item).toSorted(([a], [b]) => a.localeCompare(b)))
        : item,
    );
  if (canonical(signature(previous.root)) !== canonical(signature(next.root))) {
    throw new ExecutionError(
      'capability',
      'Parameter edit cannot change topology, frame, initial velocity, motion, domain or path. Use explicit replace(document) to initialize the scene and reset time; moving-pose history is not supported.',
    );
  }
}
async function execute(id: number, command: ScalarSessionCommand): Promise<void> {
  const started = performance.now();
  try {
    if (lost) {
      throw new ExecutionError(
        'context-lost',
        'GPU context lost; reload the surface and explicitly reset the recipe. Exact evolved-state recovery is unavailable.',
      );
    }
    if (!gpu) {
      throw new ExecutionError('capability', 'GPU session is not initialized');
    }
    if (command.kind === 'gather') {
      const values = gpu.gather(command.points);
      post({ kind: 'result', session, id, result: { generation, values } }, [values.buffer]);
      return;
    }
    if (command.kind === 'inspect-cell') {
      if (!view) {
        throw new ExecutionError(
          'view',
          'Cell inspection requires an accepted render view; call setView(view) first',
        );
      }
      const n = document?.samples;
      if (
        !n ||
        !Array.isArray(command.cell) ||
        command.cell.length !== 2 ||
        !Array.from(command.cell).every((value) => Number.isInteger(value) && value >= 0 && value < n - 1)
      ) {
        throw new Error('Cell inspection requires one pair of integer cell indices in 0..samples-2');
      }
      const [x, y] = command.cell;
      const threshold = Math.fround(view.threshold),
        ambiguity = view.ambiguity ?? 'center';
      if (!Number.isFinite(threshold) || !['center', 'high', 'low'].includes(ambiguity)) {
        throw new ExecutionError(
          'view',
          'Accepted cell inspection view requires a finite Float32 threshold and known ambiguity',
        );
      }
      const cell = [x, y] as const;
      const values = gpu.gather([
        [x, y],
        [x + 1, y],
        [x, y + 1],
        [x + 1, y + 1],
      ]);
      const decision = gpu.inspectCell(cell, threshold, ambiguity);
      post(
        { kind: 'result', session, id, result: { generation, values, cell, threshold, ambiguity, decision } },
        [values.buffer],
      );
      return;
    }
    if (command.kind === 'view') {
      try {
        gpu.render(command.view);
      } catch (error) {
        throw new ExecutionError('view', String(error));
      }
      view = command.view;
      post({ kind: 'result', session, id, result: { generation, stats: gpu.stats } });
      return;
    }
    let nextDocument: ScalarDocument, nextState: ScalarRuntimeState;
    if (command.kind === 'replace') {
      nextDocument = command.document;
      nextState = createScalarState(nextDocument);
    } else {
      if (!document || !state) {
        throw new Error('Load a document with replace(document) first');
      }
      if (command.kind === 'edit') {
        validateScalarDocument(command.document);
        checkParameterEdit(document, command.document);
        nextDocument = command.document;
        nextState = state;
      } else {
        if (!Number.isInteger(command.ticks) || command.ticks < 1 || command.ticks > 6) {
          throw new Error('Advance requires 1–6 fixed ticks');
        }
        nextDocument = document;
        nextState = state;
        for (let tick = 0; tick < command.ticks; tick++) {
          nextState = advanceScalarState(nextDocument, nextState);
        }
      }
    }
    const target: FieldGeneration = {
      session,
      document: generation.document + (command.kind === 'advance' ? 0 : 1),
      tick: nextState.tick,
    };
    const lowered = lowerScalarDocument(nextDocument, nextState);
    let result: CustomInputResult | undefined;
    if (lowered.custom.length) {
      result = await evaluateCustom(id, target, lowered.custom, nextDocument.samples, nextState.time);
      if (
        !Array.isArray(result.inputs) ||
        result.inputs.length !== lowered.custom.length ||
        result.inputs.some(
          (input, index) =>
            !input ||
            input.id !== lowered.custom[index].id ||
            !(input.values instanceof Float32Array) ||
            input.values.length !== nextDocument.samples ** 2,
        )
      ) {
        dropCustom('Custom evaluator returned invalid input bindings');
        throw new Error('Custom evaluator returned invalid input bindings');
      }
    } else {
      recycled = [];
      if (customPort) {
        dropCustom('Custom inputs are no longer enabled');
      }
    }
    if (disposed || lost) {
      throw new Error('Execution paused before candidate publication');
    }
    const inputs = lowered.inputBindings.map((binding) => {
      if (binding.kind === 'painted') {
        return binding.values;
      }
      const input = result?.inputs.find((input) => input.id === binding.id);
      if (!input) {
        throw new Error(`Missing custom input '${binding.id}'`);
      }
      return input.values;
    });
    let summary;
    try {
      summary = gpu.compute(lowered.plan, nextDocument.samples, inputs);
    } finally {
      // compute uploads synchronously: only later requests may transfer these buffers away.
      recycled = result?.inputs ?? [];
    }
    document = nextDocument;
    state = nextState;
    generation = target;
    let drawError: string | undefined;
    if (view) {
      try {
        gpu.render(view);
      } catch (error) {
        drawError = String(error);
      }
    }
    post({
      kind: 'result',
      session,
      id,
      result: {
        generation,
        time: state.time,
        poses: state.poses,
        summary,
        stats: gpu.stats,
        elapsedMs: performance.now() - started,
        ...(drawError ? { drawError } : {}),
      },
    });
  } catch (error) {
    post({ kind: 'rejected', session, id, generation, failure: failure(error) });
  } finally {
    busy = false;
  }
}
owner.onmessage = (event: MessageEvent<ScalarSessionRequest>) => {
  const request = event.data;
  if (disposed || !request) {
    return;
  }
  if (request.kind === 'init') {
    if (session !== -1 || !Number.isSafeInteger(request.session) || request.session < 1) {
      return;
    }
    session = request.session;
    generation = { session, document: 0, tick: 0 };
    try {
      request.canvas.addEventListener('webglcontextlost', (event) => {
        event.preventDefault();
        lost = true;
        dropCustom('GPU context lost');
        post({
          kind: 'context-lost',
          session,
          generation,
          failure: {
            code: 'context-lost',
            message:
              'GPU context lost. Reload the surface and explicitly reset the recipe; exact evolved-state recovery is unavailable.',
          },
        });
      });
      gpu = createScalarGpu(request.canvas);
      post({ kind: 'ready', session, capabilities: gpu.capabilities });
    } catch (error) {
      gpu?.dispose();
      post({ kind: 'init-error', session, failure: failure(error, 'capability') });
    }
    return;
  }
  if (request.session !== session) {
    if (request.kind === 'custom-port') {
      request.port.close();
    }
    return;
  }
  if (request.kind === 'dispose') {
    dropCustom('Scalar session disposed');
    gpu?.dispose();
    post({ kind: 'disposed', session });
    disposed = true;
    owner.close();
    return;
  }
  if (request.kind === 'custom-port') {
    if (request.connection !== connection || customPort || !customPending) {
      request.port.close();
      return;
    }
    customPort = request.port;
    const port = customPort;
    port.onmessage = (event) => {
      if (customPort === port) {
        receiveCustom(event.data);
      }
    };
    port.onmessageerror = () => {
      if (customPort === port) {
        dropCustom('Custom input reply could not be read');
      }
    };
    port.start();
    sendCustom();
    return;
  }
  if (request.kind === 'custom-failure') {
    if (request.connection === connection) {
      dropCustom(request.message);
    }
    return;
  }
  if (request.kind === 'command') {
    if (!Number.isSafeInteger(request.id) || request.id <= lastId) {
      return;
    }
    lastId = request.id;
    if (busy) {
      post({
        kind: 'rejected',
        session,
        id: request.id,
        generation,
        failure: { code: 'busy', message: 'GPU execution is busy' },
      });
      return;
    }
    busy = true;
    void execute(request.id, request.command);
  }
};
