import { expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../app/main-controller';
import { fieldRefKey } from '../model/field-output';
import {
  copyViewBinding,
  withActiveExperiment,
  withBrushValue,
  withComparison,
  withArtContourMode,
  withComparisonShading,
  withEditedScalarPolicy,
  withFittedCamera,
  withFittedThreshold,
  withLookSettings,
  withPlaying,
  withSelectedOutput,
  withTool,
  withZoom,
  type MainWorkspace,
} from '../model/field-workspace';

const base: MainWorkspace = initialMainRecipe().workspace;
const living = base.modes.living;

test('switching experiment clears selection and probes', () => {
  const busy: MainWorkspace = {
    ...base,
    selection: ['x'],
    probes: { point: { output: living.primary.output, position: [0.5, 0.5] }, line: null, recording: true },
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

test("comparison opens with A's shading and the other contour mode, keeps a retained one and clears on disable", () => {
  const opened = withComparison(base, true).modes.living.comparison;
  expect(opened).toMatchObject({ kind: 'scalar', contourMode: 'marching-squares' });
  expect(opened).not.toHaveProperty('shadingOverride');
  const lined = withArtContourMode(base, 'marching-squares', 'primary');
  expect(withComparison(lined, true).modes.living.comparison).toMatchObject({ contourMode: 'field' });
  expect(withComparison(withComparison(base, true), true).modes.living.comparison).toEqual(opened);
  expect(withComparison(withComparison(base, true), false).modes.living.comparison).toBeNull();
});

test('comparison shading is a no-op without a scalar comparison', () => {
  expect(withComparisonShading(base, 'mix')).toBe(base);
  expect(withComparisonShading(withComparison(base, true), 'mix').modes.living.comparison).toMatchObject({
    shadingOverride: 'mix',
  });
});

test('look settings replace the mode look and id', () => {
  const next = withLookSettings(base, 'living', { ...living.look, palette: 'magma' }, 'custom');
  expect(next.modes.living).toMatchObject({ lookId: 'custom', look: { palette: 'magma' } });
  expect(next.modes.painted).toBe(base.modes.painted);
});

test('an edited scalar policy keeps requested values for channels the UI only echoed', () => {
  const requested = { ...base.scalarPolicies[0], threshold: 0.2, bounds: { min: 0, max: 2 } };
  const workspace = { ...base, scalarPolicies: [requested] };
  const shown = [{ ...requested, threshold: 0.7, bounds: { min: 1, max: 3 } }];
  const echoed = withEditedScalarPolicy(workspace, shown, { ...shown[0], rangeMode: 'manual' });
  expect(echoed.scalarPolicies[0]).toMatchObject({
    rangeMode: 'manual',
    threshold: 0.2,
    bounds: { min: 0, max: 2 },
  });
  const edited = withEditedScalarPolicy(workspace, shown, { ...shown[0], threshold: 0.9 });
  expect(edited.scalarPolicies[0]).toMatchObject({ threshold: 0.9, bounds: { min: 0, max: 2 } });
  expect(withEditedScalarPolicy(workspace, [], shown[0])).toBe(workspace);
});

test('selecting a scalar output binds it and adds its default policy once', () => {
  const output = { ...base.scalarPolicies[0].output, object: 'other' };
  const next = withSelectedOutput(base, output);
  expect(next.modes.living.primary).toEqual({ kind: 'scalar', output });
  expect(next.modes.living.inspectedCell).toBeNull();
  expect(
    next.scalarPolicies.filter((policy) => fieldRefKey(policy.output) === fieldRefKey(output)),
  ).toHaveLength(1);
  expect(withSelectedOutput(next, output).scalarPolicies).toHaveLength(next.scalarPolicies.length);
});

test('fitting a threshold switches the policy to auto and ignores unknown outputs', () => {
  const policy = { ...base.scalarPolicies[0], rangeMode: 'manual' as const, autoThreshold: false };
  const workspace = { ...base, scalarPolicies: [policy] };
  expect(withFittedThreshold(workspace, policy.output).scalarPolicies[0]).toMatchObject({
    rangeMode: 'auto',
    autoThreshold: true,
  });
  expect(withFittedThreshold(workspace, { ...policy.output, object: 'missing' })).toBe(workspace);
});

test('the art contour mode applies to one side and survives a copy', () => {
  const split = withComparison(base, true);
  const next = withArtContourMode(split, 'marching-squares', 'comparison');
  const mode = next.modes[next.experiments.active];
  expect(mode.primary).not.toHaveProperty('contourMode');
  expect(mode.comparison).toMatchObject({ contourMode: 'marching-squares' });
  expect(copyViewBinding(mode.comparison!)).toMatchObject({ contourMode: 'marching-squares' });
  expect(withArtContourMode(next, 'field', 'primary').modes[next.experiments.active]).toMatchObject({
    primary: { contourMode: 'field' },
    comparison: { contourMode: 'marching-squares' },
  });
});
