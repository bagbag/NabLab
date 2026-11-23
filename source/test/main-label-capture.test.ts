import { afterEach, expect, test, vi } from 'vite-plus/test';

import { initialMainRecipe, MainController } from '../app/main-controller';
import { patchLook } from '../looks';
import type { FieldDocument } from '../model/field-document';
import { viewGridKey, type MainWorkspace, type ModeWorkspace } from '../model/field-workspace';
import type { ViewRaster } from '../model/view-transform';
import type {
  FieldFrame,
  FieldSessionOptions,
  FieldSessionCommit,
  FieldSessionObserveSpec,
} from '../runtime/field-session';
import { createSpatialState } from '../runtime/spatial-state';
import { frames as framesOf, settle as settleOf } from './fixtures/frame-pump';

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
      return { ...publication(), kind: 'workspace' };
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
const settle = () => settleOf(controller!);
let release: (() => void) | undefined;
afterEach(() => {
  release?.();
  controller?.dispose();
  controller = undefined;
  release = undefined;
  boundary.hold = undefined;
  boundary.raster = undefined;
  boundary.rasterRevision = 0;
  boundary.update = boundary.time = boundary.advances = boundary.captures = 0;
});

function withValues(mode: ModeWorkspace, values: boolean): ModeWorkspace {
  const [first, ...rest] = mode.views;
  return {
    ...mode,
    views: [
      {
        ...first,
        look: patchLook(first.look, { layers: { analysis: { values: values ? true : undefined } } }),
      },
      ...rest,
    ],
  };
}
/** View A's labels. */
const labelsOfA = () => controller!.valueLabels.value.get(0) ?? [];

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
      living: withValues(workspace.modes.living, true),
    },
  });
  await frames(() => expect(labelsOfA().length).toBeGreaterThan(256));
  return controller;
}

test('complete labels remain displayed and a held next capture does not block native advances', async () => {
  const current = await setup();
  const previous = labelsOfA();
  const count = boundary.captures;
  boundary.hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  current.handle({ kind: 'step' });
  await frames(() => expect(boundary.captures).toBeGreaterThan(count));
  expect(labelsOfA()).toEqual(previous);
  current.handle({ kind: 'step' });
  await frames(() => expect(boundary.advances).toBe(2));
  expect(labelsOfA()).toEqual(previous);
  expect(current.valueLabelCapture.value?.generation.update).toBe(0);
  release!();
  await frames(() => expect(current.valueLabelCapture.value?.generation.update).toBe(2));
  expect(current.committed.value?.generation.update).toBe(2);
});

test('labels keep refreshing to the drawn frame while the scene plays', async () => {
  const current = await setup();
  current.handle({ kind: 'playing', value: true });
  let now = 1000;
  await current.frame(now);
  for (let frame = 0; frame < 10; frame++) {
    now += 1000 / 60;
    await current.frame(now);
    await settle();
  }
  expect(boundary.update).toBeGreaterThan(5);
  await frames(() => expect(current.valueLabelCapture.value?.generation.update).toBe(boundary.update));
  expect(labelsOfA().length).toBeGreaterThan(256);
});

test('hiding labels retires a held whole-plan capture without resurrecting its values', async () => {
  const current = await setup();
  const count = boundary.captures;
  boundary.hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  current.handle({ kind: 'step' });
  await frames(() => expect(boundary.captures).toBeGreaterThan(count));
  const workspace = current.workspace.value;
  current.setWorkspace({
    ...workspace,
    modes: {
      ...workspace.modes,
      living: withValues(workspace.modes.living, false),
    },
  });
  expect(labelsOfA().length).toBe(0);
  release!();
  await settle();
  expect(current.valueLabelCapture.value).toBeNull();
  expect(labelsOfA().length).toBe(0);
});

test('a pan keeps labels on their nodes while the next read is out', async () => {
  const current = await setup();
  const before = labelsOfA();
  const count = boundary.captures;
  boundary.hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  const workspace = current.workspace.value;
  current.setWorkspace({ ...workspace, camera: { ...workspace.camera, x: workspace.camera.x + 0.01 } });
  await frames(() => expect(boundary.captures).toBeGreaterThan(count));
  const during = labelsOfA();
  expect(during).not.toBe(before);
  expect(during.length).toBeGreaterThan(before.length / 2);
  expect(during[0].x).not.toBe(before[0].x);
});
