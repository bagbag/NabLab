import { afterEach, expect, test, vi } from 'vite-plus/test';

import {
  createGaussianDocument,
  createPaintedSaddleDocument,
  type ScalarDocument,
  type ScalarFieldDefinition,
  type ScalarObjectDefinition,
} from '../../model/scalar-document';
import { CustomInputSupervisor } from '../../runtime/custom-supervisor';
import ExecutionWorker from '../../runtime/scalar-execution-worker?worker&inline';
import { ScalarSession, type ScalarSessionEvent } from '../../runtime/scalar-session';
import type { ScalarSessionReply, ScalarSessionRequest } from '../../runtime/scalar-session-protocol';
import { sparseArray } from '../fixtures/sparse-array';

const sessions: ScalarSession[] = [];
const workers: Worker[] = [];
const ports: MessagePort[] = [];
afterEach(() => {
  sessions.splice(0).forEach((session) => session.dispose());
  workers.splice(0).forEach((worker) => worker.terminate());
  ports.splice(0).forEach((port) => port.close());
  vi.restoreAllMocks();
});
function setup(options: ConstructorParameters<typeof ScalarSession>[1] = {}) {
  const canvas = document.createElement('canvas');
  const session = new ScalarSession(canvas, options);
  sessions.push(session);
  return { canvas, session };
}
function fieldEdit(
  document: ScalarDocument,
  edit: (field: ScalarFieldDefinition) => ScalarFieldDefinition,
): ScalarDocument {
  const visit = (node: ScalarObjectDefinition): ScalarObjectDefinition =>
    node.kind === 'field' ? edit(node) : { ...node, children: node.children.map(visit) };
  return { ...document, root: visit(document.root) as ScalarDocument['root'] };
}
function custom(document: ScalarDocument, code: string, gain = 1): ScalarDocument {
  return fieldEdit(document, (field) => ({
    ...field,
    gain,
    producer: { kind: 'influence', formula: 'custom', code, softness: 0.12 },
  }));
}
const view = {
  width: 80,
  height: 60,
  palette: new Uint8Array(1024).fill(255),
  threshold: 0.5,
  colorMin: 0,
  colorMax: 1,
  contour: true,
  ambiguity: 'center' as const,
};

test('actual execution worker commits moving Gaussian, small observations and shader-stable parameter edits without CPU native inputs', async () => {
  const connects = vi.spyOn(CustomInputSupervisor.prototype, 'connect');
  const events: ScalarSessionEvent[] = [];
  const { session } = setup({ onEvent: (event) => events.push(event) });
  expect((await session.ready).webgl2).toBe(true);
  const document = createGaussianDocument();
  const first = await session.replace(document);
  expect(first.generation.document).toBe(1);
  expect(first.time).toBe(0);
  expect(first.summary.histogram).toHaveLength(64);
  expect(first.summary.sampleCount).toBe(4096);
  expect(first.stats.nativeCpuSamples).toBe(0);
  expect(first.stats.uploadedBytes).toBe(0);
  const moved = await session.advance(3);
  expect(moved.time).toBe(3 / 60);
  expect(moved.generation.tick).toBe(3);
  expect(moved.poses.moving.frame.x).toBeGreaterThan(first.poses.moving.frame.x);
  const changed = await session.edit(fieldEdit(document, (field) => ({ ...field, gain: 0.5 })));
  expect(changed.time).toBe(moved.time);
  expect(changed.poses).toEqual(moved.poses);
  expect(changed.stats.compileCount).toBe(first.stats.compileCount);
  expect(changed.summary.max).toBeCloseTo(moved.summary.max / 2, 6);
  const sample = await session.gather([
    [31, 31],
    [0, 0],
  ]);
  expect(sample.values).toBeInstanceOf(Float32Array);
  expect(sample.values.length).toBe(2);
  expect(sample.generation).toEqual(changed.generation);
  expect(Object.keys(sample).toSorted()).toEqual(['generation', 'values']);
  expect(Object.keys(changed).toSorted()).toEqual([
    'elapsedMs',
    'generation',
    'poses',
    'stats',
    'summary',
    'time',
  ]);
  const rendered = await session.setView(view);
  expect(rendered.stats.computeCount).toBe(changed.stats.computeCount);
  expect(rendered.stats.renderCount).toBe(1);
  expect(events.filter((event) => event.kind === 'commit')).toHaveLength(3);
  expect(connects).not.toHaveBeenCalled();
});

test('painted saddle gathers actual committed lattice, view-only redraws and explicit replacement resets state', async () => {
  const { session } = setup();
  await session.replace(createGaussianDocument());
  await session.advance(6);
  const saddle = await session.replace(createPaintedSaddleDocument());
  expect(saddle.generation.tick).toBe(0);
  expect(saddle.time).toBe(0);
  expect([
    ...(
      await session.gather([
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ])
    ).values,
  ]).toEqual([1, 0, 0, 1]);
  const first = await session.setView(view),
    second = await session.setView({ ...view, width: 160, height: 90, ambiguity: 'low' });
  expect(second.generation).toEqual(saddle.generation);
  expect(second.stats.computeCount).toBe(saddle.stats.computeCount);
  expect(second.stats.renderCount).toBe(first.stats.renderCount + 1);
  expect(await session.gather([])).toEqual({ generation: saddle.generation, values: new Float32Array() });
  await expect(session.gather(Array.from({ length: 257 }, () => [0, 0] as const))).rejects.toThrow(/256/);
  await expect(session.gather([[0.5, 0]])).rejects.toThrow(/integer/);
  await expect(session.setView({ ...view, colorMax: 0 })).rejects.toMatchObject({ code: 'view' });
  const unchanged = await session.gather([[0, 0]]);
  expect(unchanged.generation).toEqual(saddle.generation);
  expect(unchanged.values[0]).toBe(1);
});

test('invalid custom compilation, evaluation and GPU contribution retain definition, field, poses and time; raw values attenuate on GPU', async () => {
  const { session } = setup();
  const document = createGaussianDocument();
  const before = await session.replace(document);
  const previous = await session.gather([[31, 31]]);
  for (const code of ['not valid JavaScript!', '()=>NaN', '()=>1100000']) {
    await expect(session.edit(custom(document, code))).rejects.toThrow();
    expect(await session.gather([[31, 31]])).toEqual(previous);
  }
  // The old native definition, rather than a rejected custom one, advances successfully.
  const moved = await session.advance();
  expect(moved.time).toBe(1 / 60);
  expect(moved.generation.document).toBe(before.generation.document);
  expect(moved.stats.computeCount).toBe(2);
  const attenuated = await session.edit(custom(document, '()=>1100000', 0.5));
  expect((await session.gather([[0, 0]])).values[0]).toBe(550000);
  expect(attenuated.time).toBe(moved.time);
  expect(attenuated.poses).toEqual(moved.poses);
  expect(attenuated.summary.min).toBe(550000);
  expect(attenuated.summary.max).toBe(550000);
});

test('hanging custom evaluation during a proposed tick rolls back and restarts only custom execution on the same device and surface', async () => {
  const connects = vi.spyOn(CustomInputSupervisor.prototype, 'connect');
  const { session, canvas } = setup({ customTimeoutMs: 150 });
  const transfer = vi.spyOn(canvas, 'transferControlToOffscreen');
  const document = createGaussianDocument();
  const before = await session.replace(custom(document, '(x,y,t)=>{if(t>0){while(true){}}return 0.75}'));
  const samples = await session.gather([
    [0, 0],
    [31, 31],
  ]);
  await expect(session.advance(3)).rejects.toThrow(/timed out/);
  expect(
    await session.gather([
      [0, 0],
      [31, 31],
    ]),
  ).toEqual(samples);
  const corrected = await session.edit(custom(document, '(x,y,t)=>0.5+t'));
  expect(corrected.time).toBe(0);
  expect(corrected.poses).toEqual(before.poses);
  expect(corrected.stats.computeCount).toBe(before.stats.computeCount + 1);
  expect(corrected.stats.compileCount).toBe(before.stats.compileCount);
  const moved = await session.advance(2);
  expect(moved.time).toBe(2 / 60);
  expect(moved.poses.moving.frame.x).toBeGreaterThan(before.poses.moving.frame.x);
  expect((await session.gather([[0, 0]])).values[0]).toBeCloseTo(0.5 + 2 / 60, 6);
  expect(connects).toHaveBeenCalledTimes(2);
  // The sole transfer happened synchronously in the constructor, before this spy.
  expect(transfer).not.toHaveBeenCalled();
}, 15000);

test('bounded commands reject concurrent edits/ordered advances; unsupported runtime transitions are explicit', async () => {
  const { session } = setup();
  const document = createGaussianDocument();
  const init = session.replace(document);
  await expect(session.edit(document)).rejects.toMatchObject({ code: 'busy' });
  await expect(session.advance()).rejects.toMatchObject({ code: 'busy' });
  await init;
  for (const ticks of [0, 7, 1.5, NaN]) {
    await expect(session.advance(ticks)).rejects.toThrow(/1–6/);
  }
  const before = await session.advance();
  await expect(
    session.edit(fieldEdit(document, (field) => ({ ...field, frame: { ...field.frame, x: 0.6 } }))),
  ).rejects.toMatchObject({ code: 'capability' });
  await expect(session.edit(createPaintedSaddleDocument())).rejects.toThrow(/explicit replace/);
  const changed = await session.edit(fieldEdit(document, (field) => ({ ...field, offset: 0.25 })));
  expect(changed.poses).toEqual(before.poses);
  expect(changed.time).toBe(before.time);
  const final = await session.edit(fieldEdit(document, (field) => ({ ...field, gain: 0.25 })));
  expect(final.generation.document).toBe(changed.generation.document + 1);
});

test('dispose settles pending commands, terminates custom work, is idempotent and rejects future work', async () => {
  const connects = vi.spyOn(CustomInputSupervisor.prototype, 'connect');
  const { session } = setup();
  await session.replace(createGaussianDocument());
  const pending = session.edit(custom(createGaussianDocument(), '(()=>{while(true){}})()'));
  const assertion = expect(pending).rejects.toMatchObject({ code: 'disposed' });
  await expect.poll(() => connects.mock.calls.length).toBe(1);
  session.dispose();
  session.dispose();
  await assertion;
  await expect(session.advance()).rejects.toMatchObject({ code: 'disposed' });
  const other = setup().session;
  const ready = expect(other.ready).rejects.toMatchObject({ code: 'disposed' });
  other.dispose();
  await ready;
});

test('direct worker ignores stale sessions, request ids and custom generations before accepting the matching reply', async () => {
  const worker = new ExecutionWorker();
  workers.push(worker);
  const replies: ScalarSessionReply[] = [];
  worker.onmessage = (event) => replies.push(event.data);
  const send = (request: ScalarSessionRequest, transfer: Transferable[] = []) =>
    worker.postMessage(request, transfer);
  const wait = async (kind: ScalarSessionReply['kind'], id?: number) => {
    await expect
      .poll(() =>
        replies.some(
          (reply) => reply.kind === kind && (id === undefined || ('id' in reply && reply.id === id)),
        ),
      )
      .toBe(true);
    return replies.find(
      (reply) => reply.kind === kind && (id === undefined || ('id' in reply && reply.id === id)),
    )!;
  };
  const surface = new OffscreenCanvas(32, 32);
  send({ kind: 'init', session: 987, canvas: surface }, [surface]);
  await wait('ready');
  send({
    kind: 'command',
    session: 988,
    id: 1,
    command: { kind: 'replace', document: createGaussianDocument() },
  });
  send({
    kind: 'command',
    session: 987,
    id: 1,
    command: { kind: 'replace', document: custom(createGaussianDocument(), '()=>1') },
  });
  const need = await wait('need-custom');
  if (need.kind !== 'need-custom') {
    throw Error('Missing need-custom');
  }
  const channel = new MessageChannel();
  ports.push(channel.port2);
  let job:
    | { id: number; generation: { session: number; document: number; tick: number }; samples: number }
    | undefined;
  channel.port2.onmessage = (event) => {
    job = event.data;
  };
  channel.port2.start();
  send({ kind: 'custom-port', session: 987, connection: need.connection, port: channel.port1 }, [
    channel.port1,
  ]);
  await expect.poll(() => !!job).toBe(true);
  const data = job!;
  channel.port2.postMessage({ kind: 'result', id: data.id + 1, generation: data.generation, inputs: [] });
  channel.port2.postMessage({
    kind: 'result',
    id: data.id,
    generation: { ...data.generation, tick: 10 },
    inputs: [],
  });
  // A command while this candidate is outstanding must reject, never enter a hidden queue.
  send({ kind: 'command', session: 987, id: 2, command: { kind: 'advance', ticks: 1 } });
  await wait('rejected', 2);
  expect(replies.some((reply) => reply.kind === 'result')).toBe(false);
  const values = new Float32Array(data.samples ** 2).fill(0.625);
  channel.port2.postMessage(
    {
      kind: 'result',
      id: data.id,
      generation: data.generation,
      inputs: [{ id: 'blob', values }],
      elapsedMs: 1,
    },
    [values.buffer],
  );
  const result = await wait('result', 1);
  if (result.kind !== 'result' || !('summary' in result.result)) {
    throw Error('Missing commit');
  }
  expect(result.result.summary.min).toBe(0.625);
  send({
    kind: 'command',
    session: 987,
    id: 1,
    command: { kind: 'replace', document: createPaintedSaddleDocument() },
  });
  send({ kind: 'command', session: 987, id: 3, command: { kind: 'gather', points: [[0, 0]] } });
  const gathered = await wait('result', 3);
  if (gathered.kind !== 'result' || !('values' in gathered.result)) {
    throw Error('Missing gather');
  }
  expect(gathered.result.values[0]).toBe(0.625);
  expect(gathered.result.generation).toEqual(result.result.generation);
});

test('bootstrap snapshots the requested recipe, releases custom workers on native replacement and rejects an unavailable surface', async () => {
  const release = vi.spyOn(CustomInputSupervisor.prototype, 'dispose');
  const { session } = setup();
  const document = structuredClone(createPaintedSaddleDocument());
  const loading = session.replace(document);
  // The caller can keep editing the recipe while GPU initialization is pending.
  const field = document.root.children[0] as ScalarFieldDefinition;
  if (field.producer.kind !== 'painted') {
    throw Error('Missing painted fixture');
  }
  (field.producer.values as number[])[0] = 100;
  await loading;
  expect((await session.gather([[0, 0]])).values[0]).toBe(1);
  await session.replace(custom(createGaussianDocument(), '()=>0.25'));
  const releases = release.mock.calls.length;
  await session.replace(createGaussianDocument());
  expect(release.mock.calls.length).toBe(releases + 1);
  const used = window.document.createElement('canvas');
  used.getContext('2d');
  const unsupported = new ScalarSession(used);
  sessions.push(unsupported);
  await expect(unsupported.ready).rejects.toThrow();
  await expect(unsupported.replace(createGaussianDocument())).rejects.toMatchObject({ code: 'disposed' });
});

test('cell inspection reports the GPU center branch for the saddle and Float32 cancellation, using the accepted effective view', async () => {
  const events: ScalarSessionEvent[] = [];
  const { session } = setup({ onEvent: (event) => events.push(event) });
  for (const values of [
    [1, 0, 0, 1],
    [1, -1e-8, 0, 1],
  ]) {
    const document = fieldEdit(createPaintedSaddleDocument(), (field) => ({
      ...field,
      producer: { kind: 'painted', samples: 2, values },
    }));
    const committed = await session.replace(document);
    const commitEvents = events.filter((event) => event.kind === 'commit').length;
    for (const threshold of [0.5, 0.5000000001]) {
      for (const ambiguity of ['center', 'high', 'low'] as const) {
        const accepted = await session.setView({ ...view, threshold, ambiguity });
        const result = await session.inspectCell([0, 0]);
        expect(result.generation).toEqual(committed.generation);
        expect(result.cell).toEqual([0, 0]);
        expect(result.values).toBeInstanceOf(Float32Array);
        expect([...result.values]).toEqual([...new Float32Array(values)]);
        expect(result.values.byteLength).toBe(16);
        expect(result.threshold).toBe(0.5);
        expect(result.ambiguity).toBe(ambiguity);
        expect(result.decision).toEqual({ code: 5, center: 0.5, connectHigh: ambiguity !== 'low' });
        expect(Object.keys(result).toSorted()).toEqual([
          'ambiguity',
          'cell',
          'decision',
          'generation',
          'threshold',
          'values',
        ]);
        if (values[1] < 0) {
          const oldNumberCenter =
            (result.values[0] + result.values[1] + result.values[2] + result.values[3]) / 4;
          expect(oldNumberCenter).toBeLessThan(result.threshold);
          expect(result.decision.center).toBeGreaterThan(oldNumberCenter);
        }
        const redrawn = await session.setView({ ...view, threshold, ambiguity });
        expect(redrawn.stats.computeCount).toBe(committed.stats.computeCount);
        expect(redrawn.stats.compileCount).toBe(committed.stats.compileCount);
        expect(redrawn.stats.renderCount).toBe(accepted.stats.renderCount + 1);
      }
    }
    expect(events.filter((event) => event.kind === 'commit')).toHaveLength(commitEvents);
    const stepped = await session.advance();
    expect(stepped.time).toBe(1 / 60);
    expect(stepped.generation.tick).toBe(1);
    expect(stepped.stats.computeCount).toBe(committed.stats.computeCount + 1);
    expect(stepped.summary.generation).toBe(committed.summary.generation + 1);
    expect(stepped.poses).toEqual(committed.poses);
  }
});

test('cell inspection requires a successfully accepted view while point gathers remain independent; invalid views retain prior metadata', async () => {
  const { session } = setup();
  const committed = await session.replace(createPaintedSaddleDocument());
  expect((await session.gather([[0, 0]])).values[0]).toBe(1);
  await expect(session.inspectCell([0, 0])).rejects.toMatchObject({ code: 'view' });
  await expect(session.setView({ ...view, threshold: NaN })).rejects.toMatchObject({ code: 'view' });
  await expect(session.inspectCell([0, 0])).rejects.toThrow(/accepted render view/);
  await session.setView({ ...view, threshold: 0.5000000001, ambiguity: 'low' });
  await expect(
    session.setView({ ...view, threshold: 0.75, ambiguity: 'high', colorMin: 2, colorMax: 1 }),
  ).rejects.toMatchObject({ code: 'view' });
  const result = await session.inspectCell([0, 0]);
  expect(result.generation).toEqual(committed.generation);
  expect(result.threshold).toBe(0.5);
  expect(result.ambiguity).toBe('low');
  expect(result.decision.connectHigh).toBe(false);
  // Omitted ambiguity uses the same center default as rendering.
  await session.setView({ ...view, ambiguity: undefined });
  expect((await session.inspectCell([0, 0])).ambiguity).toBe('center');
  expect((await session.gather([[0, 0]])).generation).toEqual(committed.generation);
});

test('one-cell inspection validates lattice bounds and preserves session busy/disposal rules', async () => {
  const { session } = setup();
  const document = { ...createPaintedSaddleDocument(), samples: 4 };
  const committed = await session.replace(document);
  await session.setView(view);
  const cell = [2, 1] as [number, number];
  const pending = session.inspectCell(cell);
  cell[0] = 0;
  await expect(session.inspectCell([0, 0])).rejects.toMatchObject({ code: 'busy' });
  const result = await pending;
  expect(result.cell).toEqual([2, 1]);
  expect(result.generation).toEqual(committed.generation);
  expect(result.values).toEqual(
    (
      await session.gather([
        [2, 1],
        [3, 1],
        [2, 2],
        [3, 2],
      ])
    ).values,
  );
  const malformed = [
    [-1, 0],
    [3, 0],
    [0, 3],
    [0.5, 0],
    [NaN, 0],
    [Infinity, 0],
    [],
    [0],
    [0, 0, 0],
    sparseArray(2),
  ];
  for (const invalid of malformed) {
    await expect(session.inspectCell(invalid as unknown as [number, number])).rejects.toThrow(
      /integer cell indices/,
    );
  }
  const final = await session.inspectCell([2, 2]);
  expect(final.generation).toEqual(committed.generation);
  const disposing = session.inspectCell([0, 0]);
  const rejected = expect(disposing).rejects.toMatchObject({ code: 'disposed' });
  session.dispose();
  await rejected;
  await expect(session.inspectCell([0, 0])).rejects.toMatchObject({ code: 'disposed' });
});
