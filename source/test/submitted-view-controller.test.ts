import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';

import { MainController, initialMainRecipe } from '../app/main-controller';
import { identityCompositionFrame } from '../composition';
import type { MainWorkspace } from '../model/field-workspace';
import type { ViewRaster } from '../model/view-transform';
import type { FieldSessionOptions } from '../runtime/field-session';
import type { FieldSessionCommit, FieldSubmittedView } from '../runtime/field-session-protocol';

const wire = vi.hoisted(() => ({
  workspace: undefined as MainWorkspace | undefined,
  tick: 0,
  submit: true,
  onEvent: undefined as FieldSessionOptions['onEvent'],
  raster: { cssWidth: 240.5, cssHeight: 160.25, width: 301, height: 200 } as ViewRaster,
}));
function view(surface: 'primary' | 'comparison' = 'primary', revision = 0): FieldSubmittedView {
  const workspace = wire.workspace!;
  return {
    surface,
    revision,
    raster: wire.raster,
    camera: workspace.camera,
    generation: { session: 1, document: 1, tick: wire.tick },
    output: workspace.modes[workspace.experiments.active].primary.output,
  };
}
function publication(): FieldSessionCommit {
  const ref = wire.workspace!.modes[wire.workspace!.experiments.active].primary.output;
  return {
    kind: 'commit',
    generation: { session: 1, document: 1, tick: wire.tick },
    time: wire.tick / 60,
    outputs: [
      {
        descriptor: {
          ref,
          units: 'dimensionless',
          evaluation: 'analytic',
          lattice: { id: 17, samples: 17, frame: identityCompositionFrame },
          reconstruction: { kind: 'component-bilinear', components: 1 },
          outside: 'unavailable',
          validity: 'finite',
        },
        appearanceAvailability: { sourceColors: null, wavePhase: null },
      },
    ],
    poses: {},
    drawErrors: wire.submit ? [] : [{ surface: 'primary', message: 'Injected preparation failure' }],
    diagnostics: {
      updateMs: 0,
      parameterUploadBytes: 0,
      inputUploadBytes: 0,
      readbackBytes: 0,
      liveBuffers: 0,
    },
    submittedViews: wire.submit ? [view()] : [],
  };
}
vi.mock('../runtime/field-session', () => ({
  FieldSession: class {
    ready = Promise.resolve({});
    constructor(_canvas: HTMLCanvasElement, options: FieldSessionOptions) {
      wire.onEvent = options.onEvent;
    }
    async replace(_document: unknown, workspace: MainWorkspace) {
      wire.workspace = workspace;
      return publication();
    }
    async setWorkspace(workspace: MainWorkspace) {
      wire.workspace = workspace;
      return { ...publication(), kind: 'workspace' };
    }
    async advance(ticks: number) {
      wire.tick += ticks;
      return publication();
    }
    async resizeView() {}
    async detachView() {}
    dispose() {}
  },
}));
let controller: MainController | undefined;
beforeEach(() => {
  wire.workspace = undefined;
  wire.tick = 0;
  wire.submit = true;
  wire.onEvent = undefined;
  wire.raster = { cssWidth: 240.5, cssHeight: 160.25, width: 301, height: 200 };
});
afterEach(() => {
  controller?.dispose();
  controller = undefined;
});
async function setup() {
  const initial = initialMainRecipe();
  initial.workspace = { ...initial.workspace, playback: { ...initial.workspace.playback, playing: false } };
  controller = new MainController({} as HTMLCanvasElement, initial);
  await controller.ready;
  return controller;
}

test('requested resize is not a confirmed viewport and there is no fallback before first submission', async () => {
  wire.submit = false;
  const c = await setup();
  c.resize(wire.raster);
  expect(c.presentedScene('primary')).toBeUndefined();
  expect(c.raster.value.width).toBe(0);
  wire.onEvent!({ kind: 'view-submitted', view: view('primary', 1) });
  expect(c.presentedScene('primary')!.view.raster).toEqual(wire.raster);
  expect(c.raster.value).toMatchObject(wire.raster);
});

test('field metadata and submitted view are consumed in one acceptance batch', async () => {
  const c = await setup(),
    mismatches: number[] = [];
  const unsubscribe = c.committed.subscribe((commit) => {
    if (commit && c.presentedScene('primary')?.commit.generation.tick !== commit.generation.tick) {
      mismatches.push(commit.generation.tick);
    }
  });
  const prior = c.presentedScene('primary')!;
  c.handle({ kind: 'step' });
  await vi.waitFor(() => expect(c.committed.value?.generation.tick).toBe(1));
  expect(mismatches).toEqual([]);
  expect(prior.commit.generation.tick).toBe(0);
  expect(c.presentedScene('primary')!.submitted.generation).toEqual(c.committed.value!.generation);
  unsubscribe();
});

test('a failed new-field view does not relabel the old submitted scene or camera', async () => {
  const c = await setup(),
    prior = c.presentedScene('primary')!;
  wire.submit = false;
  c.setWorkspace({ ...c.workspace.value, camera: { ...c.workspace.value.camera, x: 0.7 } });
  await vi.waitFor(() => expect(c.busy.value).toBe(false));
  c.handle({ kind: 'step' });
  await vi.waitFor(() => expect(c.committed.value?.generation.tick).toBe(1));
  expect(c.presentedScene('primary')).toBe(prior);
  expect(c.presentedScene('primary')!.view.camera.x).toBe(0.5);
  expect(c.acceptedView.workspace.camera.x).toBe(0.7);
  wire.onEvent!({ kind: 'view-submitted', view: view('primary', 2) });
  expect(c.presentedScene('primary')!.view.camera.x).toBe(0.7);
  const latest = c.presentedScene('primary');
  wire.onEvent!({
    kind: 'view-submitted',
    view: { ...view('primary', 3), generation: prior.commit.generation },
  });
  expect(c.presentedScene('primary')).toBe(latest);
});

test('comparison confirmation is independent and cannot mutate primary logical/physical raster', async () => {
  const c = await setup(),
    primary = c.presentedScene('primary');
  c.resizeComparison({ cssWidth: 307.4, cssHeight: 229.6, width: 615, height: 459 });
  expect(c.presentedScene('comparison')).toBeUndefined();
  const comparison = {
    ...view('comparison', 1),
    raster: { cssWidth: 307.4, cssHeight: 229.6, width: 615, height: 459 },
  };
  wire.onEvent!({ kind: 'view-submitted', view: comparison });
  expect(c.presentedScene('comparison')!.view.raster).toEqual(comparison.raster);
  expect(c.presentedScene('primary')).toBe(primary);
  expect(c.raster.value).toMatchObject(wire.raster);
});
