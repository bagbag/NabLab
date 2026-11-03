import { describe, expect, test, vi } from 'vite-plus/test';

import { initialMainRecipe } from '../app/main-controller';
import { ProbeCoordinator, type ProbeHost } from '../app/probe-coordinator';
import { identityCompositionFrame } from '../composition';
import type { FieldGeneration } from '../model/field-generation';
import type { FieldRef } from '../model/field-output';
import type { MainWorkspace } from '../model/field-workspace';
import type { FieldSessionPublication, FieldSessionRecordingEvent } from '../runtime/field-session-protocol';

const generation: FieldGeneration = { session: 1, document: 1, tick: 1 };
const ref: FieldRef = { object: 'field', kind: 'scalar', output: 'value' };
const descriptor = {
  ref,
  units: 'dimensionless',
  evaluation: 'analytic',
  lattice: { id: 5, samples: 64, frame: identityCompositionFrame },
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
} as unknown as FieldSessionPublication;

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
    observations: [{ sequence, generation, time: sequence, value: sequence }],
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
