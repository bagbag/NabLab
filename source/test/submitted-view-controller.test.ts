import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';

import { MainController, initialMainRecipe } from '../app/main-controller';
import { viewGridKey, type MainWorkspace } from '../model/field-workspace';
import type { ViewRaster } from '../model/view-transform';
import type {
  FieldFrame,
  FieldSessionOptions,
  FieldSessionCommit,
  FieldSubmittedView,
} from '../runtime/field-session';
import { frames as framesOf, settle as settleOf } from './fixtures/frame-pump';
import { viewRaster } from './fixtures/view-raster';

const wire = vi.hoisted(() => ({
  workspace: undefined as MainWorkspace | undefined,
  update: 0,
  time: 0,
  submit: true,
  onEvent: undefined as FieldSessionOptions['onEvent'],
  raster: { cssWidth: 240.5, cssHeight: 160.25, width: 301, height: 200 } as ViewRaster,
  comparison: undefined as ViewRaster | undefined,
}));
function view(surface = 0, raster: ViewRaster = wire.raster): FieldSubmittedView {
  const workspace = wire.workspace!;
  return {
    surface,
    revision: 0,
    raster,
    camera: workspace.camera,
    generation: { session: 1, document: 1, update: wire.update },
    output: workspace.modes[workspace.experiments.active].views[0].binding.output,
  };
}
function publication(): FieldSessionCommit {
  const ws = wire.workspace!,
    shown = ws.modes[ws.experiments.active].views[0],
    ref = shown.binding.output;
  return {
    kind: 'commit',
    generation: { session: 1, document: 1, update: wire.update },
    time: wire.time,
    outputs: [
      {
        grid: viewGridKey(ws, shown),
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
    replaceAhead(document: unknown, workspace: MainWorkspace) {
      return this.replace(document, workspace);
    }
    setWorkspaceAhead(workspace: MainWorkspace) {
      return this.setWorkspace(workspace);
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
            views: [view(), ...(wire.comparison ? [view(1, wire.comparison)] : [])],
            drawErrors: [],
            drawMs: 1,
          }
        : {
            views: [],
            drawErrors: [{ surface: 0, message: 'Injected preparation failure' }],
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
  c.resizeView(0, wire.raster);
  await settle();
  expect(c.presentedScene(0)).toBeUndefined();
  expect(viewRaster(c).width).toBe(0);
  wire.submit = true;
  await settle();
  expect(c.presentedScene(0)!.view.raster).toEqual(wire.raster);
  expect(viewRaster(c)).toMatchObject(wire.raster);
});

test('the presented scene follows the committed field within the pass that accepted it', async () => {
  const c = await setup();
  await settle();
  const prior = c.presentedScene(0)!;
  c.handle({ kind: 'step' });
  await settle();
  expect(c.committed.value?.generation.update).toBe(1);
  expect(prior.commit.generation.update).toBe(0);
  expect(c.presentedScene(0)!.commit.generation).toEqual(c.committed.value!.generation);
  expect(c.presentedScene(0)!.submitted.generation).toEqual(c.committed.value!.generation);
});

test('a failed draw keeps the old presented scene and camera until a frame draws the new one', async () => {
  const c = await setup();
  await settle();
  const prior = c.presentedScene(0)!;
  wire.submit = false;
  c.setWorkspace({ ...c.workspace.value, camera: { ...c.workspace.value.camera, x: 0.7 } });
  await settle();
  c.handle({ kind: 'step' });
  await frames(() => expect(c.committed.value?.generation.update).toBe(1));
  await settle();
  expect(c.presentedScene(0)).toBe(prior);
  expect(c.presentedScene(0)!.view.camera.x).toBe(0.5);
  expect(c.acceptedView.workspace.camera.x).toBe(0.7);
  wire.submit = true;
  await settle();
  expect(c.presentedScene(0)!.view.camera.x).toBe(0.7);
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

test('a second view confirms its raster independently and cannot mutate view A logical/physical raster', async () => {
  const c = await setup();
  await settle();
  const primary = c.presentedScene(0);
  c.resizeView(1, { cssWidth: 307.4, cssHeight: 229.6, width: 615, height: 459 });
  expect(c.presentedScene(1)).toBeUndefined();
  wire.comparison = { cssWidth: 307.4, cssHeight: 229.6, width: 615, height: 459 };
  await settle();
  expect(c.presentedScene(1)!.view.raster).toEqual(wire.comparison);
  expect(c.presentedScene(0)!.view.raster).toEqual(primary!.view.raster);
  expect(viewRaster(c)).toMatchObject(wire.raster);
});
