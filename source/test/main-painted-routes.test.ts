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
  const view = workspace.modes[workspace.experiments.active].views[0],
    samples = viewSamples(workspace, view),
    histogram = new Uint32Array(256);
  histogram[0] = 4;
  histogram[255] = 4;
  return [
    {
      grid: viewGridKey(workspace, view),
      descriptor: {
        ref: view.binding.output,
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
  const node = document.root.children.find((child) => child.id === '$painted');
  if (node?.kind !== 'field' || node.producer.kind !== 'painted') {
    throw Error('Missing Painted producer');
  }
  return node.producer;
}

test('pattern and reset routes edit only Painted data and preserve Living state and time', async () => {
  const main = await setup();
  main.handle({ kind: 'step' });
  await idle();
  const time = main.committed.value!.time;
  main.handle({ kind: 'experiment', mode: 'painted' });
  await idle();
  const living = main.document.value.root.children.find((node) => node.id === '$living');
  const editSpy = vi.spyOn(main, 'edit');

  main.handle({ kind: 'paint-pattern', id: 'gradient' });
  await frames(() => expect(main.workspace.value.modes.painted.preset).toBe('gradient'));
  await idle();
  expect(editSpy.mock.calls.at(-1)?.[3]).toBe('painted');
  expect(painted(main.document.value)).toEqual({
    kind: 'painted',
    samples: 2,
    values: [0, 1, 0, 1],
  });

  await pumped(
    main.edit(
      [
        {
          kind: 'replace-scalar-producer',
          target: '$painted',
          producer: { kind: 'painted', samples: 2, values: [0.9, 0.8, 0.7, 0.6] },
        },
      ],
      false,
      undefined,
      'painted',
      'baseline',
    ),
  );
  await idle();
  main.handle({ kind: 'reset', mode: 'painted' });
  await idle();

  expect(painted(main.document.value).values).toEqual([0, 1, 0, 1]);
  expect(main.document.value.root.children.find((node) => node.id === '$living')).toBe(living);
  expect(main.committed.value!.time).toBe(time);
  expect(boundary.replaceCalls).toBe(1);
  expect(boundary.operations.flat().every((operation) => operation.kind === 'replace-scalar-producer')).toBe(
    true,
  );
  expect(editSpy.mock.calls.at(-1)?.[3]).toBe('painted');
});

test('grid sample route resamples the authored Painted producer and leaves Living time and data intact', async () => {
  const initial = initialMainRecipe(),
    initialPaint = initial.document.root.children.find((node) => node.id === '$painted');
  if (initialPaint?.kind !== 'field' || initialPaint.producer.kind !== 'painted') {
    throw Error('Missing Painted producer');
  }
  const values = [0.123456789012345, 2.23456789012345, 4.3456789012345, 6.456789012345];
  Object.assign(initialPaint, { producer: { kind: 'painted', samples: 2, values } });
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  const main = (controller = new MainController({} as HTMLCanvasElement, initial));
  await main.ready;
  await idle();
  main.handle({ kind: 'experiment', mode: 'painted' });
  await idle();
  main.handle({ kind: 'step' });
  await idle();
  const time = main.committed.value!.time,
    living = main.document.value.root.children.find((node) => node.id === '$living');
  const editSpy = vi.spyOn(main, 'edit');

  main.handle({ kind: 'paint-grid-samples', samples: 3 });
  await idle();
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
  expect(main.document.value.root.children.find((node) => node.id === '$living')).toBe(living);
  expect(main.committed.value!.time).toBe(time);
  expect(boundary.replaceCalls).toBe(1);
  expect(boundary.operations.flat().at(-1)).toMatchObject({
    kind: 'replace-scalar-producer',
    target: '$painted',
  });
  expect(editSpy.mock.calls.at(-1)?.[3]).toBe('painted');
});
