import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';

import { MainController, initialMainRecipe } from '../app/main-controller';
import { patchLook } from '../looks';
import { fieldRefKey } from '../model/field-output';
import { viewGridKey, viewSamples, withSelectedOutput, type MainWorkspace } from '../model/field-workspace';
import type { ViewRaster } from '../model/view-transform';
import type {
  FieldFrame,
  FieldSessionEvent,
  FieldSessionCapturedObservation,
  FieldSessionObserveSpec,
  FieldSessionCommit,
  FieldSessionOutput,
  FieldSessionRecordingEvent,
} from '../runtime/field-session';
import { frames as framesOf, pumped as pumpedOf, settle as settleOf } from './fixtures/frame-pump';

const wire = vi.hoisted(() => ({
  workspace: undefined as MainWorkspace | undefined,
  document: 1,
  update: 0,
  time: 0,
  observations: [] as FieldSessionObserveSpec[],
  gate: undefined as Promise<void> | undefined,
  workspaceGate: undefined as Promise<void> | undefined,
  reject: false,
  active: 0,
  maximum: 0,
  nextCaptureUpdate: undefined as number | undefined,
  threshold: 0.8125,
  eventSink: undefined as ((event: FieldSessionEvent) => void) | undefined,
  raster: { cssWidth: 320, cssHeight: 320, width: 320, height: 320 } as ViewRaster,
  rasterRevision: 0,
}));
/** One output per (grid, ref) the active mode's views show; probes and the inspected cell sit on those views. */
function outputs(): FieldSessionOutput[] {
  const workspace = wire.workspace!,
    shown = workspace.modes[workspace.experiments.active].views.map((view) => ({
      grid: viewGridKey(workspace, view),
      ref: view.subject,
      samples: viewSamples(workspace, view),
    }));
  return shown
    .filter(
      (item, i) =>
        shown.findIndex(
          (other) => other.grid === item.grid && fieldRefKey(other.ref) === fieldRefKey(item.ref),
        ) === i,
    )
    .map(({ grid, ref, samples }) => ({
      grid,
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
function publication(): FieldSessionCommit {
  return {
    kind: 'commit',
    generation: { session: 1, document: wire.document, update: wire.update },
    time: wire.time,
    outputs: outputs(),
    poses: {},
    diagnostics: {
      updateMs: 0,
      inputUploadBytes: 0,
      parameterUploadBytes: 0,
      readbackBytes: 0,
      liveBuffers: 1,
    },
  };
}
function frame(surface = 0): FieldFrame {
  return {
    views: [
      {
        surface,
        revision: wire.rasterRevision,
        raster: wire.raster,
        camera: wire.workspace!.camera,
        generation: { session: 1, document: wire.document, update: wire.update },
        output: wire.workspace!.modes[wire.workspace!.experiments.active].views[0].subject,
      },
    ],
    drawErrors: [],
    drawMs: 1,
  };
}
vi.mock('../runtime/field-session', () => ({
  FieldSession: class {
    setDisplay() {}
    constructor(_canvas: HTMLCanvasElement, options: { onEvent?: (event: FieldSessionEvent) => void }) {
      wire.eventSink = options.onEvent;
    }
    ready = Promise.resolve({});
    async replace(_document: unknown, workspace: MainWorkspace) {
      wire.workspace = workspace;
      return publication();
    }
    async setWorkspace(workspace: MainWorkspace) {
      wire.workspace = workspace;
      await wire.workspaceGate;
      return { ...publication(), kind: 'workspace' };
    }
    async resetRecording() {
      return {
        kind: 'recording-reset' as const,
        generation: { session: 1, document: 1, update: 0 },
        retiredThroughStreamId: 0,
      };
    }
    async advance(seconds: number) {
      wire.update++;
      wire.time += seconds;
      return publication();
    }
    async edit() {
      wire.document++;
      return publication();
    }
    async editAhead() {
      return this.edit();
    }
    replaceAhead(document: unknown, workspace: MainWorkspace) {
      return this.replace(document, workspace);
    }
    setWorkspaceAhead(workspace: MainWorkspace) {
      return this.setWorkspace(workspace);
    }
    async observe(spec: FieldSessionObserveSpec): Promise<FieldSessionCapturedObservation> {
      wire.observations.push(structuredClone(spec));
      wire.active++;
      wire.maximum = Math.max(wire.maximum, wire.active);
      const update = wire.nextCaptureUpdate ?? wire.update;
      wire.nextCaptureUpdate = undefined;
      const stamp = {
        captureId: wire.observations.length,
        generation: { session: 1, document: wire.document, update },
        time: update / 60,
        output: spec.output,
        latticeId: spec.latticeId,
        policyRevision: spec.policyRevision,
        geometryRevision: spec.geometryRevision,
        descriptor: outputs().find((entry) => fieldRefKey(entry.descriptor.ref) === fieldRefKey(spec.output))!
          .descriptor,
      };
      const result: FieldSessionCapturedObservation =
        spec.kind === 'cell'
          ? {
              ...stamp,
              kind: 'cell',
              cell: spec.cell,
              ambiguity: spec.ambiguity,
              threshold: wire.threshold,
              observation: { available: true, code: 5 },
            }
          : {
              ...stamp,
              kind: 'samples',
              samples: spec.points.map(([x, y], i) => ({
                components: [x - y + update, 0],
                flags: 1,
                kind: 1,
                nativeValid: i !== 2,
              })),
            };
      try {
        await wire.gate;
        if (wire.reject) {
          wire.reject = false;
          throw Error('Captured map failed');
        }
        return result;
      } finally {
        wire.active--;
      }
    }
    resizeView(_surface: number, raster: ViewRaster) {
      wire.raster = raster;
      wire.rasterRevision++;
    }
    async draw() {
      return frame();
    }
    dispose() {}
  },
}));
let controller: MainController | undefined;
/** Display frames until the check holds; see fixtures/frame-pump. */
const frames = (check: () => void) => framesOf(controller!, check);
const settle = () => settleOf(controller!);
const pumped = <T>(work: Promise<T>) => pumpedOf(controller!, work);
beforeEach(() => {
  wire.workspace = undefined;
  wire.document = 1;
  wire.update = wire.time = 0;
  wire.observations.length = 0;
  wire.gate = undefined;
  wire.workspaceGate = undefined;
  wire.reject = false;
  wire.active = 0;
  wire.maximum = 0;
  wire.nextCaptureUpdate = undefined;
  wire.threshold = 0.8125;
  wire.eventSink = undefined;
  wire.raster = { cssWidth: 320, cssHeight: 320, width: 320, height: 320 };
  wire.rasterRevision = 0;
});
afterEach(() => {
  controller?.dispose();
  controller = undefined;
});
async function setup(playing = true) {
  const initial = initialMainRecipe();
  initial.workspace = { ...initial.workspace, playback: { ...initial.workspace.playback, playing } };
  controller = new MainController({} as HTMLCanvasElement, initial);
  await controller.ready;
  await idle();
  return controller;
}
const idle = settle;
function hold() {
  let release!: () => void;
  wire.gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return () => {
    wire.gate = undefined;
    release();
  };
}
function point(_c: MainController, x = 0.25) {
  return { view: 0, position: [x, 0.75] as const };
}
function recordingContext(
  c: MainController,
  streamId: number,
  position: readonly [number, number] = [0.25, 0.75],
) {
  const output = c.workspace.value.modes.living.views[0].subject,
    descriptor = c.committed.value!.outputs.find(
      (entry) => fieldRefKey(entry.descriptor.ref) === fieldRefKey(output),
    )!.descriptor;
  return { streamId, output, descriptor, latticeId: descriptor.lattice.id, point: position };
}
function recordingEvent(event: FieldSessionRecordingEvent) {
  if (!wire.eventSink) {
    throw Error('Controller did not subscribe to session events');
  }
  wire.eventSink(event);
}
async function captured(count: number) {
  await frames(() => expect(wire.observations).toHaveLength(count));
}
async function step(c: MainController, update: number) {
  c.handle({ kind: 'step' });
  await frames(() => expect(c.committed.value?.generation.update).toBe(update));
}

test('a held whole-plan observation leaves native advances free and retains its actual older clock', async () => {
  const c = await setup(),
    release = hold();
  c.setProbes({ point: point(c), line: null, recording: false });
  await captured(1);
  await step(c, 1);
  await step(c, 2);
  expect(c.busy.value).toBe(false);
  const clocks: number[] = [];
  const unsubscribe = c.pointReading.subscribe((reading) => {
    if (reading) {
      clocks.push(reading.generation.update);
    }
  });
  release();
  await frames(() => expect(c.pointReading.value?.generation.update).toBe(2));
  expect(clocks).toEqual([0, 2]);
  expect(c.pointReading.value).toMatchObject({ time: 2 / 60, value: 1.5 });
  unsubscribe();
  expect(c.committed.value?.generation.update).toBe(2);
  expect(wire.observations[0]).toMatchObject({
    kind: 'samples',
    points: [[0.25, 0.75]],
  });
  expect(wire.maximum).toBe(1);
});

test('point and line share a whole plan, use capture time rather than request time, and preserve null gaps', async () => {
  const c = await setup();
  wire.nextCaptureUpdate = 2;
  c.setProbes({ point: point(c), line: { view: 0, start: [0, 0.5], end: [1, 0.5] }, recording: false });
  await frames(() => expect(c.lineReading.value?.values).toHaveLength(64));
  expect(wire.observations).toHaveLength(1);
  const spec = wire.observations[0];
  if (spec.kind !== 'samples') {
    throw Error('Expected samples');
  }
  expect(spec.points).toHaveLength(65);
  expect(c.pointReading.value).toMatchObject({ time: 2 / 60, generation: { update: 2 }, value: 1.5 });
  expect(c.lineReading.value).toMatchObject({ time: 2 / 60, generation: { update: 2 } });
  expect(c.lineReading.value!.values[1]).toBeNull();
});

test('paused probes refresh an obsolete held receipt to the exact latest frame', async () => {
  const c = await setup(false),
    release = hold();
  c.setProbes({ point: point(c), line: null, recording: false });
  await captured(1);
  await step(c, 1);
  release();
  await frames(() => expect(c.pointReading.value?.generation.update).toBe(1));
  expect(c.pointReading.value?.time).toBe(1 / 60);
  expect(wire.observations).toHaveLength(2);
  expect(wire.maximum).toBe(1);
});

test('geometry away and back, then Clear, invalidate receipts without removing probe geometry', async () => {
  const c = await setup(),
    release = hold();
  const seen: number[] = [];
  const unsubscribe = c.pointReading.subscribe((value) => {
    if (value?.value !== null && value?.value !== undefined) {
      seen.push(value.value);
    }
  });
  c.setProbes({ point: point(c), line: null, recording: false });
  await captured(1);
  c.setProbes({ point: point(c, 0.8), line: null, recording: false });
  c.setProbes({ point: point(c), line: null, recording: false });
  await idle();
  c.clearProbes();
  release();
  await frames(() => expect(wire.active).toBe(0));
  expect(c.pointReading.value).toBeNull();
  expect(seen).toEqual([]);
  expect(c.workspace.value.probes.point).not.toBeNull();
  expect(wire.observations).toHaveLength(1);
  unsubscribe();
});

test('observation map failure is contextual and explicit retry works without pausing animation', async () => {
  const c = await setup();
  wire.reject = true;
  c.setProbes({ point: point(c), line: null, recording: false });
  await frames(() => expect(c.error.value).toBe('Captured map failed'));
  expect(c.workspace.value.playback.playing).toBe(true);
  expect(c.available.value).toBe(true);
  await step(c, 1);
  expect(wire.observations).toHaveLength(1);
  c.captureProbes();
  await frames(() => expect(c.pointReading.value?.generation.update).toBe(1));
});

test('cell observation borrows effective policy and retains captured threshold/clock during playback', async () => {
  const c = await setup(),
    release = hold();
  c.inspectCell([2, 3], 0);
  await captured(1);
  await step(c, 1);
  await step(c, 2);
  const seen: number[] = [];
  const unsubscribe = c.cell.subscribe((value) => {
    if (value) {
      seen.push(value.generation.update);
    }
  });
  release();
  await frames(() => expect(c.cell.value?.generation.update).toBe(2));
  expect(seen[0]).toBe(0);
  expect(c.cell.value).toMatchObject({ threshold: 0.8125, time: 2 / 60, cell: [2, 3] });
  expect(
    wire.observations.every((spec) => spec.kind === 'cell' && spec.thresholdPolicy.kind === 'effective'),
  ).toBe(true);
  expect(wire.maximum).toBe(1);
  unsubscribe();
});

test('paused cell receipts become exact and changed cells never publish an old location', async () => {
  const c = await setup(false),
    release = hold();
  c.inspectCell([2, 3], 0);
  await captured(1);
  await step(c, 1);
  c.inspectCell([4, 5], 0);
  await idle();
  const seen: number[][] = [];
  const unsubscribe = c.cell.subscribe((value) => {
    if (value) {
      seen.push([...value.cell]);
    }
  });
  release();
  await frames(() => expect(c.cell.value?.cell).toEqual([4, 5]));
  expect(c.cell.value?.generation.update).toBe(1);
  expect(seen).toEqual([[4, 5]]);
  unsubscribe();
});

test('geometry away and back rejects the first receipt and captures the current intent once', async () => {
  const c = await setup(),
    release = hold();
  const seen: number[] = [];
  const unsubscribe = c.pointReading.subscribe((value) => {
    if (value) {
      seen.push(value.generation.update);
    }
  });
  c.setProbes({ point: point(c), line: null, recording: false });
  await captured(1);
  await step(c, 1);
  c.setProbes({ point: point(c, 0.8), line: null, recording: false });
  c.setProbes({ point: point(c), line: null, recording: false });
  await idle();
  release();
  await frames(() => expect(c.pointReading.value?.generation.update).toBe(1));
  expect(seen).toEqual([1]);
  expect(wire.observations).toHaveLength(2);
  unsubscribe();
});

test('labels and measurements alternate one read slot while field updates keep coalescing', async () => {
  const c = await setup(),
    release = hold();
  c.setProbes({ point: point(c), line: null, recording: false });
  await captured(1);
  const workspace = c.workspace.value,
    mode = workspace.modes.living,
    [first, ...rest] = mode.views;
  c.setWorkspace({
    ...workspace,
    modes: {
      ...workspace.modes,
      living: {
        ...mode,
        views: [
          { ...first, look: patchLook(first.look, { layers: { analysis: { values: true } } }) },
          ...rest,
        ],
      },
    },
  });
  c.setValueLabelMeasure((text) => text.length * 6);
  c.resizeView(0, 400, 400, 1);
  await step(c, 1);
  await step(c, 2);
  c.captureProbes();
  release();
  await frames(() => expect(c.pointReading.value?.generation.update).toBe(2));
  await frames(() => expect(c.valueLabelCapture.value?.generation.update).toBe(2));
  expect(
    wire.observations.slice(0, 3).map((spec) => (spec.kind === 'samples' ? spec.points.length > 65 : 'cell')),
  ).toEqual([false, true, false]);
  expect(wire.maximum).toBe(1);
  expect(c.pointHistory.value).toEqual([]);
});

test('continuous cell refresh yields to pending probes before taking its next capture', async () => {
  const c = await setup(),
    release = hold();
  c.inspectCell([2, 3], 0);
  await captured(1);
  c.setProbes({ point: point(c), line: null, recording: false });
  await step(c, 1);
  await step(c, 2);
  release();
  await frames(() => expect(c.pointReading.value).not.toBeNull());
  expect(wire.observations.slice(0, 2).map((spec) => spec.kind)).toEqual(['cell', 'samples']);
  expect(wire.maximum).toBe(1);
});

test('removing the queued second view read retires its plan and permits a later explicit capture', async () => {
  const c = await setup(),
    release = hold();
  c.handle({ kind: 'add-view' });
  await idle();
  c.setProbes({ point: point(c), line: { view: 1, start: [0, 0.5], end: [1, 0.5] }, recording: false });
  await captured(1);
  c.setProbes({ point: point(c), line: null, recording: false });
  await idle();
  release();
  await frames(() => expect(wire.active).toBe(0));
  c.captureProbes();
  await frames(() => expect(wire.observations).toHaveLength(2));
  expect(c.lineReading.value).toBeNull();
});

test('a pending point gather cannot overwrite a newer recording observation', async () => {
  const c = await setup(),
    release = hold();
  c.setProbes({ point: point(c), line: null, recording: true });
  await captured(1);
  await step(c, 1);
  recordingEvent({
    kind: 'recording-batch',
    stream: recordingContext(c, 4),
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
  release();
  await frames(() => expect(wire.active).toBe(0));
  await idle();
  expect(c.pointReading.value).toMatchObject({ generation: { update: 1 }, value: 0.75 });
});

test('native recording consumes ordered values and gaps without per-frame maps and survives document edits', async () => {
  const c = await setup(false);
  c.setProbes({ point: point(c), line: null, recording: true });
  await frames(() => expect(wire.observations).toHaveLength(1));
  await frames(() => expect(wire.active).toBe(0));
  const captureCount = wire.observations.length,
    stream = recordingContext(c, 4);
  recordingEvent({
    kind: 'recording-batch',
    stream,
    observations: [
      {
        sequence: 1,
        fixedStep: true,
        generation: { session: 1, document: 1, update: 0 },
        time: 0,
        value: 0.25,
      },
      {
        sequence: 2,
        fixedStep: true,
        generation: { session: 1, document: 1, update: 1 },
        time: 1 / 60,
        value: null,
      },
    ],
    closed: false,
  });
  expect(c.pointHistory.value.map(({ value }) => value)).toEqual([0.25, null]);

  await step(c, 1);
  expect(wire.observations).toHaveLength(captureCount);
  const living = c.document.value.root.children.find((node) => node.id === '$living');
  if (living?.kind !== 'group') {
    throw Error('Expected Living branch');
  }
  const aggregate = living.children[0];
  if (aggregate?.kind !== 'group') {
    throw Error('Expected scalar aggregate');
  }
  const target = aggregate.children[0];
  if (target?.kind !== 'field') {
    throw Error('Expected scalar field target');
  }
  await pumped(c.edit([{ kind: 'patch-scalar-values', targets: [target.id], patch: { gain: 1.1 } }]));
  expect(c.committed.value?.generation.document).toBe(2);
  recordingEvent({
    kind: 'recording-batch',
    stream,
    observations: [
      {
        sequence: 3,
        fixedStep: false,
        generation: { session: 1, document: 2, update: 1 },
        time: 1 / 60,
        value: 0.5,
      },
    ],
    closed: false,
  });
  expect(c.pointHistory.value).toEqual([
    { generation: { session: 1, document: 1, update: 0 }, time: 0, value: 0.25 },
    { generation: { session: 1, document: 2, update: 1 }, time: 1 / 60, value: 0.5 },
  ]);
});

test('recording context changes clear old history, close preserves it, and errors retain delivered data', async () => {
  const c = await setup(false),
    first = recordingContext(c, 10);
  c.setProbes({ point: point(c), line: null, recording: true });
  await idle();
  recordingEvent({
    kind: 'recording-batch',
    stream: first,
    observations: [
      { sequence: 1, fixedStep: true, generation: { session: 1, document: 1, update: 0 }, time: 0, value: 3 },
    ],
    closed: false,
  });
  recordingEvent({ kind: 'recording-batch', stream: first, observations: [], closed: true });
  expect(c.pointHistory.value.map(({ value }) => value)).toEqual([3]);
  c.setProbes({ point: point(c, 0.8), line: null, recording: true });
  expect(c.pointHistory.value).toEqual([]);
  recordingEvent({ kind: 'recording-batch', stream: first, observations: [], closed: true });
  expect(c.pointHistory.value).toEqual([]);
  // The new position queues a recording reset; the session opens the next stream only after it completes.
  await idle();

  const second = recordingContext(c, 11, [0.8, 0.75]);
  recordingEvent({
    kind: 'recording-batch',
    stream: second,
    observations: [
      {
        sequence: 1,
        fixedStep: true,
        generation: { session: 1, document: 1, update: 0 },
        time: 0,
        value: null,
      },
    ],
    closed: false,
  });
  recordingEvent({
    kind: 'recording-error',
    stream: second,
    throughSequence: 4,
    failure: { code: 'observation', message: 'Recording read failed' },
  });
  expect(c.pointHistory.value.map(({ value }) => value)).toEqual([null]);
  expect(c.error.value).toBe('Recording read failed');
  expect(c.status.value).toBe('Point recording unavailable');
});

test('a skipped recording sequence closes the stream without appending later observations', async () => {
  const c = await setup(false),
    stream = recordingContext(c, 12);
  c.setProbes({ point: point(c), line: null, recording: true });
  await idle();
  recordingEvent({
    kind: 'recording-batch',
    stream,
    observations: [
      {
        sequence: 1,
        fixedStep: true,
        generation: { session: 1, document: 1, update: 0 },
        time: 0,
        value: 0.25,
      },
      {
        sequence: 3,
        fixedStep: true,
        generation: { session: 1, document: 1, update: 2 },
        time: 2 / 60,
        value: 0.75,
      },
    ],
    closed: false,
  });
  expect(c.pointHistory.value.map(({ value }) => value)).toEqual([0.25]);
  expect(c.error.value).toBe('Recording batch skipped or repeated an observation sequence');
  expect(c.status.value).toBe('Point recording unavailable');

  recordingEvent({
    kind: 'recording-batch',
    stream,
    observations: [
      {
        sequence: 4,
        fixedStep: true,
        generation: { session: 1, document: 1, update: 3 },
        time: 3 / 60,
        value: 1,
      },
    ],
    closed: false,
  });
  expect(c.pointHistory.value.map(({ value }) => value)).toEqual([0.25]);
});

test('non-scalar recording boundary errors retain the actual selected output identity', async () => {
  const c = await setup(false),
    output = { object: '$motion', output: 'velocity', meaning: 'velocity' } as const;
  c.setWorkspace(withSelectedOutput(c.workspace.value, [0], output));
  c.setProbes({ point: { view: 0, position: [0.4, 0.6] }, line: null, recording: true });
  await idle();
  const descriptor = c.committed.value!.outputs.find(
    ({ descriptor }) => fieldRefKey(descriptor.ref) === fieldRefKey(output),
  )!.descriptor;
  recordingEvent({
    kind: 'recording-error',
    stream: { streamId: 20, output, descriptor, latticeId: descriptor.lattice.id, point: [0.4, 0.6] },
    throughSequence: 0,
    failure: { code: 'capability', message: 'Point recording requires a scalar output' },
  });
  expect(c.error.value).toBe('Point recording requires a scalar output');
  expect(c.pointHistory.value).toEqual([]);
});

test('a changed cell intent hides the old receipt even before its workspace ACK', async () => {
  const c = await setup(),
    release = hold();
  c.inspectCell([2, 3], 0);
  await captured(1);
  let accept!: () => void;
  wire.workspaceGate = new Promise<void>((resolve) => {
    accept = resolve;
  });
  c.inspectCell([4, 5], 0);
  release();
  await frames(() => expect(wire.active).toBe(0));
  expect(c.cell.value).toBeNull();
  wire.workspaceGate = undefined;
  accept();
  await frames(() => expect(c.cell.value?.cell).toEqual([4, 5]));
});

test('paused unchanged cell refresh rejects an older receipt and displays the exact new frame', async () => {
  const c = await setup(false),
    release = hold();
  c.inspectCell([2, 3], 0);
  await captured(1);
  await step(c, 1);
  const ticks: number[] = [];
  const unsubscribe = c.cell.subscribe((value) => {
    if (value) {
      ticks.push(value.generation.update);
    }
  });
  release();
  await frames(() => expect(c.cell.value?.generation.update).toBe(1));
  expect(ticks).toEqual([1]);
  expect(wire.observations).toHaveLength(2);
  unsubscribe();
});
