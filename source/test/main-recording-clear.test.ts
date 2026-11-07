import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';

import { initialMainRecipe, MainController } from '../app/main-controller';
import { fieldRefKey, type FieldRef } from '../model/field-output';
import { requestedAnalysisSamples, type MainWorkspace } from '../model/field-workspace';
import type { ScalarObservation } from '../model/scalar-probes';
import type {
  FieldSessionOptions,
  FieldSessionCommit,
  FieldSessionOutput,
  FieldSessionRecordingBatchEvent,
  FieldSessionRecordingContext,
  FieldSessionRecordingErrorEvent,
  FieldSessionRecordingResetResult,
  FieldSessionWorkspaceResult,
} from '../runtime/field-session';
import { frames as framesOf, settle as settleOf } from './fixtures/frame-pump';

const fixture = vi.hoisted(() => ({
  workspace: undefined as MainWorkspace | undefined,
  eventSink: undefined as FieldSessionOptions['onEvent'],
  recordingResets: [] as {
    resolve: (result: FieldSessionRecordingResetResult) => void;
    promise: Promise<FieldSessionRecordingResetResult>;
  }[],
}));

function outputs(workspace: MainWorkspace): FieldSessionOutput[] {
  const mode = workspace.modes[workspace.experiments.active];
  const refs: FieldRef[] = [
    mode.primary.output,
    workspace.probes.point?.output,
    workspace.probes.line?.output,
    mode.inspectedCell?.output,
  ].filter((ref): ref is FieldRef => ref !== undefined);
  const samples = requestedAnalysisSamples(workspace);
  return refs
    .filter((ref, index) => refs.findIndex((other) => fieldRefKey(other) === fieldRefKey(ref)) === index)
    .map((ref) => ({
      descriptor: {
        ref,
        units: 'dimensionless',
        evaluation: 'analytic',
        lattice: { id: samples, h: 1 / (samples - 1) },
        outside: 'unavailable',
        reconstruction: { kind: 'component-bilinear', components: 1 },
        validity: 'finite',
      },
      appearanceAvailability: { sourceColors: null, wavePhase: null },
    }));
}

function commit(workspace: MainWorkspace): FieldSessionCommit {
  return {
    kind: 'commit',
    generation: { session: 1, document: 1, update: 0 },
    time: 0,
    poses: {},
    outputs: outputs(workspace),
    diagnostics: {
      updateMs: 0,
      inputUploadBytes: 0,
      parameterUploadBytes: 0,
      readbackBytes: 0,
      liveBuffers: 1,
    },
  };
}

vi.mock('../runtime/field-session', () => ({
  FieldSession: class {
    setDisplay() {}
    ready = Promise.resolve({});

    constructor(_canvas: HTMLCanvasElement, options: FieldSessionOptions) {
      fixture.eventSink = options.onEvent;
    }

    async replace(_document: unknown, workspace: MainWorkspace) {
      fixture.workspace = workspace;
      return commit(workspace);
    }

    async setWorkspace(workspace: MainWorkspace): Promise<FieldSessionWorkspaceResult> {
      fixture.workspace = workspace;
      const accepted = commit(workspace);
      return {
        kind: 'workspace',
        generation: accepted.generation,
        outputs: accepted.outputs,
        diagnostics: accepted.diagnostics,
      };
    }

    resetRecording(): Promise<FieldSessionRecordingResetResult> {
      let resolve!: (result: FieldSessionRecordingResetResult) => void;
      const promise = new Promise<FieldSessionRecordingResetResult>((done) => {
        resolve = done;
      });
      fixture.recordingResets.push({ resolve, promise });
      return promise;
    }

    async draw() {
      return undefined;
    }

    async observe() {
      throw new Error('This test does not need a manual probe observation');
    }

    dispose() {}
  },
}));

let controller: MainController | undefined;
const frames = (check: () => void) => framesOf(controller!, check);
const settle = () => settleOf(controller!);

beforeEach(() => {
  fixture.workspace = undefined;
  fixture.eventSink = undefined;
  fixture.recordingResets.length = 0;
});

afterEach(() => {
  controller?.dispose();
  controller = undefined;
});

async function setup() {
  const initial = initialMainRecipe();
  const output = initial.workspace.modes.living.primary.output;
  initial.workspace = {
    ...initial.workspace,
    probes: { point: { output, position: [0.25, 0.75] }, line: null, recording: true },
  };
  initial.workspace = { ...initial.workspace, playback: { ...initial.workspace.playback, playing: false } };
  controller = new MainController({} as HTMLCanvasElement, initial);
  await controller.ready;
  await settle();
  return controller;
}

function recordingContext(c: MainController, streamId: number): FieldSessionRecordingContext {
  const point = c.workspace.value.probes.point;
  if (!point) {
    throw new Error('Expected a configured point probe');
  }
  const descriptor = c.committed.value!.outputs.find(
    ({ descriptor }) => fieldRefKey(descriptor.ref) === fieldRefKey(point.output),
  )!.descriptor;
  return {
    streamId,
    output: point.output,
    descriptor,
    latticeId: descriptor.lattice.id,
    point: point.position,
  };
}

function deliver(event: FieldSessionRecordingBatchEvent) {
  if (!fixture.eventSink) {
    throw new Error('Controller did not subscribe to session events');
  }
  fixture.eventSink(event);
}

function deliverError(event: FieldSessionRecordingErrorEvent) {
  if (!fixture.eventSink) {
    throw new Error('Controller did not subscribe to session events');
  }
  fixture.eventSink(event);
}

test('Clear retires an in-flight recording batch while later samples continue in the same probe geometry', async () => {
  const c = await setup();
  const geometryAndRecording = c.workspace.value.probes;
  const receipt: ScalarObservation = {
    generation: c.committed.value!.generation,
    time: 0,
    value: 0.25,
  };
  c.pointReading.value = receipt;
  const oldStream = recordingContext(c, 1);
  c.clearProbes();
  expect(c.workspace.value.probes).toBe(geometryAndRecording);
  expect(c.workspace.value.probes.recording).toBe(true);
  expect(c.pointHistory.value).toEqual([]);
  expect(c.pointReading.value).toBeNull();
  await frames(() => expect(fixture.recordingResets).toHaveLength(1));
  const clear = fixture.recordingResets[0]!;

  deliver({
    kind: 'recording-batch',
    stream: oldStream,
    observations: [
      {
        sequence: 1,
        fixedStep: true,
        generation: { session: 1, document: 1, update: 0 },
        time: 0,
        value: 0.25,
      },
    ],
    closed: false,
  });
  expect(c.pointHistory.value).toEqual([]);
  const generation = c.committed.value!.generation;
  clear.resolve({ kind: 'recording-reset', generation, retiredThroughStreamId: 1 });
  await clear.promise;
  await settle();
  deliver({
    kind: 'recording-batch',
    stream: { ...oldStream, streamId: 2 },
    observations: [
      {
        sequence: 1,
        fixedStep: true,
        generation: { session: 1, document: 1, update: 1 },
        time: 1 / 60,
        value: 0.75,
      },
    ],
    closed: false,
  });

  expect(c.pointHistory.value).toEqual([
    { generation: { session: 1, document: 1, update: 1 }, time: 1 / 60, value: 0.75 },
  ]);
});

test('point geometry away-and-back queues ordered resets and excludes the retired stream', async () => {
  const c = await setup();
  const point = c.workspace.value.probes.point!;
  const original = recordingContext(c, 1);
  c.setProbes({ ...c.workspace.value.probes, point: { ...point, position: [0.5, 0.5] } });
  c.setProbes({ ...c.workspace.value.probes, point });
  await frames(() => expect(fixture.recordingResets).toHaveLength(1));

  const generation = c.committed.value!.generation;
  fixture.recordingResets[0]!.resolve({ kind: 'recording-reset', generation, retiredThroughStreamId: 1 });
  await fixture.recordingResets[0]!.promise;
  await frames(() => expect(fixture.recordingResets).toHaveLength(2));
  fixture.recordingResets[1]!.resolve({ kind: 'recording-reset', generation, retiredThroughStreamId: 2 });
  await fixture.recordingResets[1]!.promise;
  await settle();

  deliver({
    kind: 'recording-batch',
    stream: original,
    observations: [{ sequence: 1, fixedStep: true, generation, time: 0, value: 0.25 }],
    closed: false,
  });
  expect(c.pointHistory.value).toEqual([]);
  deliver({
    kind: 'recording-batch',
    stream: { ...original, streamId: 3 },
    observations: [{ sequence: 1, fixedStep: true, generation, time: 1 / 60, value: 0.75 }],
    closed: false,
  });
  expect(c.pointHistory.value.map(({ value }) => value)).toEqual([0.75]);
});

test('a fresh-stream failure delivered before reset result remains visible after its floor is accepted', async () => {
  const c = await setup();
  const existingError = c.error.value;
  const oldStream = recordingContext(c, 1);
  c.clearProbes();
  await frames(() => expect(fixture.recordingResets).toHaveLength(1));
  deliverError({
    kind: 'recording-error',
    stream: { ...oldStream, streamId: 2 },
    throughSequence: 0,
    failure: { code: 'observation', message: 'Fresh recording ring unavailable' },
  });
  expect(c.error.value).toBe(existingError);

  const generation = c.committed.value!.generation;
  fixture.recordingResets[0]!.resolve({ kind: 'recording-reset', generation, retiredThroughStreamId: 1 });
  await fixture.recordingResets[0]!.promise;
  await settle();
  expect(c.error.value).toBe('Fresh recording ring unavailable');
});
