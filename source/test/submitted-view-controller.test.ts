import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';

import { MainController, initialMainRecipe } from '../app/main-controller';
import type { MainWorkspace } from '../model/field-workspace';
import type { ViewRaster } from '../model/view-transform';
import type {
  FieldFrame,
  FieldSessionOptions,
  FieldSessionCommit,
  FieldSubmittedView,
} from '../runtime/field-session';
import { frames as framesOf, settle as settleOf } from './fixtures/frame-pump';

const wire = vi.hoisted(() => ({
  workspace: undefined as MainWorkspace | undefined,
  update: 0,
  time: 0,
  submit: true,
  onEvent: undefined as FieldSessionOptions['onEvent'],
  raster: { cssWidth: 240.5, cssHeight: 160.25, width: 301, height: 200 } as ViewRaster,
  comparison: undefined as ViewRaster | undefined,
}));
function view(
  surface: 'primary' | 'comparison' = 'primary',
  raster: ViewRaster = wire.raster,
): FieldSubmittedView {
  const workspace = wire.workspace!;
  return {
    surface,
    revision: 0,
    raster,
    camera: workspace.camera,
    generation: { session: 1, document: 1, update: wire.update },
    output: workspace.modes[workspace.experiments.active].primary.output,
  };
}
function publication(): FieldSessionCommit {
  const ref = wire.workspace!.modes[wire.workspace!.experiments.active].primary.output;
  return {
    kind: 'commit',
    generation: { session: 1, document: 1, update: wire.update },
    time: wire.time,
    outputs: [
      {
        descriptor: {
          ref,
          units: 'dimensionless',
          evaluation: 'analytic',
          lattice: { id: 17, h: 1 / (17 - 1) },
          reconstruction: { kind: 'component-bilinear', components: 1 },
          outside: 'unavailable',
          validity: 'finite',
        },
        appearanceAvailability: { sourceColors: null, wavePhase: null },
      },
    ],
    poses: {},
    diagnostics: {
      updateMs: 0,
      parameterUploadBytes: 0,
      inputUploadBytes: 0,
      readbackBytes: 0,
      liveBuffers: 0,
    },
  };
}
vi.mock('../runtime/field-session', () => ({
  FieldSession: class {
    setDisplay() {}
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
    async advance(seconds: number) {
      wire.update++;
      wire.time += seconds;
      return publication();
    }
    resizeView() {}
    async draw(): Promise<FieldFrame> {
      return wire.submit
        ? {
            views: [view(), ...(wire.comparison ? [view('comparison', wire.comparison)] : [])],
            drawErrors: [],
            drawMs: 1,
          }
        : {
            views: [],
            drawErrors: [{ surface: 'primary', message: 'Injected preparation failure' }],
            drawMs: 1,
          };
    }
    async detachView() {}
    dispose() {}
  },
}));
let controller: MainController | undefined;
const frames = (check: () => void) => framesOf(controller!, check);
const settle = () => settleOf(controller!);
beforeEach(() => {
  wire.workspace = undefined;
  wire.update = wire.time = 0;
  wire.submit = true;
  wire.onEvent = undefined;
  wire.comparison = undefined;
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

test('requested resize is not a confirmed viewport and there is no fallback before the first drawn frame', async () => {
  wire.submit = false;
  const c = await setup();
  c.resize(wire.raster);
  await settle();
  expect(c.presentedScene('primary')).toBeUndefined();
  expect(c.raster.value.width).toBe(0);
  wire.submit = true;
  await settle();
  expect(c.presentedScene('primary')!.view.raster).toEqual(wire.raster);
  expect(c.raster.value).toMatchObject(wire.raster);
});

test('the presented scene follows the committed field within the pass that accepted it', async () => {
  const c = await setup();
  await settle();
  const prior = c.presentedScene('primary')!;
  c.handle({ kind: 'step' });
  await settle();
  expect(c.committed.value?.generation.update).toBe(1);
  expect(prior.commit.generation.update).toBe(0);
  expect(c.presentedScene('primary')!.commit.generation).toEqual(c.committed.value!.generation);
  expect(c.presentedScene('primary')!.submitted.generation).toEqual(c.committed.value!.generation);
});

test('a failed draw keeps the old presented scene and camera until a frame draws the new one', async () => {
  const c = await setup();
  await settle();
  const prior = c.presentedScene('primary')!;
  wire.submit = false;
  c.setWorkspace({ ...c.workspace.value, camera: { ...c.workspace.value.camera, x: 0.7 } });
  await settle();
  c.handle({ kind: 'step' });
  await frames(() => expect(c.committed.value?.generation.update).toBe(1));
  await settle();
  expect(c.presentedScene('primary')).toBe(prior);
  expect(c.presentedScene('primary')!.view.camera.x).toBe(0.5);
  expect(c.acceptedView.workspace.camera.x).toBe(0.7);
  wire.submit = true;
  await settle();
  expect(c.presentedScene('primary')!.view.camera.x).toBe(0.7);
});

test('a draw error shows, survives commits, and clears when a frame draws clean', async () => {
  const c = await setup();
  await settle();
  wire.submit = false;
  c.handle({ kind: 'step' });
  await settle();
  expect(c.error.value).toBe('Injected preparation failure');
  expect(c.status.value).toBe('Field accepted; view needs attention');
  c.handle({ kind: 'step' });
  await settle();
  expect(c.error.value).toBe('Injected preparation failure');
  wire.submit = true;
  await settle();
  expect(c.error.value).toBe('');
  expect(c.status.value).toBe('Ready');
});

test('comparison confirmation is independent and cannot mutate primary logical/physical raster', async () => {
  const c = await setup();
  await settle();
  const primary = c.presentedScene('primary');
  c.resizeComparison({ cssWidth: 307.4, cssHeight: 229.6, width: 615, height: 459 });
  expect(c.presentedScene('comparison')).toBeUndefined();
  wire.comparison = { cssWidth: 307.4, cssHeight: 229.6, width: 615, height: 459 };
  await settle();
  expect(c.presentedScene('comparison')!.view.raster).toEqual(wire.comparison);
  expect(c.presentedScene('primary')!.view.raster).toEqual(primary!.view.raster);
  expect(c.raster.value).toMatchObject(wire.raster);
});
