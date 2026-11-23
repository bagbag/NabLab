import { afterEach, expect, test, vi } from 'vite-plus/test';

import { initialMainRecipe, MainController } from '../app/main-controller';
import { patchLook } from '../looks';
import type { FieldDocument, FieldGroupDefinition } from '../model/field-document';
import { viewGridKey, type MainWorkspace, type ModeWorkspace } from '../model/field-workspace';
import type { ViewRaster } from '../model/view-transform';
import type {
  FieldFrame,
  FieldSessionOptions,
  FieldSessionCommit,
  FieldSessionObserveSpec,
} from '../runtime/field-session';
import { createSpatialState } from '../runtime/spatial-state';
import { frames as framesOf } from './fixtures/frame-pump';

const boundary = vi.hoisted(() => ({
  document: undefined as FieldDocument | undefined,
  workspace: undefined as MainWorkspace | undefined,
  update: 0,
  time: 0,
  raster: undefined as ViewRaster | undefined,
  rasterRevision: 0,
  onEvent: undefined as FieldSessionOptions['onEvent'],
  advances: 0,
  captures: 0,
  hold: undefined as Promise<void> | undefined,
  holdWorkspace: undefined as Promise<void> | undefined,
  holdEdit: undefined as Promise<void> | undefined,
}));

function publication(): FieldSessionCommit {
  const workspace = boundary.workspace!;
  const view = workspace.modes[workspace.experiments.active].views[0];
  const output = view.subject;
  return {
    kind: 'commit',
    generation: { session: 1, document: 1, update: boundary.update },
    time: boundary.time,
    poses: createSpatialState(boundary.document!.root).poses,
    outputs: [
      {
        grid: viewGridKey(workspace, view),
        descriptor: {
          ref: output,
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
    diagnostics: {
      updateMs: 1,
      parameterUploadBytes: 0,
      inputUploadBytes: 0,
      readbackBytes: 0,
      liveBuffers: 1,
    },
  };
}
function frame(): FieldFrame {
  const workspace = boundary.workspace!;
  return {
    views: boundary.raster
      ? [
          {
            surface: 0,
            revision: boundary.rasterRevision,
            raster: boundary.raster,
            camera: workspace.camera,
            generation: { session: 1, document: 1, update: boundary.update },
            output: workspace.modes[workspace.experiments.active].views[0].subject,
          },
        ]
      : [],
    drawErrors: [],
    drawMs: 1,
  };
}

vi.mock('../runtime/field-session', () => ({
  FieldSession: class {
    setDisplay() {}
    ready = Promise.resolve({});
    constructor(_canvas: HTMLCanvasElement, options: FieldSessionOptions) {
      boundary.onEvent = options.onEvent;
    }
    async replace(document: FieldDocument, workspace: MainWorkspace) {
      boundary.document = document;
      boundary.workspace = workspace;
      return publication();
    }
    async setWorkspace(workspace: MainWorkspace) {
      boundary.workspace = workspace;
      await boundary.holdWorkspace;
      return { ...publication(), kind: 'workspace' };
    }
    async edit() {
      await boundary.holdEdit;
      return publication();
    }
    async editAhead() {
      return this.edit();
    }
    replaceAhead(document: FieldDocument, workspace: MainWorkspace) {
      return this.replace(document, workspace);
    }
    setWorkspaceAhead(workspace: MainWorkspace) {
      return this.setWorkspace(workspace);
    }
    resizeView(_surface: number, raster: ViewRaster) {
      boundary.raster = raster;
      boundary.rasterRevision++;
    }
    async draw() {
      return frame();
    }
    async advance(seconds: number) {
      boundary.advances++;
      boundary.update++;
      boundary.time += seconds;
      const value = publication();
      return value;
    }
    async observe(spec: FieldSessionObserveSpec) {
      if (spec.kind !== 'samples') {
        throw Error('This fixture only captures sample labels');
      }
      boundary.captures++;
      const snapshot = publication();
      const samples = spec.points.map(([x, y]) => ({
        components: [x - y, 0],
        flags: 1,
        kind: 'scalar',
        nativeValid: true,
      }));
      await boundary.hold;
      return {
        kind: 'samples',
        output: spec.output,
        latticeId: spec.latticeId,
        samples,
        captureId: boundary.captures,
        time: snapshot.time,
        generation: snapshot.generation,
        descriptor: snapshot.outputs[0].descriptor,
        geometryRevision: spec.geometryRevision,
        policyRevision: spec.policyRevision,
      };
    }
    dispose() {}
  },
}));

let controller: MainController | undefined;
/** Display frames until the check holds; see fixtures/frame-pump. */
const frames = (check: () => void) => framesOf(controller!, check);
let release: (() => void) | undefined;
const releases: (() => void)[] = [];
afterEach(() => {
  releases.splice(0).forEach((run) => run());
  release?.();
  controller?.dispose();
  controller = undefined;
  release = undefined;
  boundary.hold = boundary.holdWorkspace = boundary.holdEdit = undefined;
  boundary.raster = undefined;
  boundary.rasterRevision = 0;
  boundary.update = boundary.time = boundary.advances = boundary.captures = 0;
});

function withValues(mode: ModeWorkspace): ModeWorkspace {
  const [first, ...rest] = mode.views;
  return {
    ...mode,
    views: [{ ...first, look: patchLook(first.look, { layers: { analysis: { values: true } } }) }, ...rest],
  };
}

async function setup() {
  const initial = initialMainRecipe();
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  controller = new MainController({} as HTMLCanvasElement, initial);
  await controller.ready;
  controller.resizeView(0, 1200, 1200, 1);
  controller.setValueLabelMeasure((text) => text.length * 8);
  const workspace = controller.workspace.value;
  controller.setWorkspace({
    ...workspace,
    modes: {
      ...workspace.modes,
      living: withValues(workspace.modes.living),
    },
  });
  await frames(() => expect((controller!.valueLabels.value.get(0) ?? []).length).toBeGreaterThan(256));
  return controller;
}

function hold(key: 'holdWorkspace' | 'holdEdit') {
  boundary[key] = new Promise<void>((resolve) => {
    releases.push(resolve);
    release = resolve;
  });
  return () => {
    boundary[key] = undefined;
    releases.splice(0).forEach((run) => run());
  };
}

// A changed view raster re-plans the labels; the capture is attempted after the next pass that draws it.
async function requestCaptureDuringPump(current: MainController) {
  const count = boundary.captures;
  current.resizeView(0, 1100, 1100, 1);
  await frames(() => expect(boundary.rasterRevision).toBeGreaterThan(1));
  await Promise.resolve();
  return count;
}

test('a capture waits while a workspace revision is not yet accepted', async () => {
  const current = await setup();
  const free = hold('holdWorkspace');
  const workspace = current.workspace.value;
  current.setWorkspace({ ...workspace, playback: { ...workspace.playback, speed: 2 } });
  await frames(() => expect(current.busy.value).toBe(true));
  const count = await requestCaptureDuringPump(current);
  expect(boundary.captures).toBe(count);
  free();
  await frames(() => expect(boundary.captures).toBeGreaterThan(count));
});

test('a capture waits while a command is queued behind the running one', async () => {
  const current = await setup();
  const living = current.document.value.root.children.find(
    (node) => node.id === '$living',
  ) as FieldGroupDefinition;
  const target = (living.children[0] as FieldGroupDefinition).children[0].id;
  const gain = (value: number) => [
    { kind: 'patch-scalar-values' as const, targets: [target], patch: { gain: value } },
  ];
  const free = hold('holdEdit');
  const first = current.edit(gain(1.1));
  const second = current.edit(gain(1.2), true);
  await frames(() => expect(current.busy.value).toBe(true));
  const count = await requestCaptureDuringPump(current);
  expect(boundary.captures).toBe(count);
  free();
  let finished = false;
  void Promise.all([first, second]).then(() => (finished = true));
  await frames(() => expect(finished).toBe(true));
  await frames(() => expect(boundary.captures).toBeGreaterThan(count));
});
