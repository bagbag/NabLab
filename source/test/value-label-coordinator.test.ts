// Frames keep arriving while a read is in flight (playback): every view with labels must still get read.
import { expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../app/main-controller';
import { ValueLabelCoordinator } from '../app/value-label-coordinator';
import { fieldRefKey, type FieldRef } from '../model/field-output';
import {
  viewGridKey,
  withAddedView,
  withViewLookChanges,
  type MainWorkspace,
} from '../model/field-workspace';
import { createViewTransform, measuredViewRaster } from '../model/view-transform';

test('label captures round-robin across views while frames keep arriving', async () => {
  let workspace: MainWorkspace = initialMainRecipe('droplets').workspace;
  workspace = withAddedView(workspace, 0)!.workspace;
  workspace = withViewLookChanges(workspace, [0, 1], { layers: { analysis: { values: true } } });
  let update = 0;
  const commit = () => {
    const views = workspace.modes.living.views;
    return {
      kind: 'commit',
      generation: { session: 1, document: 1, update },
      time: update,
      poses: new Map(),
      outputs: views.map((view) => ({
        grid: viewGridKey(workspace, view),
        descriptor: {
          ref: view.subject,
          units: 'dimensionless',
          evaluation: 'analytic',
          lattice: { id: 17, h: 1 / 16 },
          reconstruction: { kind: 'component-bilinear', components: 1 },
          outside: 'unavailable',
          validity: 'finite',
        },
        appearanceAvailability: { sourceColors: null, wavePhase: null },
      })),
    } as never;
  };
  const view = createViewTransform(workspace.camera, measuredViewRaster(400, 400, 1));
  const observed: number[] = [];
  let release: (() => void) | undefined;
  const labels = new ValueLabelCoordinator({
    workspace: () => workspace,
    acceptedWorkspace: () => workspace,
    commit: () => commit(),
    presented: () => ({ commit: commit(), view }),
    effectiveStatistics: () => undefined,
    analysisCells: () => 2_000_000,
    policyRevision: () => 0,
    replacementOutstanding: () => false,
    observationsAdmitted: () => true,
    probeReading: () => false,
    captureProbes: () => undefined,
    disposed: () => false,
    observe: async (spec: { view: number; points: readonly unknown[] }) => {
      observed.push(spec.view);
      await new Promise<void>((resolve) => (release = resolve));
      return {
        kind: 'samples',
        generation: { session: 1, document: 1, update },
        time: update,
        samples: spec.points.map(() => ({ nativeValid: true, components: [0.5] })),
      };
    },
    recordReadback: () => undefined,
    reportFailure: () => undefined,
  } as never);
  labels.setMeasure((text) => text.length * 6);
  labels.reconcile();
  void labels.captureLabels();
  for (let i = 0; i < 6; i++) {
    // A frame is presented while the read is in flight, as during playback.
    update++;
    labels.reconcile();
    release!();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  expect(observed).toContain(1);
  expect(observed.filter((view) => view === 0).length).toBeGreaterThan(1);
});

test('labels read the Analysis layer quantity, not the subject', async () => {
  let workspace: MainWorkspace = initialMainRecipe('droplets').workspace;
  const subject = workspace.modes.living.views[0].subject as FieldRef;
  const other: FieldRef = { ...subject, object: 'another-droplet' };
  workspace = withViewLookChanges(workspace, [0], {
    layers: { analysis: { quantity: other, values: true } },
  });
  const grid = viewGridKey(workspace, workspace.modes.living.views[0]);
  const commit = {
    kind: 'commit',
    generation: { session: 1, document: 1, update: 0 },
    time: 0,
    poses: new Map(),
    outputs: [subject, other].map((ref) => ({
      grid,
      descriptor: {
        ref,
        units: 'dimensionless',
        evaluation: 'analytic',
        lattice: { id: 17, h: 1 / 16 },
        reconstruction: { kind: 'component-bilinear', components: 1 },
        outside: 'unavailable',
        validity: 'finite',
      },
      appearanceAvailability: { sourceColors: null, wavePhase: null },
    })),
  } as never;
  const view = createViewTransform(workspace.camera, measuredViewRaster(400, 400, 1));
  const read: FieldRef[] = [];
  const statistics: FieldRef[] = [];
  const labels = new ValueLabelCoordinator({
    workspace: () => workspace,
    acceptedWorkspace: () => workspace,
    commit: () => commit,
    presented: () => ({ commit, view }),
    effectiveStatistics: (_view: number, output: FieldRef) => void statistics.push(output),
    analysisCells: () => 2_000_000,
    policyRevision: () => 0,
    replacementOutstanding: () => false,
    observationsAdmitted: () => true,
    probeReading: () => false,
    captureProbes: () => undefined,
    disposed: () => false,
    observe: async (spec: { output: FieldRef; points: readonly unknown[] }) => {
      read.push(spec.output);
      return {
        kind: 'samples',
        generation: { session: 1, document: 1, update: 0 },
        time: 0,
        samples: spec.points.map(() => ({ nativeValid: true, components: [0.5] })),
      };
    },
    recordReadback: () => undefined,
    reportFailure: () => undefined,
  } as never);
  labels.setMeasure((text) => text.length * 6);
  await labels.captureLabels();
  expect(read.map(fieldRefKey)).toEqual([fieldRefKey(other)]);
  expect(statistics.map(fieldRefKey)).toEqual([fieldRefKey(other)]);
});
