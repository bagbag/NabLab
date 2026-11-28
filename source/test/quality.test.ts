import { expect, test } from 'vite-plus/test';

import { displayDefaults } from '../display';
import type { EmitterProducer } from '../model/complex-field';
import { defaultEmitterDetail } from '../model/emitter';
import { defaultSliceRate } from '../model/field-document';
import { defaultGridDefinition, gridSolverRows } from '../model/grid-field';
import {
  qualityDisplay,
  qualityEmitter,
  qualityGrid,
  qualityLabel,
  qualityPresets,
  qualityScenePreset,
  qualityTable,
  type QualityPreset,
  type QualityScope,
} from '../model/quality';

const grid = defaultGridDefinition('wave');
const emitterDefaults: EmitterProducer = {
  kind: 'emitter',
  waveform: { kind: 'steady' },
  frequency: 3,
  amplitude: [0.25, 0],
  phaseRate: 0,
  start: 0,
  detail: defaultEmitterDetail,
};
const defaults: QualityScope = {
  grids: [grid],
  emitters: [emitterDefaults],
  sliceRate: defaultSliceRate,
  display: displayDefaults,
  maxAnalysisCells: Infinity,
};
/** Every part of `scope` set to `preset`, as the section applies it. */
const applied = (preset: QualityPreset, scope = defaults): QualityScope => ({
  ...scope,
  grids: scope.grids.map((item) => qualityGrid(item, preset)),
  emitters: scope.emitters.map((item) => qualityEmitter(item, preset)),
  sliceRate: qualityTable.sliceRate[preset],
  display: qualityDisplay(scope.display, preset, scope.maxAnalysisCells),
});

test("Default is every setting's own default, and each preset's values stay in their settings' ranges", () => {
  const row = gridSolverRows.wave;
  expect(qualityTable.analysisCells.default).toBe(displayDefaults.analysisCells);
  expect(qualityTable.supersampling.default).toBe(displayDefaults.supersampling);
  expect(qualityTable.detail.default).toBe(defaultEmitterDetail);
  expect(qualityTable.grids.wave.timeStep.default).toBe(row.timeStep.initial);
  expect(qualityGrid(grid, 'default')).toEqual(grid);
  for (const preset of qualityPresets) {
    const set = qualityGrid(grid, preset);
    expect(set.timeStep).toBeGreaterThanOrEqual(row.timeStep.min);
    expect(set.timeStep).toBeLessThanOrEqual(row.timeStep.max);
    for (const setting of row.params) {
      expect(set.params[setting.key]).toBeGreaterThanOrEqual(setting.min);
      expect(set.params[setting.key]).toBeLessThanOrEqual(setting.max);
    }
    expect(Number.isInteger(qualityTable.detail[preset])).toBe(true);
  }
  // A preset sets only quality settings: size, extent, edges and the drop width stay the grid's.
  const custom = { ...grid, size: 256, edges: 'open' as const, params: { ...grid.params, dropWidth: 0.05 } };
  expect(qualityGrid(custom, 'fast')).toMatchObject({
    size: 256,
    edges: 'open',
    params: { dropWidth: 0.05 },
  });
  expect(qualityDisplay({ ...displayDefaults, hdr: true }, 'accurate', Infinity).hdr).toBe(true);
});

test('the label reads the preset every part matches, from current values', () => {
  expect(qualityScenePreset(defaults)).toBe('default');
  for (const preset of qualityPresets) {
    expect(qualityLabel(applied(preset), preset)).toEqual({ preset, differences: [] });
  }
  // With no grid/emitter/motion differences, Default is the unambiguous safe baseline.
  const bare = { ...defaults, grids: [], emitters: [] };
  expect(qualityScenePreset(applied('default', bare))).toBe('default');
});

test('the label retains the selected preset identity and lists changed settings for reapplication', () => {
  const fast = applied('fast');
  expect(qualityLabel({ ...fast, display: { ...fast.display, supersampling: 4 } }, 'fast')).toEqual({
    preset: 'fast',
    differences: ['Supersampling · here'],
  });
  expect(
    qualityLabel({ ...fast, display: { ...fast.display, analysisCells: 600_000 } }, 'fast').differences,
  ).toEqual(['Analysis cells · here']);
  expect(
    qualityLabel({ ...fast, emitters: [...fast.emitters, emitterDefaults] }, 'fast').differences,
  ).toEqual(['Emitter detail']);
  expect(qualityLabel({ ...fast, grids: [{ ...fast.grids[0], timeStep: 0.8 }] }, 'fast').differences).toEqual(
    ['wave grid time step'],
  );
  expect(qualityLabel({ ...fast, sliceRate: 240 }, 'fast').differences).toEqual(['Motion slices per second']);
  expect(qualityTable.sliceRate).toEqual({ fast: 60, default: defaultSliceRate, accurate: 960 });
  const averaging = { ...fast.grids[0], params: { ...fast.grids[0].params, averaging: 3 } };
  expect(qualityLabel({ ...fast, grids: [averaging] }, 'fast').differences).toEqual(['wave grid averaging']);
  const band = { ...fast.grids[0], params: { ...fast.grids[0].params, bandWidth: 2 } };
  expect(qualityLabel({ ...fast, grids: [band] }, 'fast').differences).toEqual(['wave grid band width']);
});

test("the device's cap bounds a preset's budget, so Accurate still reads Accurate on a small device", () => {
  const small = { ...defaults, maxAnalysisCells: 4_194_304 };
  const accurate = applied('accurate', small);
  expect(accurate.display.analysisCells).toBe(4_194_304);
  expect(qualityLabel(accurate, 'accurate')).toEqual({ preset: 'accurate', differences: [] });
  // Below every preset's budget, supersampling still separates them.
  const tiny = { ...defaults, maxAnalysisCells: 100_000 };
  for (const preset of qualityPresets) {
    expect(qualityLabel(applied(preset, tiny), preset)).toEqual({ preset, differences: [] });
  }
});
