import { afterEach, expect, test, vi } from 'vite-plus/test';

import { initialMainRecipe } from '../app/main-controller';
import type { FieldObjectDefinition } from '../model/field-document';
import { appendScalarObservation, type ScalarObservation } from '../model/scalar-probes';
import { FieldSession, type FieldSessionEvent } from '../runtime/field-session';
import type {
  FieldGpuScalarRecordingCapture,
  FieldGpuScalarRecordingRing,
  FieldWebGpuQueries,
} from '../runtime/field-webgpu-queries';
import { framePaces } from './fixtures/frame-paces';
import { presentationCanvas } from './fixtures/session-host';

const render = vi.hoisted(() => ({
  appendCount: 0,
  captureCount: 0,
  readCount: 0,
  retireCount: 0,
  evaluateCount: 0,
  readGate: undefined as Promise<void> | undefined,
  readStarted: undefined as (() => void) | undefined,
  readFailure: undefined as Error | undefined,
  rings: [] as any[],
}));

vi.mock('../runtime/custom-supervisor', async () =>
  (await import('./fixtures/session-host')).mockCustomSupervisorModule(),
);
vi.mock('../runtime/webgpu-context', async () =>
  (await import('./fixtures/webgpu-context-mock')).mockWebGpuContextModule(),
);

vi.mock('../runtime/field-webgpu', () => ({
  createFieldWebGpu: () => {
    const parameters = {},
      spans = new Map<number, unknown>();
    return {
      stats: { parameterUploadBytes: 0, liveBuffers: 0 },
      async evaluate() {
        render.evaluateCount++;
        spans.clear();
      },
      parameters() {
        return parameters;
      },
      output(rootIndex: number) {
        let span = spans.get(rootIndex);
        if (!span) {
          span = {
            rootIndex,
            sampleOffset: rootIndex * 289,
            n: 17,
            kind: 1,
            frame: { x: 0, y: 0, size: 1, rotation: 0 },
          };
          spans.set(rootIndex, span);
        }
        return span;
      },
      dispose() {},
    };
  },
}));

vi.mock('../runtime/field-webgpu-queries', async () => {
  const { workerScalarFrameMock } = await import('./fixtures/worker-scalar-frame-mock');
  return {
    FIELD_GPU_SCALAR_RECORDING_CAPACITY: 512,
    validateScalarFrameConfig: () => undefined,
    createFieldWebGpuQueries: async () => {
      const query = workerScalarFrameMock([]) as unknown as FieldWebGpuQueries;
      query.createScalarRecordingRing = async () => {
        const ring = {
          pending: [] as any[],
          capturePending: false,
          retired: false,
        } as unknown as FieldGpuScalarRecordingRing;
        render.rings.push(ring);
        return ring;
      };
      query.appendScalarRecordingPoint = async (ring: any) => {
        if (ring.pending.length === 512) {
          return false;
        }
        const index = render.appendCount++,
          unavailable = index > 0 && (index % 13 === 0 || index % 11 === 0);
        ring.pending.push({
          components: [unavailable ? 0 : index + 0.25, 0],
          flags: unavailable ? 0 : 1,
          kind: 1,
          nativeValid: !unavailable,
        });
        return true;
      };
      query.captureScalarRecording = async (ring: any) => {
        if (ring.capturePending) {
          throw Error('Mock ring already has a capture in flight');
        }
        ring.capturePending = true;
        render.captureCount++;
        const samples = ring.pending.splice(0);
        return { count: samples.length, samples, ring } as unknown as FieldGpuScalarRecordingCapture;
      };
      query.readScalarRecordingCapture = async (capture: any) => {
        render.readCount++;
        render.readStarted?.();
        try {
          await render.readGate;
          if (render.readFailure) {
            throw render.readFailure;
          }
          return capture.samples;
        } finally {
          capture.ring.capturePending = false;
        }
      };
      query.retireScalarRecordingRing = (ring: any) => {
        if (ring.pending.length || ring.capturePending) {
          throw Error('Mock ring retired before drain');
        }
        ring.retired = true;
        render.retireCount++;
      };
      return query;
    },
  };
});

vi.mock('../runtime/field-webgpu-inputs', () => ({
  describeFieldInputs: () => ({ bindings: [], regions: [], byteLength: 4 }),
  createFieldWebGpuInputs: () => ({
    stats: { inputUploadBytes: 0, liveBuffers: 0 },
    upload() {},
    buffer() {
      return {};
    },
    dispose() {},
  }),
}));

vi.mock('../runtime/field-webgpu-view', () => ({
  createFieldWebGpuView: async () => ({
    async render() {},
    dispose() {},
  }),
}));

const events: FieldSessionEvent[] = [];
const sessions: FieldSession[] = [];
afterEach(() => sessions.splice(0).forEach((session) => session.dispose()));

function recordingWorkspace(recipe = initialMainRecipe()) {
  const output = recipe.workspace.modes.living.primary.output;
  if (output.kind !== 'scalar') {
    throw Error('Recording fixture requires scalar primary output');
  }
  return {
    ...recipe.workspace,
    preferredAnalysisSamples: 17,
    probes: { point: { output, position: [0.375, 0.625] as const }, line: null, recording: true },
  };
}
async function setup(workspace = recordingWorkspace()) {
  events.length = 0;
  render.appendCount = 0;
  render.captureCount = 0;
  render.readCount = 0;
  render.retireCount = 0;
  render.evaluateCount = 0;
  render.readGate = undefined;
  render.readStarted = undefined;
  render.readFailure = undefined;
  render.rings.length = 0;
  const session = new FieldSession(presentationCanvas(), { onEvent: (event) => events.push(event) });
  sessions.push(session);
  await session.ready;
  const recipe = initialMainRecipe();
  recipe.workspace = workspace;
  const loaded = await session.replace(recipe.document, recipe.workspace, false);
  return { session, workspace, generation: loaded.generation };
}
function recordingEvents() {
  return events.filter((value) => value.kind === 'recording-batch' || value.kind === 'recording-error');
}

test('batches more than 512 accepted publications in order and waits only at saturated held-map capacity', async () => {
  const { session, ...initial } = await setup();
  let releaseRead!: () => void, readStarted!: () => void;
  const firstReadStarted = new Promise<void>((resolve) => (readStarted = resolve));
  render.readGate = new Promise<void>((resolve) => (releaseRead = resolve));
  render.readStarted = readStarted;
  const start = render.evaluateCount;
  for (let step = 2; step <= 512; step++) {
    await session.advance(1 / 60);
  }
  expect(render.appendCount).toBe(512);
  const filling = session.advance(1 / 60);
  await vi.waitFor(() => expect(render.readCount).toBe(1));
  await filling;
  for (let step = 514; step <= 1024; step++) {
    await session.advance(1 / 60);
  }
  const stagesBeforeBoundedWait = render.evaluateCount,
    saturated = session.advance(1 / 60);
  let settled = false;
  void saturated.then(() => (settled = true));
  await firstReadStarted;
  await vi.waitFor(() => expect(render.captureCount).toBe(1));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(render.evaluateCount).toBe(stagesBeforeBoundedWait);
  expect(settled).toBe(false);
  releaseRead();
  await saturated;

  const stopped = {
    ...initial.workspace,
    probes: { ...initial.workspace.probes, recording: false },
  };
  expect(await session.setWorkspace(stopped)).toMatchObject({ kind: 'workspace' });
  const batches = recordingEvents().filter((value) => value.kind === 'recording-batch');
  const observations = batches.flatMap((batch) =>
    batch.kind === 'recording-batch' ? batch.observations : [],
  );
  expect(observations.map((entry) => entry.sequence)).toEqual(
    Array.from({ length: 1025 }, (_, index) => index + 1),
  );
  expect(observations[11].value).toBeNull();
  expect(observations[13].value).toBeNull();
  expect(batches.filter((batch) => batch.kind === 'recording-batch' && batch.closed)).toHaveLength(1);
  expect(render.captureCount).toBe(3);
  expect(render.retireCount).toBe(1);
  expect(render.evaluateCount).toBeGreaterThan(start);
}, 30000);

test('same-time accepted edits retain one stream; point changes and stop close streams', async () => {
  const { session, ...initial } = await setup(),
    recipe = initialMainRecipe(),
    living = recipe.document.root.children.find((node) => node.id === initial.workspace.experiments.living);
  const findScalar = (node: FieldObjectDefinition): FieldObjectDefinition | undefined => {
    if (node.kind === 'field' && node.producer.kind !== 'painted') {
      return node;
    }
    return node.kind === 'group' ? node.children.map(findScalar).find(Boolean) : undefined;
  };
  const target = living?.kind === 'group' ? findScalar(living) : undefined;
  if (!target || target.kind !== 'field') {
    throw Error('Expected an editable scalar source');
  }

  await session.edit([{ kind: 'patch-scalar-values', targets: [target.id], patch: { gain: 1.2 } }]);
  expect(render.appendCount).toBe(2);

  const moved = {
    ...initial.workspace,
    probes: {
      ...initial.workspace.probes,
      point: { ...initial.workspace.probes.point!, position: [0.75, 0.25] as const },
    },
  };
  expect(await session.setWorkspace(moved)).toMatchObject({ kind: 'workspace' });
  await session.advance(1 / 60);
  const stopped = { ...moved, probes: { ...moved.probes, recording: false } };
  await session.setWorkspace(stopped);

  const batches = recordingEvents().filter((value) => value.kind === 'recording-batch');
  const contexts = [...new Map(batches.map((batch) => [batch.stream.streamId, batch.stream])).values()];
  expect(contexts).toHaveLength(2);
  expect(contexts[0].point).toEqual([0.375, 0.625]);
  expect(contexts[1].point).toEqual([0.75, 0.25]);
  const firstStream = batches.filter(
    (batch) => batch.kind === 'recording-batch' && batch.stream.streamId === contexts[0].streamId,
  );
  const firstObservations = firstStream.flatMap((batch) =>
    batch.kind === 'recording-batch' ? batch.observations : [],
  );
  expect(firstObservations.map((entry) => entry.sequence)).toEqual([1, 2]);
  expect(firstObservations[0].time).toBe(firstObservations[1].time);
  expect(firstObservations[0].generation.document).not.toBe(firstObservations[1].generation.document);
  expect(firstStream.some((batch) => batch.kind === 'recording-batch' && batch.closed)).toBe(true);
  expect(
    batches.some(
      (batch) =>
        batch.kind === 'recording-batch' && batch.closed && batch.stream.streamId === contexts[1].streamId,
    ),
  ).toBe(true);
});

test('map failure emits one recording error and stops successful delivery without rejecting the accepted field', async () => {
  const { session } = await setup();
  for (let step = 2; step <= 512; step++) {
    await session.advance(1 / 60);
  }
  render.readFailure = Error('Injected recording map failure');
  expect(await session.advance(1 / 60)).toMatchObject({ kind: 'commit' });
  await vi.waitFor(() =>
    expect(recordingEvents().some((value) => value.kind === 'recording-error')).toBe(true),
  );
  expect(recordingEvents().filter((value) => value.kind === 'recording-error')).toHaveLength(1);
  expect(recordingEvents().filter((value) => value.kind === 'recording-batch')).toHaveLength(0);
  expect(render.retireCount).toBe(1);
}, 30000);

test.each(Object.entries(framePaces))(
  '%s records 60 samples per simulated second, one per fixed step',
  async (_name, paces) => {
    const { session } = await setup();
    expect(render.appendCount).toBe(1);
    for (const seconds of paces) {
      await session.advance(seconds);
    }
    expect(Math.abs(render.appendCount - 1 - 120)).toBeLessThanOrEqual(1);
  },
);

test('an advance that takes no fixed step records nothing', async () => {
  const { session } = await setup();
  await session.advance(1 / 120);
  expect(render.appendCount).toBe(1);
  await session.advance(1 / 120);
  expect(render.appendCount).toBe(2);
  await session.advance(1 / 120);
  expect(render.appendCount).toBe(2);
});

/** The plot's points: what the main side keeps of the recorded samples, in order. */
async function recordedHistory(session: FieldSession, workspace: ReturnType<typeof recordingWorkspace>) {
  await session.setWorkspace({ ...workspace, probes: { ...workspace.probes, recording: false } });
  let history: readonly ScalarObservation[] = [];
  for (const event of recordingEvents()) {
    if (event.kind === 'recording-batch') {
      for (const entry of event.observations) {
        history = appendScalarObservation(history, entry, !entry.fixedStep);
      }
    }
  }
  return history;
}
function scalarEdit(workspace: ReturnType<typeof recordingWorkspace>, gain: number) {
  const living = initialMainRecipe().document.root.children.find(
    (node) => node.id === workspace.experiments.living,
  );
  const findScalar = (node: FieldObjectDefinition): FieldObjectDefinition | undefined => {
    if (node.kind === 'field' && node.producer.kind !== 'painted') {
      return node;
    }
    return node.kind === 'group' ? node.children.map(findScalar).find(Boolean) : undefined;
  };
  const target = living?.kind === 'group' ? findScalar(living) : undefined;
  return [{ kind: 'patch-scalar-values' as const, targets: [target!.id], patch: { gain } }];
}

test('a paused edit after a zero-step advance replaces the latest point with its own time', async () => {
  const { session, workspace } = await setup();
  await session.advance(1 / 60);
  await session.advance(1 / 120);
  await session.edit(scalarEdit(workspace, 1.2));
  const history = await recordedHistory(session, workspace);
  expect(history.map((entry) => entry.time)).toEqual([0, 0.025]);
});

test('editing every frame while playing at 120 Hz still records one point per fixed step', async () => {
  const { session, workspace } = await setup();
  for (let frame = 0; frame < 240; frame++) {
    await session.edit(scalarEdit(workspace, 1 + frame / 1000));
    await session.advance(1 / 120);
  }
  const history = await recordedHistory(session, workspace);
  expect(Math.abs(history.length - 121)).toBeLessThanOrEqual(1);
});
