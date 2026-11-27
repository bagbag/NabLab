import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';

import { initialMainRecipe, MainController } from '../app/main-controller';
import { outputChoices } from '../app/output-choices';
import { createLook, layerOf, on, patchLook } from '../looks';
import type { FieldDocument, FieldGroupDefinition, FieldObjectDefinition } from '../model/field-document';
import { applyFieldEdits, type FieldEditOperation } from '../model/field-edits';
import { fieldRefKey, type FieldRef, type ScalarSelection } from '../model/field-output';
import { decodeFieldRecipe, encodeFieldRecipe } from '../model/field-recipe';
import { remixFieldDocument } from '../model/field-remix';
import { sceneLookReference } from '../model/field-scenes';
import {
  activeView,
  defaultViewSamples,
  scalarChannelKey,
  subjectContourMode,
  subjectPolicy,
  validateMainWorkspaceBindings,
  viewScalars,
  viewGridKey,
  withAddedView,
  withSelectedOutput,
  withViewLookChanges,
  viewQuantities,
  viewSamples,
  type MainWorkspace,
  type ModeWorkspace,
  type ScalarPolicy,
  type WorkspaceView,
} from '../model/field-workspace';
import { squareLattice } from '../model/lattice';
import { kindOf } from '../model/quantity';
import type { ViewRaster } from '../model/view-transform';
import { FIELD_GPU_SAMPLE_ABI, type FieldGpuSample } from '../runtime/field-gpu-layout';
import { createOrderedFieldProgram } from '../runtime/field-plan';
import type {
  AutoSnap,
  FieldSessionOptions,
  FieldCustomCodeGrant,
  FieldFrame,
  FieldSessionCommit,
  FieldSessionCapturedObservation,
  FieldSessionObserveSpec,
  FieldSessionOutput,
  FieldScalarPolicyUpdate,
} from '../runtime/field-session';
import type { FieldGpuScalarFrameObservation } from '../runtime/field-webgpu-queries';
import { createSpatialState, type SpatialRuntimeState } from '../runtime/spatial-state';
import { frames as framesOf, pumped, settle as settleOf, withDisplay } from './fixtures/frame-pump';
import { viewRaster } from './fixtures/view-raster';

const boundary = vi.hoisted(() => ({
  workspace: undefined as MainWorkspace | undefined,
  document: undefined as FieldDocument | undefined,
  onEvent: undefined as FieldSessionOptions['onEvent'],
  update: 0,
  generationDocument: 1,
  incrementGenerationOnReplacement: false,
  incrementGenerationOnEdit: false,
  time: 0,
  raster: undefined as ViewRaster | undefined,
  rasterRevision: 0,
  replacements: 0,
  captures: 0,
  captured: false,
  replaceFlags: [] as boolean[],
  replaceGrants: [] as (readonly FieldCustomCodeGrant[] | undefined)[],
  max: 1,
  inspections: 0,
  gathers: [] as number[],
  observations: [] as FieldSessionObserveSpec[],
  captureId: 0,
  probeGathers: [] as {
    output: FieldRef;
    latticeId: number;
    points: readonly (readonly [number, number])[];
  }[],
  holdProbeGather: undefined as Promise<void> | undefined,
  rejectProbeGather: false,
  probeValues: undefined as readonly number[] | undefined,
  holdGather: undefined as Promise<void> | undefined,
  holdInspection: undefined as Promise<void> | undefined,
  holdWorkspace: undefined as Promise<void> | undefined,
  rejectWorkspace: false,
  workspaceCalls: 0,
  gridInputs: [] as { id: string; restart?: boolean }[],
  restartTimes: 0,
  workspacePolicyUpdates: [] as (readonly FieldScalarPolicyUpdate[] | undefined)[],
  workspaceSnaps: [] as (AutoSnap | undefined)[],
  editPolicyUpdates: [] as (readonly FieldScalarPolicyUpdate[] | undefined)[],
  holdEdit: undefined as Promise<void> | undefined,
  /** Answers `editAhead` with `compiling` (shaders never ready) once `holdEdit` lets it. */
  compileEdit: false,
  holdAdvance: undefined as Promise<void> | undefined,
  updateMs: 1,
  timings: undefined as { basis: 'update-wall'; observationCopyMs?: number; fieldMs?: number } | undefined,
  rejectReplacement: false,
  holdReplacement: undefined as Promise<void> | undefined,
  rejectEdit: false,
  rejectGather: false,
  editFlags: [] as boolean[],
  editGrants: [] as (readonly FieldCustomCodeGrant[] | undefined)[],
  editSpatialReplay: [] as ('restart-affected' | undefined)[],
  editSpatialTargets: [] as string[][],
  poses: {} as SpatialRuntimeState['poses'],
  needsDraw: false,
  draws: 0,
  drawErrors: [] as FieldFrame['drawErrors'],
}));

/** One output per (grid, ref) the active mode's views show: probes and the inspected cell sit on those views. */
function outputs(workspace: MainWorkspace): FieldSessionOutput[] {
  const shown = workspace.modes[workspace.experiments.active].views.map((view) => ({
    grid: viewGridKey(workspace, view),
    ref: view.subject,
    samples: viewSamples(workspace, view),
  }));
  const histogram = new Uint32Array(256);
  histogram[0] = 20;
  histogram[128] = 10;
  histogram[255] = 1;
  return shown
    .filter(
      (item, index) =>
        shown.findIndex(
          (other) => other.grid === item.grid && fieldRefKey(other.ref) === fieldRefKey(item.ref),
        ) === index,
    )
    .map(({ grid, ref, samples }): FieldSessionOutput => ({
      grid,
      descriptor: {
        ref,
        units: 'dimensionless',
        evaluation: 'analytic',
        lattice: { id: samples, h: 1 / (samples - 1) },
        reconstruction: { kind: 'component-bilinear', components: 1 },
        outside: 'unavailable',
        validity: 'finite',
      },
      appearanceAvailability: { sourceColors: null, wavePhase: null },
    }));
}
function committed(): FieldSessionCommit {
  return {
    kind: 'commit',
    generation: { session: 1, document: boundary.generationDocument, update: boundary.update },
    time: boundary.time,
    poses: boundary.poses,
    outputs: outputs(boundary.workspace!),
    diagnostics: {
      updateMs: boundary.updateMs,
      timings: boundary.timings,
      inputUploadBytes: 0,
      parameterUploadBytes: 0,
      readbackBytes: 16,
      liveBuffers: 1,
    },
  };
}
function frame(): FieldFrame {
  return {
    views: boundary.raster
      ? [
          {
            surface: 0,
            revision: boundary.rasterRevision,
            raster: boundary.raster,
            camera: boundary.workspace!.camera,
            generation: { session: 1, document: boundary.generationDocument, update: boundary.update },
            output: boundary.workspace!.modes[boundary.workspace!.experiments.active].views[0].subject,
          },
        ]
      : [],
    drawErrors: boundary.drawErrors,
    drawMs: 1,
  };
}

vi.mock('../runtime/field-session', () => ({
  FieldSession: class {
    setDisplay() {}
    ready = Promise.resolve({});
    async captureNextDraw() {
      boundary.captures++;
      return boundary.captured;
    }
    constructor(_canvas: HTMLCanvasElement, options: FieldSessionOptions) {
      boundary.onEvent = options.onEvent;
    }
    async replace(
      document: FieldDocument,
      workspace: MainWorkspace,
      activate = false,
      grants?: readonly FieldCustomCodeGrant[],
    ) {
      boundary.replacements++;
      boundary.replaceFlags.push(activate);
      boundary.replaceGrants.push(grants);
      await boundary.holdReplacement;
      if (boundary.rejectReplacement) {
        boundary.rejectReplacement = false;
        throw Error('Replacement rejected');
      }
      validateMainWorkspaceBindings(document, workspace);
      boundary.document = document;
      boundary.workspace = workspace;
      if (boundary.incrementGenerationOnReplacement) {
        boundary.generationDocument++;
      }
      boundary.poses = createSpatialState(document.root).poses;
      boundary.needsDraw = true;
      return committed();
    }
    async setWorkspace(
      workspace: MainWorkspace,
      policyUpdates?: readonly FieldScalarPolicyUpdate[],
      snap?: AutoSnap,
    ) {
      boundary.workspaceCalls++;
      boundary.workspaceSnaps.push(snap);
      boundary.workspacePolicyUpdates.push(policyUpdates);
      if (boundary.rejectWorkspace) {
        boundary.rejectWorkspace = false;
        throw Error('Workspace rejected');
      }
      boundary.workspace = workspace;
      const current = committed();
      const result = {
        ...current,
        kind: 'workspace',
        diagnostics: { ...current.diagnostics, updateMs: 0.25 },
      };
      await boundary.holdWorkspace;
      boundary.needsDraw = true;
      return result;
    }
    async gridInput(id: string, input: { restart?: boolean }) {
      boundary.gridInputs.push({ id, ...input });
      return committed();
    }
    async restartTime() {
      boundary.restartTimes++;
      return committed();
    }
    async resetRecording() {
      return {
        kind: 'recording-reset' as const,
        generation: { session: 1, document: 1, update: 0 },
        retiredThroughStreamId: 0,
      };
    }
    async advance(seconds: number) {
      boundary.update++;
      boundary.time += seconds;
      await boundary.holdAdvance;
      boundary.needsDraw = true;
      return committed();
    }
    async edit(
      operations: readonly FieldEditOperation[],
      activate: boolean,
      workspace = boundary.workspace!,
      grants?: readonly FieldCustomCodeGrant[],
      spatialReplay?: 'restart-affected',
      policyUpdates?: readonly FieldScalarPolicyUpdate[],
    ) {
      boundary.editFlags.push(activate);
      boundary.editGrants.push(grants);
      boundary.editSpatialReplay.push(spatialReplay);
      boundary.editSpatialTargets.push(
        operations.flatMap((operation) =>
          operation.kind === 'patch-spatial-transform' ? [operation.target] : [],
        ),
      );
      boundary.editPolicyUpdates.push(policyUpdates);
      await boundary.holdEdit;
      if (boundary.rejectEdit) {
        boundary.rejectEdit = false;
        throw Error('Field candidate rejected');
      }
      const candidate = applyFieldEdits(boundary.document!, operations);
      const index = validateMainWorkspaceBindings(candidate.document, workspace);
      createOrderedFieldProgram(
        candidate.document,
        index,
        workspace.experiments,
        workspace.experiments.active,
        workspace.modes[workspace.experiments.active].views.map((view) => ({
          ref: view.subject,
          lattice: squareLattice(viewSamples(workspace, view)),
        })),
      );
      boundary.document = candidate.document;
      boundary.workspace = workspace;
      if (boundary.incrementGenerationOnEdit) {
        boundary.generationDocument++;
      }
      boundary.needsDraw = true;
      return committed();
    }
    async editAhead(
      operations: readonly FieldEditOperation[],
      activate: boolean,
      workspace?: MainWorkspace,
      grants?: readonly FieldCustomCodeGrant[],
      spatialReplay?: 'restart-affected',
      policyUpdates?: readonly FieldScalarPolicyUpdate[],
    ) {
      if (boundary.compileEdit) {
        await boundary.holdEdit;
        return { kind: 'compiling' as const, ready: new Promise<void>(() => {}) };
      }
      return this.edit(operations, activate, workspace, grants, spatialReplay, policyUpdates);
    }
    replaceAhead(
      document: FieldDocument,
      workspace: MainWorkspace,
      activate?: boolean,
      grants?: readonly FieldCustomCodeGrant[],
    ) {
      return this.replace(document, workspace, activate, grants);
    }
    setWorkspaceAhead(
      workspace: MainWorkspace,
      policyUpdates?: readonly FieldScalarPolicyUpdate[],
      snap?: AutoSnap,
    ) {
      return this.setWorkspace(workspace, policyUpdates, snap);
    }
    resizeView(_surface: number, raster: ViewRaster) {
      boundary.raster = raster;
      boundary.rasterRevision++;
      boundary.needsDraw = true;
    }
    async draw() {
      if (!boundary.needsDraw) {
        return undefined;
      }
      boundary.needsDraw = false;
      boundary.draws++;
      return frame();
    }
    async observe(spec: FieldSessionObserveSpec): Promise<FieldSessionCapturedObservation> {
      boundary.observations.push(structuredClone(spec));
      const output = outputs(boundary.workspace!).find(
        ({ descriptor }) => fieldRefKey(descriptor.ref) === fieldRefKey(spec.output),
      );
      if (!output || output.descriptor.lattice.id !== spec.latticeId) {
        throw Error('Observation references a stale output/lattice');
      }
      const current = committed();
      const stamp = {
        captureId: ++boundary.captureId,
        generation: current.generation,
        time: current.time,
        output: spec.output,
        latticeId: spec.latticeId,
        policyRevision: spec.policyRevision,
        geometryRevision: spec.geometryRevision,
        descriptor: output.descriptor,
      };
      if (spec.kind === 'cell') {
        const shownPolicy = subjectPolicy(activeView(boundary.workspace!, spec.view)!);
        const threshold =
          spec.thresholdPolicy.kind === 'explicit'
            ? spec.thresholdPolicy.threshold
            : (shownPolicy?.threshold ?? 0);
        boundary.inspections++;
        await boundary.holdInspection;
        return {
          ...stamp,
          kind: 'cell',
          cell: spec.cell,
          threshold,
          ambiguity: spec.ambiguity,
          observation: { available: true, code: 5, corners: [1, 0, 1, 0], segmentCount: 2 },
        };
      }
      const makeSamples = (value: (x: number, y: number) => number) =>
        spec.points.map(([x, y]): FieldGpuSample => ({
          components: [value(x, y), 0],
          flags: FIELD_GPU_SAMPLE_ABI.nativeValid,
          kind: FIELD_GPU_SAMPLE_ABI.scalarKind,
          nativeValid: true,
        }));
      // A probe plan is at most a point and a 64-sample line; value labels span the view.
      if (spec.points.length <= 65) {
        const index = boundary.probeGathers.length;
        boundary.probeGathers.push({
          output: spec.output,
          latticeId: spec.latticeId,
          points: structuredClone(spec.points),
        });
        const samples = makeSamples((x, y) => boundary.probeValues?.[index] ?? x - y);
        await boundary.holdProbeGather;
        if (boundary.rejectProbeGather) {
          boundary.rejectProbeGather = false;
          throw Error('Probe gather rejected');
        }
        return { kind: 'samples', ...stamp, samples };
      }
      boundary.gathers.push(spec.points.length);
      if (boundary.rejectGather) {
        boundary.rejectGather = false;
        throw Error('Gather rejected');
      }
      const samples = makeSamples((x, y) => x - y);
      await boundary.holdGather;
      return { kind: 'samples', ...stamp, samples };
    }
    dispose() {}
  },
}));

let controller: MainController | undefined;
/** Display frames until the check holds; see fixtures/frame-pump. */
const frames = (check: () => void) => framesOf(controller!, check);
const settle = () => settleOf(controller!);
beforeEach(() => {
  boundary.update = boundary.time = 0;
  boundary.generationDocument = 1;
  boundary.incrementGenerationOnReplacement = false;
  boundary.incrementGenerationOnEdit = false;
  boundary.needsDraw = false;
  boundary.draws = 0;
  boundary.drawErrors = [];
  boundary.raster = undefined;
  boundary.rasterRevision = 0;
  boundary.replacements = 0;
  boundary.captures = 0;
  boundary.captured = false;
  boundary.replaceFlags.length = 0;
  boundary.replaceGrants.length = 0;
  boundary.max = 1;
  boundary.inspections = 0;
  boundary.gathers.length = 0;
  boundary.observations.length = 0;
  boundary.captureId = 0;
  boundary.probeGathers.length = 0;
  boundary.holdProbeGather = undefined;
  boundary.rejectProbeGather = false;
  boundary.probeValues = undefined;
  boundary.holdGather = undefined;
  boundary.holdInspection = undefined;
  boundary.holdWorkspace = undefined;
  boundary.rejectWorkspace = false;
  boundary.workspaceCalls = 0;
  boundary.workspacePolicyUpdates.length = 0;
  boundary.workspaceSnaps.length = 0;
  boundary.editPolicyUpdates.length = 0;
  boundary.holdEdit = undefined;
  boundary.compileEdit = false;
  boundary.holdAdvance = undefined;
  boundary.updateMs = 1;
  boundary.rejectReplacement = false;
  boundary.holdReplacement = undefined;
  boundary.rejectEdit = false;
  boundary.rejectGather = false;
  boundary.editFlags.length = 0;
  boundary.editGrants.length = 0;
  boundary.editSpatialReplay.length = 0;
  boundary.editSpatialTargets.length = 0;
});
afterEach(() => controller?.dispose());
/** Every scalar view's policy through `edit`. */
function withPolicies(mode: ModeWorkspace, edit: (policy: ScalarPolicy) => ScalarPolicy): ModeWorkspace {
  return {
    ...mode,
    views: mode.views.map((view) => {
      const policy = subjectPolicy(view);
      return policy ? { ...view, policies: [{ quantity: view.subject, policy: edit(policy) }] } : view;
    }),
  };
}
/** The mode with its first view's Look edited. */
function withLookOfA(mode: ModeWorkspace, edit: (look: WorkspaceView['look']) => WorkspaceView['look']) {
  const [first, ...rest] = mode.views;
  return { ...mode, views: [{ ...first, look: edit(first.look) }, ...rest] };
}
const withValuesShown = (mode: ModeWorkspace, values: boolean): ModeWorkspace =>
  withLookOfA(mode, (look) =>
    patchLook(look, { layers: { analysis: { values: values ? true : undefined } } }),
  );
/** The mode with view A showing `output` at the default policy. */
function withShownOutput<M extends ModeWorkspace>(mode: M, output: FieldRef): M {
  const [first, ...rest] = mode.views;
  return { ...mode, views: [{ ...first, ...viewQuantities(output) }, ...rest] };
}
/** View A's labels. */
const labelsOfA = () => controller!.valueLabels.value.get(0) ?? [];
async function setup(automatic = false) {
  const initial = initialMainRecipe();
  initial.workspace = {
    ...initial.workspace,
    playback: { playing: false, speed: 1 },
    modes: {
      ...initial.workspace.modes,
      living: withPolicies(initial.workspace.modes.living, (policy) => ({
        ...policy,
        rangeMode: automatic ? 'auto' : 'manual',
        autoThreshold: automatic,
      })),
    },
  };
  controller = withDisplay(new MainController({} as HTMLCanvasElement, initial));
  await controller.ready;
  await idle();
  return controller;
}
/** Runs display frames until nothing is pending: each pass applies what each stage finds queued, then draws. */
const idle = settle;
/** One display frame at a given time, then its pass. */
async function tick(now: number) {
  await controller!.frame(now);
}
/** The active mode's scalar channel of a view. */
function channelOf(controller: MainController, view: number): string {
  const workspace = controller.workspace.value;
  return scalarChannelKey(workspace.experiments.active, view, activeView(workspace, view)!.subject);
}
/** A GPU scalar-controls observation for a view; its lattice is the one published for the view's grid. */
function scalarControls(
  view: number,
  revision: number,
  policyRevision: number,
  effective = { threshold: 0.73, level: 0.73, bounds: { min: -2, max: 2 }, step: 0.01 },
  generation = controller!.committed.value!.generation,
  capturedLatticeId?: number,
  statistics: FieldGpuScalarFrameObservation['statistics'] = {
    available: true,
    validCount: 1,
    unavailableCount: 0,
  },
  selectedOutput?: FieldRef<ScalarSelection>,
) {
  const workspace = controller!.workspace.value,
    output = selectedOutput ?? (activeView(workspace, view)!.subject as FieldRef<ScalarSelection>),
    grid = viewGridKey(workspace, activeView(workspace, view)!);
  const descriptor = controller!.committed.value!.outputs.find(
      (entry) => entry.grid === grid && fieldRefKey(entry.descriptor.ref) === fieldRefKey(output),
    )?.descriptor,
    latticeId = capturedLatticeId ?? descriptor?.lattice.id;
  if (latticeId === undefined) {
    throw Error(`No current or captured lattice for '${output.object}'`);
  }
  const observation: FieldGpuScalarFrameObservation = {
    identity: {
      channel: channelOf(controller!, view),
      generation,
      time: generation.update / 60,
      output,
      latticeId,
      policyRevision,
    },
    revision,
    effective,
    statistics,
  };
  boundary.onEvent?.({ kind: 'scalar-controls', observation });
}

test('view-only acknowledgements retain the field update timing', async () => {
  const controller = await setup();
  const field = controller.committed.value!;
  controller.handle({ kind: 'zoom', value: 2 });
  await idle();
  expect(boundary.workspaceCalls).toBeGreaterThan(0);
  expect(controller.committed.value?.generation).toEqual(field.generation);
  expect(controller.committed.value?.diagnostics.updateMs).toBe(field.diagnostics.updateMs);
});

test('FPS counts frames drawn over 2 seconds and reads idle when still; ms/update averages updates', async () => {
  const controller = await setup();
  let clock = 100_000;
  const now = vi.spyOn(performance, 'now').mockImplementation(() => clock);
  const run = async (frames: number, stepMs: number, updateMs: (frame: number) => number) => {
    for (let frame = 0; frame < frames; frame++) {
      clock += stepMs;
      boundary.updateMs = updateMs(frame);
      controller.handle({ kind: 'step' });
      await tick(clock);
    }
  };
  try {
    expect(controller.fps.value).toBeNull();
    await run(25, 100, () => 5);
    expect(controller.fps.value).toBeCloseTo(10);
    expect(controller.updateMs.value).toBeCloseTo(5);
    // A clock moving in whole milliseconds reads 0 or 1 per update; the average reads what's true. The earlier
    // faster frames have left the window.
    await run(13, 200, (frame) => frame % 2);
    expect(controller.fps.value).toBeCloseTo(5);
    expect(controller.updateMs.value).toBeCloseTo(0.5, 1);
    // A pan draws without updating: FPS counts the frame and ms/update holds.
    const held = controller.updateMs.value;
    for (let frame = 0; frame < 50; frame++) {
      clock += 50;
      const camera = controller.workspace.value.camera;
      controller.setWorkspace({ ...controller.workspace.value, camera: { ...camera, x: camera.x + 0.001 } });
      await tick(clock);
    }
    expect(controller.fps.value).toBeCloseTo(20);
    expect(controller.updateMs.value).toBe(held);
    // Nothing changes, so nothing draws: the readout reads idle after 2 seconds and the next draw restarts it.
    clock += 1900;
    await tick(clock);
    expect(controller.fps.value).not.toBe('idle');
    clock += 200;
    await tick(clock);
    expect(controller.fps.value).toBe('idle');
    expect(controller.updateMs.value).toBe(held);
  } finally {
    now.mockRestore();
  }
});

test('stage timings average over the ms/update window, counting 0 where a stage did not run', async () => {
  const controller = await setup();
  let clock = 200_000;
  const now = vi.spyOn(performance, 'now').mockImplementation(() => clock);
  try {
    for (let frame = 0; frame < 4; frame++) {
      clock += 100;
      boundary.timings = {
        basis: 'update-wall',
        fieldMs: 1,
        ...(frame === 0 ? { observationCopyMs: 5 } : {}),
      };
      controller.handle({ kind: 'step' });
      await tick(clock);
    }
    expect(controller.stageMs.value.fieldMs).toBeCloseTo(1);
    // Ran in 1 of 4 updates: 5 / 4, not the 5 ms of the update that ran it.
    expect(controller.stageMs.value.observationCopyMs).toBeCloseTo(1.25);
    expect(controller.stageMs.value.customMs).toBeUndefined();
    // The update that carried it leaves the window after 2 seconds of later updates.
    for (let frame = 0; frame < 25; frame++) {
      clock += 100;
      boundary.timings = { basis: 'update-wall', fieldMs: 1 };
      controller.handle({ kind: 'step' });
      await tick(clock);
    }
    expect(controller.stageMs.value.observationCopyMs).toBeUndefined();
    expect(controller.stageMs.value.fieldMs).toBeCloseTo(1);
  } finally {
    boundary.timings = undefined;
    now.mockRestore();
  }
});

test('playing steps by elapsed time: each frame advances its share at any frame pace, and speed scales it', async () => {
  const controller = await setup();
  // Firefox's frame times at 60 Hz sit just under 1/60 s; a 120 Hz display halves them.
  const paces = [
    [16.66, 16.66, 16.68],
    [8.33, 8.33, 8.34],
  ];
  let now = 1000;
  await tick(now);
  controller.handle({ kind: 'playing', value: true });
  controller.handle({ kind: 'speed', value: 1 });
  await tick(now);
  for (const frameMs of paces) {
    const start = boundary.time,
      updates = boundary.update;
    let wall = 0;
    for (let frame = 0; frame < 120; frame++) {
      now += frameMs[frame % 3];
      wall += frameMs[frame % 3];
      await tick(now);
    }
    expect(boundary.update - updates).toBe(120);
    expect(boundary.time - start).toBeCloseTo(wall / 1000, 9);
  }

  controller.handle({ kind: 'speed', value: 0.5 });
  const start = boundary.time;
  for (let frame = 0; frame < 120; frame++) {
    now += 16.67;
    await tick(now);
  }
  expect(boundary.time - start).toBeCloseTo((120 * 16.67) / 2000, 9);
});

test('speed stays true below the cap: 20 fps at Speed 3 simulates 3 s per wall second', async () => {
  const controller = await setup();
  let now = 1000;
  await tick(now);
  controller.handle({ kind: 'playing', value: true });
  controller.handle({ kind: 'speed', value: 3 });
  await tick(now);
  const start = boundary.time;
  for (let frame = 0; frame < 20; frame++) {
    now += 50;
    await tick(now);
  }
  expect(boundary.time - start).toBeCloseTo(3, 9);
  expect(controller.reachedSpeed.value).toBeNull();
});

test('the scene-time cap holds a frame to 2 s and the readout shows the rate reached', async () => {
  const controller = await setup();
  let now = 1000;
  await tick(now);
  controller.handle({ kind: 'playing', value: true });
  controller.handle({ kind: 'speed', value: 100 });
  await tick(now);
  // 60 fps owes 1.67 s a frame: under the cap, Speed is reached.
  let start = boundary.time;
  for (let frame = 0; frame < 180; frame++) {
    now += 1000 / 60;
    await tick(now);
  }
  expect(boundary.time - start).toBeCloseTo(300, 4);
  expect(controller.reachedSpeed.value).toBeNull();
  // 20 fps owes 5 s a frame: the cap carries 2 s, which is 40 scene seconds per wall second.
  start = boundary.time;
  for (let frame = 0; frame < 60; frame++) {
    now += 50;
    await tick(now);
  }
  expect(boundary.time - start).toBeCloseTo(120, 4);
  expect(controller.reachedSpeed.value).toBeCloseTo(40, 4);
  controller.handle({ kind: 'speed', value: 3 });
  now += 50;
  await tick(now);
  expect(controller.reachedSpeed.value).toBeNull();
});

test('a stall shows no reached rate, while steady 20 fps at Speed 100 does', async () => {
  const controller = await setup();
  let now = 1000;
  await tick(now);
  controller.handle({ kind: 'playing', value: true });
  controller.handle({ kind: 'speed', value: 100 });
  await tick(now);
  for (let frame = 0; frame < 60; frame++) {
    now += 50;
    await tick(now);
  }
  expect(controller.reachedSpeed.value).toBeCloseTo(40, 4);
  now += 5000;
  await tick(now);
  expect(controller.reachedSpeed.value).toBeNull();
  for (let frame = 0; frame < 5; frame++) {
    now += 50;
    await tick(now);
  }
  expect(controller.reachedSpeed.value).toBeNull();
});

test('frames that arrive while a pass runs add no more than 0.1 s of wall time and show no rate above Speed', async () => {
  const controller = await setup();
  let now = 1000;
  await tick(now);
  controller.handle({ kind: 'playing', value: true });
  controller.handle({ kind: 'speed', value: 3 });
  await tick(now);
  const start = boundary.time;
  // 1.1 s of frames not awaited, as the display does; only the first starts a pass.
  const passes: Promise<void>[] = [];
  for (let frame = 0; frame < 70; frame++) {
    now += 16;
    passes.push(controller.frame(now));
  }
  await Promise.all(passes);
  now += 16;
  await tick(now);
  // Owed time is the 0.1 s x Speed pile-up plus the first and last frames' shares, not the 2 s cap.
  expect(boundary.time - start).toBeLessThanOrEqual(0.1 * 3 + 2 * 0.016 * 3 + 1e-9);
  expect(controller.reachedSpeed.value ?? 0).toBeLessThanOrEqual(3);
});

test('a stalled frame slips: playing owes at most 0.1 s, and Step owes 1/60 s while paused', async () => {
  const controller = await setup();
  await tick(1000);
  controller.handle({ kind: 'playing', value: true });
  await tick(1000);
  const start = boundary.time;
  await tick(6000);
  expect(boundary.time - start).toBeCloseTo(0.1, 9);
  controller.handle({ kind: 'playing', value: false });
  const paused = boundary.time,
    updates = boundary.update;
  await tick(7000);
  expect(boundary.update).toBe(updates);
  controller.handle({ kind: 'step' });
  await tick(7016);
  expect(boundary.update).toBe(updates + 1);
  expect(boundary.time - paused).toBeCloseTo(1 / 60, 9);
  await tick(7033);
  expect(boundary.update).toBe(updates + 1);
});

test('retained inspected cell refreshes after a field step', async () => {
  const controller = await setup();
  controller.inspectCell([0, 0], 0);
  await idle();
  expect(controller.cell.value?.generation.update).toBe(0);
  controller.handle({ kind: 'step' });
  await idle();
  expect(controller.cell.value?.generation).toEqual(controller.committed.value?.generation);
  expect(boundary.inspections).toBe(2);
});

test('an inspection superseded by a policy intent cannot present its old policy', async () => {
  const controller = await setup();
  let release!: () => void;
  boundary.holdInspection = new Promise<void>((resolve) => {
    release = resolve;
  });
  controller.inspectCell([0, 0], 0);
  await frames(() => expect(boundary.inspections).toBe(1));
  controller.handle({ kind: 'scalar-policy', views: [0], changes: { threshold: 0.731 } });
  release();
  await idle();
  expect(controller.cell.value?.threshold).toBe(0.731);
  expect(boundary.inspections).toBe(2);
});

test('Auto settings remain session-owned when analysis materializes a new lattice', async () => {
  const controller = await setup(true);
  const policy = () => policyOf(controller, 0);
  const before = policy().bounds.max;
  boundary.max = 10;
  controller.handle({ kind: 'analysis-samples', views: [0], samples: 128 });
  await idle();
  expect(policy().bounds.max).toBe(before);
  expect(controller.workspace.value.playback.playing).toBe(false);
});

test('a draw error shows without discarding the accepted field, survives commits, and clears on a clean frame', async () => {
  const controller = await setup();
  const accepted = controller.committed.value;
  boundary.drawErrors = [{ surface: 0, message: 'Resize draw failed' }];
  boundary.needsDraw = true;
  await idle();
  expect(controller.error.value).toBe('Resize draw failed');
  expect(controller.status.value).toBe('Field accepted; view needs attention');
  expect(controller.available.value).toBe(true);
  expect(controller.committed.value).toBe(accepted);
  controller.handle({ kind: 'step' });
  await idle();
  expect(controller.committed.value).not.toBe(accepted);
  expect(controller.error.value).toBe('Resize draw failed');
  boundary.drawErrors = [];
  boundary.needsDraw = true;
  await idle();
  expect(controller.error.value).toBe('');
  expect(controller.status.value).toBe('Ready');
});

test('Auto workspace acknowledgements preserve a newer camera intent without CPU feedback', async () => {
  const controller = await setup(true);
  const beforeMax = policyOf(controller, 0).bounds.max;
  let release!: () => void;
  boundary.holdWorkspace = new Promise<void>((resolve) => {
    release = resolve;
  });
  const before = boundary.workspaceCalls;
  boundary.max = 10;
  controller.handle({ kind: 'analysis-samples', views: [0], samples: 128 });
  await frames(() => expect(boundary.workspaceCalls).toBe(before + 1));
  controller.handle({ kind: 'zoom', value: 2 });
  release();
  await idle();
  expect(policyOf(controller, 0).bounds.max).toBe(beforeMax);
  expect(controller.workspace.value.camera.zoom).toBe(2);
  expect(boundary.workspaceCalls - before).toBe(2);
});

test('retained inspection queries the output its view shows, with that view policy', async () => {
  const controller = await setup();
  const document = controller.document.value.root.children.find(
    (node) => node.id === '$living',
  ) as FieldGroupDefinition;
  const aggregate = document.children[0] as FieldGroupDefinition;
  const output = { object: aggregate.children[0].id, output: 'value' } as const;
  const quantities = viewQuantities(output),
    policy = subjectPolicy(quantities);
  if (!policy) {
    throw Error('Expected a scalar subject');
  }
  const living = controller.workspace.value.modes.living;
  const workspace: MainWorkspace = {
    ...controller.workspace.value,
    modes: {
      ...controller.workspace.value.modes,
      living: {
        ...living,
        views: [
          {
            ...living.views[0],
            ...viewQuantities(output, {
              ...policy,
              rangeMode: 'manual',
              autoThreshold: false,
              threshold: 0.731,
            }),
          },
        ],
        inspectedCell: { view: 0, cell: [0, 0] },
      },
    },
  };
  validateMainWorkspaceBindings(controller.document.value, workspace);
  controller.setWorkspace(workspace);
  await idle();
  expect(controller.cell.value?.output).toEqual(output);
  expect(controller.cell.value?.threshold).toBe(0.731);
});

test('fatal session notification disables further commands while keeping the accepted field', async () => {
  const controller = await setup();
  const accepted = controller.committed.value;
  boundary.onEvent?.({
    kind: 'error',
    generation: accepted!.generation,
    failure: { code: 'execution', message: 'Session crashed' },
  });
  expect(controller.available.value).toBe(false);
  expect(controller.committed.value).toBe(accepted);
  expect(controller.error.value).toBe('Session crashed');
});

/** A view's stored scalar policy; `workspace` defaults to the requested one. */
function policyOf(controller: MainController, view: number, workspace = controller.workspace.value) {
  const policy = subjectPolicy(activeView(workspace, view)!);
  if (!policy) {
    throw Error('Expected a scalar view');
  }
  return policy;
}

test('dragging Threshold under Auto freezes level and range at what is shown, and sends both', async () => {
  const controller = await setup(true);
  const channel = channelOf(controller, 0);
  scalarControls(0, 1, 0, { threshold: 0.73, level: 0.73, bounds: { min: -2, max: 2 }, step: 0.01 });
  controller.setScalarThreshold([0], 0.8);
  await idle();
  expect(policyOf(controller, 0)).toMatchObject({
    threshold: 0.8,
    bounds: { min: -2, max: 2 },
    rangeMode: 'manual',
    autoThreshold: false,
  });
  expect(boundary.workspacePolicyUpdates.at(-1)).toEqual([
    { channel, revision: 1, threshold: 0.8, bounds: { min: -2, max: 2 } },
  ]);

  // Once the GPU has it, later moves of the frozen range send the level alone.
  scalarControls(0, 2, 1, { threshold: 0.8, level: 0.8, bounds: { min: -2, max: 2 }, step: 0.01 });
  controller.setScalarThreshold([0], 0.9);
  await idle();
  expect(boundary.workspacePolicyUpdates.at(-1)).toEqual([{ channel, revision: 2, threshold: 0.9 }]);
});

test('threshold edits on a selected drawn quantity reach that output channel', async () => {
  const controller = await setup();
  controller.handle({ kind: 'scene', id: 'grid-lbm-wind-tunnel' });
  await idle();
  const view = activeView(controller.workspace.value, 0)!,
    pressure: FieldRef = {
      object: 'grid-lbm-wind-tunnel-grid',
      kind: 'scalar',
      output: 'named',
      name: 'pressure',
    },
    channel = scalarChannelKey('living', view.id, pressure);
  expect(viewScalars(view).map(fieldRefKey)).toContain(fieldRefKey(pressure));
  controller.setScalarThreshold([view.id], 0.75, pressure);
  await idle();
  const saved = activeView(controller.workspace.value, view.id)!.policies.find(
    (entry) => fieldRefKey(entry.quantity) === fieldRefKey(pressure),
  );
  expect(saved?.policy).toMatchObject({ threshold: 0.75, autoThreshold: false, rangeMode: 'manual' });
  expect(boundary.workspacePolicyUpdates.at(-1)).toEqual([
    { channel, revision: 1, threshold: 0.75, bounds: { min: 0, max: 1 } },
  ]);
});

test('Fit current range targets a selected Layered quantity', async () => {
  const controller = await setup();
  controller.handle({ kind: 'scene', id: 'grid-lbm-wind-tunnel' });
  await idle();
  const view = activeView(controller.workspace.value, 0)!,
    pressure: FieldRef = {
      object: 'grid-lbm-wind-tunnel-grid',
      kind: 'scalar',
      output: 'named',
      name: 'pressure',
    },
    channel = scalarChannelKey('living', view.id, pressure);
  const getControls = controller.getQuantityControls.bind(controller),
    controls = vi.spyOn(controller, 'getQuantityControls').mockImplementation((id, output) =>
      fieldRefKey(output) === fieldRefKey(pressure)
        ? {
            identity: {
              channel,
              generation: controller.committed.value!.generation,
              time: controller.committed.value!.time,
              output: pressure,
              latticeId: 0,
              policyRevision: 0,
            },
            queryRevision: 0,
            threshold: 0.5,
            level: 0.5,
            bounds: { min: 0, max: 1 },
            step: 0.01,
            statistics: { available: true, min: -2, max: 2, validCount: 12, unavailableCount: 0 },
          }
        : getControls(id, output),
    );
  controller.handle({ kind: 'fit-threshold', views: [view.id], quantity: pressure });
  await idle();
  expect(controls).toHaveBeenCalledWith(view.id, pressure);
  const fitted = activeView(controller.workspace.value, view.id)!.policies.find(
    (entry) => fieldRefKey(entry.quantity) === fieldRefKey(pressure),
  );
  expect(fitted?.policy).toMatchObject({
    bounds: { min: -2.4, max: 2.4 },
    rangeMode: 'manual',
    autoThreshold: true,
  });
  expect(boundary.workspacePolicyUpdates.at(-1)).toEqual([
    { channel, revision: 1, bounds: { min: -2.4, max: 2.4 } },
  ]);
});

test('Fit waits for fresh observations through a held same-channel replacement', async () => {
  const controller = await setup(true),
    previous = activeView(controller.workspace.value, 0)!,
    previousGrid = viewGridKey(controller.workspace.value, previous),
    previousOutput = previous.subject,
    previousLattice = controller.committed.value!.outputs.find(
      (entry) =>
        entry.grid === previousGrid && fieldRefKey(entry.descriptor.ref) === fieldRefKey(previousOutput),
    )!.descriptor.lattice.id;
  scalarControls(
    0,
    1,
    0,
    { threshold: 0.2, level: 0.2, bounds: { min: -2, max: 2 }, step: 0.01 },
    undefined,
    undefined,
    { available: true, min: -1, max: 1, validCount: 20, unavailableCount: 0 },
  );
  expect(controller.fitCurrentRangeUnavailable([0])).toBeNull();

  let release!: () => void;
  boundary.holdReplacement = new Promise<void>((resolve) => {
    release = resolve;
  });
  boundary.incrementGenerationOnReplacement = true;
  controller.replace(controller.document.value, controller.workspace.value, false);
  expect(controller.replacementPending.value).toBe(true);
  void controller.frame(0);
  await vi.waitFor(() => expect(boundary.replacements).toBe(2));
  expect(controller.getDisplayControls(0)?.statistics.min).toBe(-1);
  expect(controller.fitCurrentRangeUnavailable([0])).toContain('replacement');
  controller.handle({ kind: 'fit-threshold', views: [0] });
  expect(policyOf(controller, 0).rangeMode).toBe('auto');

  release();
  await frames(() => expect(controller.replacementPending.value).toBe(false));
  expect(controller.replacementPending.value).toBe(false);
  const current = activeView(controller.workspace.value, 0)!,
    currentGrid = viewGridKey(controller.workspace.value, current),
    currentOutput = current.subject,
    currentLattice = controller.committed.value!.outputs.find(
      (entry) =>
        entry.grid === currentGrid && fieldRefKey(entry.descriptor.ref) === fieldRefKey(currentOutput),
    )!.descriptor.lattice.id;
  expect(scalarChannelKey('living', 0, currentOutput)).toBe(scalarChannelKey('living', 0, previousOutput));
  expect(currentLattice).toBe(previousLattice);
  expect(controller.fitCurrentRangeUnavailable([0])).toContain('observations');

  scalarControls(
    0,
    1,
    0,
    { threshold: 0.2, level: 0.2, bounds: { min: -2, max: 2 }, step: 0.01 },
    undefined,
    undefined,
    { available: true, min: -3, max: 3, validCount: 20, unavailableCount: 0 },
  );
  expect(controller.fitCurrentRangeUnavailable([0])).toBeNull();
  controller.handle({ kind: 'fit-threshold', views: [0] });
  await idle();
  expect(policyOf(controller, 0)).toMatchObject({
    bounds: { min: -3.6, max: 3.6 },
    rangeMode: 'manual',
  });

  boundary.incrementGenerationOnEdit = true;
  const edit = controller.edit(gainEdit(1.2));
  await idle();
  await edit;
  await idle();
  expect(controller.fitCurrentRangeUnavailable([0])).toContain('observations');
  controller.handle({ kind: 'fit-threshold', views: [0] });
  expect(policyOf(controller, 0).bounds).toEqual({ min: -3.6, max: 3.6 });
  scalarControls(
    0,
    1,
    1,
    { threshold: 0.2, level: 0.2, bounds: { min: -3.6, max: 3.6 }, step: 0.01 },
    undefined,
    undefined,
    { available: true, min: -4, max: 4, validCount: 20, unavailableCount: 0 },
  );
  expect(controller.fitCurrentRangeUnavailable([0])).toBeNull();
  controller.handle({ kind: 'fit-threshold', views: [0] });
  await idle();
  expect(policyOf(controller, 0).bounds).toEqual({ min: -4.8, max: 4.8 });
});

test('opening Sod remaps its authored density line to the retained first pane', async () => {
  const controller = await setup();
  const workspace = controller.workspace.value;
  controller.setWorkspace({
    ...workspace,
    modes: {
      ...workspace.modes,
      living: { ...workspace.modes.living, views: [{ ...workspace.modes.living.views[0], id: 4 }] },
    },
  });
  await idle();
  controller.handle({ kind: 'scene', id: 'grid-gas-dynamics-sod' });
  await idle();
  expect(controller.acceptedView.workspace.probes.line).toEqual({
    view: 4,
    start: [0.05, 0.5],
    end: [0.95, 0.5],
    quantity: activeView(controller.acceptedView.workspace, 4)?.subject,
  });
  controller.handle({ kind: 'scene', id: 'droplets' });
  await idle();
  expect(controller.acceptedView.workspace.probes.line).toBeNull();
});

test('a default multi-view threshold edit still reaches each view subject', async () => {
  const controller = await setup();
  controller.handle({ kind: 'scene', id: 'grid-poisson-capacitor' });
  await idle();
  const added = withAddedView(controller.workspace.value, 0)!;
  const field: FieldRef = {
    object: 'grid-poisson-capacitor-grid',
    kind: 'vector',
    output: 'named',
    name: 'field',
    derive: [{ op: 'magnitude' }],
  };
  controller.setWorkspace(withSelectedOutput(added.workspace, [added.id], field));
  await idle();
  const a = activeView(controller.workspace.value, 0)!,
    b = activeView(controller.workspace.value, added.id)!,
    channels = [a, b].map((view) => scalarChannelKey('living', view.id, view.subject));
  controller.setScalarThreshold([a.id, b.id], 0.6);
  await idle();
  expect(policyOf(controller, a.id).threshold).toBe(0.6);
  expect(policyOf(controller, b.id).threshold).toBe(0.6);
  expect(
    boundary.workspacePolicyUpdates
      .at(-1)
      ?.map(({ channel }) => ({ channel, threshold: 0.6 }))
      .toSorted((left, right) => left.channel.localeCompare(right.channel)),
  ).toEqual(
    channels
      .map((channel) => ({ channel, threshold: 0.6 }))
      .toSorted((left, right) => left.channel.localeCompare(right.channel)),
  );
});

test('Alt-click outside a typed range widens it to the value; Auto range keeps its bounds (fx-m11pm)', async () => {
  const controller = await setup(true);
  scalarControls(0, 1, 0, { threshold: 0.5, level: 0.5, bounds: { min: -2, max: 2 }, step: 0.01 });
  controller.setScalarBounds([0], { min: 0, max: 1 });
  await idle();
  controller.setScalarThreshold([0], 1.4);
  await idle();
  expect(policyOf(controller, 0)).toMatchObject({ threshold: 1.4, bounds: { min: 0, max: 1.4 } });
  controller.setScalarThreshold([0], -0.2);
  await idle();
  expect(policyOf(controller, 0)).toMatchObject({ threshold: -0.2, bounds: { min: -0.2, max: 1.4 } });
  controller.handle({ kind: 'scalar-policy', views: [0], changes: { rangeMode: 'auto' } });
  scalarControls(0, 2, 1, { threshold: 0.3, level: 0.3, bounds: { min: -2, max: 2 }, step: 0.01 });
  controller.setScalarThreshold([0], 3);
  await idle();
  expect(policyOf(controller, 0)).toMatchObject({ threshold: 3, bounds: { min: -2, max: 2 } });
});

test('typing a bound keeps Auto level, so the level is not sent', async () => {
  const controller = await setup(true);
  const channel = channelOf(controller, 0);
  scalarControls(0, 1, 0, { threshold: 0.73, level: 0.73, bounds: { min: -2, max: 2 }, step: 0.01 });
  controller.setScalarBounds([0], { min: -1, max: 0.5 });
  await idle();
  expect(policyOf(controller, 0)).toMatchObject({
    threshold: 0.5,
    bounds: { min: -1, max: 0.5 },
    rangeMode: 'manual',
    autoThreshold: true,
  });
  expect(boundary.workspacePolicyUpdates.at(-1)).toEqual([
    { channel, revision: 1, bounds: { min: -1, max: 0.5 } },
  ]);
});

test('Fit current range snapshots padded observations as fixed bounds and preserves Auto level', async () => {
  const controller = await setup(true),
    channel = channelOf(controller, 0),
    observed = { available: true, min: -2, max: 4, validCount: 20, unavailableCount: 0 };
  scalarControls(
    0,
    1,
    0,
    { threshold: 1, level: 1, bounds: { min: -3, max: 5 }, step: 0.01 },
    undefined,
    undefined,
    observed,
  );
  controller.handle({ kind: 'fit-threshold', views: [0] });
  await idle();
  expect(policyOf(controller, 0)).toMatchObject({
    bounds: { min: -2.6, max: 4.6 },
    rangeMode: 'manual',
    autoThreshold: true,
  });
  expect(boundary.workspacePolicyUpdates.at(-1)).toEqual([
    { channel, revision: 1, bounds: { min: -2.6, max: 4.6 } },
  ]);

  // A later observation cannot move a fitted manual range.
  scalarControls(
    0,
    2,
    1,
    { threshold: 1, level: 1, bounds: { min: -2.6, max: 4.6 }, step: 0.01 },
    undefined,
    undefined,
    { available: true, min: -20, max: 20, validCount: 20, unavailableCount: 0 },
  );
  expect(policyOf(controller, 0).bounds).toEqual({ min: -2.6, max: 4.6 });
});

test('unticking Auto level holds the shown value and ticking resumes level and range', async () => {
  const controller = await setup(true);
  const channel = channelOf(controller, 0);
  scalarControls(0, 1, 0, { threshold: 0.73, level: 0.73, bounds: { min: -2, max: 2 }, step: 0.01 });
  controller.handle({
    kind: 'scalar-policy',
    views: [0],
    changes: { autoThreshold: false, rangeMode: 'manual' },
  });
  await idle();
  expect(policyOf(controller, 0)).toMatchObject({ threshold: 0.73, bounds: { min: -2, max: 2 } });
  expect(boundary.workspacePolicyUpdates.at(-1)).toEqual([
    { channel, revision: 1, threshold: 0.73, bounds: { min: -2, max: 2 } },
  ]);

  scalarControls(0, 2, 1, { threshold: 0.73, level: 0.73, bounds: { min: -2, max: 2 }, step: 0.01 });
  controller.handle({
    kind: 'scalar-policy',
    views: [0],
    changes: { autoThreshold: true, rangeMode: 'auto' },
  });
  await idle();
  expect(policyOf(controller, 0)).toMatchObject({ autoThreshold: true, rangeMode: 'auto' });
  expect(boundary.workspacePolicyUpdates.at(-1)).toEqual([{ channel, revision: 2 }]);
});

test('ticking Auto level before the GPU has read a drag leaves no stale level to draw', async () => {
  const controller = await setup(true);
  const channel = channelOf(controller, 0);
  scalarControls(0, 1, 0, { threshold: 0.73, level: 0.73, bounds: { min: -2, max: 2 }, step: 0.01 });
  controller.setScalarThreshold([0], 0.8);
  controller.handle({
    kind: 'scalar-policy',
    views: [0],
    changes: { autoThreshold: true, rangeMode: 'auto' },
  });
  await idle();
  expect(boundary.workspacePolicyUpdates.at(-1)).toEqual([{ channel, revision: 2 }]);
});

test('a recipe saved after unticking at a read holds the shown level and range', async () => {
  const controller = await setup(true);
  scalarControls(0, 1, 0, { threshold: 0.73, level: 0.73, bounds: { min: -2, max: 2 }, step: 0.01 });
  controller.handle({
    kind: 'scalar-policy',
    views: [0],
    changes: { autoThreshold: false, rangeMode: 'manual' },
  });
  const snapshot = controller.snapshotForRecipe();
  const decoded = decodeFieldRecipe(encodeFieldRecipe(snapshot.document, snapshot.workspace));
  expect(policyOf(controller, 0, decoded.workspace)).toMatchObject({
    threshold: 0.73,
    bounds: { min: -2, max: 2 },
    autoThreshold: false,
    rangeMode: 'manual',
  });
});

test('a typed bound keeps its exact value through a later drag', async () => {
  const controller = await setup(true);
  scalarControls(0, 1, 0, { threshold: 0.73, level: 0.73, bounds: { min: -2, max: 2 }, step: 0.01 });
  controller.setScalarBounds([0], { min: -2, max: 2.1 });
  await idle();
  scalarControls(0, 2, 1, {
    threshold: 0.73,
    level: 0.73,
    bounds: { min: -2, max: 2.0999999046325684 },
    step: 0.01,
  });
  controller.setScalarThreshold([0], 0.5);
  expect(policyOf(controller, 0).bounds).toEqual({ min: -2, max: 2.1 });
});

test('the Observed statistics hold through a Threshold drag', async () => {
  const controller = await setup(true);
  scalarControls(0, 1, 0, { threshold: 0.73, level: 0.73, bounds: { min: -2, max: 2 }, step: 0.01 });
  controller.setScalarThreshold([0], 0.8);
  expect(controller.getDisplayControls(0)?.statistics.available).toBe(true);
  // The read from before the drag is still held, and the dock shows the dragged value, not its level.
  expect(policyOf(controller, 0, controller.displayWorkspace).threshold).toBe(0.8);
});

test('an old recipe with Auto range and a fixed level shows the level the range clamped', async () => {
  const controller = await setup(true);
  controller.setWorkspace({
    ...controller.workspace.value,
    modes: {
      ...controller.workspace.value.modes,
      living: withPolicies(controller.workspace.value.modes.living, (policy) => ({
        ...policy,
        rangeMode: 'auto' as const,
        autoThreshold: false,
        threshold: 2,
      })),
    },
  });
  await idle();
  scalarControls(0, 2, 1, { threshold: 1.2, level: 1.2, bounds: { min: 0, max: 1.2 }, step: 0.01 });
  expect(policyOf(controller, 0, controller.displayWorkspace).threshold).toBe(1.2);
});

test('saving during a scene load writes the scene being loaded, whole', async () => {
  const controller = await setup(true);
  let release!: () => void;
  boundary.holdReplacement = new Promise<void>((resolve) => {
    release = resolve;
  });
  controller.handle({ kind: 'scene', id: 'contour-lab' });
  void controller.frame(0);
  const snapshot = controller.snapshotForRecipe();
  expect(snapshot.workspace.modes.living.provenance).toMatchObject({ id: 'contour-lab' });
  expect(snapshot.document).not.toBe(controller.document.value);
  decodeFieldRecipe(encodeFieldRecipe(snapshot.document, snapshot.workspace));
  release();
  await idle();
  expect(controller.document.value).toBe(snapshot.document);
});

test('a Threshold edit made during a scene load is sent once it lands', async () => {
  const controller = await setup(true);
  let release!: () => void;
  boundary.holdReplacement = new Promise<void>((resolve) => {
    release = resolve;
  });
  controller.handle({ kind: 'scene', id: 'droplets' });
  controller.setScalarThreshold([0], 0.8123);
  release();
  await idle();
  expect(boundary.workspacePolicyUpdates.flat()).toContainEqual(
    expect.objectContaining({ threshold: 0.8123 }),
  );
});

test('Contour Lab starts with a fixed range, not Auto range beside a fixed level', () => {
  const lab = subjectPolicy(initialMainRecipe('contour-lab', 1).workspace.modes.living.views[0]);
  expect(lab).toMatchObject({
    autoThreshold: false,
    rangeMode: 'manual',
    bounds: { min: 0, max: 2.6 },
  });
});

test('an old Auto range with a fixed level still loads and saves unchanged', async () => {
  const controller = await setup(true);
  scalarControls(0, 1, 0, { threshold: 0.73, level: 0.73, bounds: { min: -2, max: 2 }, step: 0.01 });
  controller.setScalarThreshold([0], 0.8);
  const old = { ...policyOf(controller, 0), rangeMode: 'auto' as const, autoThreshold: false };
  controller.setWorkspace({
    ...controller.workspace.value,
    modes: {
      ...controller.workspace.value.modes,
      living: withPolicies(controller.workspace.value.modes.living, () => old),
    },
  });
  await idle();
  expect(policyOf(controller, 0)).toEqual(old);
  expect(policyOf(controller, 0, controller.snapshotForRecipe().workspace)).toEqual(old);
});

test('an unacknowledged scalar policy snapshot also accompanies field edit commands', async () => {
  const controller = await setup();
  const channel = channelOf(controller, 0);
  let release!: () => void;
  boundary.holdWorkspace = new Promise<void>((resolve) => {
    release = resolve;
  });
  controller.setScalarThreshold([0], 0.8);
  await frames(() => expect(boundary.workspaceCalls).toBe(1));
  const living = controller.document.value.root.children.find(
    (node) => node.id === '$living',
  ) as FieldGroupDefinition;
  const aggregate = living.children[0] as FieldGroupDefinition;
  const edit = controller.edit([
    { kind: 'patch-scalar-values', targets: [aggregate.children[0].id], patch: { gain: 1.1 } },
  ]);
  release();
  await edit;
  expect(boundary.editPolicyUpdates[0]).toEqual([{ channel, revision: 1, threshold: 0.8 }]);
});

test('edit completion waits for acceptance and activation never spreads to an unapproved pending batch', async () => {
  const controller = await setup();
  const living = controller.document.value.root.children.find(
    (node) => node.id === '$living',
  ) as FieldGroupDefinition;
  const aggregate = living.children[0] as FieldGroupDefinition;
  const target = aggregate.children[0].id;
  let release!: () => void;
  boundary.holdEdit = new Promise<void>((resolve) => {
    release = resolve;
  });
  const first = controller.edit([{ kind: 'patch-scalar-values', targets: [target], patch: { gain: 1.1 } }]);
  const approved = controller.edit(
    [{ kind: 'patch-scalar-values', targets: [target], patch: { gain: 1.2 } }],
    true,
  );
  const ordinary = controller.edit([
    { kind: 'patch-scalar-values', targets: [target], patch: { gain: 1.3 } },
  ]);
  expect(first).toBeInstanceOf(Promise);
  let finished = false;
  void first.then(() => {
    finished = true;
  });
  await Promise.resolve();
  expect(finished).toBe(false);
  release();
  await Promise.all([first, approved, ordinary]);
  expect(boundary.editFlags).toEqual([false, true, false]);
  const accepted = (
    controller.document.value.root.children.find((node) => node.id === '$living') as FieldGroupDefinition
  ).children[0] as FieldGroupDefinition;
  expect(accepted.children[0]).toMatchObject({ id: target, gain: 1.3 });
});

test('late scalar-control captures cannot replace a newer policy or camera intent', async () => {
  const controller = await setup();
  const channel = channelOf(controller, 0);
  const before = boundary.workspaceCalls;
  let release!: () => void;
  boundary.holdWorkspace = new Promise<void>((resolve) => {
    release = resolve;
  });
  controller.setScalarThreshold([0], 0.9);
  void controller.frame(0);
  expect(boundary.workspaceCalls).toBe(before + 1);
  controller.handle({ kind: 'scalar-policy', views: [0], changes: { autoThreshold: true } });
  controller.handle({ kind: 'zoom', value: 2 });
  release();
  await idle();
  expect(boundary.workspacePolicyUpdates.slice(-2)).toEqual([
    [{ channel, revision: 1, threshold: 0.9 }],
    [{ channel, revision: 2 }],
  ]);
  const generation = controller.committed.value!.generation;
  scalarControls(0, 9, 1, undefined, { ...generation, document: generation.document - 1 });
  expect(controller.effectiveControls.value.has(channel)).toBe(false);
  expect(controller.workspace.value.camera.zoom).toBe(2);
  scalarControls(0, 10, 2);
  expect(policyOf(controller, 0, controller.displayWorkspace).threshold).toBe(0.73);
  expect(policyOf(controller, 0).threshold).toBe(0.9);
});

test('a delayed scalar-control capture from an earlier accepted tick remains eligible', async () => {
  const controller = await setup(true);
  const channel = channelOf(controller, 0);
  const capturedGeneration = controller.committed.value!.generation;
  controller.handle({ kind: 'step' });
  await idle();
  expect(controller.committed.value!.generation.update).toBeGreaterThan(capturedGeneration.update);

  scalarControls(
    0,
    1,
    0,
    { threshold: 0.73, level: 0.73, bounds: { min: -2, max: 2 }, step: 0.01 },
    capturedGeneration,
  );

  expect(controller.effectiveControls.value.has(channel)).toBe(true);
  expect(controller.getDisplayControls(0)?.identity.generation).toEqual(capturedGeneration);
  expect(policyOf(controller, 0, controller.displayWorkspace).threshold).toBe(0.73);
});

test('scalar-control query revisions are monotonic per channel when captures complete out of order', async () => {
  const controller = await setup();
  controller.handle({ kind: 'add-view' });
  await idle();

  scalarControls(0, 100, 0);
  // A view added after the load starts its policy at revision 1.
  scalarControls(1, 99, 1);

  expect(controller.getDisplayControls(0)?.queryRevision).toBe(100);
  expect(controller.getDisplayControls(1)?.queryRevision).toBe(99);
});

/** The active Living mode's views. */
const livingViews = () => controller!.workspace.value.modes.living.views;
const contourOf = (view: WorkspaceView) => subjectContourMode(view) ?? 'field';

test('Add copies the first selected view with the other contour mode and selects it, with no fixed limit (fx-46o)', async () => {
  const controller = await setup();
  const [a] = livingViews();
  controller.handle({ kind: 'add-view' });
  await idle();
  expect(livingViews()).toHaveLength(2);
  const b = livingViews()[1];
  expect(b).toMatchObject({ id: 1, lookId: a.lookId, samples: a.samples });
  expect(b.look).toEqual(a.look);
  expect(b.subject).toEqual(a.subject);
  expect(contourOf(b)).not.toBe(contourOf(a));
  expect(controller.viewSelection).toEqual([b.id]);

  // Several selected: the copy is of the first in view order; ids keep growing past any count.
  controller.handle({ kind: 'add-view' });
  controller.handle({ kind: 'look-settings', views: [b.id], changes: { layers: { field: null } } });
  controller.selectViews([2, b.id]);
  controller.handle({ kind: 'add-view' });
  await idle();
  expect(layerOf(livingViews()[2].look, 'field')).toBeDefined();
  expect(livingViews()[3].id).toBe(3);
  expect(layerOf(livingViews()[3].look, 'field')).toBeUndefined();
  expect(contourOf(livingViews()[3])).toBe(contourOf(a));
  for (let i = 0; i < 13; i++) {
    controller.handle({ kind: 'add-view' });
  }
  await idle();
  expect(livingViews().map((view) => view.id)).toEqual([...Array(17).keys()]);
  expect(controller.viewSelection).toEqual([16]);
  expect(controller.error.value).toBe('');
});

test('Remove discards exactly one selected view with its probes and inspected cell, and never the last (fx-5ahfn)', async () => {
  const controller = await setup();
  const [a] = livingViews();
  // One view: nothing to remove.
  controller.handle({ kind: 'remove-view' });
  await idle();
  expect(livingViews()).toEqual([a]);

  controller.handle({ kind: 'add-view' });
  controller.handle({ kind: 'add-view' });
  await idle();
  const [, b, c] = livingViews();
  controller.setProbes({ point: { view: b.id, position: [0.25, 0.75] }, line: null, recording: false });
  controller.inspectCell([1, 1], b.id);
  await idle();
  expect(controller.workspace.value.modes.living.inspectedCell).toEqual({ view: b.id, cell: [1, 1] });

  // Several selected, or All: Remove names no single view and does nothing.
  for (const selected of [
    [a.id, b.id],
    [a.id, b.id, c.id],
  ]) {
    controller.selectViews(selected);
    controller.handle({ kind: 'remove-view' });
    await idle();
    expect(livingViews()).toHaveLength(3);
  }

  controller.selectViews([b.id]);
  controller.handle({ kind: 'remove-view' });
  await idle();
  expect(livingViews()).toEqual([a, c]);
  expect(controller.workspace.value.probes.point).toBeNull();
  expect(controller.workspace.value.modes.living.inspectedCell).toBeNull();
  // The view after the removed one is selected (fx-506xf).
  expect(controller.viewSelection).toEqual([c.id]);

  // A new view takes the largest id plus one (here after a gap); removing the last of three selects the one before.
  controller.handle({ kind: 'add-view' });
  await idle();
  expect(livingViews().map((view) => view.id)).toEqual([a.id, c.id, c.id + 1]);
  expect(controller.viewSelection).toEqual([c.id + 1]);
  controller.handle({ kind: 'remove-view' });
  await idle();
  expect(livingViews()).toEqual([a, c]);
  expect(controller.viewSelection).toEqual([c.id]);
  // The first of two goes: its successor, now alone, is selected.
  controller.selectViews([a.id]);
  controller.handle({ kind: 'remove-view' });
  await idle();
  expect(livingViews()).toEqual([c]);
  expect(controller.viewSelection).toEqual([c.id]);
  expect(controller.error.value).toBe('');
});

test('a threshold typed under several selected views reaches each scalar view whatever its output', async () => {
  const controller = await setup();
  await addViewOfSource(controller);
  const [a, b] = livingViews();
  expect(fieldRefKey(b.subject)).not.toBe(fieldRefKey(a.subject));
  controller.selectViews([a.id, b.id]);
  controller.handle({ kind: 'scalar-threshold', views: controller.viewSelection, threshold: 0.4 });
  await idle();
  expect(policyOf(controller, a.id)).toMatchObject({ threshold: 0.4, autoThreshold: false });
  expect(policyOf(controller, b.id)).toMatchObject({ threshold: 0.4, autoThreshold: false });
  const sent = boundary.workspacePolicyUpdates.flat();
  for (const view of [a, b]) {
    expect(sent).toContainEqual(
      expect.objectContaining({
        channel: scalarChannelKey('living', view.id, view.subject),
        threshold: 0.4,
      }),
    );
  }

  controller.setScalarThreshold([a.id, b.id], 0.6);
  await idle();
  expect(policyOf(controller, a.id).threshold).toBe(0.6);
  expect(policyOf(controller, b.id).threshold).toBe(0.6);
  const last = boundary.workspacePolicyUpdates.at(-1)!;
  expect(last.map(({ channel }) => channel).sort()).toEqual(
    [a, b].map((view) => scalarChannelKey('living', view.id, view.subject)).sort(),
  );
});

/** A, B and C of the Living mode: B holds the 'outline' preset, C a custom Look; B has 128 samples and X-ray, C Fix grid. */
async function threeViews(controller: MainController) {
  const added = withAddedView(withAddedView(controller.workspace.value, 0)!.workspace, 0)!.workspace;
  controller.setWorkspace(added);
  controller.handle({ kind: 'art-contour-mode', views: [0], mode: 'marching-squares' });

  controller.handle({ kind: 'look', views: [2], id: 'color-field' });
  controller.handle({
    kind: 'look-settings',
    views: [2],
    changes: { layers: { analysis: { values: true } } },
  });
  controller.handle({ kind: 'analysis-samples', views: [1], samples: 128 });
  controller.handle({ kind: 'xray', views: [1], value: true });
  controller.handle({ kind: 'look', views: [1], id: 'outline' });
  controller.handle({ kind: 'fixed-grid', views: [2], value: true });
  await idle();
  return livingViews();
}

test('scene load keeps each view count, contour mode, density, Fix grid and X-ray; Looks follow Keep current look', async () => {
  const controller = await setup();
  const before = await threeViews(controller);
  expect(before.map((view) => view.lookId)).toEqual(['art-glow', 'outline', 'custom']);
  controller.handle({ kind: 'scene', id: 'standing-waves' });
  await idle();
  const { provenance } = controller.workspace.value.modes.living;
  if (provenance.kind !== 'preset') {
    throw Error('Expected a preset scene');
  }
  const reference = sceneLookReference(provenance.id, provenance.seed);
  const after = livingViews();
  expect(after).toHaveLength(3);
  after.forEach((view, index) => {
    expect(view.id).toBe(before[index].id);
    expect(contourOf(view)).toBe(contourOf(before[index]));
    expect(view.samples).toBe(before[index].samples);
    expect(view.fixedGrid).toBe(before[index].fixedGrid);
    expect(view.xray).toBe(before[index].xray);
  });
  expect(after[0]).toMatchObject({ lookId: 'recommended', look: createLook('recommended', reference) });
  expect(after[1]).toMatchObject({
    lookId: 'outline',
    showPresetId: 'look/outline',
    look: createLook('outline', reference),
  });
  expect(after[2]).toMatchObject({
    lookId: 'custom',
    showPresetId: 'look/color-field',
    look: before[2].look,
  });
});

test('scene load rebuilds a preset pane at its effective default and retains an actual edit', async () => {
  const controller = await setup();
  await threeViews(controller);
  controller.handle({ kind: 'look', views: [1, 2], id: 'slope' });
  controller.handle({
    kind: 'look-settings',
    views: [1, 2],
    changes: { layers: { arrows: { density: 4 } } },
  });
  controller.handle({ kind: 'look-settings', views: [1], changes: { layers: { arrows: { density: 3 } } } });
  await idle();
  expect(layerOf(livingViews()[1].look, 'arrows')?.density).toBe(3);
  expect(layerOf(livingViews()[2].look, 'arrows')?.density).toBe(4);

  controller.handle({ kind: 'scene', id: 'standing-waves' });
  await idle();
  const [, rebuilt, retained] = livingViews();
  expect(rebuilt).toMatchObject({ lookId: 'slope', showPresetId: 'look/slope' });
  expect(layerOf(rebuilt.look, 'arrows')?.density).toBeUndefined();
  expect(retained).toMatchObject({ lookId: 'custom', showPresetId: 'look/slope' });
  expect(layerOf(retained.look, 'arrows')?.density).toBe(4);
});

test('with Keep current look, scene load keeps every view Look', async () => {
  const controller = await setup();
  const before = await threeViews(controller);
  controller.handle({ kind: 'keep-look', value: true });
  controller.handle({ kind: 'scene', id: 'standing-waves' });
  await idle();
  const after = livingViews();
  expect(after).toHaveLength(3);
  after.forEach((view, index) => {
    expect(view.look).toEqual(before[index].look);
    expect(view.lookId).toBe(before[index].lookId);
  });
});

/** The comparison scene's views as loading sets them: the exact field in A, the wave grid in B (fx-4udlg). */
function expectCarriedRouterViews(views: readonly WorkspaceView[]) {
  const reference = sceneLookReference('wifi-router', 17);
  expect(views.map((view) => view.id)).toEqual([0, 1]);
  expect(views.map((view) => view.subject)).toEqual([
    { object: 'wifi-router-view', output: 'value' },
    { object: 'wifi-router-grid', output: 'value' },
  ]);
  for (const view of views) {
    expect(view).toMatchObject({ lookId: 'recommended', look: createLook('recommended', reference) });
    expect(view.samples).toBe(defaultViewSamples);
    expect(contourOf(view)).toBe('field');
    expect(view.fixedGrid ?? false).toBe(false);
    expect(view.xray ?? false).toBe(false);
  }
}
const loadRouter = async (controller: MainController) => {
  controller.handle({ kind: 'scene', id: 'wifi-router' });
  await idle();
  // Fixed seed, so the Look reference is reproducible; a re-seed is a fresh load too.
  controller.handle({ kind: 'scene-seed', seed: 17 });
  await idle();
};

test('a scene carrying views replaces yours with them, each with its output and Look (fx-4udlg)', async () => {
  const controller = await setup();
  await threeViews(controller);
  const loads = controller.carriedViewLoads.value;
  await loadRouter(controller);
  expectCarriedRouterViews(livingViews());
  expect(controller.carriedViewLoads.value).toBeGreaterThan(loads);
  expect(controller.document.value.root.children[1]).toMatchObject({
    children: [{ id: 'wifi-router-view' }, { id: 'wifi-router-grid', kind: 'grid' }],
  });
  expect(controller.error.value).toBe('');
});

test('a scene without views keeps the carried view count, each view showing its output (fx-4udlg)', async () => {
  const controller = await setup();
  await loadRouter(controller);
  const loads = controller.carriedViewLoads.value;
  controller.handle({ kind: 'scene', id: 'wave-two-slits' });
  await idle();
  expect(controller.carriedViewLoads.value).toBe(loads);
  expect(livingViews().map((view) => view.subject)).toEqual([
    { object: 'wave-two-slits-view', output: 'value' },
    { object: 'wave-two-slits-view', output: 'value' },
  ]);
});

test('with Keep current look, a scene carrying views keeps your views and their Looks (fx-4udlg)', async () => {
  const controller = await setup();
  const before = await threeViews(controller);
  controller.handle({ kind: 'keep-look', value: true });
  controller.handle({ kind: 'scene', id: 'wifi-router' });
  await idle();
  const after = livingViews();
  expect(after).toHaveLength(3);
  after.forEach((view, index) => {
    expect(view).toMatchObject({
      id: before[index].id,
      lookId: before[index].lookId,
      look: before[index].look,
    });
    expect(contourOf(view)).toBe(contourOf(before[index]));
    expect(view.subject).toEqual({ object: 'wifi-router-view', output: 'value' });
  });
});

test('Reset of a scene carrying views restores them, and a save reopens with both (fx-4udlg)', async () => {
  const controller = await setup();
  await loadRouter(controller);
  controller.handle({ kind: 'look', views: [1], id: 'outline' });
  controller.handle({ kind: 'add-view' });
  await idle();
  expect(livingViews()).toHaveLength(3);
  controller.handle({ kind: 'reset', mode: 'living' });
  await idle();
  expectCarriedRouterViews(livingViews());

  const snapshot = controller.snapshotForRecipe();
  const decoded = decodeFieldRecipe(encodeFieldRecipe(snapshot.document, snapshot.workspace));
  controller.replace(decoded.document, decoded.workspace, true);
  await idle();
  expectCarriedRouterViews(livingViews());
  expect(controller.error.value).toBe('');
});

test('scalar-controls observations are accepted per channel, so B on its own grid and output leaves A alone', async () => {
  const controller = await setup(true);
  await addViewOfSource(controller);
  controller.handle({ kind: 'analysis-samples', views: [1], samples: 128 });
  await idle();
  const [a, b] = livingViews();
  const published = controller.committed.value!.outputs;
  const latticeOf = (view: WorkspaceView) =>
    published.find(
      (entry) =>
        entry.grid === viewGridKey(controller.workspace.value, view) &&
        fieldRefKey(entry.descriptor.ref) === fieldRefKey(view.subject),
    )!.descriptor.lattice.id;
  expect(latticeOf(b)).not.toBe(latticeOf(a));

  // B's channel with A's lattice is another grid's observation: refused.
  scalarControls(b.id, 5, 1, undefined, undefined, latticeOf(a));
  expect(controller.getDisplayControls(b.id)).toBeUndefined();
  expect(controller.effectiveControls.value.has(channelOf(controller, b.id))).toBe(false);
  scalarControls(b.id, 6, 1, { threshold: 0.31, level: 0.31, bounds: { min: 0, max: 3 }, step: 0.01 });
  expect(controller.getDisplayControls(b.id)).toMatchObject({ threshold: 0.31, queryRevision: 6 });
  expect(controller.getDisplayControls(b.id)?.identity.latticeId).toBe(latticeOf(b));
  expect(controller.getDisplayControls(a.id)).toBeUndefined();
  expect(controller.effectiveControls.value.has(channelOf(controller, a.id))).toBe(false);
});

test('painted pointer edits apply live and one scoped Undo restores the complete stroke without clock movement', async () => {
  const controller = await setup();
  controller.handle({ kind: 'experiment', mode: 'painted' });
  controller.handle({ kind: 'tool', tool: 'edit' });
  controller.handle({ kind: 'brush', value: 0.731 });
  await idle();
  const painted = () => controller.document.value.root.children.find((node) => node.id === '$painted');
  const original = structuredClone(painted());
  expect(controller.beginPaint({ x: 0, y: 0 })).toBe(true);
  await idle();
  expect(painted()).toMatchObject({ producer: { values: [0.731, 0, 0, 1] } });
  await controller.endPaint({ x: 1, y: 0 });
  expect(controller.canUndo).toBe(true);
  expect(painted()).toMatchObject({ producer: { values: [0.731, 0.731, 0, 1] } });
  controller.undo();
  await idle();
  expect(painted()).toEqual(original);
  expect(controller.canRedo).toBe(true);
  controller.redo();
  await idle();
  expect(painted()).toMatchObject({ producer: { values: [0.731, 0.731, 0, 1] } });
  expect(controller.committed.value!.time).toBe(0);
});

test('a Living scene replacement preserves dormant Painted stroke Undo', async () => {
  const controller = await setup();
  controller.handle({ kind: 'experiment', mode: 'painted' });
  controller.handle({ kind: 'tool', tool: 'edit' });
  controller.handle({ kind: 'brush', value: 0.731 });
  await idle();
  const original = structuredClone(
    controller.document.value.root.children.find((node) => node.id === '$painted'),
  );
  expect(controller.beginPaint({ x: 0, y: 0 })).toBe(true);
  await controller.endPaint({ x: 0, y: 0 });
  expect(controller.canUndo).toBe(true);
  controller.handle({ kind: 'scene', id: 'dipole' });
  await idle();
  controller.handle({ kind: 'experiment', mode: 'painted' });
  await idle();
  expect(controller.canUndo).toBe(true);
  controller.undo();
  await idle();
  expect(controller.document.value.root.children.find((node) => node.id === '$painted')).toEqual(original);
});

test('a keyed final edit stays after an intervening activation batch', async () => {
  const controller = await setup();
  const living = controller.document.value.root.children.find(
    (node) => node.id === '$living',
  ) as FieldGroupDefinition;
  const target = (living.children[0] as FieldGroupDefinition).children[0].id;
  const gain = (value: number) => [
    { kind: 'patch-scalar-values' as const, targets: [target], patch: { gain: value } },
  ];
  let release!: () => void;
  boundary.holdEdit = new Promise<void>((resolve) => {
    release = resolve;
  });
  const completions = [
    controller.edit(gain(1.1)),
    controller.edit(gain(1.2), false, `gain:${target}`),
    controller.edit(gain(1.3), true),
    controller.edit(gain(1.4), false, `gain:${target}`),
  ];
  release();
  await Promise.all(completions);
  const accepted = (
    controller.document.value.root.children.find((node) => node.id === '$living') as FieldGroupDefinition
  ).children[0] as FieldGroupDefinition;
  expect(accepted.children[0]).toMatchObject({ id: target, gain: 1.4 });
  expect(boundary.editFlags).toEqual([false, false, true, false]);
});

test('fatal session failure settles active, queued and future edit completions', async () => {
  const controller = await setup();
  const living = controller.document.value.root.children.find(
    (node) => node.id === '$living',
  ) as FieldGroupDefinition;
  const target = (living.children[0] as FieldGroupDefinition).children[0].id;
  const gain = (value: number) => [
    { kind: 'patch-scalar-values' as const, targets: [target], patch: { gain: value } },
  ];
  let reject!: (error: Error) => void;
  boundary.holdEdit = new Promise<void>((_resolve, failed) => {
    reject = failed;
  });
  const first = controller.edit(gain(1.1));
  const queued = controller.edit(gain(1.2));
  void controller.frame(0);
  const accepted = controller.committed.value;
  boundary.onEvent?.({
    kind: 'error',
    generation: accepted!.generation,
    failure: { code: 'execution', message: 'Session crashed' },
  });
  reject(new Error('Session crashed'));
  const later = controller.edit(gain(1.3));
  const outcomes: string[] = [];
  for (const promise of [first, queued, later]) {
    void promise.then(
      () => outcomes.push('resolved'),
      () => outcomes.push('rejected'),
    );
  }
  await frames(() => expect(outcomes).toEqual(['rejected', 'rejected', 'rejected']));
  expect(controller.available.value).toBe(false);
  expect(controller.committed.value).toBe(accepted);
});

test('explicit activation of identical imported code updates only its accepted permission display', async () => {
  const controller = await setup();
  const current = controller.document.value;
  const living = current.root.children.find((node) => node.id === '$living') as FieldGroupDefinition;
  const aggregate = living.children[0] as FieldGroupDefinition;
  const template = aggregate.children[0];
  if (template.kind !== 'field') {
    throw Error('Missing scalar fixture source');
  }
  const hidden = {
    ...template,
    id: 'unreviewed',
    enabled: false,
    producer: { kind: 'influence' as const, formula: 'custom', code: '() => .75', softness: 0.2 },
  };
  const document = {
    ...current,
    root: {
      ...current.root,
      children: current.root.children.map((node) =>
        node === living
          ? { ...living, children: [{ ...aggregate, children: [...aggregate.children, hidden] }] }
          : node,
      ),
    },
  };
  validateMainWorkspaceBindings(document, controller.workspace.value);
  controller.replace(document, controller.workspace.value);
  await idle();
  expect(controller.activatedCustomCode.value.size).toBe(0);
  await controller.edit([{ kind: 'rename-object', target: hidden.id, name: 'Reviewed label only' }], true);
  expect(controller.activatedCustomCode.value.size).toBe(0);
  await controller.edit(
    [{ kind: 'patch-scalar-influence', targets: [hidden.id], patch: { customCode: hidden.producer.code } }],
    true,
  );
  expect([...controller.activatedCustomCode.value]).toEqual([[hidden.id, hidden.producer.code]]);
});

test('the first Painted stroke retains its final position while Living work and the mode switch are pending', async () => {
  const controller = await setup();
  const living = controller.document.value.root.children.find(
    (node) => node.id === '$living',
  ) as FieldGroupDefinition;
  const target = (living.children[0] as FieldGroupDefinition).children[0].id;
  let release!: () => void;
  boundary.holdEdit = new Promise<void>((resolve) => {
    release = resolve;
  });
  const earlier = controller.edit([{ kind: 'patch-scalar-values', targets: [target], patch: { gain: 1.1 } }]);
  controller.handle({ kind: 'experiment', mode: 'painted' });
  controller.handle({ kind: 'tool', tool: 'edit' });
  controller.handle({ kind: 'brush', value: 0.731 });
  expect(controller.beginPaint({ x: 0, y: 0 })).toBe(true);
  const finished = controller.endPaint({ x: 1, y: 0 });
  release();
  await earlier;
  await finished;
  await idle();
  expect(controller.document.value.root.children.find((node) => node.id === '$painted')).toMatchObject({
    producer: { values: [0.731, 0.731, 0, 1] },
  });
  expect(controller.canUndo).toBe(true);
  expect(controller.error.value).toBe('');
  expect(controller.committed.value!.time).toBe(0);
});

test('accepted stroke batches keep their Painted scope after a newer return to Living', async () => {
  const controller = await setup();
  const living = controller.document.value.root.children.find(
    (node) => node.id === '$living',
  ) as FieldGroupDefinition;
  const target = (living.children[0] as FieldGroupDefinition).children[0].id;
  let release!: () => void;
  boundary.holdEdit = new Promise<void>((resolve) => {
    release = resolve;
  });
  const earlier = controller.edit([{ kind: 'patch-scalar-values', targets: [target], patch: { gain: 1.1 } }]);
  controller.handle({ kind: 'experiment', mode: 'painted' });
  controller.handle({ kind: 'tool', tool: 'edit' });
  controller.handle({ kind: 'brush', value: 0.731 });
  expect(controller.beginPaint({ x: 0, y: 0 })).toBe(true);
  const finished = controller.endPaint({ x: 1, y: 0 });
  controller.handle({ kind: 'experiment', mode: 'living' });
  controller.setWorkspace({ ...controller.workspace.value, selection: [target] });
  const newer = controller.edit([{ kind: 'patch-scalar-values', targets: [target], patch: { gain: 1.3 } }]);
  release();
  await Promise.all([earlier, finished, newer]);
  await idle();
  expect(controller.document.value.root.children.find((node) => node.id === '$painted')).toMatchObject({
    producer: { values: [0.731, 0.731, 0, 1] },
  });
  const acceptedLiving = controller.document.value.root.children.find(
    (node) => node.id === '$living',
  ) as FieldGroupDefinition;
  expect((acceptedLiving.children[0] as FieldGroupDefinition).children[0]).toMatchObject({ gain: 1.3 });
  expect(boundary.workspace!.experiments.active).toBe('living');
  expect(controller.workspace.value.experiments.active).toBe('living');
  expect(controller.workspace.value.selection).toEqual([target]);
  expect(controller.error.value).toBe('');
  expect(controller.committed.value!.time).toBe(0);
  controller.handle({ kind: 'experiment', mode: 'painted' });
  await idle();
  expect(controller.canUndo).toBe(true);
});

test('a Painted pattern clears only accepted stroke history, retaining it when replacement rejects', async () => {
  const controller = await setup();
  controller.handle({ kind: 'experiment', mode: 'painted' });
  controller.handle({ kind: 'tool', tool: 'edit' });
  controller.handle({ kind: 'brush', value: 0.731 });
  await idle();
  controller.beginPaint({ x: 0, y: 0 });
  await controller.endPaint({ x: 0, y: 0 });
  expect(controller.canUndo).toBe(true);
  let reject!: (reason: Error) => void;
  boundary.holdEdit = new Promise<void>((_resolve, failed) => {
    reject = failed;
  });
  controller.handle({ kind: 'paint-pattern', id: 'gradient' });
  expect(controller.canUndo).toBe(true);
  reject(new Error('Replacement rejected'));
  await idle();
  expect(controller.canUndo).toBe(true);
  boundary.holdEdit = undefined;
  let release!: () => void;
  boundary.holdEdit = new Promise<void>((resolve) => {
    release = resolve;
  });
  controller.handle({ kind: 'paint-pattern', id: 'gradient' });
  expect(controller.canUndo).toBe(true);
  let releaseWorkspace!: () => void;
  boundary.holdWorkspace = new Promise<void>((resolve) => {
    releaseWorkspace = resolve;
  });
  release();
  const painted = () => controller.document.value.root.children.find((node) => node.id === '$painted');
  await frames(() => expect(painted()).toMatchObject({ producer: { values: [0, 1, 0, 1] } }));
  expect(controller.canUndo).toBe(false);
  expect(controller.canRedo).toBe(false);
  boundary.onEvent?.({
    kind: 'context-lost',
    cause: 'device-lost',
    failure: { code: 'context-lost', message: 'Device lost' },
    generation: controller.acceptedView.commit!.generation,
  });
  releaseWorkspace();
  expect((await controller.rendererRecovery.value)?.workspace.modes.painted.preset).toBe('gradient');
});

test('sample labels observe one complete plan and publish its accepted stamp', async () => {
  const controller = await setup();
  controller.resizeView(0, 1200, 1200, 2);
  controller.setValueLabelMeasure((text) => text.length * 8);
  expect(boundary.gathers).toEqual([]);
  const workspace = controller.workspace.value;
  controller.setWorkspace({
    ...workspace,
    modes: {
      ...workspace.modes,
      living: withValuesShown(workspace.modes.living, true),
    },
  });
  await idle();
  expect(labelsOfA().length).toBeGreaterThan(256);
  expect(boundary.gathers).toHaveLength(1);
  expect(boundary.gathers[0]).toBeGreaterThan(256);
  expect(boundary.gathers.reduce((sum, count) => sum + count, 0)).toBe(labelsOfA().length);
  expect(boundary.observations).toHaveLength(1);
  expect(boundary.observations[0]).toMatchObject({
    kind: 'samples',
    view: 0,
    output: controller.workspace.value.modes.living.views[0].subject,
    latticeId: controller.committed.value!.outputs[0].descriptor.lattice.id,
    policyRevision: 0,
    points: expect.any(Array),
  });
  expect(controller.valueLabelCapture.value).toMatchObject({
    generation: controller.committed.value!.generation,
    output: boundary.observations[0].output,
    latticeId: boundary.observations[0].latticeId,
    policyRevision: 0,
    geometryRevision: expect.any(Number),
  });
  expect(viewRaster(controller)).toEqual({
    cssWidth: 1200,
    cssHeight: 1200,
    width: 2400,
    height: 2400,
    dpr: 2,
  });
  const count = boundary.gathers.length;
  controller.setWorkspace(workspace);
  await idle();
  expect(labelsOfA()).toEqual([]);
  expect(boundary.gathers.length).toBe(count);
});

test('a stroke started during grid resizing uses the accepted new grid and keeps one Undo', async () => {
  const controller = await setup();
  controller.handle({ kind: 'experiment', mode: 'painted' });
  controller.handle({ kind: 'tool', tool: 'edit' });
  controller.handle({ kind: 'brush', value: 0.731 });
  await idle();
  let release!: () => void;
  boundary.holdEdit = new Promise<void>((resolve) => {
    release = resolve;
  });
  controller.handle({ kind: 'paint-grid-samples', samples: 4 });
  expect(controller.beginPaint({ x: 0, y: 0 })).toBe(true);
  controller.movePaint({ x: 0.5, y: 0 });
  const finished = controller.endPaint({ x: 1, y: 0 });
  release();
  await finished;
  await idle();
  const node = controller.document.value.root.children.find((node) => node.id === '$painted');
  if (node?.kind !== 'field' || node.producer.kind !== 'painted') {
    throw Error('Missing Painted grid');
  }
  expect(node.producer.samples).toBe(4);
  expect(node.producer.values.slice(0, 4)).toEqual([0.731, 0.731, 0.731, 0.731]);
  expect(controller.canUndo).toBe(true);
  controller.undo();
  await idle();
  const restored = controller.document.value.root.children.find((node) => node.id === '$painted');
  if (restored?.kind !== 'field' || restored.producer.kind !== 'painted') {
    throw Error('Missing restored grid');
  }
  expect(restored.producer.samples).toBe(4);
  expect(restored.producer.values.slice(0, 4)).toEqual([
    1,
    expect.closeTo(2 / 3, 14),
    expect.closeTo(1 / 3, 14),
    0,
  ]);
  expect(controller.canUndo).toBe(false);
  expect(controller.error.value).toBe('');
});

test('a held sample batch cannot resurrect labels after the layer is hidden', async () => {
  const controller = await setup();
  controller.resizeView(0, 400, 400, 1);
  controller.setValueLabelMeasure((text) => text.length * 8);
  let release!: () => void;
  boundary.holdGather = new Promise<void>((resolve) => {
    release = resolve;
  });
  const workspace = controller.workspace.value;
  controller.setWorkspace({
    ...workspace,
    modes: {
      ...workspace.modes,
      living: withValuesShown(workspace.modes.living, true),
    },
  });
  await frames(() => expect(boundary.gathers.length).toBe(1));
  expect(labelsOfA()).toEqual([]);
  controller.setWorkspace(workspace);
  release();
  await idle();
  expect(labelsOfA()).toEqual([]);
  expect(controller.error.value).toBe('');
});

test('a rejected edit preserves the complete label capture for the retained paused field', async () => {
  const controller = await setup();
  controller.resizeView(0, 1200, 1200, 1);
  controller.setValueLabelMeasure((text) => text.length * 8);
  let release!: () => void;
  boundary.holdGather = new Promise<void>((resolve) => {
    release = resolve;
  });
  const workspace = controller.workspace.value;
  controller.setWorkspace({
    ...workspace,
    modes: {
      ...workspace.modes,
      living: withValuesShown(workspace.modes.living, true),
    },
  });
  await frames(() => expect(boundary.gathers.length).toBe(1));
  const living = controller.document.value.root.children.find(
    (node) => node.id === '$living',
  ) as FieldGroupDefinition;
  const target = (living.children[0] as FieldGroupDefinition).children[0].id;
  boundary.rejectEdit = true;
  const rejected = expect(
    controller.edit([{ kind: 'patch-scalar-values', targets: [target], patch: { gain: 1.1 } }]),
  ).rejects.toThrow('Field candidate rejected');
  release();
  await rejected;
  await frames(() => expect(labelsOfA().length).toBeGreaterThan(256));
  expect(boundary.gathers).toHaveLength(1);
  expect(boundary.gathers[0]).toBe(labelsOfA().length);
  expect(controller.valueLabelCapture.value?.generation).toEqual(controller.committed.value!.generation);
  expect(controller.committed.value!.time).toBe(0);
});

test('a failed label gather does not retry automatically and can recover after an explicit toggle', async () => {
  const controller = await setup();
  controller.resizeView(0, 400, 400, 1);
  controller.setValueLabelMeasure((text) => text.length * 8);
  const workspace = controller.workspace.value;
  const visible = {
    ...workspace,
    modes: {
      ...workspace.modes,
      living: withValuesShown(workspace.modes.living, true),
    },
  };
  boundary.rejectGather = true;
  controller.setWorkspace(visible);
  await idle();
  expect(boundary.gathers.length).toBe(1);
  for (let index = 0; index < 5; index++) {
    await tick(index * 16);
  }
  expect(boundary.gathers.length).toBe(1);
  expect(labelsOfA()).toEqual([]);
  controller.setWorkspace(workspace);
  await idle();
  controller.setWorkspace(visible);
  await frames(() => expect(labelsOfA().length).toBeGreaterThan(0));
});

test('typed orbital scenes load through the main route while retaining Painted data and preferred samples', async () => {
  const controller = await setup();
  controller.handle({ kind: 'analysis-samples', views: [0], samples: 512 });
  await idle();
  const painted = controller.document.value.root.children.find(
    (node) => node.id === controller.workspace.value.experiments.painted,
  );
  controller.handle({ kind: 'scene', id: 'orbital-superposition' });
  await idle();
  const shown = controller.workspace.value.modes.living.views[0];
  expect(shown.subject).toMatchObject({ object: 'orbital-superposition', output: 'amplitude' });
  expect(kindOf(shown.subject)).toBe('complex');
  expect(
    controller.document.value.root.children.find(
      (node) => node.id === controller.workspace.value.experiments.painted,
    ),
  ).toBe(painted);
  expect(controller.workspace.value.modes.living.views[0].samples).toBe(512);
  expect(controller.workspace.value.selection).toEqual(['orbital-wavefunction']);
  controller.handle({ kind: 'look', views: [0], id: 'outline' });
  await idle();
  expect(on(layerOf(controller.workspace.value.modes.living.views[0].look, 'contours')?.threshold)).toBe(
    true,
  );
  expect(controller.error.value).toBe('');
});

test('scene load remaps IDs and output references that collide with retained Painted data', async () => {
  const initial = initialMainRecipe();
  const paintedId = 'orbital-superposition';
  const prior = initial.workspace.experiments.painted;
  initial.document = {
    ...initial.document,
    root: {
      ...initial.document.root,
      children: initial.document.root.children.map((node) =>
        node.id === prior ? { ...node, id: paintedId } : node,
      ),
    },
  };
  initial.workspace = {
    ...initial.workspace,
    playback: { playing: false, speed: 1 },
    experiments: { ...initial.workspace.experiments, painted: paintedId },
    modes: {
      ...initial.workspace.modes,
      painted: withShownOutput(initial.workspace.modes.painted, {
        object: paintedId,
        output: 'value',
      }),
    },
  };
  const main = (controller = withDisplay(new MainController({} as HTMLCanvasElement, initial)));
  await main.ready;
  await idle();
  const painted = main.document.value.root.children.find((node) => node.id === paintedId);
  main.handle({ kind: 'scene', id: 'orbital-superposition' });
  await idle();
  expect(main.workspace.value.experiments.painted).toBe(paintedId);
  expect(main.document.value.root.children.find((node) => node.id === paintedId)).toBe(painted);
  expect(main.workspace.value.modes.living.views[0].subject.object).toBe('orbital-superposition~import-1');
  const index = validateMainWorkspaceBindings(main.document.value, main.workspace.value);
  const aggregate = index.get(main.workspace.value.experiments.scalarAggregate!);
  expect(aggregate?.kind === 'group' && aggregate.aggregate?.childOutputs).toHaveProperty(
    'orbital-superposition~import-1',
  );
  expect(index.get('orbital-superposition~import-1')).toMatchObject({ motionKey: 'orbital-superposition' });
});

test('an added view retains linked sources and clock while it differs in its own Look that differs in its own Look', async () => {
  const controller = await setup();
  const authored = controller.document.value;
  const [first] = controller.workspace.value.modes.living.views;
  controller.handle({ kind: 'add-view' });
  await idle();
  const [a, b] = controller.workspace.value.modes.living.views;
  expect(kindOf(b.subject)).toBe('scalar');
  expect(b.subject).toEqual(first.subject);
  controller.handle({ kind: 'look-settings', views: [b.id], changes: { layers: { field: null } } });
  await idle();
  expect(layerOf(controller.workspace.value.modes.living.views[1].look, 'field')).toBeUndefined();
  expect(controller.workspace.value.modes.living.views[0]).toBe(a);
  expect(controller.document.value).toBe(authored);
  expect(controller.committed.value!.time).toBe(0);
  controller.selectViews([b.id]);
  controller.handle({ kind: 'remove-view' });
  await idle();
  expect(controller.workspace.value.modes.living.views).toEqual([a]);
  expect(controller.error.value).toBe('');
});

test('object selection shares antichain rules for direct clicks and additive checkboxes', async () => {
  const controller = await setup();
  const living = controller.document.value.root.children.find(
    (node) => node.id === '$living',
  ) as FieldGroupDefinition;
  const aggregate = living.children[0] as FieldGroupDefinition;
  const [first, second] = aggregate.children;
  expect(controller.selectObject(aggregate.id)).toBe(true);
  expect(controller.workspace.value.selection).toEqual([aggregate.id]);
  controller.selectObject(first.id, { extend: true });
  expect(controller.workspace.value.selection).toEqual([first.id]);
  controller.selectObject(second.id, { extend: true, selected: true });
  expect(controller.workspace.value.selection).toEqual([first.id, second.id]);
  controller.selectObject(first.id, { extend: true, selected: false });
  expect(controller.workspace.value.selection).toEqual([second.id]);
  expect(controller.selectObject('$painted')).toBe(false);
  expect(controller.workspace.value.selection).toEqual([second.id]);
  await idle();
  expect(controller.committed.value!.time).toBe(0);
  expect(controller.error.value).toBe('');
});

test.each(['queued', 'in-flight'] as const)(
  'a newer scene composes with a %s import from one matched basis',
  async (timing) => {
    const main = await setup();
    const importedDocument: FieldDocument = {
      ...main.document.value,
      root: {
        ...main.document.value.root,
        id: 'import-document',
        children: main.document.value.root.children.map((node) => {
          if (node.id !== '$painted') {
            return { ...node, id: 'import-living' };
          }
          if (node.kind !== 'field') {
            throw Error('Expected a scalar Painted fixture');
          }
          return {
            ...node,
            id: 'import-painted',
            producer: { kind: 'painted' as const, samples: 2, values: [0.123456789012345, 0.34, 0.56, 0.78] },
          };
        }),
      },
    };
    const importedWorkspace: MainWorkspace = {
      ...main.workspace.value,
      experiments: {
        ...main.workspace.value.experiments,
        painted: 'import-painted',
        living: 'import-living',
      },
      modes: {
        ...main.workspace.value.modes,
        painted: withShownOutput(main.workspace.value.modes.painted, {
          object: 'import-painted',
          output: 'value',
        }),
      },
    };
    validateMainWorkspaceBindings(importedDocument, importedWorkspace);
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    if (timing === 'queued') {
      boundary.holdEdit = held;
      const living = main.document.value.root.children.find(
        (node) => node.id === '$living',
      ) as FieldGroupDefinition;
      const target = (living.children[0] as FieldGroupDefinition).children[0].id;
      void main.edit([{ kind: 'patch-scalar-values', targets: [target], patch: { gain: 1.1 } }]);
    } else {
      boundary.holdReplacement = held;
    }
    main.replace(importedDocument, importedWorkspace);
    main.handle({ kind: 'scene', id: 'orbital-superposition' });
    release();
    await idle();
    expect(main.document.value.root.id).toBe('import-document');
    expect(main.workspace.value.experiments).toMatchObject({
      painted: 'import-painted',
      living: 'import-living',
    });
    expect(main.workspace.value.modes.living.provenance).toMatchObject({
      kind: 'preset',
      id: 'orbital-superposition',
    });
    expect(main.document.value.root.children.find((node) => node.id === 'import-painted')).toMatchObject({
      producer: { values: [0.123456789012345, 0.34, 0.56, 0.78] },
    });
    validateMainWorkspaceBindings(main.document.value, main.workspace.value);
    expect(main.error.value).toBe('');
  },
);

function firstLivingSource() {
  const living = controller!.document.value.root.children.find(
    (node) => node.id === controller!.workspace.value.experiments.living,
  ) as FieldGroupDefinition;
  return (living.children[0] as FieldGroupDefinition).children[0];
}
function sourceGain() {
  const node = firstLivingSource();
  if (node.kind !== 'field') {
    throw Error('Expected scalar source');
  }
  return node.gain;
}
function gainEdit(value: number): readonly FieldEditOperation[] {
  return [{ kind: 'patch-scalar-values', targets: [firstLivingSource().id], patch: { gain: value } }];
}
function spatialSizeEdit(value: number): readonly FieldEditOperation[] {
  return [
    { kind: 'patch-spatial-transform', target: firstLivingSource().id, patch: { frame: { size: value } } },
  ];
}

test('a pass runs each stage once and draws even when more work arrives during an await', async () => {
  const controller = await setup();
  await idle();
  const calls = boundary.editFlags.length,
    draws = boundary.draws;
  let release!: () => void;
  boundary.holdEdit = new Promise<void>((resolve) => {
    release = resolve;
  });
  const first = controller.edit(gainEdit(1.2));
  const pass = controller.frame(0);
  const second = controller.edit(gainEdit(1.3));
  controller.handle({ kind: 'step' });
  boundary.holdEdit = undefined;
  release();
  await pass;
  // Edits queued while the first one ran wait for the next frame; this one still drew.
  await first;
  expect(boundary.editFlags.length).toBe(calls + 1);
  expect(boundary.draws).toBe(draws + 1);
  await controller.frame(0);
  await second;
  expect(boundary.editFlags.length).toBe(calls + 2);
  expect(boundary.draws).toBe(draws + 2);
});

test('accepted ordinary property edits undo and redo without rewinding simulation time', async () => {
  const controller = await setup();
  const original = sourceGain();
  await controller.edit(gainEdit(1.2345678912345));
  expect(controller.canUndo).toBe(true);
  controller.handle({ kind: 'step' });
  await idle();
  const time = controller.committed.value!.time;
  controller.undo();
  await idle();
  expect(sourceGain()).toBe(original);
  expect(controller.committed.value!.time).toBe(time);
  expect(controller.canUndo).toBe(false);
  expect(controller.canRedo).toBe(true);
  controller.redo();
  await idle();
  expect(sourceGain()).toBe(1.2345678912345);
  expect(boundary.editSpatialReplay).toEqual([undefined, undefined, undefined]);
});

test('size history replay restarts only the edited target without changing scene time', async () => {
  const controller = await setup();
  const target = firstLivingSource().id,
    original = firstLivingSource().frame.size,
    edited = original * 1.25;
  controller.beginPropertyGesture('Size');
  const edit = controller.edit(spatialSizeEdit(edited), false, 'size');
  controller.endPropertyGesture();
  await edit;
  await idle();
  expect(firstLivingSource().frame.size).toBe(edited);
  expect(boundary.editSpatialReplay).toEqual([undefined]);

  controller.handle({ kind: 'step' });
  await idle();
  const time = controller.committed.value!.time;

  controller.undo();
  await idle();
  expect(firstLivingSource().frame.size).toBe(original);
  expect(boundary.editSpatialReplay).toEqual([undefined, 'restart-affected']);
  expect(boundary.editSpatialTargets).toEqual([[target], [target]]);
  expect(controller.committed.value!.time).toBe(time);

  controller.redo();
  await idle();
  expect(firstLivingSource().frame.size).toBe(edited);
  expect(boundary.editSpatialReplay).toEqual([undefined, 'restart-affected', 'restart-affected']);
  expect(boundary.editSpatialTargets).toEqual([[target], [target], [target]]);
  expect(controller.committed.value!.time).toBe(time);
});

test('a member-motion edit, its Undo and its Redo continue instead of restarting (fx-9khvq)', async () => {
  const controller = await setup();
  const members = controller.workspace.value.experiments.scalarAggregate!;
  const memberMotion = () =>
    (
      controller.document.value.root.children
        .flatMap((node) => (node.kind === 'group' ? node.children : []))
        .find((node) => node.id === members) as FieldGroupDefinition
    ).memberMotion;
  const original = memberMotion();
  controller.handle({ kind: 'member-motion', object: members, motion: { mode: 'vortex' } });
  await idle();
  expect(memberMotion()).toEqual({ mode: 'vortex' });
  controller.undo();
  await idle();
  expect(memberMotion()).toEqual(original);
  controller.redo();
  await idle();
  expect(memberMotion()).toEqual({ mode: 'vortex' });
  expect(boundary.editSpatialReplay).toEqual([undefined, undefined, undefined]);
});

test('a rejected canvas spatial suffix preserves the accepted gesture prefix for Undo', async () => {
  const controller = await setup(),
    original = firstLivingSource().frame.size,
    acceptedSize = original * 1.2,
    rejectedSize = original * 1.4;
  controller.beginPropertyGesture('canvas-spatial-transform');
  await controller.editSpatialTransform(spatialSizeEdit(acceptedSize));
  boundary.rejectEdit = true;
  await expect(controller.editSpatialTransform(spatialSizeEdit(rejectedSize))).rejects.toThrow(
    'Field candidate rejected',
  );
  controller.endPropertyGesture();
  await idle();
  expect(firstLivingSource().frame.size).toBe(acceptedSize);
  expect(controller.canUndo).toBe(true);
  controller.undo();
  await idle();
  expect(firstLivingSource().frame.size).toBe(original);
  expect(controller.canUndo).toBe(false);
  expect(boundary.editSpatialReplay).toEqual([undefined, undefined, 'restart-affected']);
});

test('a closed property gesture waits for its final accepted value and records one Undo', async () => {
  const controller = await setup();
  const original = sourceGain();
  let release!: () => void;
  boundary.holdEdit = new Promise<void>((resolve) => {
    release = resolve;
  });
  controller.beginPropertyGesture('Strength');
  const edits = [1.1, 1.2, 1.345678912345].map((gain) => controller.edit(gainEdit(gain), false, 'strength'));
  expect(controller.canUndo).toBe(false);
  controller.endPropertyGesture();
  release();
  await Promise.all(edits);
  await idle();
  expect(sourceGain()).toBe(1.345678912345);
  expect(controller.canUndo).toBe(true);
  controller.undo();
  await idle();
  expect(sourceGain()).toBe(original);
  expect(controller.canUndo).toBe(false);
  controller.redo();
  await idle();
  expect(sourceGain()).toBe(1.345678912345);
});

test('device loss retains the accepted gesture and drops an in-flight edit and queued scene', async () => {
  const originalController = await setup();
  const original = sourceGain();
  const target = firstLivingSource().id;
  const code = '(x, y, t) => 0.25';
  await originalController.edit(
    [{ kind: 'patch-scalar-influence', targets: [target], patch: { formula: 'custom', customCode: code } }],
    true,
  );
  originalController.beginPropertyGesture('Strength');
  await originalController.edit(gainEdit(1.2));
  await idle();
  originalController.handle({ kind: 'add-view' });
  await idle();
  const selectedView = originalController.viewSelection[0];
  const subject = activeView(originalController.acceptedView.workspace, selectedView)!.subject;
  originalController.startSolo({ object: target, output: 'value' }, 'Source');
  await idle();
  expect(activeView(originalController.acceptedView.workspace, selectedView)!.subject).not.toEqual(subject);
  const accepted = originalController.acceptedView;

  let release!: () => void;
  boundary.holdEdit = new Promise<void>((resolve) => {
    release = resolve;
  });
  const lateEdit = originalController.edit(gainEdit(1.3));
  const rejected = expect(lateEdit).rejects.toThrow('Device lost');
  const pass = originalController.frame(0);
  expect(boundary.editFlags).toHaveLength(3);
  const queued = initialMainRecipe('standing-waves');
  originalController.replace(queued.document, queued.workspace);
  boundary.onEvent?.({
    kind: 'context-lost',
    cause: 'device-lost',
    failure: { code: 'context-lost', message: 'Device lost' },
    generation: accepted.commit!.generation,
  });
  const recovery = await originalController.rendererRecovery.value;
  expect(recovery).toMatchObject({
    document: accepted.document,
    workspace: { tool: 'pan', playback: { playing: false }, probes: { recording: false } },
  });
  expect(originalController.status.value).toBe('GPU unavailable');
  expect(originalController.replacementPending.value).toBe(false);
  release();
  await pass;
  await rejected;
  expect(originalController.document.value).toBe(accepted.document);

  originalController.dispose();
  controller = withDisplay(new MainController({} as HTMLCanvasElement, recovery!));
  await controller.ready;
  expect(boundary.replaceFlags.at(-1)).toBe(false);
  expect(boundary.replaceGrants.at(-1)).toEqual([{ id: target, code }]);
  expect(controller.activatedCustomCode.value).toEqual(new Map([[target, code]]));
  expect(controller.viewSelection).toEqual([selectedView]);
  expect(activeView(controller.acceptedView.workspace, selectedView)!.subject).toEqual(subject);
  expect(sourceGain()).toBe(1.2);
  controller.undo();
  await idle();
  expect(sourceGain()).toBe(original);
  controller.redo();
  await idle();
  expect(sourceGain()).toBe(1.2);
  controller.handle({ kind: 'reset', mode: 'living' });
  await idle();
  expect(sourceGain()).toBe(original);
  expect(controller.activatedCustomCode.value.size).toBe(0);
});

test('an established renderer with a generic terminal error cannot subsequently offer device-loss recovery', async () => {
  const main = await setup();
  const generation = main.acceptedView.commit!.generation;
  boundary.onEvent?.({
    kind: 'error',
    failure: { code: 'context-lost', message: 'Uncaptured device error' },
    generation,
  });
  boundary.onEvent?.({
    kind: 'context-lost',
    cause: 'device-lost',
    failure: { code: 'context-lost', message: 'Device lost' },
    generation,
  });
  expect(main.available.value).toBe(false);
  expect(main.rendererRecovery.value).toBe(null);
  expect(main.error.value).toBe('Uncaptured device error');
});

test('device loss before the first accepted setup fails startup without offering recovery', async () => {
  controller = new MainController({} as HTMLCanvasElement);
  boundary.onEvent?.({
    kind: 'context-lost',
    cause: 'device-lost',
    failure: { code: 'context-lost', message: 'Device lost during startup' },
    generation: { session: 1, document: 0, update: 0 },
  });
  await expect(controller.ready).rejects.toThrow('Device lost during startup');
  expect(controller.available.value).toBe(false);
  expect(controller.rendererRecovery.value).toBe(null);
});

test('device loss after a glide is interrupted restores the accepted scene at its authored destination', async () => {
  const main = await setup();
  const target = {
    document: applyFieldEdits(main.document.value, gainEdit(1.75)).document,
    workspace: { ...main.workspace.value, camera: { x: 0.4, y: 0.6, zoom: 1.5 } },
  };
  boundary.captured = true;
  main.setDisplay({ ...main.display.value, morphSeconds: 1 });
  main.morphOverlay = { style: {}, dataset: {} } as HTMLCanvasElement;
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  try {
    await main.replace(target.document, target.workspace);
    await idle();
    expect(main.document.value).not.toEqual(target.document);
    expect(main.acceptedView.workspace.camera).not.toEqual(target.workspace.camera);
    main.handle({ kind: 'scene', id: 'standing-waves' });
    boundary.onEvent?.({
      kind: 'context-lost',
      cause: 'device-lost',
      failure: { code: 'context-lost', message: 'Device lost' },
      generation: main.acceptedView.commit!.generation,
    });
    const recovery = await main.rendererRecovery.value;
    expect(recovery?.document).toEqual(target.document);
    expect(recovery?.workspace.camera).toEqual(target.workspace.camera);
  } finally {
    vi.unstubAllGlobals();
  }
});

test('device loss seals only the accepted prefix of an open Painted stroke', async () => {
  const main = await setup();
  main.handle({ kind: 'experiment', mode: 'painted' });
  main.handle({ kind: 'tool', tool: 'edit' });
  main.handle({ kind: 'brush', value: 0.25 });
  await idle();
  expect(main.beginPaint({ x: 0, y: 0 })).toBe(true);
  const painted = (document: FieldDocument) => document.root.children.find((node) => node.id === '$painted');
  await idle();
  expect(painted(main.document.value)).toMatchObject({ producer: { values: [0.25, 0, 0, 1] } });

  let release!: () => void;
  boundary.holdEdit = new Promise<void>((resolve) => {
    release = resolve;
  });
  main.movePaint({ x: 1, y: 0 });
  const pass = main.frame(0);
  expect(boundary.editFlags).toHaveLength(2);
  const finished = main.endPaint({ x: 1, y: 1 });
  await Promise.resolve();
  boundary.onEvent?.({
    kind: 'context-lost',
    cause: 'device-lost',
    failure: { code: 'context-lost', message: 'Device lost' },
    generation: main.acceptedView.commit!.generation,
  });
  release();
  await Promise.all([pass, finished]);
  const recovery = await main.rendererRecovery.value;
  expect(painted(recovery!.document)).toMatchObject({ producer: { values: [0.25, 0, 0, 1] } });
  expect(main.painting.value).toBe(false);

  main.dispose();
  controller = withDisplay(new MainController({} as HTMLCanvasElement, recovery!));
  await controller.ready;
  controller.undo();
  await idle();
  expect(painted(controller.document.value)).toMatchObject({ producer: { values: [1, 0, 0, 1] } });
  expect(controller.canUndo).toBe(false);
});

test('a gesture ended while a later edit is still queued keeps that edit in one Undo', async () => {
  const controller = await setup();
  const original = sourceGain();
  controller.beginPropertyGesture('Strength');
  await controller.edit(gainEdit(1.1), false, 'strength');
  await idle();
  const second = controller.edit(gainEdit(1.2), false, 'strength');
  controller.endPropertyGesture();
  await second;
  await idle();
  controller.undo();
  await idle();
  expect(sourceGain()).toBe(original);
  expect(controller.canUndo).toBe(false);
});

test('different queued gestures with the same key keep their history boundaries', async () => {
  const controller = await setup();
  const original = sourceGain();
  let release!: () => void;
  boundary.holdEdit = new Promise<void>((resolve) => {
    release = resolve;
  });
  controller.beginPropertyGesture('Strength');
  const first = controller.edit(gainEdit(1.2), false, 'strength');
  controller.endPropertyGesture();
  controller.beginPropertyGesture('Strength');
  const second = controller.edit(gainEdit(1.4), false, 'strength');
  controller.endPropertyGesture();
  release();
  await Promise.all([first, second]);
  await idle();
  controller.undo();
  await idle();
  expect(sourceGain()).toBe(1.2);
  controller.undo();
  await idle();
  expect(sourceGain()).toBe(original);
});

test('a rejected gesture suffix preserves the accepted prefix as one Undo', async () => {
  const controller = await setup();
  const original = sourceGain();
  controller.beginPropertyGesture('Strength');
  await controller.edit(gainEdit(1.2), false, 'strength');
  boundary.rejectEdit = true;
  await expect(controller.edit(gainEdit(1.4), false, 'strength')).rejects.toThrow('Field candidate rejected');
  controller.endPropertyGesture();
  await idle();
  expect(sourceGain()).toBe(1.2);
  controller.undo();
  await idle();
  expect(sourceGain()).toBe(original);
  expect(controller.canUndo).toBe(false);
});

test('a net-zero property gesture preserves an existing Redo entry', async () => {
  const controller = await setup();
  const original = sourceGain();
  await controller.edit(gainEdit(1.4));
  controller.undo();
  await idle();
  expect(controller.canRedo).toBe(true);
  controller.beginPropertyGesture('Strength');
  await controller.edit(gainEdit(1.2), false, 'strength');
  await controller.edit(gainEdit(original), false, 'strength');
  controller.endPropertyGesture();
  await idle();
  expect(controller.canUndo).toBe(false);
  expect(controller.canRedo).toBe(true);
  controller.redo();
  await idle();
  expect(sourceGain()).toBe(1.4);
});

test('rejected property Undo retains its journal position and accepted document', async () => {
  const controller = await setup();
  await controller.edit(gainEdit(1.4));
  const accepted = controller.document.value;
  boundary.rejectEdit = true;
  controller.undo();
  await idle();
  expect(controller.error.value).toContain('Field candidate rejected');
  expect(controller.document.value).toBe(accepted);
  expect(controller.canUndo).toBe(true);
  expect(controller.canRedo).toBe(false);
  controller.undo();
  await idle();
  expect(controller.canRedo).toBe(true);
});

test('custom-code property history replays exact directional grants without broad activation', async () => {
  const controller = await setup();
  const target = firstLivingSource().id;
  const codeA = '(x, y, t) => Math.exp(-x*x-y*y)';
  const codeB = '(x, y, t) => .5 + .2*Math.cos(x+t)';
  await controller.edit(
    [{ kind: 'patch-scalar-influence', targets: [target], patch: { formula: 'custom', customCode: codeA } }],
    true,
  );
  await controller.edit(
    [{ kind: 'patch-scalar-influence', targets: [target], patch: { customCode: codeB } }],
    true,
  );
  expect(controller.activatedCustomCode.value.get(target)).toBe(codeB);
  controller.undo();
  await idle();
  expect(boundary.editFlags.at(-1)).toBe(false);
  expect(boundary.editGrants.at(-1)).toEqual([{ id: target, code: codeA }]);
  expect(controller.activatedCustomCode.value.get(target)).toBe(codeA);
  controller.redo();
  await idle();
  expect(boundary.editFlags.at(-1)).toBe(false);
  expect(boundary.editGrants.at(-1)).toEqual([{ id: target, code: codeB }]);
  expect(controller.activatedCustomCode.value.get(target)).toBe(codeB);
});

test('authored Living Reset restores its accepted imported baseline, exact approvals, and latest Painted data', async () => {
  const controller = await setup();
  const fields: Extract<FieldObjectDefinition, { kind: 'field' }>[] = [];
  const visit = (node: FieldObjectDefinition): void => {
    if (node.kind === 'field' && node.producer.kind === 'influence') {
      fields.push(node);
    } else if (node.kind === 'group') {
      node.children.forEach(visit);
    }
  };
  visit(controller.document.value.root.children.find((node) => node.id === '$living')!);
  const [approvedA, approvedB] = fields;
  if (!approvedA || !approvedB) {
    throw Error('Imported baseline fixture needs two scalar sources');
  }
  const codeA = '(x, y, t) => 0.25',
    codeB = '(x, y, t) => 0.75';
  const imported = applyFieldEdits(controller.document.value, [
    {
      kind: 'patch-scalar-influence',
      targets: [approvedA.id],
      patch: { formula: 'custom', customCode: codeA },
    },
    {
      kind: 'patch-scalar-influence',
      targets: [approvedB.id],
      patch: { formula: 'custom', customCode: codeB },
    },
  ]).document;
  const importedWorkspace: MainWorkspace = {
    ...controller.workspace.value,
    modes: {
      ...controller.workspace.value.modes,
      living: {
        ...controller.workspace.value.modes.living,
        ...withShownOutput(controller.workspace.value.modes.living, {
          object: approvedA.id,
          output: 'value',
        }),
        provenance: { kind: 'authored', origin: 'imported' },
      },
    },
  };
  controller.replace(imported, importedWorkspace, true);
  await idle();
  expect(controller.activatedCustomCode.value).toEqual(
    new Map([
      [approvedA.id, codeA],
      [approvedB.id, codeB],
    ]),
  );

  await controller.edit(
    [{ kind: 'patch-scalar-influence', targets: [approvedA.id], patch: { customCode: '() => 0.9' } }],
    false,
  );
  await idle();
  const shownB = withShownOutput(controller.workspace.value.modes.living, {
    object: approvedB.id,
    output: 'value',
  });
  controller.setWorkspace({
    ...controller.workspace.value,
    keepCurrentLook: true,
    camera: { x: 0.27, y: 0.64, zoom: 1.7 },
    modes: {
      ...controller.workspace.value.modes,
      living: { ...shownB, views: [{ ...shownB.views[0], samples: 128 }] },
    },
  });
  await idle();

  controller.handle({ kind: 'experiment', mode: 'painted' });
  controller.handle({ kind: 'tool', tool: 'edit' });
  controller.handle({ kind: 'brush', value: 0.731 });
  await idle();
  expect(controller.beginPaint({ x: 0, y: 0 })).toBe(true);
  await controller.endPaint({ x: 0, y: 0 });
  await idle();
  const paintedBeforeReset = structuredClone(
    controller.document.value.root.children.find((node) => node.id === '$painted'),
  );
  controller.handle({ kind: 'experiment', mode: 'living' });
  await idle();

  controller.handle({ kind: 'reset', mode: 'living' });
  await idle();

  const lookup = (node: FieldObjectDefinition, id: string): FieldObjectDefinition | undefined => {
    if (node.id === id) {
      return node;
    }
    if (node.kind === 'group') {
      for (const child of node.children) {
        const found = lookup(child, id);
        if (found) {
          return found;
        }
      }
    }
    return undefined;
  };
  expect(lookup(controller.document.value.root, approvedA.id)).toMatchObject({
    producer: { formula: 'custom', code: codeA },
  });
  expect(lookup(controller.document.value.root, approvedB.id)).toMatchObject({
    producer: { formula: 'custom', code: codeB },
  });
  const restored = controller.workspace.value.modes.living.views[0],
    importedView = importedWorkspace.modes.living.views[0];
  expect(restored.subject).toEqual(importedView.subject);
  expect(subjectPolicy(restored)).toEqual(subjectPolicy(importedView));
  expect(controller.workspace.value.modes.living.provenance).toEqual({
    kind: 'authored',
    origin: 'imported',
  });
  expect(controller.workspace.value.keepCurrentLook).toBe(true);
  expect(controller.workspace.value.camera).toEqual({ x: 0.27, y: 0.64, zoom: 1.7 });
  expect(controller.document.value.root.children.find((node) => node.id === '$painted')).toEqual(
    paintedBeforeReset,
  );
  expect(boundary.replaceFlags.at(-1)).toBe(false);
  expect(boundary.replaceGrants.at(-1)).toEqual([
    { id: approvedA.id, code: codeA },
    { id: approvedB.id, code: codeB },
  ]);
  expect(controller.activatedCustomCode.value).toEqual(
    new Map([
      [approvedA.id, codeA],
      [approvedB.id, codeB],
    ]),
  );
  expect(controller.canUndo).toBe(false);
  controller.handle({ kind: 'experiment', mode: 'painted' });
  await idle();
  expect(controller.canUndo).toBe(true);
  // Density was a workspace-wide setting kept across Reset; it is a view's now, and the baseline mode restores it.
  expect(controller.workspace.value.modes.living.views[0].samples).toBe(128);
});

/** Opens a scene from a file: `views` views, a values/points Look per view and a density override. */
async function openFileScene(controller: MainController, views: 1 | 2) {
  let workspace = controller.workspace.value;
  if (views === 2) {
    workspace = withAddedView(workspace, 0)!.workspace;
  }
  workspace = withViewLookChanges(workspace, [0], { layers: { analysis: { values: true } } });
  if (views === 2) {
    workspace = withViewLookChanges(workspace, [1], { layers: { analysis: { points: true } } });
  }
  controller.replace(
    controller.document.value,
    {
      ...workspace,
      analysisPresetOverride: { preset: 'contour-lab', samples: 64 },
      modes: {
        ...workspace.modes,
        living: { ...workspace.modes.living, provenance: { kind: 'authored', origin: 'imported' } },
      },
    },
    true,
  );
  await idle();
}

test('Reset of a file scene returns its density override and keeps the density, Fix grid and X-ray set since (fx-00j9n)', async () => {
  const controller = await setup();
  await openFileScene(controller, 1);
  const override = controller.workspace.value.analysisPresetOverride;
  expect(override).toEqual({ preset: 'contour-lab', samples: 64 });
  controller.handle({ kind: 'analysis-samples', views: [0], samples: 48 });
  controller.handle({ kind: 'fixed-grid', views: [0], value: true });
  controller.handle({ kind: 'xray', views: [0], value: true });
  expect(controller.workspace.value.analysisPresetOverride).toBeUndefined();

  controller.handle({ kind: 'reset', mode: 'living' });
  await idle();

  expect(controller.workspace.value.analysisPresetOverride).toEqual(override);
  expect(livingViews()[0]).toMatchObject({ samples: 48, fixedGrid: true, xray: true });
});

test('Reset of a file scene keeps the view count and each contour mode, and a view the file never had keeps its Look (fx-00j9n)', async () => {
  const controller = await setup();
  await openFileScene(controller, 1);
  controller.handle({ kind: 'add-view' });
  await idle();
  controller.handle({ kind: 'art-contour-mode', views: [0], mode: 'marching-squares' });
  controller.handle({ kind: 'look-settings', views: [1], changes: { layers: { analysis: { grid: true } } } });
  const [, b] = livingViews();

  controller.handle({ kind: 'reset', mode: 'living' });
  await idle();

  const [a2, b2] = livingViews();
  expect(livingViews()).toHaveLength(2);
  expect(contourOf(a2)).toBe('marching-squares');
  expect(contourOf(b2)).toBe(contourOf(b));
  expect(b2.look).toEqual(b.look);
});

test('Reset of a file scene returns each saved Look by view id unless Keep current look is on (fx-00j9n)', async () => {
  const controller = await setup();
  await openFileScene(controller, 2);
  const saved = livingViews().map((view) => view.look);
  const edit = () => {
    controller.handle({
      kind: 'look-settings',
      views: [0, 1],
      changes: { layers: { analysis: { values: undefined, points: undefined, grid: true } } },
    });
    return livingViews().map((view) => view.look);
  };
  edit();
  controller.handle({ kind: 'reset', mode: 'living' });
  await idle();
  expect(livingViews().map((view) => view.look)).toEqual(saved);

  const edited = edit();
  controller.handle({ kind: 'keep-look', value: true });
  controller.handle({ kind: 'reset', mode: 'living' });
  await idle();
  expect(livingViews().map((view) => view.look)).toEqual(edited);
});

test('Reset of an edited preset scene returns the preset in the same session, and the saved edits after save and reopen (fx-ljzav)', async () => {
  const controller = await setup();
  controller.handle({ kind: 'scene', id: 'droplets' });
  await idle();
  const preset = controller.document.value;
  await controller.edit(
    [
      {
        kind: 'patch-scalar-influence',
        targets: [firstLivingSource().id],
        patch: { formula: 'custom', customCode: '() => .5' },
      },
    ],
    true,
  );
  const edited = controller.document.value;
  expect(edited).not.toEqual(preset);

  controller.handle({ kind: 'reset', mode: 'living' });
  await idle();
  expect(controller.document.value).toEqual(preset);

  await controller.edit(
    [
      {
        kind: 'patch-scalar-influence',
        targets: [firstLivingSource().id],
        patch: { formula: 'custom', customCode: '() => .5' },
      },
    ],
    true,
  );
  const snapshot = controller.snapshotForRecipe();
  const decoded = decodeFieldRecipe(encodeFieldRecipe(snapshot.document, snapshot.workspace));
  controller.replace(decoded.document, decoded.workspace, true);
  await idle();
  const reopened = controller.document.value;
  expect(reopened).not.toEqual(preset);

  controller.handle({ kind: 'reset', mode: 'living' });
  await idle();
  expect(controller.document.value).toEqual(reopened);
});

test('Reset of a preset scene after selecting an added source drops the source and the selection (fx-ljzav)', async () => {
  const controller = await setup();
  controller.handle({ kind: 'scene', id: 'droplets' });
  await idle();
  const preset = controller.document.value;
  const ids = (document: FieldDocument): string[] =>
    JSON.stringify(document.root).match(/"id":"[^"]+"/g) ?? [];
  await controller.addSource();
  await idle();
  const added = ids(controller.document.value)
    .find((id) => !ids(preset).includes(id))!
    .slice(6, -1);
  expect(controller.selectObject(added)).toBe(true);

  controller.handle({ kind: 'reset', mode: 'living' });
  await idle();

  expect(controller.error.value).toBe('');
  expect(controller.workspace.value.selection).toEqual([]);
  expect(controller.document.value).toEqual(preset);
});

test('Reset of a preset scene returns its speed and playing state (fx-ljzav)', async () => {
  const controller = await setup();
  controller.handle({ kind: 'scene', id: 'cluster' });
  await idle();
  const loaded = controller.workspace.value.playback;
  controller.handle({ kind: 'speed', value: 3 });
  controller.handle({ kind: 'playing', value: !loaded.playing });
  expect(controller.workspace.value.playback).not.toEqual(loaded);

  controller.handle({ kind: 'reset', mode: 'living' });
  await idle();

  expect(controller.workspace.value.playback).toEqual(loaded);
});

test("Reset of a preset scene keeps a later view's preset Look, rebuilt for the scene (fx-ljzav)", async () => {
  const controller = await setup();
  controller.handle({ kind: 'add-view' });
  await idle();
  controller.handle({ kind: 'scene', id: 'droplets' });
  await idle();
  controller.handle({ kind: 'look', id: 'outline', views: [1] });
  const picked = livingViews()[1];
  expect(picked.lookId).toBe('outline');

  controller.handle({ kind: 'reset', mode: 'living' });
  await idle();

  expect(livingViews()[1].lookId).toBe('outline');
  expect(livingViews()[1].look).toEqual(picked.look);
});

test("Reset of a preset scene keeps a later view's custom Look (fx-ljzav)", async () => {
  const controller = await setup();
  controller.handle({ kind: 'add-view' });
  await idle();
  controller.handle({ kind: 'scene', id: 'droplets' });
  await idle();
  controller.handle({ kind: 'look', id: 'color-field', views: [1] });
  controller.handle({ kind: 'look-settings', views: [1], changes: { layers: { analysis: { grid: true } } } });
  const edited = livingViews()[1];

  controller.handle({ kind: 'reset', mode: 'living' });
  await idle();

  expect(livingViews()[1].look).toEqual(edited.look);
});

async function reopenEditedPreset(controller: MainController, speed = 2) {
  controller.handle({ kind: 'scene', id: 'cluster' });
  await idle();
  await controller.edit(
    [
      {
        kind: 'patch-scalar-influence',
        targets: [firstLivingSource().id],
        patch: { formula: 'custom', customCode: '() => .5' },
      },
    ],
    true,
  );
  controller.handle({ kind: 'speed', value: speed });
  controller.handle({ kind: 'playing', value: true });
  await idle();
  const snapshot = controller.snapshotForRecipe();
  const decoded = decodeFieldRecipe(encodeFieldRecipe(snapshot.document, snapshot.workspace));
  controller.replace(decoded.document, decoded.workspace, true);
  await idle();
  return { document: controller.document.value, playback: controller.workspace.value.playback };
}

test('Reset of a reopened save returns its saved playback, twice in a row, and a later scene load resets as a preset (fx-ljzav)', async () => {
  const controller = await setup();
  const reopened = await reopenEditedPreset(controller);
  expect(reopened.playback).toEqual({ playing: true, speed: 2 });
  for (const round of [1, 2]) {
    await controller.edit(gainEdit(1.4));
    controller.handle({ kind: 'speed', value: 5 });
    controller.handle({ kind: 'playing', value: false });
    controller.handle({ kind: 'reset', mode: 'living' });
    await idle();
    expect(controller.document.value, `round ${round} document`).toEqual(reopened.document);
    expect(controller.workspace.value.playback, `round ${round} playback`).toEqual(reopened.playback);
  }
  controller.handle({ kind: 'scene', id: 'cluster' });
  await idle();
  const preset = controller.document.value;
  const loaded = controller.workspace.value.playback;
  await controller.edit(gainEdit(1.4));
  controller.handle({ kind: 'speed', value: 5 });
  controller.handle({ kind: 'reset', mode: 'living' });
  await idle();
  expect(controller.document.value).toEqual(preset);
  expect(controller.workspace.value.playback).toEqual(loaded);
});

test('Reset of a reopened save after selecting an added source drops it (fx-ljzav)', async () => {
  const controller = await setup();
  const reopened = await reopenEditedPreset(controller);
  const ids = (document: FieldDocument): string[] =>
    JSON.stringify(document.root).match(/"id":"[^"]+"/g) ?? [];
  await controller.addSource();
  await idle();
  const added = ids(controller.document.value)
    .find((id) => !ids(reopened.document).includes(id))!
    .slice(6, -1);
  expect(controller.selectObject(added)).toBe(true);
  controller.handle({ kind: 'reset', mode: 'living' });
  await idle();
  expect(controller.error.value).toBe('');
  expect(controller.workspace.value.selection).toEqual([]);
  expect(controller.document.value).toEqual(reopened.document);
});

test('a rejected authored Living Reset retains the accepted baseline and history', async () => {
  const controller = await setup();
  const baseline = structuredClone(controller.document.value),
    authoredWorkspace: MainWorkspace = {
      ...controller.workspace.value,
      modes: {
        ...controller.workspace.value.modes,
        living: {
          ...controller.workspace.value.modes.living,
          provenance: { kind: 'authored', origin: 'imported' },
        },
      },
    };
  controller.replace(baseline, authoredWorkspace);
  await idle();
  await controller.edit(gainEdit(1.4));
  await idle();
  const edited = structuredClone(controller.document.value);
  expect(controller.canUndo).toBe(true);
  boundary.rejectReplacement = true;
  controller.handle({ kind: 'reset', mode: 'living' });
  await idle();
  expect(controller.document.value).toEqual(edited);
  expect(controller.canUndo).toBe(true);

  controller.handle({ kind: 'reset', mode: 'living' });
  await idle();
  expect(controller.document.value).toEqual(baseline);
  expect(controller.canUndo).toBe(false);
});

test('a code-history rejection cannot publish its directional permission or move the journal', async () => {
  const controller = await setup();
  const target = firstLivingSource().id;
  const editCode = (code: string): readonly FieldEditOperation[] => [
    { kind: 'patch-scalar-influence', targets: [target], patch: { formula: 'custom', customCode: code } },
  ];
  await controller.edit(editCode('() => .5'), true);
  await controller.edit(editCode('() => .75'), true);
  const accepted = controller.document.value;
  boundary.rejectEdit = true;
  controller.undo();
  await idle();
  expect(controller.document.value).toBe(accepted);
  expect(controller.activatedCustomCode.value.get(target)).toBe('() => .75');
  expect(controller.canUndo).toBe(true);
  expect(controller.canRedo).toBe(false);
});

test('a bulk Painted edit with the property-history owner rejects before publishing any data', async () => {
  const controller = await setup();
  controller.handle({ kind: 'experiment', mode: 'painted' });
  await idle();
  const before = controller.document.value;
  const commands = boundary.editFlags.length;
  await expect(
    controller.edit([
      {
        kind: 'replace-scalar-producer',
        target: '$painted',
        producer: { kind: 'painted', samples: 2, values: [0.2, 0.3, 0.4, 0.5] },
      },
    ]),
  ).rejects.toThrow(/history owner/);
  expect(controller.document.value).toBe(before);
  expect(boundary.editFlags.length).toBe(commands);
  expect(controller.canUndo).toBe(false);
});

test.each([false, true])(
  'gesture history respects an accepted/rejected replacement barrier (rejected=%s)',
  async (rejected) => {
    const controller = await setup();
    const original = sourceGain();
    controller.beginPropertyGesture('Strength');
    await controller.edit(gainEdit(1.2), false, 'strength');
    await idle();
    let release!: () => void;
    boundary.holdEdit = new Promise<void>((resolve) => {
      release = resolve;
    });
    const suffix = controller.edit(gainEdit(1.4), false, 'strength');
    void controller.frame(0);
    boundary.rejectReplacement = rejected;
    controller.handle({ kind: 'scene', id: 'orbital-superposition' });
    release();
    await suffix;
    await idle();
    expect(controller.canUndo).toBe(rejected);
    if (rejected) {
      expect(sourceGain()).toBe(1.4);
      controller.undo();
      await idle();
      expect(sourceGain()).toBe(original);
      expect(controller.error.value).toBe('');
    } else {
      expect(controller.workspace.value.modes.living.provenance).toMatchObject({
        id: 'orbital-superposition',
      });
    }
  },
);

test('Your look follows accepted workspace changes and survives refusals', async () => {
  const explorer = await setup();
  const oneView = explorer.workspace.value;
  explorer.handle({ kind: 'add-view' });
  await idle();
  const view = explorer.viewSelection[0];
  const show = (id: string) => explorer.handle({ kind: 'show-preset', views: [view], id });
  const restore = () => explorer.handle({ kind: 'restore-look', views: [view] });
  const look = () => activeView(explorer.workspace.value, view)?.look;
  show('scalar/glow');
  explorer.handle({
    kind: 'look-settings',
    views: [view],
    changes: { layers: { contours: { levels: { count: 5 } } } },
  });
  await idle();
  const edited = look();
  expect(layerOf(edited!, 'contours')?.levels?.count).toBe(5);

  boundary.rejectWorkspace = true;
  show('scalar/heatmap');
  await idle();
  expect(explorer.error.value).toBe('Workspace rejected');
  expect(look()).toEqual(edited);
  expect(explorer.canRestoreLook(view)).toBe(false);

  let release!: () => void;
  boundary.holdWorkspace = new Promise<void>((resolve) => {
    release = resolve;
  });
  show('scalar/heatmap');
  const pick = explorer.frame(0);
  restore();
  boundary.rejectWorkspace = true;
  release();
  await pick;
  await idle();
  expect(explorer.error.value).toBe('Workspace rejected');
  expect(activeView(explorer.workspace.value, view)?.showPresetId).toBe('scalar/heatmap');
  expect(explorer.canRestoreLook(view)).toBe(true);

  boundary.rejectReplacement = true;
  explorer.replace(explorer.document.value, oneView);
  await idle();
  expect(explorer.error.value).toBe('Replacement rejected');
  expect(explorer.canRestoreLook(view)).toBe(true);
  restore();
  await idle();
  expect(look()).toEqual(edited);
  expect(activeView(explorer.workspace.value, view)?.showPresetId).toBe('scalar/glow');

  show('scalar/heatmap');
  await idle();
  expect(explorer.canRestoreLook(view)).toBe(true);
  explorer.handle({ kind: 'remove-view' });
  explorer.handle({ kind: 'add-view' });
  await idle();
  expect(explorer.viewSelection).toEqual([view]);
  expect(explorer.canRestoreLook(view)).toBe(false);
});

test.each([false, true])(
  'Undo retains its place between earlier and later edits (earlier queued=%s)',
  async (queued) => {
    const controller = await setup();
    const original = sourceGain();
    await controller.edit(gainEdit(1.2));
    let release!: () => void;
    boundary.holdAdvance = new Promise<void>((resolve) => {
      release = resolve;
    });
    controller.handle({ kind: 'step' });
    const before = queued ? controller.edit(gainEdit(1.3), false, 'strength') : Promise.resolve();
    controller.undo();
    const after = controller.edit(gainEdit(1.4), false, 'strength');
    release();
    await Promise.all([before, after]);
    await idle();
    expect(sourceGain()).toBe(1.4);
    expect(controller.canRedo).toBe(false);
    controller.undo();
    await idle();
    expect(sourceGain()).toBe(queued ? 1.2 : original);
  },
);

test('same-gesture no-op code approval supplies the exact forward replay grant', async () => {
  const controller = await setup();
  const target = firstLivingSource().id;
  const editCode = (code: string): readonly FieldEditOperation[] => [
    { kind: 'patch-scalar-influence', targets: [target], patch: { formula: 'custom', customCode: code } },
  ];
  await controller.edit([{ kind: 'set-enabled', targets: [target], enabled: false }]);
  await controller.edit(editCode('() => .25'), true);
  controller.beginPropertyGesture('Custom code');
  await controller.edit(editCode('() => .5'));
  await controller.edit(editCode('() => .5'), true);
  controller.endPropertyGesture();
  await idle();
  await controller.edit([{ kind: 'set-enabled', targets: [target], enabled: true }]);
  controller.undo();
  await idle();
  controller.undo();
  await idle();
  expect(boundary.editGrants.at(-1)).toEqual([{ id: target, code: '() => .25' }]);
  controller.redo();
  await idle();
  expect(boundary.editFlags.at(-1)).toBe(false);
  expect(boundary.editGrants.at(-1)).toEqual([{ id: target, code: '() => .5' }]);
  expect(controller.activatedCustomCode.value.get(target)).toBe('() => .5');
  controller.redo();
  await idle();
  expect(firstLivingSource().enabled).toBe(true);
  expect(controller.error.value).toBe('');
});

test('a new Painted stroke waits for an older queued Undo and uses its accepted data', async () => {
  const controller = await setup();
  controller.handle({ kind: 'experiment', mode: 'painted' });
  controller.handle({ kind: 'tool', tool: 'edit' });
  controller.handle({ kind: 'brush', value: 0.25 });
  await idle();
  expect(controller.beginPaint({ x: 0, y: 0 })).toBe(true);
  await controller.endPaint({ x: 0, y: 0 });
  let release!: () => void;
  boundary.holdWorkspace = new Promise<void>((resolve) => {
    release = resolve;
  });
  controller.handle({ kind: 'zoom', value: 1.5 });
  controller.undo();
  controller.handle({ kind: 'brush', value: 0.6 });
  expect(controller.beginPaint({ x: 0, y: 0 })).toBe(true);
  const end = controller.endPaint({ x: 0, y: 0 });
  release();
  await end;
  await idle();
  expect(controller.document.value.root.children.find((node) => node.id === '$painted')).toMatchObject({
    producer: { values: [0.6, 0, 0, 1] },
  });
  expect(controller.error.value).toBe('');
  controller.undo();
  await idle();
  expect(controller.document.value.root.children.find((node) => node.id === '$painted')).toMatchObject({
    producer: { values: [1, 0, 0, 1] },
  });
  expect(controller.canUndo).toBe(false);
});

test('multiple Undo requests queued during a frame keep their order', async () => {
  const controller = await setup();
  const original = sourceGain();
  await controller.edit(gainEdit(1.2));
  await controller.edit(gainEdit(1.3));
  let release!: () => void;
  boundary.holdAdvance = new Promise<void>((resolve) => {
    release = resolve;
  });
  controller.handle({ kind: 'step' });
  controller.undo();
  controller.undo();
  release();
  await idle();
  expect(sourceGain()).toBe(original);
  expect(controller.canUndo).toBe(false);
  expect(controller.canRedo).toBe(true);
});

test.each([false, true])(
  'Undo honors its originating mode and a later desired mode (mode before Undo=%s)',
  async (modeFirst) => {
    const controller = await setup();
    const original = sourceGain();
    controller.handle({ kind: 'experiment', mode: 'painted' });
    controller.handle({ kind: 'tool', tool: 'edit' });
    controller.handle({ kind: 'brush', value: 0.7 });
    await idle();
    controller.beginPaint({ x: 0, y: 0 });
    await controller.endPaint({ x: 0, y: 0 });
    controller.handle({ kind: 'experiment', mode: 'living' });
    await idle();
    await controller.edit(gainEdit(1.2));
    let release!: () => void;
    boundary.holdAdvance = new Promise<void>((resolve) => {
      release = resolve;
    });
    controller.handle({ kind: 'step' });
    if (modeFirst) {
      controller.handle({ kind: 'experiment', mode: 'painted' });
    }
    controller.undo();
    if (!modeFirst) {
      controller.handle({ kind: 'experiment', mode: 'painted' });
    }
    release();
    await idle();
    expect(sourceGain()).toBe(modeFirst ? 1.2 : original);
    expect(controller.document.value.root.children.find((node) => node.id === '$painted')).toMatchObject({
      producer: { values: [modeFirst ? 1 : 0.7, 0, 0, 1] },
    });
    expect(controller.workspace.value.experiments.active).toBe('painted');
    expect(controller.acceptedView.workspace.experiments.active).toBe('painted');
    expect(controller.error.value).toBe('');
  },
);

test('discarding a later Undo preserves the earlier in-flight Painted barrier for a new stroke', async () => {
  const controller = await setup();
  controller.handle({ kind: 'experiment', mode: 'painted' });
  controller.handle({ kind: 'tool', tool: 'edit' });
  controller.handle({ kind: 'brush', value: 0.7 });
  await idle();
  controller.beginPaint({ x: 0, y: 0 });
  await controller.endPaint({ x: 0, y: 0 });
  controller.handle({ kind: 'brush', value: 0.8 });
  await idle();
  controller.beginPaint({ x: 1, y: 0 });
  await controller.endPaint({ x: 1, y: 0 });
  let release!: () => void;
  boundary.holdEdit = new Promise<void>((resolve) => {
    release = resolve;
  });
  const calls = boundary.editFlags.length;
  controller.undo();
  await frames(() => expect(boundary.editFlags.length).toBe(calls + 1));
  controller.undo();
  controller.handle({ kind: 'experiment', mode: 'living' });
  controller.handle({ kind: 'scene', id: 'droplets' });
  controller.handle({ kind: 'experiment', mode: 'painted' });
  controller.handle({ kind: 'tool', tool: 'edit' });
  controller.handle({ kind: 'brush', value: 0.4 });
  expect(controller.beginPaint({ x: 1, y: 0 })).toBe(true);
  const end = controller.endPaint({ x: 1, y: 0 });
  release();
  await end;
  await idle();
  expect(controller.document.value.root.children.find((node) => node.id === '$painted')).toMatchObject({
    producer: { values: [0.7, 0.4, 0, 1] },
  });
  expect(controller.workspace.value.experiments.active).toBe('painted');
  expect(controller.error.value).toBe('');
  controller.undo();
  await idle();
  expect(controller.document.value.root.children.find((node) => node.id === '$painted')).toMatchObject({
    producer: { values: [0.7, 0, 0, 1] },
  });
});

/** Adds view B (id 1) and has it show the first Living source's own output, so probes can read two outputs. */
async function addViewOfSource(controller: MainController) {
  controller.handle({ kind: 'add-view' });
  controller.handle({
    kind: 'select-output',
    views: [1],
    output: { object: firstLivingSource().id, output: 'value' },
  });
  await idle();
}

test('manual scalar probes gather world coordinates and camera/field redraws do not recapture', async () => {
  const controller = await setup();
  controller.setProbes({
    point: { view: 0, position: [0.25, 0.75] },
    line: null,
    recording: false,
  });
  await idle();
  expect(boundary.probeGathers).toHaveLength(1);
  expect(boundary.probeGathers[0].points).toEqual([[0.25, 0.75]]);
  expect(controller.pointReading.value?.value).toBe(-0.5);
  expect(controller.pointHistory.value).toHaveLength(0);
  controller.handle({ kind: 'zoom', value: 2 });
  await idle();
  controller.handle({ kind: 'step' });
  await idle();
  expect(boundary.probeGathers).toHaveLength(1);
  controller.captureProbes();
  await idle();
  expect(boundary.probeGathers).toHaveLength(2);
  await frames(() => expect(controller.pointReading.value?.time).toBe(1 / 60));
});

// Point history itself comes from the session recording stream; native-probe-controller.test.ts owns that path.
test('point recording shares a bounded manual profile capture and leaves history to the session stream', async () => {
  const controller = await setup();
  controller.setProbes({
    point: { view: 0, position: [0.2, 0.1] },
    line: { view: 0, start: [0, 0.5], end: [1, 0.5] },
    recording: true,
  });
  await idle();
  expect(boundary.probeGathers).toHaveLength(1);
  expect(boundary.probeGathers[0].points).toHaveLength(65);
  expect(controller.lineReading.value?.values).toHaveLength(64);
  expect(controller.pointHistory.value).toEqual([]);
  controller.handle({ kind: 'zoom', value: 2 });
  await idle();
  expect(boundary.probeGathers).toHaveLength(1);
  controller.handle({ kind: 'step' });
  await idle();
  expect(boundary.probeGathers).toHaveLength(1);
  expect(controller.pointHistory.value).toEqual([]);
  expect(controller.lineReading.value?.time).toBe(0);
  const geometry = controller.workspace.value.probes;
  controller.clearProbes();
  await idle();
  expect(controller.workspace.value.probes).toBe(geometry);
  expect(controller.pointHistory.value).toEqual([]);
  expect(controller.lineReading.value).toBeNull();
  controller.handle({ kind: 'step' });
  await idle();
  expect(boundary.probeGathers).toHaveLength(1);
  expect(controller.lineReading.value).toBeNull();
});

test('point and line on views showing distinct outputs complete once each without erasing the other reading', async () => {
  const controller = await setup();
  await addViewOfSource(controller);
  controller.setProbes({
    point: { view: 0, position: [0.25, 0.75] },
    line: { view: 1, start: [0, 0.5], end: [1, 0.5] },
    recording: false,
  });
  await idle();
  expect(boundary.probeGathers).toHaveLength(2);
  expect(controller.pointReading.value?.value).toBe(-0.5);
  expect(controller.lineReading.value?.values[0]).toBe(-0.5);
  expect(controller.lineReading.value?.values.at(-1)).toBe(0.5);
});

test('probe geometry changed away and back rejects the earlier in-flight result', async () => {
  const controller = await setup();
  let release!: () => void;
  boundary.holdProbeGather = new Promise<void>((resolve) => {
    release = resolve;
  });
  boundary.probeValues = [0.1, 0.9];
  const at = (x: number) => ({
    point: { view: 0, position: [x, 0.5] as const },
    line: null,
    recording: true,
  });
  const observed: (number | null)[] = [];
  const unsubscribe = controller.pointReading.subscribe((reading) => {
    if (reading) {
      observed.push(reading.value);
    }
  });
  controller.setProbes(at(0.2));
  await frames(() => expect(boundary.probeGathers).toHaveLength(1));
  controller.setProbes(at(0.8));
  controller.setProbes(at(0.2));
  release();
  await idle();
  expect(boundary.probeGathers).toHaveLength(2);
  expect(observed).toEqual([0.9]);
  expect(controller.pointHistory.value).toEqual([]);
  unsubscribe();
});

test('Clear ignores an in-flight probe result without removing geometry or retrying', async () => {
  const controller = await setup();
  let release!: () => void;
  boundary.holdProbeGather = new Promise<void>((resolve) => {
    release = resolve;
  });
  controller.setProbes({
    point: { view: 0, position: [0.2, 0.5] },
    line: null,
    recording: false,
  });
  await frames(() => expect(boundary.probeGathers).toHaveLength(1));
  controller.clearProbes();
  release();
  await idle();
  expect(controller.pointReading.value).toBeNull();
  expect(controller.pointHistory.value).toHaveLength(0);
  expect(boundary.probeGathers).toHaveLength(1);
  expect(controller.workspace.value.probes.point).not.toBeNull();
});

test('a failed probe query preserves the field, stops retrying, and allows explicit capture', async () => {
  const controller = await setup();
  const field = controller.document.value;
  boundary.rejectProbeGather = true;
  controller.setProbes({
    point: { view: 0, position: [0.2, 0.5] },
    line: null,
    recording: false,
  });
  await idle();
  expect(controller.document.value).toBe(field);
  expect(controller.error.value).toContain('Probe gather rejected');
  await tick(1000);
  expect(boundary.probeGathers).toHaveLength(1);
  controller.captureProbes();
  await idle();
  expect(boundary.probeGathers).toHaveLength(2);
  await frames(() => expect(controller.pointReading.value?.value).toBe(-0.3));
});

test.each(['resize', 'remove'] as const)(
  'remaining probe requests retire before dispatch after %s',
  async (change) => {
    const controller = await setup();
    await addViewOfSource(controller);
    controller.handle({ kind: 'playing', value: true });
    await idle();
    let release!: () => void;
    boundary.holdProbeGather = new Promise<void>((resolve) => {
      release = resolve;
    });
    const point = { view: 0, position: [0.25, 0.75] as const };
    const line = {
      view: 1,
      start: [0, 0.5] as const,
      end: [1, 0.5] as const,
    };
    controller.setProbes({ point, line, recording: false });
    await frames(() => expect(boundary.probeGathers).toHaveLength(1));
    if (change === 'resize') {
      controller.handle({ kind: 'analysis-samples', views: [0, 1], samples: 128 });
    } else {
      controller.setProbes({ point, line: null, recording: false });
    }
    release();
    await idle();
    expect(controller.error.value).toBe('');
    expect(controller.workspace.value.playback.playing).toBe(true);
    expect(controller.pointReading.value?.value).toBe(-0.5);
    if (change === 'remove') {
      expect(
        boundary.probeGathers.every(
          (query) =>
            fieldRefKey(query.output) ===
            fieldRefKey(controller.workspace.value.modes.living.views[0]!.subject),
        ),
      ).toBe(true);
      expect(controller.lineReading.value).toBeNull();
    } else {
      expect(boundary.probeGathers.length).toBeGreaterThanOrEqual(3);
      expect(boundary.probeGathers.slice(1).every((query) => query.latticeId === 128)).toBe(true);
      expect(controller.lineReading.value?.values).toHaveLength(64);
    }
  },
);

test('Remix uses the accepted native scalar model as one undoable edit without resetting runtime', async () => {
  const controller = await setup();
  const living = controller.document.value.root.children[1] as FieldGroupDefinition;
  const fields = (living.children[0] as FieldGroupDefinition).children;
  await controller.edit(
    [
      { kind: 'patch-scalar-values', targets: [fields[0].id], patch: { offset: 0.125 } },
      { kind: 'set-enabled', targets: [fields[1].id], enabled: false },
      {
        kind: 'patch-scalar-influence',
        targets: [fields[2].id],
        patch: { formula: 'custom', customCode: '() => .25' },
      },
    ],
    true,
  );
  controller.handle({ kind: 'step' });
  await idle();
  const before = controller.document.value;
  const workspace = controller.acceptedView.workspace;
  const expected = remixFieldDocument(before, workspace, 1000, { amount: 0.3 });
  const time = controller.committed.value!.time;
  const poses = controller.committed.value!.poses;
  const permissions = controller.activatedCustomCode.value;
  const calls = boundary.editFlags.length;
  const replacements = boundary.replacements;
  const random = vi.spyOn(crypto, 'getRandomValues').mockImplementation((array) => {
    (array as Uint32Array)[0] = 1000;
    return array;
  });
  try {
    expect(controller.canMutate).toBe(true);
    controller.handle({ kind: 'mutate' });
    expect(controller.mutateStatus.value).toBe('Applying Mutate 30% · Seed 1000');
    expect(controller.canMutate).toBe(false);
    await frames(() => expect(controller.mutateStatus.value).toBe('Applied Mutate 30% · Seed 1000'));
    expect(random).toHaveBeenCalledTimes(1);
    expect(controller.document.value).toEqual(expected);
    expect(controller.document.value).not.toEqual(before);
    expect(boundary.editFlags.slice(calls)).toEqual([false]);
    expect(boundary.replacements).toBe(replacements);
    expect(controller.committed.value!.time).toBe(time);
    expect(controller.committed.value!.poses).toEqual(poses);
    expect(controller.activatedCustomCode.value).toBe(permissions);
    expect(controller.workspace.value.modes.living.provenance).toEqual(workspace.modes.living.provenance);
    controller.undo();
    await idle();
    expect(controller.document.value).toEqual(before);
    expect(controller.committed.value!.time).toBe(time);
    controller.redo();
    await idle();
    expect(controller.document.value).toEqual(expected);
    controller.handle({ kind: 'experiment', mode: 'painted' });
    await idle();
    expect(controller.canMutate).toBe(false);
    controller.handle({ kind: 'mutate' });
    expect(random).toHaveBeenCalledTimes(1);
  } finally {
    random.mockRestore();
  }
});

test('Mutate varies only the selection, by the Amount, as one undo step', async () => {
  const controller = await setup();
  const living = controller.document.value.root.children[1] as FieldGroupDefinition;
  const fields = (living.children[0] as FieldGroupDefinition).children;
  const before = controller.document.value;
  const random = vi.spyOn(crypto, 'getRandomValues').mockImplementation((array) => {
    (array as Uint32Array)[0] = 1000;
    return array;
  });
  try {
    controller.handle({ kind: 'mutate-amount', percent: 1000 });
    expect(controller.mutateAmount.value).toBe(100);
    controller.handle({ kind: 'mutate-amount', percent: 1 });
    expect(controller.mutateAmount.value).toBe(5);
    controller.handle({ kind: 'mutate-amount', percent: 100 });
    controller.selectObject(fields[0].id);
    const expected = remixFieldDocument(before, controller.acceptedView.workspace, 1000, {
      amount: 1,
      selection: [fields[0].id],
    });
    controller.handle({ kind: 'mutate' });
    await frames(() => expect(controller.mutateStatus.value).toBe('Applied Mutate 100% · Seed 1000'));
    expect(controller.document.value).toEqual(expected);
    const after = (
      (controller.document.value.root.children[1] as FieldGroupDefinition).children[0] as FieldGroupDefinition
    ).children;
    expect(after.map((field, index) => field !== fields[index])).toEqual(
      fields.map((_, index) => index === 0),
    );
    controller.undo();
    await idle();
    expect(controller.document.value).toEqual(before);
    expect(controller.canUndo).toBe(false);
  } finally {
    random.mockRestore();
  }
});

test('rejected Remix retains the accepted document and journal and reports its seed', async () => {
  const controller = await setup();
  const before = controller.document.value;
  const random = vi.spyOn(crypto, 'getRandomValues').mockImplementation((array) => {
    (array as Uint32Array)[0] = 0xffffffff;
    return array;
  });
  try {
    boundary.rejectEdit = true;
    controller.handle({ kind: 'mutate' });
    await frames(() => expect(controller.mutateStatus.value).toBe('Mutate 30% rejected · Seed 4294967295'));
    expect(controller.document.value).toBe(before);
    expect(controller.canUndo).toBe(false);
    expect(controller.canRedo).toBe(false);
    expect(controller.canMutate).toBe(true);
    expect(controller.error.value).toContain('Field candidate rejected');
  } finally {
    random.mockRestore();
  }
});

test.each([
  ['scene', 'queued'],
  ['scene', 'active'],
  ['import', 'queued'],
  ['import', 'active'],
] as const)('a newer %s supersedes %s Remix and clears its status', async (replacement, timing) => {
  const controller = await setup();
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  if (timing === 'queued') {
    boundary.holdAdvance = held;
    controller.handle({ kind: 'step' });
    void controller.frame(0);
  } else {
    boundary.holdEdit = held;
  }
  const calls = boundary.editFlags.length;
  controller.handle({ kind: 'mutate' });
  void controller.frame(0);
  expect(controller.mutateStatus.value).toMatch(/^Applying Mutate 30% · Seed \d+$/);
  if (replacement === 'scene') {
    controller.handle({ kind: 'scene', id: 'orbital-superposition' });
  } else {
    const incoming = initialMainRecipe('orbital-superposition');
    controller.replace(incoming.document, incoming.workspace);
  }
  expect(controller.mutateStatus.value).toBe('');
  expect(controller.canMutate).toBe(false);
  release();
  await idle();
  expect(controller.mutateStatus.value).toBe('');
  expect(boundary.editFlags).toHaveLength(calls + (timing === 'active' ? 1 : 0));
  expect(controller.workspace.value.modes.living.provenance).toMatchObject({ id: 'orbital-superposition' });
  expect(controller.canUndo).toBe(false);
  expect(controller.error.value).toBe('');
});

function objectById(node: FieldObjectDefinition, id: string): FieldObjectDefinition | undefined {
  if (node.id === id) {
    return node;
  }
  if (node.kind === 'group') {
    for (const child of node.children) {
      const found = objectById(child, id);
      if (found) {
        return found;
      }
    }
  }
  return undefined;
}

test('Undo of an added selected source and Redo of a removal leave no dead selection', async () => {
  const main = await setup();
  const collect = (node: FieldObjectDefinition): string[] => [
    node.id,
    ...(node.kind === 'group' ? node.children.flatMap(collect) : []),
  ];
  const ids = () => new Set(collect(main.document.value.root));
  const before = ids();
  await main.addSource();
  const added = [...ids()].find((id) => !before.has(id))!;
  expect(main.selectObject(added)).toBe(true);
  await idle();
  main.undo();
  await idle();
  expect(objectById(main.document.value.root, added)).toBeUndefined();
  expect(main.workspace.value.selection).toEqual([]);
  const before2 = ids();
  await main.addSource();
  const second = [...ids()].find((id) => !before2.has(id))!;
  expect(main.selectObject(second)).toBe(true);
  await idle();
  await main.removeSelection();
  main.undo();
  await idle();
  expect(main.selectObject(second)).toBe(true);
  await idle();
  main.redo();
  await idle();
  expect(objectById(main.document.value.root, second)).toBeUndefined();
  expect(main.workspace.value.selection).toEqual([]);
});

test('accepted structural edits add a source, add a group with a child, and restore exact subtree history', async () => {
  const main = await setup();
  const aggregate = () =>
    objectById(
      main.document.value.root,
      main.workspace.value.experiments.scalarAggregate!,
    ) as FieldGroupDefinition;
  const existing = aggregate().children.map(({ id }) => id);
  const tick = main.committed.value!.generation.update;
  let release!: () => void;
  boundary.holdEdit = new Promise<void>((resolve) => {
    release = resolve;
  });
  const firstSource = main.addSource();
  await frames(() => expect(boundary.editFlags).toHaveLength(1));
  const secondSource = main.addSource();
  release();
  const sourceCommit = await firstSource;
  await secondSource;
  boundary.holdEdit = undefined;
  expect(sourceCommit.generation.update).toBe(tick);
  const added = aggregate().children.filter(({ id }) => !existing.includes(id));
  expect(added).toHaveLength(2);
  for (const source of added) {
    expect(source).toMatchObject({ kind: 'field', producer: { kind: 'influence', formula: 'blob' } });
  }

  await main.addGroup();
  const group = objectById(main.document.value.root, 'group-1');
  expect(group).toMatchObject({
    kind: 'group',
    aggregate: { kind: 'scalar', method: 'sum', units: 'dimensionless' },
    children: [],
  });
  expect(main.selectObject(group!.id)).toBe(true);
  await idle();
  await main.addSource();
  const populated = objectById(main.document.value.root, group!.id) as FieldGroupDefinition;
  expect(populated.children).toHaveLength(1);
  const originalSubtree = structuredClone(populated);

  expect(main.selectObject(group!.id)).toBe(true);
  await idle();
  await main.removeSelection();
  expect(objectById(main.document.value.root, group!.id)).toBeUndefined();
  expect(main.workspace.value.selection).toEqual([]);
  expect(main.committed.value!.generation.update).toBe(tick);
  main.undo();
  await idle();
  expect(objectById(main.document.value.root, group!.id)).toEqual(originalSubtree);
  expect(main.committed.value!.generation.update).toBe(tick);
  main.redo();
  await idle();
  expect(objectById(main.document.value.root, group!.id)).toBeUndefined();
});

test('structural rejection preserves history and exact custom-code grants', async () => {
  const main = await setup();
  const original = firstLivingSource();
  const target = original.id;
  const code = '(x, y, t) => Math.exp(-x*x-y*y)';
  await main.edit(
    [{ kind: 'patch-scalar-influence', targets: [target], patch: { formula: 'custom', customCode: code } }],
    true,
  );
  const before = main.document.value;
  const permissions = new Map(main.activatedCustomCode.value);
  expect(permissions.get(target)).toBe(code);
  expect(main.selectObject(target)).toBe(true);
  await idle();

  boundary.rejectEdit = true;
  await expect(main.removeSelection()).rejects.toThrow('Field candidate rejected');
  expect(main.document.value).toBe(before);
  expect(main.activatedCustomCode.value).toEqual(permissions);
  expect(main.canUndo).toBe(true);

  main.undo();
  await idle();
  const restored = firstLivingSource();
  expect(restored.kind).toBe('field');
  if (restored.kind !== 'field') {
    throw Error('Expected the original scalar source');
  }
  expect(restored).toEqual(original);
  expect(main.canRedo).toBe(true);
});

test('successful structural deletion prunes a grant and Undo restores only its exact approved code', async () => {
  const main = await setup();
  const target = firstLivingSource().id;
  const code = '(x, y, t) => Math.exp(-x*x-y*y)';
  await main.edit(
    [{ kind: 'patch-scalar-influence', targets: [target], patch: { formula: 'custom', customCode: code } }],
    true,
  );
  expect(main.selectObject(target)).toBe(true);
  await idle();
  await main.removeSelection();
  expect(main.activatedCustomCode.value.has(target)).toBe(false);
  main.undo();
  await idle();
  expect(objectById(main.document.value.root, target)).toMatchObject({
    kind: 'field',
    producer: { kind: 'influence', formula: 'custom', code },
  });
  expect(boundary.editGrants.at(-1)).toEqual([{ id: target, code }]);
  expect(main.activatedCustomCode.value.get(target)).toBe(code);
  main.redo();
  await idle();
  expect(main.activatedCustomCode.value.has(target)).toBe(false);
});

async function orbitalScene() {
  const initial = initialMainRecipe('orbital-superposition');
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  controller = withDisplay(new MainController({} as HTMLCanvasElement, initial));
  await controller.ready;
  await idle();
  return controller;
}
const group = (main: MainController, id: string) =>
  objectById(main.document.value.root, id) as FieldGroupDefinition;

test('Flow groups and leaves use ordinary Living edits without a scalar aggregate', async () => {
  const initial = initialMainRecipe('field-vortex');
  const initialLiving = objectById(initial.document.root, '$living') as FieldGroupDefinition,
    formerScalarGroup = initialLiving.children[0] as FieldGroupDefinition;
  initial.document = {
    ...initial.document,
    root: {
      ...initial.document.root,
      children: initial.document.root.children.map((node) =>
        node.id === '$living' ? { ...initialLiving, children: [...formerScalarGroup.children] } : node,
      ),
    },
  };
  initial.workspace = {
    ...initial.workspace,
    experiments: { ...initial.workspace.experiments, scalarAggregate: null },
    playback: { playing: false, speed: 1 },
  };
  controller = withDisplay(new MainController({} as HTMLCanvasElement, initial));
  await controller.ready;
  await idle();
  const main = controller,
    livingId = '$living';

  expect(main.workspace.value.experiments.scalarAggregate).toBeNull();
  expect(main.canAddInto('flow')).toBe(false);
  expect(main.addRefusal('flow')).toBe('Flow needs a Flow group first');
  expect(main.canAddFlowGroup()).toBe(true);
  await expect(main.addSource('flow')).rejects.toThrow('Flow needs a Flow group first');

  await pumped(main, main.addFlowGroup());
  const rootSum = group(main, livingId).children.find(
    (node) => node.kind === 'group' && node.aggregate?.kind === 'velocity-sum',
  );
  expect(rootSum).toMatchObject({ kind: 'group', aggregate: { kind: 'velocity-sum' }, children: [] });
  expect(main.selectObject(rootSum!.id)).toBe(true);
  await idle();
  await pumped(main, main.addFlowGroup());
  const nested = group(main, rootSum!.id).children[0] as FieldGroupDefinition;
  expect(nested).toMatchObject({ kind: 'group', aggregate: { kind: 'velocity-sum' }, children: [] });
  expect(main.selectObject(nested.id)).toBe(true);
  await idle();
  await main.addSource('flow');
  expect(group(main, nested.id).children[0]).toMatchObject({
    kind: 'vector-field',
    name: 'Flow',
    producer: { kind: 'velocity', kernel: 'uniform' },
  });

  const choices = outputChoices([group(main, nested.id)]);
  expect(choices.map(({ label }) => label)).toEqual([
    'Flow group · velocity',
    'Flow group · speed',
    'Flow group · divergence',
    'Flow group · curl',
  ]);
  main.handle({ kind: 'select-output', views: [0], output: choices[0].output });
  await idle();
  expect(activeView(main.workspace.value, 0)?.subject).toEqual(choices[0].output);

  main.undo();
  await idle();
  expect(group(main, nested.id).children).toHaveLength(0);
  main.handle({ kind: 'select-output', views: [0], output: activeView(initial.workspace, 0)!.subject });
  await idle();
  main.undo();
  await idle();
  expect(objectById(main.document.value.root, nested.id)).toBeUndefined();
  main.undo();
  await idle();
  expect(objectById(main.document.value.root, rootSum!.id)).toBeUndefined();
  main.redo();
  await idle();
  expect(group(main, '$living').children).toContainEqual(expect.objectContaining({ id: rootSum!.id }));
});

test('in an orbital scene a charge has no group: the type is refused and nothing is created', async () => {
  const main = await orbitalScene();
  const before = main.document.value;
  expect(main.canAddInto('blob')).toBe(false);
  expect(main.canAddInto('circle')).toBe(false);
  await expect(main.addSource()).rejects.toThrow('No group takes Source');
  expect(main.document.value).toBe(before);
  expect(main.canUndo).toBe(false);
});

test('a new orbital lands in the amplitude group at the neighbour scale and Undo removes it', async () => {
  const main = await orbitalScene();
  expect(main.canAddInto('orbital-2p')).toBe(true);
  await main.addSource('orbital-2p');
  const orbitals = group(main, 'orbital-superposition').children;
  expect(orbitals.map((child) => child.id)).toEqual(['orbital-wavefunction', 'source-1']);
  expect(orbitals[1]).toMatchObject({
    kind: 'complex-field',
    name: '2p orbital',
    frame: { x: 0.5, y: 0.5, size: 1 },
    producer: {
      kind: 'orbital',
      terms: [{ n: 2, l: 1, m: 0, coefficient: [1, 0] }],
      orientation: [
        [1, 0, 0],
        [0, 0, -1],
        [0, 1, 0],
      ],
      slice: { bohrPerLocalUnit: 5 },
    },
  });
  expect(group(main, 'orbital-density').aggregate?.childOutputs).toEqual({
    'orbital-superposition': { output: 'amplitude', derive: [{ op: 'density' }] },
  });
  main.undo();
  await idle();
  expect(group(main, 'orbital-superposition').children).toHaveLength(1);
});

test('emitters use enabled grid consumers, while Ideal waves need an exact group consumer', async () => {
  const initial = initialMainRecipe('grid-glass-lens');
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  controller = withDisplay(new MainController({} as HTMLCanvasElement, initial));
  await controller.ready;
  await idle();
  const main = controller;
  expect(main.canAddInto('emitter')).toBe(true);
  expect(main.canAddInto('idealWave')).toBe(false);
  await main.addSource('emitter', { x: 0.3, y: 0.4 });
  const emitters = group(main, 'grid-glass-lens-emitters');
  expect(emitters.children.at(-1)).toMatchObject({
    kind: 'complex-field',
    name: 'Emitter',
    frame: { x: 0.3, y: 0.4 },
    producer: {
      kind: 'emitter',
      waveform: { kind: 'steady' },
      frequency: 2.5,
      amplitude: [0.25, 0],
      phaseRate: 0,
      detail: expect.any(Number),
    },
  });
  main.undo();
  await idle();
  expect(group(main, 'grid-glass-lens-emitters').children).toHaveLength(25);
  await main.edit([{ kind: 'set-enabled', targets: ['grid-glass-lens-grid'], enabled: false }], true);
  expect(main.canAddInto('emitter')).toBe(false);
  await main.edit([{ kind: 'set-enabled', targets: ['grid-glass-lens-grid'], enabled: true }], true);
  await main.edit([{ kind: 'set-enabled', targets: ['$living'], enabled: false }], true);
  expect(main.canAddInto('emitter')).toBe(false);
  main.dispose();

  const exactInitial = initialMainRecipe('optical-vortices');
  exactInitial.workspace = { ...exactInitial.workspace, playback: { playing: false, speed: 1 } };
  controller = withDisplay(new MainController({} as HTMLCanvasElement, exactInitial));
  await controller.ready;
  await idle();
  const exact = controller;
  expect(exact.canAddInto('idealWave')).toBe(true);
  await exact.addSource('idealWave');
  expect(group(exact, 'optical-vortices-waves').children.at(-1)).toMatchObject({
    kind: 'complex-field',
    name: 'Ideal wave',
    producer: {
      kind: 'complex-wave',
      geometry: 'plane',
      coefficient: [0.25, 0],
      wavenumber: (2 * Math.PI) / 0.1,
      angularFrequency: 2 * Math.PI * 2.5,
    },
  });
  exact.undo();
  await idle();
  expect(group(exact, 'optical-vortices-waves').children).toHaveLength(3);
  await exact.edit([{ kind: 'set-enabled', targets: ['optical-vortices-density'], enabled: false }], true);
  expect(exact.canAddInto('idealWave')).toBe(false);
});

test('wave placement honors independent exact views and selected-group precedence', async () => {
  const initial = initialMainRecipe('optical-vortices');
  const source = objectById(initial.document.root, 'optical-vortices-waves') as FieldGroupDefinition;
  const second: FieldGroupDefinition = {
    ...source,
    id: 'second-waves',
    name: 'Second plane waves',
    children: source.children.map((child) => ({ ...child, id: `second-${child.id}` })),
  };
  initial.document = {
    ...initial.document,
    root: {
      ...initial.document.root,
      children: initial.document.root.children.map((node) =>
        node.id === '$living' && node.kind === 'group'
          ? { ...node, children: [...node.children, second] }
          : node,
      ),
    },
  };
  const priorViews = initial.workspace.modes.living.views;
  initial.workspace = {
    ...initial.workspace,
    playback: { playing: false, speed: 1 },
    selection: [],
    modes: {
      ...initial.workspace.modes,
      living: {
        ...initial.workspace.modes.living,
        views: [
          ...priorViews,
          { ...priorViews[0], id: 1, subject: { object: 'second-waves', output: 'amplitude' } },
        ],
      },
    },
  };
  controller = withDisplay(new MainController({} as HTMLCanvasElement, initial));
  await controller.ready;
  await idle();
  const main = controller;
  await main.addSource('idealWave');
  expect(group(main, 'optical-vortices-waves').children.at(-1)?.name).toBe('Ideal wave');
  main.undo();
  await idle();
  expect(main.selectObject('second-waves')).toBe(true);
  await idle();
  await main.addSource('idealWave');
  expect(group(main, 'second-waves').children.at(-1)?.name).toBe('Ideal wave');
});

test('an orbital added with the density sum selected goes there read as density', async () => {
  const main = await orbitalScene();
  expect(main.selectObject('orbital-density')).toBe(true);
  await idle();
  await main.addSource('orbital-1s');
  const sum = group(main, 'orbital-density');
  expect(sum.children.map((child) => child.id)).toEqual(['orbital-superposition', 'source-1']);
  expect(sum.aggregate?.childOutputs?.['source-1']).toEqual({
    output: 'amplitude',
    derive: [{ op: 'density' }],
  });
});

test('Add group copies its parent kind: a sum of its units, or an amplitude group under an amplitude group', async () => {
  const main = await orbitalScene();
  await main.addGroup();
  expect(group(main, 'group-1')).toMatchObject({
    aggregate: { kind: 'scalar', method: 'sum', units: 'a0^-3' },
  });
  expect(main.selectObject('orbital-superposition')).toBe(true);
  await idle();
  await main.addGroup();
  expect(group(main, 'group-2')).toMatchObject({
    aggregate: { kind: 'coherent-amplitude', units: 'a0^-3/2' },
  });
  expect(group(main, 'orbital-superposition').children.map((child) => child.id)).toContain('group-2');
});

test('structural acceptance retains a newer camera intent and dormant Painted history', async () => {
  const main = await setup();
  main.handle({ kind: 'experiment', mode: 'painted' });
  main.handle({ kind: 'tool', tool: 'edit' });
  main.handle({ kind: 'brush', value: 0.375 });
  await idle();
  expect(main.beginPaint({ x: 0, y: 0 })).toBe(true);
  await main.endPaint({ x: 0, y: 0 });
  main.handle({ kind: 'experiment', mode: 'living' });
  await idle();

  let release!: () => void;
  boundary.editFlags.length = 0;
  boundary.holdEdit = new Promise<void>((resolve) => {
    release = resolve;
  });
  const addition = main.addSource();
  await frames(() => expect(boundary.editFlags.length).toBeGreaterThan(0));
  main.handle({ kind: 'zoom', value: 1.7 });
  release();
  await addition;
  boundary.holdEdit = undefined;
  await idle();
  expect(main.workspace.value.camera.zoom).toBe(1.7);

  main.handle({ kind: 'experiment', mode: 'painted' });
  await idle();
  expect(main.canUndo).toBe(true);
  main.undo();
  await idle();
  expect(
    main.document.value.root.children.find((node) => node.id === main.workspace.value.experiments.painted),
  ).toMatchObject({ producer: { kind: 'painted', values: [1, 0, 0, 1] } });
});

// Auto remembers (fx-ziiy): it re-fits to the field once an edit is finished, never mid-gesture.
const snaps = () => boundary.workspaceSnaps.filter((snap) => snap !== undefined);
test('Auto re-fits after a finished edit, once, and never while a gesture is open', async () => {
  const controller = await setup(true);
  const living = controller.document.value.root.children.find(
    (node) => node.id === '$living',
  ) as FieldGroupDefinition;
  const target = (living.children[0] as FieldGroupDefinition).children[0].id;
  const gain = (value: number) => [
    { kind: 'patch-scalar-values' as const, targets: [target], patch: { gain: value } },
  ];
  await idle();
  expect(snaps()).toEqual([]);
  controller.beginPropertyGesture('gain', 'Gain');
  await controller.edit(gain(1.1));
  await controller.edit(gain(1.2));
  await idle();
  expect(snaps()).toEqual([]);
  controller.endPropertyGesture();
  await idle();
  expect(snaps()).toEqual(['all']);
  await idle();
  expect(snaps()).toEqual(['all']);
  // An edit outside a gesture is finished when it lands.
  await controller.edit(gain(1.3));
  await idle();
  expect(snaps()).toEqual(['all', 'all']);
});

test('Auto re-fits after an added source and after Fit colors now, for the named view only', async () => {
  const controller = await setup(true);
  await idle();
  const added = controller.addSource();
  await idle();
  await added;
  await idle();
  expect(boundary.workspaceSnaps.filter((snap) => snap !== undefined)).toEqual(['all']);
  const channel = channelOf(controller, 0);
  controller.handle({ kind: 'fit-colors', views: [0] });
  await idle();
  expect(boundary.workspaceSnaps.at(-1)).toEqual([channel]);
  await idle();
  expect(boundary.workspaceSnaps.filter((snap) => snap !== undefined)).toHaveLength(2);
});

test('a scene load re-fits through its replacement alone, with no extra snap', async () => {
  const controller = await setup(true);
  controller.handle({ kind: 'scene', id: 'standing-waves' });
  await idle();
  await idle();
  expect(boundary.workspaceSnaps.filter((snap) => snap !== undefined)).toEqual([]);
});

/** The fast-forward key: a clock for the press length, fake timers for the burst. */
async function boostSetup() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  let clock = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  const controller = await setup();
  controller.handle({ kind: 'playing', value: true });
  return {
    controller,
    press: () => controller.boostPress(),
    release: (heldMs: number) => {
      clock += heldMs;
      controller.boostRelease();
    },
  };
}
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test('a tap boosts at press and continues as a burst that then returns to the saved Speed', async () => {
  const { controller, press, release } = await boostSetup();
  expect(controller.boost.value).toBeNull();
  press();
  expect(controller.boost.value).toBe(100);
  release(100);
  vi.advanceTimersByTime(4900);
  expect(controller.boost.value).toBe(100);
  vi.advanceTimersByTime(200);
  expect(controller.boost.value).toBeNull();
  expect(controller.workspace.value.playback.speed).toBe(1);
});

test('a hold boosts until release, and a changed hold threshold and burst length apply', async () => {
  const { controller, press, release } = await boostSetup();
  press();
  release(450);
  expect(controller.boost.value).toBeNull();
  controller.setFastForward({ holdSeconds: 1, burstSeconds: 2 });
  press();
  release(450);
  expect(controller.boost.value).toBe(100);
  vi.advanceTimersByTime(2100);
  expect(controller.boost.value).toBeNull();
});

test('a press during a burst ends it at release, tap or hold', async () => {
  const { controller, press, release } = await boostSetup();
  press();
  release(100);
  vi.advanceTimersByTime(1000);
  press();
  expect(controller.boost.value).toBe(100);
  release(50);
  expect(controller.boost.value).toBeNull();
  vi.advanceTimersByTime(10_000);
  expect(controller.boost.value).toBeNull();
  // A hold outlasting the burst's end stays boosted until release.
  press();
  release(100);
  vi.advanceTimersByTime(1000);
  press();
  vi.advanceTimersByTime(5000);
  expect(controller.boost.value).toBe(100);
  release(1000);
  expect(controller.boost.value).toBeNull();
});

test('blur ends a held press but not a running burst; dragging Speed ends it and keeps the dragged value', async () => {
  const { controller, press, release } = await boostSetup();
  // A short press lost to blur starts no burst.
  press();
  controller.boostCancel();
  expect(controller.boost.value).toBeNull();
  release(10);
  expect(controller.boost.value).toBeNull();
  press();
  release(10);
  controller.boostCancel();
  expect(controller.boost.value).toBe(100);
  vi.advanceTimersByTime(4900);
  expect(controller.boost.value).toBe(100);
  vi.advanceTimersByTime(200);
  expect(controller.boost.value).toBeNull();
  // A press during a burst, cut by blur, leaves the burst's original end.
  press();
  release(10);
  vi.advanceTimersByTime(2000);
  press();
  controller.boostCancel();
  expect(controller.boost.value).toBe(100);
  vi.advanceTimersByTime(2900);
  expect(controller.boost.value).toBe(100);
  vi.advanceTimersByTime(200);
  expect(controller.boost.value).toBeNull();
  press();
  release(10);
  controller.handle({ kind: 'speed', value: 3 });
  expect(controller.boost.value).toBeNull();
  vi.advanceTimersByTime(10_000);
  expect(controller.workspace.value.playback.speed).toBe(3);
  press();
  controller.handle({ kind: 'speed', value: 2 });
  expect(controller.boost.value).toBeNull();
  release(10);
  expect(controller.boost.value).toBeNull();
});

test('the boost runs the frame loop at 100 and is never in a saved workspace', async () => {
  const { controller, press, release } = await boostSetup();
  let now = 1000;
  await tick(now);
  press();
  expect(controller.snapshotForRecipe().workspace.playback.speed).toBe(1);
  await tick(now);
  const start = boundary.time;
  for (let frame = 0; frame < 10; frame++) {
    now += 20;
    await tick(now);
  }
  expect(boundary.time - start).toBeCloseTo(0.2 * 100, 6);
  release(1000);
  const held = boundary.time;
  now += 20;
  await tick(now);
  expect(boundary.time - held).toBeCloseTo(0.02, 6);
  expect(controller.snapshotForRecipe().workspace.playback.speed).toBe(1);
});

test('a halted grid stays in the notice until Restart, which reaches the session on the next pass', async () => {
  const controller = await setup();
  boundary.gridInputs.length = 0;
  boundary.onEvent?.({ kind: 'grid-halted', id: 'pond' });
  expect([...controller.haltedGrids.value]).toEqual(['pond']);
  controller.restartGrid('pond');
  expect(controller.haltedGrids.value.size).toBe(0);
  await idle();
  expect(boundary.gridInputs).toEqual([{ id: 'pond', restart: true }]);
});

test('Restart time reaches the session once on the next pass, and Loop is saved with the playback', async () => {
  const controller = await setup();
  boundary.restartTimes = 0;
  controller.handle({ kind: 'restart-time' });
  await idle();
  await idle();
  expect(boundary.restartTimes).toBe(1);
  controller.handle({ kind: 'loop', value: 12 });
  expect(controller.snapshotForRecipe().workspace.playback.loop).toBe(12);
});

test('a removed object and a scene load drop halted grids, so Undo or a new scene shows no stale notice', async () => {
  const controller = await setup();
  const living = controller.document.value.root.children.find(
    (node) => node.id === '$living',
  ) as FieldGroupDefinition;
  // Any removed id leaves the halted set; a real grid is removed the same way.
  const [first] = (living.children[0] as FieldGroupDefinition).children;
  boundary.onEvent?.({ kind: 'grid-halted', id: first.id });
  boundary.onEvent?.({ kind: 'grid-halted', id: 'pond' });
  controller.selectObject(first.id);
  await controller.removeSelection();
  expect([...controller.haltedGrids.value]).toEqual(['pond']);
  controller.handle({ kind: 'scene', id: 'droplets' });
  await idle();
  expect(controller.haltedGrids.value.size).toBe(0);
});

test('overlapping scene replacements capture and publish only the original departure', async () => {
  const controller = await setup();
  const original = controller.slotSetup();
  controller.setDisplay({ ...controller.display.value, morphSeconds: 1 });
  controller.morphOverlay = { style: {}, dataset: {} } as HTMLCanvasElement;
  const left: (typeof original)[] = [];
  controller.onLeave = (setup) => left.push(setup);
  let release!: () => void;
  boundary.holdReplacement = new Promise<void>((resolve) => {
    release = resolve;
  });
  const first = initialMainRecipe('grid-poisson-capacitor');
  const last = initialMainRecipe('waves');
  controller.replace(first.document, first.workspace);
  await frames(() => expect(boundary.replacements).toBe(2));
  controller.replace(last.document, last.workspace);
  release();
  await idle();
  expect(boundary.replacements).toBe(3);
  expect(boundary.captures).toBe(1);
  expect(left).toEqual([original]);
  expect(controller.document.value).toEqual(last.document);
});

test('an edit answered "compiling" is rejected, not kept, when a replacement arrives meanwhile', async () => {
  const controller = await setup();
  const living = controller.document.value.root.children.find(
    (node) => node.id === '$living',
  ) as FieldGroupDefinition;
  const target = (living.children[0] as FieldGroupDefinition).children[0].id;
  boundary.compileEdit = true;
  let release!: () => void;
  boundary.holdEdit = new Promise<void>((resolve) => {
    release = resolve;
  });
  const edited = controller.edit([{ kind: 'patch-scalar-values', targets: [target], patch: { gain: 1.1 } }]);
  const rejected = expect(edited).rejects.toThrow('Scene replaced');
  await frames(() => expect(controller.busy.value).toBe(true));
  controller.replace(controller.document.value, controller.workspace.value);
  release();
  await rejected;
  boundary.compileEdit = false;
  boundary.holdEdit = undefined;
  await idle();
  // The old edit never runs on the new scene.
  expect(boundary.editFlags).toHaveLength(0);
  expect(controller.canUndo).toBe(false);
});
