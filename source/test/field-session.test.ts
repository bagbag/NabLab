import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

import type { FieldDocument } from '../model/field-document';
import type { FieldOutputDescriptor } from '../model/field-output';
import type { MainWorkspace } from '../model/field-workspace';
import { FieldSession } from '../runtime/field-session';
import type { FieldSessionReply, FieldSessionRequest } from '../runtime/field-session-protocol';
import type { FieldGpuPoint } from '../runtime/field-webgpu-queries';

const mocks = vi.hoisted(() => ({
  workers: [] as {
    posts: FieldSessionRequest[];
    reply: (reply: FieldSessionReply) => void;
    terminated: boolean;
  }[],
  customConnections: 0,
}));
class TestWorker {
  posts: FieldSessionRequest[] = [];
  terminated = false;
  onmessage: ((event: { data: FieldSessionReply }) => void) | null = null;
  onerror = null;
  onmessageerror = null;
  constructor() {
    mocks.workers.push(this);
  }
  postMessage(request: FieldSessionRequest) {
    this.posts.push(request);
  }
  terminate() {
    this.terminated = true;
  }
  reply(reply: FieldSessionReply) {
    this.onmessage?.({ data: reply });
  }
}
vi.mock('../runtime/custom-supervisor', () => ({
  CustomInputSupervisor: class {
    connect() {
      mocks.customConnections++;
      return new MessageChannel().port1;
    }
    dispose() {}
  },
}));
const canvas = () => ({ transferControlToOffscreen: () => ({}) }) as unknown as HTMLCanvasElement;
const document = { root: { id: 'input-snapshot' } } as unknown as FieldDocument;
const workspace = {} as MainWorkspace;
const generation = (session: number, document = 0, tick = 0) => ({ session, document, tick });
const commit = (session: number, document = 1, tick = 0) => ({
  kind: 'commit' as const,
  generation: generation(session, document, tick),
  time: tick / 60,
  poses: {},
  outputs: [],
  diagnostics: {
    updateMs: 1,
    parameterUploadBytes: 0,
    inputUploadBytes: 0,
    readbackBytes: 4,
    liveBuffers: 1,
  },
  drawErrors: [],
});
async function setup(options: ConstructorParameters<typeof FieldSession>[1] = {}) {
  const session = new FieldSession(canvas(), options);
  const worker = mocks.workers.at(-1)!;
  if (!worker) {
    await session.ready;
  }
  const id = worker.posts[0].session;
  worker.reply({
    kind: 'ready',
    session: id,
    capabilities: {
      backend: 'webgpu',
      gpuTimingSupported: false,
      maxAnalysisSamples: 1024,
      maxOutputBytes: 1e8,
      maxInputBytes: 1e8,
    },
  });
  await session.ready;
  return { session, worker, id };
}
function lastCommand(worker: (typeof mocks.workers)[number]) {
  const command = worker.posts.at(-1)!;
  if (command.kind !== 'command') {
    throw Error('Expected worker command');
  }
  return command;
}
function descriptor(output: { object: string; kind: 'scalar'; output: 'value' }): FieldOutputDescriptor {
  return {
    ref: output,
    units: 'legacy-value',
    evaluation: 'sampled',
    lattice: { id: 7, samples: 17, frame: {} as FieldOutputDescriptor['lattice']['frame'] },
    reconstruction: { kind: 'component-bilinear', components: 1 },
    outside: 'unavailable',
    validity: 'finite',
  };
}
describe('main mixed-field session boundary', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('Worker', TestWorker);
    mocks.workers.length = 0;
    mocks.customConnections = 0;
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  it('snapshots commands, reserves synchronously and advances only on a matching result', async () => {
    const { session, worker, id } = await setup();
    const input = structuredClone(document);
    const result = session.replace(input, workspace, false);
    await expect(session.advance()).rejects.toMatchObject({ code: 'busy' });
    (input.root as { id: string }).id = 'later mutation';
    await Promise.resolve();
    const request = lastCommand(worker);
    expect(request.basis).toEqual(generation(id));
    expect(request.command.kind === 'replace' && request.command.document.root.id).toBe('input-snapshot');
    worker.reply({ kind: 'result', session: id, id: request.id, result: commit(id, 8) });
    worker.reply({ kind: 'result', session: id + 1, id: request.id, result: commit(id) });
    worker.reply({ kind: 'result', session: id, id: request.id, result: commit(id) });
    expect((await result).generation).toEqual(generation(id, 1));
    const next = session.advance(2);
    await Promise.resolve();
    expect(lastCommand(worker).basis).toEqual(generation(id, 1));
    worker.reply({ kind: 'result', session: id, id: lastCommand(worker).id, result: commit(id, 1, 2) });
    expect((await next).time).toBe(2 / 60);
    expect(mocks.customConnections).toBe(0);
    session.dispose();
  });
  describe('command watchdog', () => {
    const start = async () => {
      const { session, worker, id } = await setup();
      const result = session.advance();
      const outcome = result.then(
        () => 'resolved',
        (error: Error & { code?: string }) => error.code,
      );
      await Promise.resolve();
      return { session, worker, id, result, outcome, request: lastCommand(worker) };
    };
    it('keeps a command alive past the silence limit while the worker reports busy', async () => {
      const { session, worker, id, outcome, request } = await start();
      for (let second = 0; second < 40; second += 5) {
        await vi.advanceTimersByTimeAsync(5000);
        worker.reply({ kind: 'busy', session: id, id: request.id });
      }
      worker.reply({ kind: 'result', session: id, id: request.id, result: commit(id, 0, 1) });
      expect(await outcome).toBe('resolved');
      session.dispose();
    });
    it('fails after the silence limit without a busy report', async () => {
      const { outcome } = await start();
      await vi.advanceTimersByTimeAsync(14999);
      await vi.advanceTimersByTimeAsync(1);
      expect(await outcome).toBe('execution');
    });
    it('fails at the overall command limit although the worker keeps reporting busy', async () => {
      const { worker, id, outcome, request } = await start();
      for (let second = 0; second < 125; second += 5) {
        await vi.advanceTimersByTimeAsync(5000);
        worker.reply({ kind: 'busy', session: id, id: request.id });
      }
      expect(await outcome).toBe('execution');
    });
  });
  it('accepts native submission only for advancement and keeps strict transactions distinct', async () => {
    const onEvent = vi.fn();
    const { session, worker, id } = await setup({ onEvent });
    try {
      const replacing = session.replace(document, workspace, false);
      await Promise.resolve();
      const replaceId = lastCommand(worker).id;
      worker.reply({
        kind: 'result',
        session: id,
        id: replaceId,
        result: { ...commit(id), kind: 'frame-submitted' },
      });
      await Promise.resolve();
      expect(onEvent).not.toHaveBeenCalled();
      await expect(session.advance()).rejects.toMatchObject({ code: 'busy' });
      worker.reply({ kind: 'result', session: id, id: replaceId, result: commit(id) });
      await replacing;
      onEvent.mockClear();

      const advancing = session.advance(2);
      void advancing.catch(() => undefined);
      await Promise.resolve();
      const frame = {
        ...commit(id, 1, 2),
        kind: 'frame-submitted' as const,
        diagnostics: { ...commit(id).diagnostics, readbackBytes: 0 },
      };
      worker.reply({ kind: 'result', session: id, id: lastCommand(worker).id, result: frame });
      expect(onEvent).toHaveBeenCalledExactlyOnceWith({ kind: 'frame-submitted', frame });
      expect(await advancing).toEqual(frame);
      const next = session.advance(1);
      await Promise.resolve();
      expect(lastCommand(worker).basis).toEqual(generation(id, 1, 2));
      worker.reply({ kind: 'result', session: id, id: lastCommand(worker).id, result: commit(id, 1, 3) });
      await next;
    } finally {
      session.dispose();
    }
  });
  it('sends profiling toggles before readiness and forwards samples without joining command acknowledgements', async () => {
    const onEvent = vi.fn(),
      session = new FieldSession(canvas(), { onEvent }),
      worker = mocks.workers.at(-1)!,
      init = worker.posts[0];
    if (init.kind !== 'init') {
      throw Error('Expected worker initialization');
    }
    session.setProfiling(true);
    expect(worker.posts[1]).toEqual({ kind: 'request-profiling', session: init.session, enabled: true });
    worker.reply({
      kind: 'ready',
      session: init.session,
      capabilities: {
        backend: 'webgpu',
        gpuTimingSupported: false,
        maxAnalysisSamples: 1024,
        maxOutputBytes: 1e8,
        maxInputBytes: 1e8,
      },
    });
    await expect(session.ready).resolves.toMatchObject({ gpuTimingSupported: false });

    const result = session.replace(document, workspace, false);
    await Promise.resolve();
    const request = lastCommand(worker);
    worker.reply({ kind: 'result', session: init.session, id: request.id, result: commit(init.session) });
    await expect(result).resolves.toMatchObject({ generation: generation(init.session, 1) });
    expect(onEvent).not.toHaveBeenCalledWith(expect.objectContaining({ kind: 'gpu-timing' }));
    onEvent.mockClear();

    const sample = {
      sequence: 1,
      stamp: { generation: generation(init.session, 1), time: 0, commandId: request.id },
      spans: [{ label: 'field.evaluate', milliseconds: 0.125 }],
      droppedPasses: 0,
      droppedSamples: 0,
      status: 'complete' as const,
    };
    worker.reply({ kind: 'gpu-timing', session: init.session, sample });
    expect(onEvent).toHaveBeenCalledExactlyOnceWith({ kind: 'gpu-timing', sample });
    session.setProfiling(false);
    expect(worker.posts.at(-1)).toEqual({ kind: 'request-profiling', session: init.session, enabled: false });
    session.dispose();
  });
  it('delivers captured controls without settling or rewinding a pending field advance', async () => {
    const onEvent = vi.fn();
    const { session, worker, id } = await setup({ onEvent });
    try {
      const replacing = session.replace(document, workspace, false);
      await Promise.resolve();
      worker.reply({ kind: 'result', session: id, id: lastCommand(worker).id, result: commit(id) });
      await replacing;
      onEvent.mockClear();
      const advancing = session.advance(2);
      await Promise.resolve();
      const output = { object: 'field', kind: 'scalar', output: 'value' } as const;
      const observation = {
        identity: { generation: generation(id, 1), time: 0, output, latticeId: 7, policyRevision: 2 },
        revision: 4,
        effective: { threshold: 0.4, bounds: { min: 0, max: 1 }, step: 0.01 },
        statistics: {
          available: true,
          min: 0,
          max: 1,
          validCount: 4,
          unavailableCount: 0,
          numericRejectCount: 0,
        },
      };
      worker.reply({ kind: 'scalar-controls', session: id + 1, observation });
      expect(onEvent).not.toHaveBeenCalled();
      worker.reply({ kind: 'scalar-controls', session: id, observation, readbackMs: 1.25 });
      expect(onEvent).toHaveBeenCalledExactlyOnceWith({
        kind: 'scalar-controls',
        observation,
        readbackMs: 1.25,
      });
      const stream = {
        streamId: 2,
        output,
        descriptor: descriptor(output),
        latticeId: 7,
        point: [0.25, 0.75] as const,
      };
      worker.reply({
        kind: 'recording-batch',
        session: id,
        readbackMs: 2.5,
        stream,
        observations: [],
        closed: false,
      });
      expect(onEvent).toHaveBeenLastCalledWith({
        kind: 'recording-batch',
        readbackMs: 2.5,
        stream,
        observations: [],
        closed: false,
      });
      const failure = { code: 'observation' as const, message: 'Captured controls could not be mapped' };
      worker.reply({
        kind: 'scalar-controls-error',
        session: id,
        identity: observation.identity,
        revision: 4,
        failure,
      });
      expect(onEvent).toHaveBeenLastCalledWith({
        kind: 'scalar-controls-error',
        identity: observation.identity,
        revision: 4,
        failure,
      });
      await expect(session.advance()).rejects.toMatchObject({ code: 'busy' });
      worker.reply({
        kind: 'result',
        session: id,
        id: lastCommand(worker).id,
        result: {
          ...commit(id, 1, 2),
          kind: 'frame-submitted',
        },
      });
      await advancing;
      const next = session.gatherNodes(output, 7, []);
      await Promise.resolve();
      expect(lastCommand(worker).basis).toEqual(generation(id, 1, 2));
      worker.reply({
        kind: 'result',
        session: id,
        id: lastCommand(worker).id,
        result: {
          kind: 'gather',
          generation: generation(id, 1, 2),
          output,
          latticeId: 7,
          samples: [],
        },
      });
      await next;
    } finally {
      session.dispose();
    }
  });
  it('posts a whole sample plan independently and returns its actual stamp after a later frame submission', async () => {
    const { session, worker, id } = await setup();
    try {
      const replacing = session.replace(document, workspace, false);
      await Promise.resolve();
      worker.reply({ kind: 'result', session: id, id: lastCommand(worker).id, result: commit(id) });
      await replacing;

      const output = { object: 'field', kind: 'scalar', output: 'value' } as const;
      const points: FieldGpuPoint[] = Array.from({ length: 17 * 17 }, (_, index) => [
        index % 17,
        Math.floor(index / 17),
      ]);
      const requested = session.observe({
        kind: 'samples',
        output,
        latticeId: 7,
        policyRevision: 3,
        geometryRevision: 5,
        coordinates: 'lattice',
        points,
      });
      await Promise.resolve();
      const request = worker.posts.at(-1)!;
      expect(request.kind).toBe('observe');
      if (request.kind !== 'observe') {
        throw Error('Expected an observation request');
      }
      expect(request.spec).toMatchObject({ kind: 'samples', output, latticeId: 7, points });
      expect(request.spec.kind === 'samples' && request.spec.points).toHaveLength(289);
      const duplicate = session.observe({
        kind: 'samples',
        output,
        latticeId: 7,
        policyRevision: 3,
        geometryRevision: 5,
        coordinates: 'lattice',
        points,
      });
      await expect(duplicate).rejects.toMatchObject({ code: 'busy' });
      expect(worker.posts.filter((posted) => posted.kind === 'observe')).toHaveLength(1);

      const advancing = session.advance(1);
      await Promise.resolve();
      const command = worker.posts.at(-1)!;
      expect(command.kind).toBe('command');
      if (command.kind !== 'command') {
        throw Error('Expected the field advance request');
      }
      expect(command.id).toBeGreaterThan(request.id);
      worker.reply({
        kind: 'result',
        session: id,
        id: command.id,
        result: { ...commit(id, 1, 1), kind: 'frame-submitted' },
      });
      await advancing;
      const capturedGeneration = generation(id, 1, 0),
        stamp = {
          captureId: request.id,
          generation: capturedGeneration,
          time: 0,
          readbackMs: 0.75,
          output,
          latticeId: 7,
          policyRevision: 3,
          geometryRevision: 5,
          descriptor: descriptor(output),
        },
        sample = {
          components: [2, 0] as const,
          flags: 1,
          kind: 1 as const,
          nativeValid: true,
          numericReject: false,
        };
      worker.reply({
        kind: 'observation-result',
        session: id,
        id: request.id,
        observation: { ...stamp, kind: 'samples', samples: Array.from({ length: 289 }, () => sample) },
      });
      const result = await requested;
      expect(result.generation).toEqual(capturedGeneration);
      expect(result.time).toBe(0);
      expect(result.readbackMs).toBe(0.75);
      expect(result.descriptor).toEqual(stamp.descriptor);
      expect(result.kind === 'samples' && result.samples).toHaveLength(289);
      const next = session.advance(1);
      await Promise.resolve();
      expect(lastCommand(worker).basis).toEqual(generation(id, 1, 1));
      worker.reply({ kind: 'result', session: id, id: lastCommand(worker).id, result: commit(id, 1, 2) });
      await next;
    } finally {
      session.dispose();
    }
  });
  it('returns the actual captured cell threshold from an effective threshold policy', async () => {
    const { session, worker, id } = await setup();
    try {
      const replacing = session.replace(document, workspace, false);
      await Promise.resolve();
      worker.reply({ kind: 'result', session: id, id: lastCommand(worker).id, result: commit(id) });
      await replacing;

      const output = { object: 'field', kind: 'scalar', output: 'value' } as const;
      const requested = session.observe({
        kind: 'cell',
        output,
        latticeId: 7,
        policyRevision: 4,
        geometryRevision: 6,
        cell: [2, 3],
        ambiguity: 'center',
        thresholdPolicy: { kind: 'effective' },
      });
      await Promise.resolve();
      const request = worker.posts.at(-1)!;
      expect(request.kind).toBe('observe');
      if (request.kind !== 'observe') {
        throw Error('Expected an observation request');
      }
      expect(request.spec).toMatchObject({ kind: 'cell', thresholdPolicy: { kind: 'effective' } });
      const advancing = session.advance(1);
      let advanceSettled = false;
      void advancing.then(() => {
        advanceSettled = true;
      });
      await Promise.resolve();
      const command = lastCommand(worker);
      worker.reply({
        kind: 'observation-result',
        session: id,
        id: request.id,
        observation: {
          captureId: request.id,
          kind: 'cell',
          generation: generation(id, 1, 0),
          time: 0,
          output,
          latticeId: 7,
          policyRevision: 4,
          geometryRevision: 6,
          descriptor: descriptor(output),
          cell: [2, 3],
          ambiguity: 'center',
          threshold: 0.625,
          observation: {
            available: true,
            numericReject: false,
            code: 0,
            center: 0.5,
            connectHigh: false,
            segmentCount: 0,
          },
        },
      });
      await expect(requested).resolves.toMatchObject({ kind: 'cell', threshold: 0.625 });
      await Promise.resolve();
      expect(advanceSettled).toBe(false);
      worker.reply({
        kind: 'result',
        session: id,
        id: command.id,
        result: { ...commit(id, 1, 1), kind: 'frame-submitted' },
      });
      await advancing;

      const explicit = session.observe({
        kind: 'cell',
        output,
        latticeId: 7,
        policyRevision: 5,
        geometryRevision: 6,
        cell: [1, 2],
        ambiguity: 'high',
        thresholdPolicy: { kind: 'explicit', threshold: 0.2 },
      });
      await Promise.resolve();
      const explicitRequest = worker.posts.at(-1)!;
      if (explicitRequest.kind !== 'observe') {
        throw Error('Expected the explicit-threshold observation request');
      }
      expect(explicitRequest.spec).toMatchObject({
        kind: 'cell',
        thresholdPolicy: { kind: 'explicit', threshold: 0.2 },
      });
      worker.reply({
        kind: 'observation-result',
        session: id,
        id: explicitRequest.id,
        observation: {
          captureId: explicitRequest.id,
          kind: 'cell',
          generation: generation(id, 1, 1),
          time: 1 / 60,
          output,
          latticeId: 7,
          policyRevision: 5,
          geometryRevision: 6,
          descriptor: descriptor(output),
          cell: [1, 2],
          ambiguity: 'high',
          threshold: Math.fround(0.2),
          observation: { available: false, numericReject: false },
        },
      });
      await expect(explicit).resolves.toMatchObject({ kind: 'cell', threshold: Math.fround(0.2) });
    } finally {
      session.dispose();
    }
  });
  it('settles a correlated observation error without failing the pending field advance', async () => {
    const { session, worker, id } = await setup();
    try {
      const replacing = session.replace(document, workspace, false);
      await Promise.resolve();
      worker.reply({ kind: 'result', session: id, id: lastCommand(worker).id, result: commit(id) });
      await replacing;

      const output = { object: 'field', kind: 'scalar', output: 'value' } as const;
      const observation = session.observe({
        kind: 'samples',
        output,
        latticeId: 7,
        policyRevision: 1,
        geometryRevision: 1,
        coordinates: 'world',
        points: [[0.5, 0.5]],
      });
      await Promise.resolve();
      const request = worker.posts.at(-1)!;
      if (request.kind !== 'observe') {
        throw Error('Expected an observation request');
      }
      const advancing = session.advance(1);
      await Promise.resolve();
      const command = lastCommand(worker);
      worker.reply({
        kind: 'observation-error',
        session: id,
        id: request.id,
        failure: { code: 'observation', message: 'Captured staging map failed' },
      });
      await expect(observation).rejects.toMatchObject({ code: 'observation' });
      worker.reply({
        kind: 'result',
        session: id,
        id: command.id,
        result: { ...commit(id, 1, 1), kind: 'frame-submitted' },
      });
      await expect(advancing).resolves.toMatchObject({
        kind: 'frame-submitted',
        generation: generation(id, 1, 1),
      });
    } finally {
      session.dispose();
    }
  });
  it('snapshots explicit policy intent separately from an automatic-channel freeze', async () => {
    const { session, worker, id } = await setup();
    const output = { object: 'field', kind: 'scalar', output: 'value' } as const;
    const updates = [{ output, revision: 1, threshold: 0.5, bounds: { min: 0, max: 1 } }];
    const pending = session.setWorkspace(workspace, updates);
    updates[0].threshold = 0.9;
    updates[0].bounds.max = 2;
    await Promise.resolve();
    expect(lastCommand(worker).command).toMatchObject({
      kind: 'workspace',
      policyUpdates: [{ output, revision: 1, threshold: 0.5, bounds: { min: 0, max: 1 } }],
    });
    worker.reply({
      kind: 'result',
      session: id,
      id: lastCommand(worker).id,
      result: {
        kind: 'workspace',
        generation: generation(id),
        outputs: [],
        diagnostics: commit(id).diagnostics,
        drawErrors: [],
      },
    });
    await pending;
    session.dispose();
  });
  it('allocates request IDs in posting order across concurrent view and field operations', async () => {
    const { session, worker, id } = await setup();
    const attaching = session.attachView('comparison', canvas());
    const replacing = session.replace(document, workspace, false);
    void attaching.catch(() => undefined);
    void replacing.catch(() => undefined);
    try {
      await Promise.resolve();
      const ids = worker.posts.flatMap((request) => ('id' in request ? [request.id] : []));
      expect(ids).toEqual([...ids].toSorted((a, b) => a - b));
      const view = worker.posts.find((request) => request.kind === 'attach-view')!;
      if (view.kind !== 'attach-view') {
        throw Error('Expected comparison attachment');
      }
      worker.reply({ kind: 'view-ready', session: id, id: view.id, surface: 'comparison' });
      worker.reply({ kind: 'result', session: id, id: lastCommand(worker).id, result: commit(id) });
      await Promise.all([attaching, replacing]);
    } finally {
      session.dispose();
    }
  });
  it('view-only acknowledgements never emit a field commit', async () => {
    const { session, worker, id } = await setup();
    const result = session.setWorkspace(workspace);
    await Promise.resolve();
    const request = lastCommand(worker);
    worker.reply({
      kind: 'result',
      session: id,
      id: request.id,
      result: {
        kind: 'workspace',
        generation: generation(id),
        outputs: [],
        diagnostics: commit(id).diagnostics,
        drawErrors: [],
      },
    });
    expect((await result).kind).toBe('workspace');
    expect(lastCommand(worker).basis).toEqual(generation(id));
    session.dispose();
  });
  it('requests exact lattice addresses distinctly from reconstructed world points', async () => {
    const { session, worker, id } = await setup();
    const output = { object: 'field', kind: 'scalar', output: 'value' } as const;
    const points: [number, number][] = [
      [16, 0],
      [0, 16],
    ];
    const result = session.gatherNodes(output, 7, points);
    points[0][0] = 99;
    await Promise.resolve();
    const request = lastCommand(worker);
    expect(request.command).toEqual({
      kind: 'gather',
      coordinates: 'lattice',
      output,
      latticeId: 7,
      points: [
        [16, 0],
        [0, 16],
      ],
    });
    worker.reply({
      kind: 'result',
      session: id,
      id: request.id,
      result: { kind: 'gather', generation: generation(id), output, latticeId: 7, samples: [] },
    });
    expect((await result).latticeId).toBe(7);
    session.dispose();
  });
  it('assigns observation IDs in post order when requests are queued before readiness', async () => {
    const session = new FieldSession(canvas()),
      worker = mocks.workers.at(-1)!,
      id = worker.posts[0].session,
      output = { object: 'field', kind: 'scalar', output: 'value' } as const;
    const observing = session.observe({
        kind: 'samples',
        output,
        latticeId: 7,
        policyRevision: 0,
        geometryRevision: 0,
        coordinates: 'world',
        points: [[0.5, 0.5]],
      }),
      advancing = session.advance(),
      attaching = session.attachView('comparison', canvas());
    void observing.catch(() => undefined);
    void advancing.catch(() => undefined);
    void attaching.catch(() => undefined);
    worker.reply({
      kind: 'ready',
      session: id,
      capabilities: {
        backend: 'webgpu',
        gpuTimingSupported: false,
        maxAnalysisSamples: 1024,
        maxOutputBytes: 1e8,
        maxInputBytes: 1e8,
      },
    });
    await session.ready;
    const posted = worker.posts.filter((request) => 'id' in request),
      ids = posted.map((request) => ('id' in request ? request.id : -1));
    expect(posted.map((request) => request.kind)).toEqual(['observe', 'command', 'attach-view']);
    expect(ids).toEqual(ids.toSorted((a, b) => a - b));
    session.dispose();
    await Promise.allSettled([observing, advancing, attaching]);
  });
  it('rejection retains the accepted basis and allows a later request', async () => {
    const onEvent = vi.fn();
    const { session, worker, id } = await setup({ onEvent });
    const rejected = session.replace(document, workspace, false);
    await Promise.resolve();
    worker.reply({
      kind: 'rejected',
      session: id,
      id: lastCommand(worker).id,
      generation: generation(id),
      failure: { code: 'execution', message: 'bad input' },
    });
    await expect(rejected).rejects.toThrow('bad input');
    expect(onEvent).not.toHaveBeenCalled();
    const next = session.replace(document, workspace, false);
    await Promise.resolve();
    expect(lastCommand(worker).basis).toEqual(generation(id));
    worker.reply({ kind: 'result', session: id, id: lastCommand(worker).id, result: commit(id) });
    await next;
    session.dispose();
  });
  it('matches observations to output and lattice as well as generation', async () => {
    const { session, worker, id } = await setup();
    const output = { object: 'flow', kind: 'vector', output: 'velocity', meaning: 'velocity' } as const;
    const query = session.gather(output, 6, [[0.2, 0.3]]);
    await Promise.resolve();
    const request = lastCommand(worker);
    worker.reply({
      kind: 'result',
      session: id,
      id: request.id,
      result: { kind: 'gather', generation: generation(id), output, latticeId: 5, samples: [] },
    });
    let settled = false;
    void query.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    worker.reply({
      kind: 'result',
      session: id,
      id: request.id,
      result: {
        kind: 'gather',
        generation: generation(id),
        output: { meaning: 'velocity', output: 'velocity', kind: 'vector', object: 'flow' },
        latticeId: 6,
        samples: [],
      },
    });
    expect((await query).latticeId).toBe(6);
    session.dispose();
  });
  it('rejects pending commands on context loss and retires the custom supervisor/worker', async () => {
    const { session, worker, id } = await setup();
    const pending = session.advance();
    worker.reply({
      kind: 'context-lost',
      session: id,
      generation: generation(id),
      failure: { code: 'context-lost', message: 'device lost' },
    });
    await expect(pending).rejects.toMatchObject({ code: 'context-lost' });
    await expect(session.advance()).rejects.toMatchObject({ code: 'disposed' });
    worker.reply({ kind: 'disposed', session: id });
    expect(worker.terminated).toBe(true);
  });
  it('disposes while initialization is pending without posting a later command', async () => {
    const session = new FieldSession(canvas());
    const worker = mocks.workers[0];
    const pending = session.replace(document, workspace, false);
    session.dispose();
    await expect(pending).rejects.toMatchObject({ code: 'disposed' });
    await vi.advanceTimersByTimeAsync(250);
    expect(worker.terminated).toBe(true);
    expect(worker.posts.filter((request) => request.kind === 'command')).toHaveLength(0);
  });
});
