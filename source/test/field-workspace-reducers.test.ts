import { expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../app/main-controller';
import { colorScaleOf, layerOf, passLook, scaleOf } from '../looks';
import type { FieldRef, ScalarSelection } from '../model/field-output';
import { decodeFieldRecipe, encodeFieldRecipe } from '../model/field-recipe';
import {
  activeViews,
  copyWorkspaceView,
  defaultScalarPolicy,
  drawnScalarReadings,
  editedScalarPolicy,
  subjectContourMode,
  subjectPolicy,
  viewThresholdQuantity,
  withActiveExperiment,
  withAddedView,
  withArtContourMode,
  withBrushValue,
  withFittedCamera,
  withPlaying,
  withReferencePhase,
  withRetainedViews,
  withSelectedOutput,
  withTool,
  withViewLookChanges,
  withViewPolicy,
  withViewSamples,
  withViewXray,
  withViewThresholdQuantity,
  withZoom,
  type MainWorkspace,
  type WorkspaceView,
} from '../model/field-workspace';
import { kindOf } from '../model/quantity';

const base: MainWorkspace = initialMainRecipe().workspace;
const a = base.modes.living.views[0];
const output = a.subject as FieldRef<ScalarSelection>;
const other: FieldRef<ScalarSelection> = { ...output, object: 'other' };

/** A and B, B showing `other` with its own threshold. */
function twoViews(): MainWorkspace {
  const added = withAddedView(base, a.id)!;
  return withViewPolicy(withSelectedOutput(added.workspace, [added.id], other), [added.id], (policy) => ({
    ...policy,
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

test('an added view is an exact source copy with a fresh id and its X-ray', () => {
  const rayed = withViewXray(base, [a.id], true);
  const added = withAddedView(rayed, a.id)!;
  expect(added.id).toBe(a.id + 1);
  const b = view(added.workspace, 1);
  const activated = view(rayed, 0);
  expect({ ...b, id: activated.id }).toEqual(activated);
  expect(layerOf(activated.look, 'analysis')).toMatchObject({ grid: true, points: true, values: true });
  const off = view(withViewXray(rayed, [a.id], false), 0);
  expect(off.xray).toBeUndefined();
  expect(off.look).toBe(activated.look);
  expect(b.subject).toEqual(output);
  expect(subjectContourMode(b)).toBe(subjectContourMode(activated));
  const lined = withArtContourMode(base, [a.id], 'marching-squares');
  expect(subjectContourMode(view(withAddedView(lined, a.id)!.workspace, 1))).toBe('marching-squares');
  expect(withAddedView(base, 99)).toBeUndefined();
});

test('an empty Analysis layer supplies no observable scalar', () => {
  const without = withViewLookChanges(base, [a.id], {
    layers: { field: null, contours: null, arrows: null, ribbons: null, caustics: null, analysis: null },
  });
  const empty = withViewLookChanges(without, [a.id], { layers: { analysis: {} } });
  expect(drawnScalarReadings(view(empty, 0))).toEqual([]);
  const grid = withViewLookChanges(empty, [a.id], { layers: { analysis: { grid: true } } });
  expect(drawnScalarReadings(view(grid, 0))).toEqual([a.subject]);
});

test('Wind Tunnel threshold choice is scoped to the view, survives a copy and falls back on layer removal', () => {
  const { document, workspace } = initialMainRecipe('grid-lbm-wind-tunnel');
  const wind = view(workspace, 0);
  const speed = viewThresholdQuantity(wind);
  expect(speed?.derive).toEqual([{ op: 'magnitude' }]);
  const pressure = layerOf(wind.look, 'contours')?.quantity as FieldRef;
  expect(pressure).toMatchObject({ name: 'pressure' });
  const withPressure = withViewThresholdQuantity(workspace, [wind.id], pressure);
  expect(viewThresholdQuantity(view(withPressure, 0))).toEqual(pressure);
  expect(copyWorkspaceView(view(withPressure, 0)).thresholdQuantity).toEqual(pressure);
  expect(
    decodeFieldRecipe(encodeFieldRecipe(document, withPressure)).workspace.modes.living.views[0]
      .thresholdQuantity,
  ).toEqual(pressure);
  const next = withViewLookChanges(withPressure, [wind.id], { layers: { contours: { hidden: true } } });
  expect(view(next, 0).thresholdQuantity).toBeUndefined();
  expect(viewThresholdQuantity(view(next, 0))).toEqual(speed);
});

test('the art contour mode applies to the targeted view only and survives a copy', () => {
  const two = twoViews(),
    b = view(two, 1);
  const next = withArtContourMode(two, [b.id], 'marching-squares');
  expect(view(next, 0).contourMode).toBeUndefined();
  expect(view(next, 1).contourMode).toBe('marching-squares');
  expect(copyWorkspaceView(view(next, 1)).contourMode).toBe('marching-squares');
  expect(subjectContourMode(view(withAddedView(next, b.id)!.workspace, 2))).toBe('marching-squares');
});

test('each view keeps its own policy, and a new output starts at Auto (fx-fztbj)', () => {
  const pinned = withViewPolicy(base, [a.id], (policy) => ({
    ...policy,
    threshold: 0.9,
    autoThreshold: false,
  }));
  expect(view(pinned, 0).policies).toHaveLength(1);
  const switched = withSelectedOutput(pinned, [a.id], other);
  expect(view(switched, 0).subject).toEqual(other);
  expect(view(switched, 0).policies).toEqual([]);
  expect(subjectPolicy(view(switched, 0))).toEqual(defaultScalarPolicy());
  // Switching back does not restore the typed threshold.
  expect(subjectPolicy(view(withSelectedOutput(switched, [a.id], output), 0))).toEqual(defaultScalarPolicy());
  expect(withSelectedOutput(pinned, [a.id], output)).toBe(pinned);
});

test('an output change keeps the contour mode and drops the inspected cell on that view', () => {
  const lined = withArtContourMode(base, [a.id], 'marching-squares');
  const inspected: MainWorkspace = {
    ...lined,
    modes: { ...lined.modes, living: { ...lined.modes.living, inspectedCell: { view: a.id, cell: [1, 2] } } },
  };
  const next = withSelectedOutput(inspected, [a.id], other);
  expect(view(next, 0).contourMode).toBe('marching-squares');
  expect(next.modes.living.inspectedCell).toBeNull();
});

test('a policy edit under All reaches every scalar view over what each shows (fx-94gme)', () => {
  const two = twoViews(),
    targets = activeViews(two).map((v) => v.id);
  const next = withViewPolicy(two, targets, (policy) => editedScalarPolicy(policy, { threshold: 0.7 }));
  expect(view(next, 0).subject).toEqual(output);
  expect(subjectPolicy(view(next, 0))).toMatchObject({ threshold: 0.7 });
  expect(view(next, 1).subject).toEqual(other);
  expect(subjectPolicy(view(next, 1))).toMatchObject({ threshold: 0.7 });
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

test('a Look edit under All sends only the changed keys, so views keep what they differ in', () => {
  const two = twoViews(),
    b = view(two, 1);
  const differing = withViewLookChanges(two, [b.id], {
    scale: { palette: 'magma' },
    layers: { analysis: { grid: true } },
  });
  const next = withViewLookChanges(differing, [a.id, b.id], {
    effects: { brightness: { value: 1.5 } },
    layers: { analysis: { values: true } },
  });
  expect(view(next, 0).lookId).toBe('custom');
  expect(view(next, 0).look.effects?.brightness?.value).toBe(1.5);
  expect(colorScaleOf(view(next, 0).look).palette).toBe(colorScaleOf(a.look).palette);
  expect(layerOf(view(next, 0).look, 'analysis')).toEqual({ kind: 'analysis', values: true });
  expect(view(next, 1).look.effects?.brightness?.value).toBe(1.5);
  expect(colorScaleOf(view(next, 1).look).palette).toBe('magma');
  expect(layerOf(view(next, 1).look, 'analysis')).toEqual({ kind: 'analysis', grid: true, values: true });
});

test('a Look edit on Flow views keeps the other keys per view', () => {
  const flow: FieldRef = { object: 'flow', output: 'velocity', meaning: 'velocity' };
  const two = twoViews(),
    b = view(two, 1);
  const flows = withSelectedOutput(two, [a.id, b.id], flow);
  const tinted = withViewLookChanges(flows, [b.id], { layers: { arrows: { color: '#ff0000' } } });
  const next = withViewLookChanges(tinted, [a.id, b.id], { layers: { arrows: { hidden: true } } });
  const arrows = (index: number) => layerOf(view(next, index).look, 'arrows');
  expect(arrows(0)).toEqual({ kind: 'arrows', hidden: true });
  expect(arrows(1)).toEqual({ kind: 'arrows', hidden: true, color: '#ff0000' });
  expect(passLook(view(next, 1).look, flow).flow!.appearance.arrows).toBe(false);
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
  output: 'amplitude',
  derive: [{ op: 'signed-amplitude', referencePhase }],
});

test("picking signed amplitude keeps that view's palette, and a phase change keeps a palette picked later", () => {
  const two = twoViews(),
    b = view(two, 1);
  const signed = withSelectedOutput(two, [b.id], signedAt('orb', 0));
  expect(view(signed, 1).look).toEqual(b.look);
  expect(view(signed, 1).lookId).toBe(b.lookId);
  expect(view(signed, 0)).toEqual(view(two, 0));
  const picked = withViewLookChanges(signed, [b.id], { scale: { palette: 'viridis' } });
  const turned = withReferencePhase(picked, [b.id], Math.PI);
  expect(colorScaleOf(view(turned, 1).look).palette).toBe('viridis');
  // Density keeps its palette.
  const density: FieldRef = { ...signedAt('orb', 0), derive: [{ op: 'density' }] } as FieldRef;
  expect(colorScaleOf(view(withSelectedOutput(two, [b.id], density), 1).look).palette).toBe(
    colorScaleOf(b.look).palette,
  );
});

test('the reference phase rewrites each signed view on its own object and keeps its policy and inspected cell', () => {
  const two = twoViews(),
    b = view(two, 1);
  const signed = withSelectedOutput(two, [b.id], signedAt('orb', 0));
  const pinned = withViewPolicy(signed, [b.id], (policy) => ({
    ...policy,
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
  expect(view(next, 1).subject).toEqual(signedAt('orb', Math.PI));
  expect(subjectPolicy(view(next, 1))).toMatchObject({
    ...defaultScalarPolicy(),
    threshold: 0.4,
    autoThreshold: false,
    rangeMode: 'manual',
  });
  expect(view(next, 0)).toBe(view(inspected, 0));
  expect(next.modes.living.inspectedCell).toEqual({ view: b.id, cell: [1, 2] });
  expect(withReferencePhase(next, [a.id, b.id], Math.PI)).toBe(next);
});

test('phase x density fits its density range by default, typed bounds turn fit off, and both survive a save', () => {
  const recipe = initialMainRecipe('orbital-superposition', 17),
    scene = recipe.workspace.modes.living.views[0];
  const phase = layerOf(scene.look, 'field')!.quantity;
  const weight = (look: typeof scene.look) => scaleOf(look, phase);
  expect(kindOf(scene.subject)).toBe('complex');
  expect(weight(scene.look)?.weightFit).not.toBe(false);
  const amplitude: FieldRef = { object: 'orb', output: 'amplitude' };
  const complex = view(withSelectedOutput(base, [a.id], amplitude), 0);
  expect(kindOf(complex.subject)).toBe('complex');
  // A heatmap Look moved onto a complex output colours its density (Q4); phase × density is the scene's own Look.
  expect(layerOf(complex.look, 'field')!.quantity).toEqual({ from: 'view', derive: [{ op: 'density' }] });
  expect(passLook(scene.look, scene.subject).phaseDensityFit).toBe(true);
  const typed = withViewLookChanges(recipe.workspace, [scene.id], {
    scale: { quantity: phase, weightBounds: [0, 0.5], weightFit: false },
  });
  expect(weight(view(typed, 0).look)).toMatchObject({ weightBounds: [0, 0.5], weightFit: false });
  expect(copyWorkspaceView(view(typed, 0))).toEqual(view(typed, 0));
  const decoded = decodeFieldRecipe(encodeFieldRecipe(recipe.document, typed));
  expect(weight(view(decoded.workspace, 0).look)).toMatchObject({ weightBounds: [0, 0.5], weightFit: false });
});
