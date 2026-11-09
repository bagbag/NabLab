import { expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../app/main-controller';
import type { FieldRef, ScalarSelection } from '../model/field-output';
import { decodeFieldRecipe, encodeFieldRecipe } from '../model/field-recipe';
import {
  activeViews,
  copyViewBinding,
  defaultScalarPolicy,
  editedScalarPolicy,
  withActiveExperiment,
  withAddedView,
  withArtContourMode,
  withBrushValue,
  withFittedCamera,
  withFittedThreshold,
  withPlaying,
  withReferencePhase,
  withRetainedViews,
  withSelectedOutput,
  withTool,
  withViewAppearance,
  withViewLookChanges,
  withViewPolicy,
  withViewSamples,
  withViewXray,
  withZoom,
  type MainWorkspace,
  type WorkspaceView,
} from '../model/field-workspace';

const base: MainWorkspace = initialMainRecipe().workspace;
const a = base.modes.living.views[0];
const output = a.binding.output as FieldRef<ScalarSelection>;
const other: FieldRef<ScalarSelection> = { ...output, object: 'other' };

/** A and B, B showing `other` with its own threshold. */
function twoViews(): MainWorkspace {
  const added = withAddedView(base, a.id)!;
  return withViewPolicy(withSelectedOutput(added.workspace, [added.id], other), [added.id], (view) => ({
    ...view.binding.policy,
    threshold: 0.2,
  }));
}
const view = (workspace: MainWorkspace, index: number): WorkspaceView => activeViews(workspace)[index];

test('switching experiment clears selection and probes', () => {
  const busy: MainWorkspace = {
    ...base,
    selection: ['x'],
    probes: { point: { view: a.id, position: [0.5, 0.5] }, line: null, recording: true },
  };
  const next = withActiveExperiment(busy, 'painted');
  expect(next.experiments.active).toBe('painted');
  expect(next.selection).toEqual([]);
  expect(next.probes).toEqual({ point: null, line: null, recording: false });
});

test('scalar settings rewrite only their own field', () => {
  expect(withPlaying(base, false).playback).toEqual({ ...base.playback, playing: false });
  expect(withTool(base, 'edit').tool).toBe('edit');
  expect(withZoom(base, 3).camera).toEqual({ ...base.camera, zoom: 3 });
  expect(withFittedCamera({ ...base, camera: { x: 9, y: 9, zoom: 9 } }).camera).toEqual({
    x: 0.5,
    y: 0.5,
    zoom: 1,
  });
  expect(withBrushValue(base, 0.25).modes.painted.brushValue).toBe(0.25);
  expect(withBrushValue(base, 0.25).modes.living).toBe(base.modes.living);
});

test('an added view copies its source with a fresh id, the other contour mode and its X-ray (fx-1js28)', () => {
  const rayed = withViewXray(base, [a.id], true);
  const added = withAddedView(rayed, a.id)!;
  expect(added.id).toBe(a.id + 1);
  const b = view(added.workspace, 1);
  expect(b).toMatchObject({ id: added.id, look: a.look, lookId: a.lookId, samples: a.samples, xray: true });
  expect(b.binding).toMatchObject({ kind: 'scalar', output, contourMode: 'marching-squares' });
  const lined = withArtContourMode(base, [a.id], 'marching-squares');
  expect(view(withAddedView(lined, a.id)!.workspace, 1).binding).toMatchObject({ contourMode: 'field' });
  expect(withAddedView(base, 99)).toBeUndefined();
});

test('the art contour mode applies to the targeted view only and survives a copy', () => {
  const two = twoViews(),
    b = view(two, 1);
  const next = withArtContourMode(two, [b.id], 'field');
  expect(view(next, 0).binding).not.toHaveProperty('contourMode');
  expect(view(next, 1).binding).toMatchObject({ contourMode: 'field' });
  expect(copyViewBinding(view(next, 1).binding)).toMatchObject({ contourMode: 'field' });
});

test('each view keeps its own policy, and a new output starts at Auto (fx-fztbj)', () => {
  const pinned = withViewPolicy(base, [a.id], (v) => ({
    ...v.binding.policy,
    threshold: 0.9,
    autoThreshold: false,
  }));
  const switched = withSelectedOutput(pinned, [a.id], other);
  expect(view(switched, 0).binding).toMatchObject({ output: other, policy: defaultScalarPolicy() });
  // Switching back does not restore the typed threshold.
  expect(view(withSelectedOutput(switched, [a.id], output), 0).binding).toMatchObject({
    policy: defaultScalarPolicy(),
  });
  expect(withSelectedOutput(pinned, [a.id], output)).toBe(pinned);
});

test('an output change keeps the contour mode and drops the inspected cell on that view', () => {
  const lined = withArtContourMode(base, [a.id], 'marching-squares');
  const inspected: MainWorkspace = {
    ...lined,
    modes: { ...lined.modes, living: { ...lined.modes.living, inspectedCell: { view: a.id, cell: [1, 2] } } },
  };
  const next = withSelectedOutput(inspected, [a.id], other);
  expect(view(next, 0).binding).toMatchObject({ contourMode: 'marching-squares' });
  expect(next.modes.living.inspectedCell).toBeNull();
});

test('a policy edit under All reaches every scalar view over what each shows (fx-94gme)', () => {
  const two = twoViews(),
    targets = activeViews(two).map((v) => v.id);
  const next = withViewPolicy(two, targets, (v) => editedScalarPolicy(v.binding.policy, { threshold: 0.7 }));
  expect(view(next, 0).binding).toMatchObject({ output, policy: { threshold: 0.7 } });
  expect(view(next, 1).binding).toMatchObject({ output: other, policy: { threshold: 0.7 } });
});

test('ticking Auto resumes the range too; unticking freezes an Auto range', () => {
  const policy = { ...defaultScalarPolicy(), autoThreshold: false, rangeMode: 'manual' as const };
  expect(editedScalarPolicy(policy, { autoThreshold: true })).toMatchObject({
    autoThreshold: true,
    rangeMode: 'auto',
  });
  expect(editedScalarPolicy(defaultScalarPolicy(), { autoThreshold: false })).toMatchObject({
    rangeMode: 'manual',
  });
  expect(editedScalarPolicy(policy, { rangeMode: 'auto' })).toMatchObject({ autoThreshold: true });
});

test('fitting a threshold switches each targeted scalar view to Auto', () => {
  const pinned = withViewPolicy(base, [a.id], (v) => ({
    ...v.binding.policy,
    rangeMode: 'manual',
    autoThreshold: false,
  }));
  expect(view(withFittedThreshold(pinned, [a.id]), 0).binding).toMatchObject({
    policy: { rangeMode: 'auto', autoThreshold: true },
  });
  expect(withFittedThreshold(pinned, [99])).toBe(pinned);
});

test('a Look edit under All sends only the changed keys, so views keep what they differ in', () => {
  const two = twoViews(),
    b = view(two, 1);
  const differing = withViewLookChanges(two, [b.id], { palette: 'magma', overlays: { grid: true } });
  const next = withViewLookChanges(differing, [a.id, b.id], { brightness: 1.5, overlays: { values: true } });
  expect(view(next, 0)).toMatchObject({
    lookId: 'custom',
    look: { brightness: 1.5, palette: a.look.palette },
  });
  expect(view(next, 0).look.overlays).toEqual({ ...a.look.overlays, values: true });
  expect(view(next, 1).look).toMatchObject({ brightness: 1.5, palette: 'magma' });
  expect(view(next, 1).look.overlays).toEqual({ ...a.look.overlays, grid: true, values: true });
});

test('an appearance edit reaches its own family and keeps the other keys per view', () => {
  const flow: FieldRef = { object: 'flow', kind: 'vector', output: 'velocity', meaning: 'velocity' };
  const two = twoViews(),
    b = view(two, 1);
  const flows = withSelectedOutput(two, [a.id, b.id], flow);
  const tinted = withViewAppearance(flows, [b.id], { arrowColor: '#ff0000' });
  const next = withViewAppearance(tinted, [a.id, b.id], { arrows: false });
  expect(view(next, 0).binding).toMatchObject({ appearance: { arrows: false, arrowColor: '#75f1d1' } });
  expect(view(next, 1).binding).toMatchObject({ appearance: { arrows: false, arrowColor: '#ff0000' } });
  expect(withViewAppearance(base, [a.id], { arrows: false })).toBe(base);
});

test("a view's density edit clears a scene's density for every view (fx-wlm0i)", () => {
  const lab = initialMainRecipe('contour-lab').workspace;
  expect(lab.analysisPresetOverride).toBeDefined();
  const next = withViewSamples(lab, [lab.modes.living.views[0].id], 96);
  expect(next.analysisPresetOverride).toBeUndefined();
  expect(next.modes.living.views[0].samples).toBe(96);
});

test('removing a view drops its probes and inspected cell, and keeps the others (fx-k1geg)', () => {
  const two = twoViews(),
    b = view(two, 1);
  const busy: MainWorkspace = {
    ...two,
    modes: { ...two.modes, living: { ...two.modes.living, inspectedCell: { view: b.id, cell: [0, 0] } } },
    probes: {
      point: { view: b.id, position: [0.5, 0.5] },
      line: { view: a.id, start: [0, 0], end: [1, 1] },
      recording: true,
    },
  };
  const next = withRetainedViews(busy, [a.id]);
  expect(activeViews(next).map((v) => v.id)).toEqual([a.id]);
  expect(next.modes.living.inspectedCell).toBeNull();
  expect(next.probes).toEqual({ point: null, line: busy.probes.line, recording: false });
  expect(withRetainedViews(busy, [])).toBe(busy);
});

const signedAt = (object: string, referencePhase: number): FieldRef => ({
  object,
  kind: 'scalar',
  output: 'amplitude',
  projection: { kind: 'signed-amplitude', referencePhase },
});

test("picking signed amplitude keeps that view's palette, and a phase change keeps a palette picked later", () => {
  const two = twoViews(),
    b = view(two, 1);
  const signed = withSelectedOutput(two, [b.id], signedAt('orb', 0));
  expect(view(signed, 1).look).toEqual(b.look);
  expect(view(signed, 1).lookId).toBe(b.lookId);
  expect(view(signed, 0)).toEqual(view(two, 0));
  const picked = withViewLookChanges(signed, [b.id], { palette: 'viridis' });
  const turned = withReferencePhase(picked, [b.id], Math.PI);
  expect(view(turned, 1).look.palette).toBe('viridis');
  // Density keeps its palette.
  const density: FieldRef = { ...signedAt('orb', 0), projection: { kind: 'density' } } as FieldRef;
  expect(view(withSelectedOutput(two, [b.id], density), 1).look.palette).toBe(b.look.palette);
});

test('the reference phase rewrites each signed view on its own object and keeps its policy and inspected cell', () => {
  const two = twoViews(),
    b = view(two, 1);
  const signed = withSelectedOutput(two, [b.id], signedAt('orb', 0));
  const pinned = withViewPolicy(signed, [b.id], (v) => ({
    ...v.binding.policy,
    threshold: 0.4,
    autoThreshold: false,
    rangeMode: 'manual',
  }));
  const inspected: MainWorkspace = {
    ...pinned,
    modes: {
      ...pinned.modes,
      living: { ...pinned.modes.living, inspectedCell: { view: b.id, cell: [1, 2] } },
    },
  };
  const next = withReferencePhase(inspected, [a.id, b.id], Math.PI);
  expect(view(next, 1).binding).toMatchObject({
    output: signedAt('orb', Math.PI),
    policy: { ...defaultScalarPolicy(), threshold: 0.4, autoThreshold: false, rangeMode: 'manual' },
  });
  expect(view(next, 0)).toBe(view(inspected, 0));
  expect(next.modes.living.inspectedCell).toEqual({ view: b.id, cell: [1, 2] });
  expect(withReferencePhase(next, [a.id, b.id], Math.PI)).toBe(next);
});

test('phase x density fits its density range by default, typed bounds turn fit off, and both survive a save', () => {
  const recipe = initialMainRecipe('orbital-superposition', 17),
    scene = recipe.workspace.modes.living.views[0];
  expect(scene.binding).toMatchObject({ kind: 'phase-density', densityFit: true });
  const amplitude: FieldRef = { object: 'orb', kind: 'complex', output: 'amplitude' };
  expect(view(withSelectedOutput(base, [a.id], amplitude), 0).binding).toMatchObject({ densityFit: true });
  const typed = withViewAppearance(recipe.workspace, [scene.id], {
    densityBounds: [0, 0.5],
    densityFit: false,
  });
  expect(view(typed, 0).binding).toMatchObject({ densityBounds: [0, 0.5], densityFit: false });
  expect(copyViewBinding(view(typed, 0).binding)).toEqual(view(typed, 0).binding);
  const decoded = decodeFieldRecipe(encodeFieldRecipe(recipe.document, typed));
  expect(view(decoded.workspace, 0).binding).toMatchObject({ densityFit: false });
});
