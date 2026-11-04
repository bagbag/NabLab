import { afterEach, expect, test, vi } from 'vite-plus/test';

import { initialMainRecipe, MainController } from '../app/main-controller';
import { identityCompositionFrame } from '../composition';
import type { FieldDocument, FieldGroupDefinition } from '../model/field-document';
import type { FieldRef } from '../model/field-output';
import type { MainWorkspace } from '../model/field-workspace';
import type { ViewRaster } from '../model/view-transform';
import type { FieldSessionOptions } from '../runtime/field-session';
import type { FieldSessionCommit, FieldSessionObserveSpec } from '../runtime/field-session-protocol';
import { createSpatialState } from '../runtime/spatial-state';

const boundary = vi.hoisted(() => ({
  document: undefined as FieldDocument | undefined,
  workspace: undefined as MainWorkspace | undefined,
  tick: 0,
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
  const output = workspace.modes[workspace.experiments.active].primary.output;
  return {
    kind: 'commit',
    generation: { session: 1, document: 1, tick: boundary.tick },
    time: boundary.tick / 60,
    poses: createSpatialState(boundary.document!.root).poses,
    outputs: [
      {
        descriptor: {
          ref: output,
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
    diagnostics: {
      updateMs: 1,
      parameterUploadBytes: 0,
      inputUploadBytes: 0,
      readbackBytes: 0,
      liveBuffers: 1,
    },
    drawErrors: [],
    ...(boundary.raster
      ? {
          submittedViews: [
            {
              surface: 'primary' as const,
              revision: boundary.rasterRevision,
              raster: boundary.raster,
              camera: workspace.camera,
              generation: { session: 1, document: 1, tick: boundary.tick },
              output,
            },
          ],
        }
      : {}),
  };
}

vi.mock('../runtime/field-session', () => ({
  FieldSession: class {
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
    async resizeView(_surface: string, raster: ViewRaster) {
      boundary.raster = raster;
      boundary.rasterRevision++;
      boundary.onEvent?.({ kind: 'view-submitted', view: publication().submittedViews![0] });
    }
    async advance(ticks: number) {
      boundary.advances++;
      boundary.tick += ticks;
      const value = publication();
      return value;
    }
    async gatherNodes(output: FieldRef, latticeId: number, points: readonly (readonly [number, number])[]) {
      boundary.captures++;
      const result = {
        kind: 'gather',
        generation: publication().generation,
        output,
        latticeId,
        samples: points.map(([x, y]) => ({
          components: [x - y, 0],
          flags: 1,
          kind: 'scalar',
          nativeValid: true,
        })),
      };
      await boundary.hold;
      return result;
    }
    async observe(spec: FieldSessionObserveSpec) {
      if (spec.kind !== 'samples') {
        throw Error('This fixture only captures sample labels');
      }
      const snapshot = publication();
      const result = await this.gatherNodes(spec.output, spec.latticeId, spec.points);
      return {
        ...result,
        kind: 'samples',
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
  boundary.tick = boundary.advances = boundary.captures = 0;
});

async function setup() {
  const initial = initialMainRecipe();
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  controller = new MainController({} as HTMLCanvasElement, initial);
  await controller.ready;
  controller.resize(1200, 1200, 1);
  controller.setValueLabelMeasure((text) => text.length * 8);
  const workspace = controller.workspace.value;
  controller.setWorkspace({
    ...workspace,
    modes: {
      ...workspace.modes,
      living: {
        ...workspace.modes.living,
        look: {
          ...workspace.modes.living.look,
          overlays: { ...workspace.modes.living.look.overlays, values: true },
        },
      },
    },
  });
  await vi.waitFor(() => expect(controller!.valueLabels.value.length).toBeGreaterThan(256));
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

// A changed view raster re-plans the labels and attempts a capture through the view-submitted event.
async function requestCaptureDuringPump(current: MainController) {
  const count = boundary.captures;
  current.resize(1100, 1100, 1);
  await vi.waitFor(() => expect(boundary.rasterRevision).toBeGreaterThan(1));
  await Promise.resolve();
  return count;
}

test('a capture waits while a workspace revision is not yet accepted', async () => {
  const current = await setup();
  const free = hold('holdWorkspace');
  const workspace = current.workspace.value;
  current.setWorkspace({ ...workspace, playback: { ...workspace.playback, speed: 2 } });
  await vi.waitFor(() => expect(current.busy.value).toBe(true));
  const count = await requestCaptureDuringPump(current);
  expect(boundary.captures).toBe(count);
  free();
  await vi.waitFor(() => expect(boundary.captures).toBeGreaterThan(count));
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
  await vi.waitFor(() => expect(current.busy.value).toBe(true));
  const count = await requestCaptureDuringPump(current);
  expect(boundary.captures).toBe(count);
  free();
  await Promise.all([first, second]);
  await vi.waitFor(() => expect(boundary.captures).toBeGreaterThan(count));
});
