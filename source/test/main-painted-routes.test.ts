import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';

import { initialMainRecipe, MainController } from '../app/main-controller';
import type { FieldDocument } from '../model/field-document';
import { applyFieldEdits, type FieldEditOperation } from '../model/field-edits';
import { viewGridKey, viewSamples, type MainWorkspace } from '../model/field-workspace';
import type { FieldSessionOptions, FieldSessionCommit, FieldSessionOutput } from '../runtime/field-session';
import { createSpatialState } from '../runtime/spatial-state';
import { frames as framesOf, pumped as pumpedOf, settle as settleOf } from './fixtures/frame-pump';

const boundary = vi.hoisted(() => ({
  workspace: undefined as MainWorkspace | undefined,
  document: undefined as FieldDocument | undefined,
  update: 0,
  time: 0,
  replaceCalls: 0,
  operations: [] as (readonly FieldEditOperation[])[],
}));

function outputs(workspace: MainWorkspace): FieldSessionOutput[] {
  const view = workspace.viewState.views[0],
    samples = viewSamples(workspace, view),
    histogram = new Uint32Array(256);
  histogram[0] = 4;
  histogram[255] = 4;
  return [
    {
      grid: viewGridKey(workspace, view),
      descriptor: {
        ref: view.subject,
        units: 'dimensionless',
        evaluation: 'analytic',
        lattice: { id: samples, h: 1 / (samples - 1) },
        reconstruction: { kind: 'component-bilinear', components: 1 },
        outside: 'unavailable',
        validity: 'finite',
      },
      appearanceAvailability: { sourceColors: null, wavePhase: null },
    },
  ];
}

function committed(): FieldSessionCommit {
  return {
    kind: 'commit',
    generation: { session: 1, document: 1, update: boundary.update },
    time: boundary.time,
    poses: createSpatialState(boundary.document!.root).poses,
    outputs: outputs(boundary.workspace!),
    diagnostics: {
      updateMs: 1,
      inputUploadBytes: 0,
      parameterUploadBytes: 0,
      readbackBytes: 0,
      liveBuffers: 0,
    },
  };
}

vi.mock('../runtime/field-session', () => ({
  FieldSession: class {
    setDisplay() {}
    ready = Promise.resolve({});
    constructor(_canvas: HTMLCanvasElement, _options: FieldSessionOptions) {}
    async replace(document: FieldDocument, workspace: MainWorkspace) {
      boundary.replaceCalls++;
      boundary.document = document;
      boundary.workspace = workspace;
      return committed();
    }
    async setWorkspace(workspace: MainWorkspace) {
      boundary.workspace = workspace;
      return { ...committed(), kind: 'workspace' };
    }
    async advance(seconds: number) {
      boundary.update++;
      boundary.time += seconds;
      return committed();
    }
    async edit(operations: readonly FieldEditOperation[]) {
      boundary.operations.push(operations);
      const result = applyFieldEdits(boundary.document!, operations);
      boundary.document = result.document;
      return committed();
    }
    async editAhead(operations: readonly FieldEditOperation[]) {
      return this.edit(operations);
    }
    replaceAhead(document: FieldDocument, workspace: MainWorkspace) {
      return this.replace(document, workspace);
    }
    setWorkspaceAhead(workspace: MainWorkspace) {
      return this.setWorkspace(workspace);
    }
    resizeView() {}
    async draw() {
      return undefined;
    }
    dispose() {}
  },
}));

let controller: MainController | undefined;
const frames = (check: () => void) => framesOf(controller!, check);
const settle = () => settleOf(controller!);
const pumped = <T>(work: Promise<T>) => pumpedOf(controller!, work);

beforeEach(() => {
  boundary.update = boundary.time = 0;
  boundary.replaceCalls = 0;
  boundary.operations.length = 0;
});

afterEach(() => controller?.dispose());

async function setup(): Promise<MainController> {
  const initial = initialMainRecipe();
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  controller = new MainController({} as HTMLCanvasElement, initial);
  await controller.ready;
  await idle();
  return controller;
}

const idle = settle;

function painted(document: FieldDocument) {
  const node = document.root.children.find(
    (child) => child.kind === 'field' && child.producer.kind === 'painted',
  );
  if (node?.kind !== 'field' || node.producer.kind !== 'painted') {
    throw Error('Missing Painted producer');
  }
  return node.producer;
}

test('pattern starts are ordinary scenes and Reset restores the authored pattern', async () => {
  const main = await setup();
  main.handle({ kind: 'scene', id: 'paint-gradient' });
  await frames(() =>
    expect(main.workspace.value.viewState.provenance).toMatchObject({ id: 'paint-gradient' }),
  );
  await idle();
  const original = structuredClone(painted(main.document.value));
  expect(original.values.slice(0, 65)).toEqual(Array.from({ length: 65 }, (_, column) => column / 64));
  await pumped(
    main.edit(
      [
        {
          kind: 'patch-painted-values',
          target: 'paint',
          patches: [{ address: { column: 0, row: 0 }, before: 0, after: 0.8 }],
        },
      ],
      false,
      undefined,
      'preserve',
    ),
  );
  expect(painted(main.document.value).values[0]).toBe(0.8);
  main.handle({ kind: 'reset' });
  await idle();
  expect(painted(main.document.value)).toEqual(original);
});

test('a standalone paint patch is accepted and records one reversible edit', async () => {
  const main = await setup();
  main.handle({ kind: 'scene', id: 'paint-gradient' });
  await idle();
  const patch = {
    kind: 'patch-painted-values',
    target: 'paint',
    patches: [{ address: { column: 0, row: 0 }, before: 0, after: 0.8 }],
  } satisfies FieldEditOperation;

  await pumped(main.edit([patch]));
  expect(painted(main.document.value).values[0]).toBe(0.8);
  expect(main.undoLabel).toBe('Paint edit');
  main.undo();
  await idle();
  expect(painted(main.document.value).values[0]).toBe(0);
  expect(main.canUndo).toBe(false);
  main.redo();
  await idle();
  expect(painted(main.document.value).values[0]).toBe(0.8);

  await expect(pumped(main.edit([patch]))).rejects.toThrow(/Stale paint value/);
  expect(boundary.operations).toHaveLength(3);
  expect(painted(main.document.value).values[0]).toBe(0.8);
});

test('resampling selected Paint preserves the other scene objects and the running wave time', async () => {
  const initial = initialMainRecipe('grid-paint-wall'),
    paint = initial.document.root.children.find((node) => node.id === 'paint-wall');
  if (paint?.kind !== 'field' || paint.producer.kind !== 'painted') {
    throw Error('Missing painted wall');
  }
  const values = [0.123456789012345, 2.23456789012345, 4.3456789012345, 6.456789012345];
  Object.assign(paint, { producer: { kind: 'painted', samples: 2, values } });
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  const main = (controller = new MainController({} as HTMLCanvasElement, initial));
  await main.ready;
  await idle();
  main.handle({ kind: 'step' });
  await idle();
  const time = main.committed.value!.time;
  const untouched = main.document.value.root.children.filter((node) => node.id !== paint.id);
  main.handle({ kind: 'paint-grid-samples', samples: 3 });
  await frames(() => expect(main.paintTarget?.samples).toBe(3));
  expect(painted(main.document.value)).toEqual({
    kind: 'painted',
    samples: 3,
    values: [
      values[0],
      (values[0] + values[1]) / 2,
      values[1],
      (values[0] + values[2]) / 2,
      (values[0] * 0.5 + values[1] * 0.5) * 0.5 + (values[2] * 0.5 + values[3] * 0.5) * 0.5,
      (values[1] + values[3]) / 2,
      values[2],
      (values[2] + values[3]) / 2,
      values[3],
    ],
  });
  expect(main.document.value.root.children.filter((node) => node.id !== paint.id)).toEqual(untouched);
  expect(main.committed.value!.time).toBe(time);
  expect(main.undoLabel).toBe('Paint grid size');
});
