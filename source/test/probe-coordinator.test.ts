import { describe, expect, test, vi } from 'vite-plus/test';

import { initialMainRecipe } from '../app/main-controller';
import { ProbeCoordinator, type ProbeHost } from '../app/probe-coordinator';
import type { FieldGeneration } from '../model/field-generation';
import type { FieldRef } from '../model/field-output';
import { defaultViewBinding, viewGridKey, type MainWorkspace } from '../model/field-workspace';
import type { FieldSessionCommit, FieldSessionRecordingEvent } from '../runtime/field-session';

const generation: FieldGeneration = { session: 1, document: 1, update: 1 };
const ref: FieldRef = { object: 'field', kind: 'scalar', output: 'value' };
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
const shownView = { ...base.modes.living.views[0], binding: defaultViewBinding(ref) };
const workspace: MainWorkspace = {
  ...base,
  modes: { ...base.modes, living: { ...base.modes.living, views: [shownView] } },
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
    probes.pointReading.value = shown;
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
      modes: {
        ...workspace.modes,
        living: { ...workspace.modes.living, inspectedCell: { view: 0, cell: [3, 3] } },
      },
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
