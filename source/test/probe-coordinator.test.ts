import { describe, expect, test, vi } from 'vite-plus/test';

import { initialMainRecipe } from '../app/main-controller';
import { ProbeCoordinator, type ProbeHost } from '../app/probe-coordinator';
import { createLook } from '../looks';
import type { FieldGeneration } from '../model/field-generation';
import { fieldRefKey, type FieldRef, type ScalarSelection } from '../model/field-output';
import { viewGridKey, viewQuantities, type MainWorkspace } from '../model/field-workspace';
import { FIELD_GPU_SAMPLE_ABI } from '../runtime/field-gpu-layout';
import type { FieldSessionCommit, FieldSessionRecordingEvent } from '../runtime/field-session';

const generation: FieldGeneration = { session: 1, document: 1, update: 1 };
const ref: FieldRef = { object: 'field', output: 'value' };
const descriptor = {
  ref,
  units: 'dimensionless',
  evaluation: 'analytic',
  lattice: { id: 5, h: 1 / (64 - 1) },
  reconstruction: { kind: 'component-bilinear', components: 1 },
  outside: 'unavailable',
  validity: 'finite',
} as const;
const base = initialMainRecipe().workspace;
const shownView = { ...base.viewState.views[0], ...viewQuantities(ref) };
const workspace: MainWorkspace = {
  ...base,
  viewState: { ...base.viewState, views: [shownView] },
  probes: { point: { view: 0, position: [0.25, 0.5] }, line: null, recording: true },
};
const grid = viewGridKey(workspace, shownView);
const commit = {
  kind: 'commit',
  generation,
  time: 0,
  outputs: [{ descriptor, grid }],
} as unknown as FieldSessionCommit;

function setup(overrides: Partial<ProbeHost> = {}) {
  const observe = vi.fn(() => new Promise<never>(() => {}));
  const host: ProbeHost = {
    workspace: () => workspace,
    acceptedWorkspace: () => workspace,
    commit: () => commit,
    available: () => true,
    replacementPending: () => false,
    observationsAdmitted: () => true,
    pumping: () => false,
    disposed: () => false,
    valueLabelsReading: () => false,
    captureValueLabels: () => {},
    policyRevision: () => 0,
    observeLoop: async () => {
      throw Error('Unexpected Loop capture');
    },
    loopLattice: () => undefined,
    observe,
    recordReadback: () => {},
    reportFailure: vi.fn(),
    ...overrides,
  };
  return { probes: new ProbeCoordinator(host), observe, host };
}

function batch(streamId: number, sequence = 1): FieldSessionRecordingEvent {
  return {
    kind: 'recording-batch',
    stream: { streamId, output: ref, descriptor, latticeId: 5, point: [0.25, 0.5] },
    observations: [{ sequence, fixedStep: true, generation, time: sequence, value: sequence }],
    closed: false,
  };
}

describe('probe reads wait for the command pump', () => {
  test('no read starts while the pump drains and one starts once it is quiet', async () => {
    let pumping = true;
    const { probes, observe } = setup({ pumping: () => pumping });
    probes.requestCapture();
    await probes.capture();
    expect(observe).not.toHaveBeenCalled();
    pumping = false;
    void probes.capture();
    expect(observe).toHaveBeenCalledTimes(1);
  });
});

test('clearing probes discards the runtime space-time history', () => {
  const { probes } = setup();
  probes.lineHistory.value = [{ time: 1, generation, values: [0.25] }];
  probes.clear();
  expect(probes.lineHistory.value).toEqual([]);
});

describe('dropped recording resets', () => {
  test('a dropped reset releases its pending count so a later accepted reset reopens the consumer', () => {
    const { probes } = setup();
    probes.recordingResetQueued();
    probes.recordingResetDropped();
    probes.recordingResetQueued();
    probes.recordingResetAccepted(0, probes.recordingResetStarted());
    // The failure revision handed out after the drop is current, so the consumer reopens.
    probes.acceptRecordingEvent(batch(1));
    expect(probes.pointHistory.value).toHaveLength(1);
  });
  test('a dropped reset keeps the consumer closed until a reset completes', () => {
    const { probes } = setup();
    probes.recordingResetQueued();
    probes.recordingResetDropped();
    probes.acceptRecordingEvent(batch(1));
    expect(probes.pointHistory.value).toEqual([]);
  });
  test('an accepted reset that started before a drop does not clear the failure', () => {
    const { probes } = setup();
    probes.recordingResetQueued();
    const started = probes.recordingResetStarted();
    probes.recordingResetQueued();
    probes.recordingResetDropped();
    probes.recordingResetAccepted(0, started);
    probes.acceptRecordingEvent(batch(1));
    expect(probes.pointHistory.value).toEqual([]);
  });
});

describe('readings hold between reads', () => {
  const shown = { value: 1 } as never;
  function held() {
    let current = workspace;
    let committed = commit;
    const { probes } = setup({ workspace: () => current, commit: () => committed });
    probes.reconcile();
    probes.pointReadings.value = new Map([[fieldRefKey(ref), shown]]);
    return {
      probes,
      edit: (document: number) => {
        committed = { ...commit, generation: { ...generation, document } } as FieldSessionCommit;
        probes.reconcile();
      },
      move: (position: [number, number]) => {
        current = { ...workspace, probes: { ...workspace.probes, point: { view: 0, position } } };
        probes.reconcile();
      },
    };
  }

  test('a source edit keeps the probe reading', () => {
    const { probes, edit } = held();
    edit(2);
    expect(probes.pointReading.value).toBe(shown);
  });

  test('moving the probe clears its reading at once', () => {
    const { probes, move } = held();
    move([0.3, 0.5]);
    expect(probes.pointReading.value).toBeNull();
  });
});

test('a committed line reference change drops an in-flight angular profile', async () => {
  const velocity: FieldRef = { object: 'grid', output: 'velocity', meaning: 'velocity' },
    direction: FieldRef<ScalarSelection> = { ...velocity, derive: [{ op: 'direction' }] },
    speed: FieldRef<ScalarSelection> = { ...velocity, derive: [{ op: 'magnitude' }] },
    vectorView = {
      ...shownView,
      ...viewQuantities(velocity),
      look: {
        ...createLook('color-field'),
        layers: [
          {
            kind: 'field' as const,
            quantity: { from: 'view' as const, derive: [{ op: 'direction' as const }] },
            draw: 'cyclic' as const,
          },
          {
            kind: 'contours' as const,
            quantity: { from: 'view' as const, derive: [{ op: 'magnitude' as const }] },
            levels: {},
          },
        ],
      },
    },
    line = { view: 0, start: [0, 0.5] as const, end: [1, 0.5] as const },
    forOutput = (output: FieldRef<ScalarSelection>) => ({
      ...workspace,
      viewState: { ...workspace.viewState, views: [vectorView] },
      probes: { point: null, line: { ...line, quantity: output }, recording: false },
    });
  let current = forOutput(direction);
  const outputDescriptor = (output: FieldRef, units: string) => ({ ...descriptor, ref: output, units }),
    gridKey = viewGridKey(current, vectorView),
    angularCommit = {
      ...commit,
      outputs: [
        { descriptor: outputDescriptor(direction, 'radian'), grid: gridKey },
        { descriptor: outputDescriptor(speed, 'world/scene-second'), grid: gridKey },
      ],
    } as unknown as FieldSessionCommit,
    pending: (() => void)[] = [],
    observe = vi.fn(
      (spec: {
        output: FieldRef;
        points: readonly (readonly [number, number])[];
        geometryRevision: number;
      }) =>
        new Promise((resolve) =>
          pending.push(() =>
            resolve({
              kind: 'samples',
              generation,
              time: 0,
              output: spec.output,
              latticeId: 5,
              descriptor: outputDescriptor(
                spec.output,
                spec.output === direction ? 'radian' : 'world/scene-second',
              ),
              policyRevision: 0,
              geometryRevision: spec.geometryRevision,
              samples: spec.points.map(() => ({
                kind: FIELD_GPU_SAMPLE_ABI.scalarKind,
                nativeValid: true,
                components: [1.25, 0],
              })),
            }),
          ),
        ),
    ),
    { probes } = setup({
      workspace: () => current,
      acceptedWorkspace: () => current,
      commit: () => angularCommit,
      outputAvailable: () => true,
      observe: observe as never,
    });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  probes.reconcile();
  probes.requestCapture();
  void probes.capture();
  await settle();
  expect(observe).toHaveBeenCalledTimes(1);
  expect(observe.mock.calls[0][0].output).toEqual(direction);

  current = forOutput(speed);
  probes.reconcile();
  pending.shift()!();
  await settle();
  expect(probes.lineReading.value).toBeNull();
  await settle();
  expect(observe).toHaveBeenCalledTimes(2);
  expect(observe.mock.calls[1][0].output).toEqual(speed);
  pending.shift()!();
  await settle();
  expect(probes.lineReading.value?.output).toEqual(speed);
});

describe('contribution reads', () => {
  const rows = { value: 1, terms: [{ object: 'a', value: 1 }] } as never;
  const answered = (result: object) =>
    vi.fn(async (_spec: object) => ({ kind: 'samples', generation, ...result }) as never);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  test('a visible panel reads once, then again each frame only while playing', async () => {
    let playing = false;
    const observe = answered({ contributions: rows });
    const { probes } = setup({
      observe,
      workspace: () => ({ ...workspace, playback: { ...workspace.playback, playing } }),
    });
    probes.setContributionsWanted(true);
    await probes.capture();
    await settle();
    expect(observe).toHaveBeenCalledTimes(1);
    expect(observe.mock.calls[0][0]).toMatchObject({ contributionsAt: 0, view: 0 });
    expect(probes.pointContributions.value).toBe(rows);
    probes.frame();
    await probes.capture();
    expect(observe).toHaveBeenCalledTimes(1);
    playing = true;
    probes.frame();
    await probes.capture();
    await settle();
    expect(observe).toHaveBeenCalledTimes(2);
  });
  test('a hidden panel reads nothing', async () => {
    const observe = answered({ contributions: rows });
    const { probes } = setup({ observe });
    probes.requestCapture();
    probes.frame();
    await probes.capture();
    expect(observe.mock.calls.some(([spec]) => 'contributionsAt' in spec)).toBe(false);
  });
  test('a reading that lands after the probe was cleared is dropped', async () => {
    let land!: (value: object) => void;
    const observe = vi.fn(() => new Promise((resolve) => (land = resolve)));
    const { probes } = setup({ observe: observe as never });
    probes.setContributionsWanted(true);
    void probes.capture();
    probes.clear();
    land({ kind: 'samples', generation, contributions: rows });
    await settle();
    expect(probes.pointContributions.value).toBeNull();
  });
  test('an inspected cell re-armed every frame cannot starve the rows while playing', async () => {
    const watched = {
      ...workspace,
      playback: { ...workspace.playback, playing: true },
      viewState: { ...workspace.viewState, inspectedCell: { view: 0, cell: [3, 3] } },
      probes: { ...workspace.probes, recording: false },
    } as MainWorkspace;
    let update = 1;
    let current = commit;
    const frameCommit = () =>
      ({ ...commit, generation: { ...generation, update }, time: update }) as unknown as FieldSessionCommit;
    const pending: (() => void)[] = [];
    const kinds: string[] = [];
    const observe = vi.fn((spec: { kind: string; contributionsAt?: number }) => {
      kinds.push(spec.contributionsAt === undefined ? spec.kind : 'contributions');
      return new Promise((resolve) =>
        pending.push(() =>
          resolve(
            spec.kind === 'cell'
              ? { kind: 'cell', generation: current.generation }
              : { kind: 'samples', generation: current.generation, contributions: rows },
          ),
        ),
      );
    });
    const { probes } = setup({
      observe: observe as never,
      workspace: () => watched,
      acceptedWorkspace: () => watched,
      commit: () => current,
    });
    probes.setContributionsWanted(true);
    // Each frame accepts a new commit, which re-arms the cell read; the previous read lands after that accept.
    for (let frame = 0; frame < 20; frame++) {
      update++;
      current = frameCommit();
      probes.reconcileInspection();
      probes.reconcile();
      pending.shift()?.();
      await settle();
      probes.frame();
      void probes.capture();
      await settle();
    }
    expect(kinds.filter((kind) => kind === 'contributions').length).toBeGreaterThan(5);
    // Nor may the rows starve the cell.
    expect(kinds.filter((kind) => kind === 'cell').length).toBeGreaterThan(5);
  });
});

describe('cursor reads', () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const sample = (value: number) => ({
    kind: FIELD_GPU_SAMPLE_ABI.scalarKind,
    nativeValid: true,
    components: [value, 0],
  });
  const answer = (spec: {
    points: readonly (readonly [number, number])[];
    policyRevision?: number;
    geometryRevision?: number;
  }) => ({
    kind: 'samples',
    generation,
    time: 0,
    output: ref,
    latticeId: 5,
    descriptor,
    policyRevision: spec.policyRevision ?? 0,
    geometryRevision: spec.geometryRevision ?? 0,
    samples: spec.points.map(([x]) => sample(x)),
  });
  const at = (x: number) => ({ view: 0, position: [x, 0.5] as [number, number] });
  const pointsOf = (observe: { mock: { calls: unknown[][] } }) =>
    observe.mock.calls.map(([spec]) => (spec as { points: number[][] }).points[0][0]);

  test('publishes the value under the target and clears only when its owning view stops', async () => {
    const observe = vi.fn(async (spec: never) => answer(spec) as never);
    const { probes } = setup({ observe: observe as never });
    probes.watchCursor(at(0.75));
    await settle();
    expect(probes.cursorValue.value).toEqual({
      ...at(0.75),
      value: 0.75,
      values: new Map([[fieldRefKey(ref), 0.75]]),
    });
    probes.stopWatchingCursor(1);
    expect(probes.cursorValue.value?.view).toBe(0);
    expect(probes.cursorValue.value?.value).toBe(0.75);
    probes.stopWatchingCursor(0);
    expect(probes.cursorValue.value).toBeNull();
  });
  test('moves during a read coalesce into one read of the latest position', async () => {
    const pending: (() => void)[] = [];
    const observe = vi.fn(
      (spec: { points: [number, number][] }) =>
        new Promise((resolve) => pending.push(() => resolve(answer(spec)))),
    );
    const { probes } = setup({ observe: observe as never });
    probes.watchCursor(at(0.1));
    for (const x of [0.2, 0.3, 0.4]) {
      probes.watchCursor(at(x));
    }
    pending.shift()!();
    await settle();
    expect(pointsOf(observe)).toEqual([0.1, 0.4]);
    pending.shift()!();
    await settle();
    expect(probes.cursorValue.value?.value).toBe(0.4);
  });
  test('a still cursor re-reads each frame while playing and after a new field generation when paused', async () => {
    let playing = true;
    let current = commit;
    const observe = vi.fn(
      async (spec: never) => ({ ...answer(spec), generation: current.generation }) as never,
    );
    const { probes } = setup({
      observe: observe as never,
      commit: () => current,
      workspace: () => ({ ...workspace, playback: { ...workspace.playback, playing } }),
    });
    probes.watchCursor(at(0.5));
    await settle();
    probes.frame();
    void probes.capture();
    await settle();
    expect(observe).toHaveBeenCalledTimes(2);
    playing = false;
    probes.frame();
    void probes.capture();
    await settle();
    expect(observe).toHaveBeenCalledTimes(2);
    current = { ...commit, generation: { ...generation, update: 2 } } as unknown as FieldSessionCommit;
    probes.frame();
    void probes.capture();
    await settle();
    expect(observe).toHaveBeenCalledTimes(3);
  });
  test('a cursor re-armed while a read is in flight leaves turns to the probes', async () => {
    const pending: (() => void)[] = [];
    const observe = vi.fn(
      (spec: {
        points: readonly (readonly [number, number])[];
        policyRevision?: number;
        geometryRevision?: number;
      }) => new Promise((resolve) => pending.push(() => resolve(answer(spec)))),
    );
    const { probes } = setup({
      observe: observe as never,
      workspace: () => ({ ...workspace, probes: { ...workspace.probes, recording: false } }),
    });
    probes.watchCursor(at(0.9));
    for (let frame = 0; frame < 12; frame++) {
      // A move and a new capture request land while the previous read is still out, as each pump pass does.
      probes.watchCursor(at(0.9));
      probes.requestCapture();
      pending.shift()?.();
      await settle();
    }
    const read = pointsOf(observe);
    expect(read.filter((x) => x === 0.25).length).toBeGreaterThan(3);
    expect(read.filter((x) => x === 0.9).length).toBeGreaterThan(3);
  });
});

describe('live line profile', () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const lineWorkspace = (playing: boolean, end = 1): MainWorkspace => ({
    ...workspace,
    tool: 'inspect',
    playback: { ...workspace.playback, playing },
    probes: { point: null, line: { view: 0, start: [0, 0.5], end: [end, 0.5] }, recording: false },
  });
  const rig = (current: () => MainWorkspace) => {
    let time = 0;
    const observe = vi.fn(
      async (spec: {
        points: readonly (readonly [number, number])[];
        policyRevision: number;
        geometryRevision: number;
      }) =>
        ({
          kind: 'samples',
          generation: { ...generation, update: time },
          time,
          output: ref,
          latticeId: 5,
          descriptor,
          policyRevision: spec.policyRevision,
          geometryRevision: spec.geometryRevision,
          samples: spec.points.map(([x]) => ({
            kind: FIELD_GPU_SAMPLE_ABI.scalarKind,
            nativeValid: true,
            components: [x + time, 0],
          })),
        }) as never,
    );
    const { probes } = setup({
      observe: observe as never,
      workspace: current,
      acceptedWorkspace: current,
      commit: () => ({ ...commit, generation: { ...generation, update: time }, time }),
    });
    probes.setContributionsWanted(true);
    probes.reconcile();
    const tick = async (advance = true) => {
      time += advance ? 1 : 0;
      probes.frame();
      await probes.capture();
      await settle();
    };
    return { probes, observe, tick };
  };

  test('each frame while playing re-reads the line and keeps the last four profiles as ghosts', async () => {
    const { probes, observe, tick } = rig(() => lineWorkspace(true));
    await probes.capture();
    await settle();
    for (let frame = 0; frame < 6; frame++) {
      await tick();
    }
    const reading = probes.lineReading.value!;
    expect(observe.mock.calls.filter(([spec]) => !('contributionsAt' in spec)).length).toBeGreaterThanOrEqual(
      7,
    );
    expect(reading.time).toBe(6);
    expect(reading.ghosts.map(({ time }) => time)).toEqual([2, 3, 4, 5]);
    expect(reading.ghosts[0].values[0]).toBe(0 + 2);
  });
  test('a paused scene keeps its profile and adds no ghost', async () => {
    let playing = true;
    const { probes, observe, tick } = rig(() => lineWorkspace(playing));
    await probes.capture();
    await settle();
    await tick();
    playing = false;
    const reads = observe.mock.calls.length;
    await tick();
    await tick();
    expect(observe.mock.calls.length).toBe(reads);
    expect(probes.lineReading.value!.ghosts).toHaveLength(1);
  });
  test('moving the line drops the profile and its ghosts', async () => {
    let end = 1;
    const { probes, tick } = rig(() => lineWorkspace(true, end));
    await probes.capture();
    await settle();
    await tick();
    expect(probes.lineReading.value!.ghosts.length).toBeGreaterThan(0);
    end = 0.5;
    probes.reconcile();
    expect(probes.lineReading.value).toBeNull();
    await tick();
    expect(probes.lineReading.value!.ghosts).toEqual([]);
  });
  test('a read of the same moment adds no ghost', async () => {
    const { probes, observe, tick } = rig(() => lineWorkspace(true));
    await probes.capture();
    await settle();
    await tick();
    const reads = observe.mock.calls.length;
    const ghosts = probes.lineReading.value!.ghosts.length;
    await tick(false);
    expect(observe.mock.calls.length).toBe(reads);
    probes.requestCapture();
    await probes.capture();
    expect(observe.mock.calls.length).toBeGreaterThan(reads);
    expect(probes.lineReading.value!.ghosts).toHaveLength(ghosts);
  });
  test('a line re-queued every frame leaves turns to the Contributions rows', async () => {
    const current = lineWorkspace(true);
    const both: MainWorkspace = {
      ...current,
      probes: { ...current.probes, point: { view: 0, position: [0.25, 0.5] } },
    };
    const pending: (() => void)[] = [];
    const kinds: string[] = [];
    let update = 0;
    const observe = vi.fn(
      (spec: {
        points: readonly unknown[];
        contributionsAt?: number;
        policyRevision: number;
        geometryRevision: number;
      }) => {
        const capturedUpdate = update;
        kinds.push(spec.contributionsAt === undefined ? 'probe' : 'rows');
        return new Promise((resolve) =>
          pending.push(() =>
            resolve({
              kind: 'samples',
              generation: { ...generation, update: capturedUpdate },
              time: capturedUpdate / 60,
              policyRevision: spec.policyRevision,
              geometryRevision: spec.geometryRevision,
              output: ref,
              latticeId: 5,
              descriptor,
              contributions: { value: 1, terms: [] },
              samples: spec.points.map(() => ({
                kind: FIELD_GPU_SAMPLE_ABI.scalarKind,
                nativeValid: true,
                components: [0, 0],
              })),
            }),
          ),
        );
      },
    );
    const { probes } = setup({
      observe: observe as never,
      workspace: () => both,
      acceptedWorkspace: () => both,
      commit: () => ({ ...commit, generation: { ...generation, update }, time: update / 60 }),
    });
    probes.setContributionsWanted(true);
    probes.reconcile();
    for (let frame = 0; frame < 20; frame++) {
      update++;
      probes.frame();
      pending.shift()?.();
      await settle();
      void probes.capture();
      await settle();
    }
    expect(kinds.filter((kind) => kind === 'rows').length).toBeGreaterThan(5);
    expect(kinds.filter((kind) => kind === 'probe').length).toBeGreaterThan(5);
  });
});
