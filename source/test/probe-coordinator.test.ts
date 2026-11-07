import { describe, expect, test, vi } from 'vite-plus/test';

import { initialMainRecipe } from '../app/main-controller';
import { ProbeCoordinator, type ProbeHost } from '../app/probe-coordinator';
import type { FieldGeneration } from '../model/field-generation';
import type { FieldRef } from '../model/field-output';
import type { MainWorkspace } from '../model/field-workspace';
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
const workspace: MainWorkspace = {
  ...base,
  probes: { point: { output: ref, position: [0.25, 0.5] }, line: null, recording: true },
};
const commit = {
  kind: 'commit',
  generation,
  time: 0,
  outputs: [{ descriptor }],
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
        current = { ...workspace, probes: { ...workspace.probes, point: { output: ref, position } } };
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
