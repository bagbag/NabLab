import { clampDisplay, displayDefaults, type DisplaySettings, type Supersampling } from '../display';
import type { LookSettings } from '../looks';
import { approximateEmitterDetail, maxEmitterDetail, type EmitterProducer } from './complex-field';
import { defaultEmitterDetail } from './emitter';
import { gridSolverRows, type GridDefinition, type GridSolver } from './grid-field';

// The Quality section's presets (docs/architecture.md#quality). Each setting stays with its owner: the analysis budget
// and supersampling in this browser, fade in each view's Look, Detail on each emitter, the rest on each grid.

export const qualityPresets = ['fast', 'default', 'accurate'] as const;
export type QualityPreset = (typeof qualityPresets)[number];
export const qualityPresetNames: Readonly<Record<QualityPreset, string>> = {
  fast: 'Fast',
  default: 'Default',
  accurate: 'Accurate',
};

type Values<T> = Readonly<Record<QualityPreset, T>>;
type GridValues = Readonly<{ timeStep: Values<number>; params: Readonly<Record<string, Values<number>>> }>;

const wave = gridSolverRows.wave;
const waveInitial = (key: string) => wave.params.find((setting) => setting.key === key)!.initial;

/** Each setting's Fast, Default and Accurate values; Default is always the setting's own default. */
export const qualityTable: Readonly<{
  analysisCells: Values<number>;
  supersampling: Values<Supersampling>;
  fadeUnresolved: Values<boolean>;
  detail: Values<number>;
  grids: Readonly<Record<GridSolver, GridValues>>;
}> = {
  // Where the budget binds, a quarter of the default halves the drawn density and four times doubles it. The device
  // requests the adapter's own limits, so the cap lowers Accurate only on an adapter limited to the default 128 MiB
  // binding (4.2M cells), still above Default.
  analysisCells: { fast: 500_000, default: displayDefaults.analysisCells, accurate: 8_000_000 },
  // 2x2 costs 4 times the art; 4x4 (16 times) stays a manual choice.
  supersampling: { fast: 1, default: displayDefaults.supersampling, accurate: 2 },
  // Fade costs 1.3 to 1.6 times the heatmap art; absent on a Look means on.
  fadeUnresolved: { fast: false, default: true, accurate: true },
  // The coarsest Detail not labelled approximate, the default, the finest.
  detail: { fast: approximateEmitterDetail, default: defaultEmitterDetail, accurate: maxEmitterDetail },
  grids: {
    wave: {
      // Worst phase-speed error at 6 cells per wavelength (axis or diagonal): 1.3% at 0.9 for 0.63 times the slices,
      // 0.40% at 0.57, 0.34% at 0.4 for 1.4 times the slices; finer grids gain more (fx-zz3lm dispersion relation).
      timeStep: { fast: 0.9, default: wave.timeStep.initial, accurate: 0.4 },
      params: {
        // Band cells scale with the width; a wider band echoes less.
        bandWidth: { fast: 1, default: waveInitial('bandWidth'), accurate: 3 },
        // Costs nothing: Fast follows edits quicker (shimmer about 1/(2ωτ), 5% at 3.1 Hz), Accurate is calmer (0.5%).
        averaging: { fast: 0.5, default: waveInitial('averaging'), accurate: 5 },
      },
    },
  },
};

/** What the label reads: the selected views' Looks, every grid and emitter of the scene, and this browser. */
export type QualityScope = Readonly<{
  looks: readonly Pick<LookSettings, 'fadeUnresolved'>[];
  grids: readonly GridDefinition[];
  emitters: readonly EmitterProducer[];
  display: DisplaySettings;
  /** The device's cap on the analysis budget, which also bounds a preset's. */
  maxAnalysisCells: number;
}>;

export function qualityDisplay(
  display: DisplaySettings,
  preset: QualityPreset,
  maxAnalysisCells: number,
): DisplaySettings {
  return clampDisplay(
    {
      ...display,
      analysisCells: qualityTable.analysisCells[preset],
      supersampling: qualityTable.supersampling[preset],
    },
    maxAnalysisCells,
  );
}

export function qualityGrid(grid: GridDefinition, preset: QualityPreset): GridDefinition {
  const values = qualityTable.grids[grid.solver];
  return {
    ...grid,
    timeStep: values.timeStep[preset],
    params: {
      ...grid.params,
      ...Object.fromEntries(Object.entries(values.params).map(([key, value]) => [key, value[preset]])),
    },
  };
}

export function qualityEmitter(emitter: EmitterProducer, preset: QualityPreset): EmitterProducer {
  return { ...emitter, detail: qualityTable.detail[preset] };
}

const fadeOf = (look: Pick<LookSettings, 'fadeUnresolved'>) => look.fadeUnresolved !== false;
const sameGrid = (a: GridDefinition, b: GridDefinition) =>
  a.timeStep === b.timeStep && Object.keys(b.params).every((key) => a.params[key] === b.params[key]);

export function matchesQuality(scope: QualityScope, preset: QualityPreset): boolean {
  const display = qualityDisplay(scope.display, preset, scope.maxAnalysisCells);
  return (
    scope.display.analysisCells === display.analysisCells &&
    scope.display.supersampling === display.supersampling &&
    scope.looks.every((look) => fadeOf(look) === qualityTable.fadeUnresolved[preset]) &&
    scope.grids.every((grid) => sameGrid(grid, qualityGrid(grid, preset))) &&
    scope.emitters.every((emitter) => emitter.detail === qualityTable.detail[preset])
  );
}

/** The preset every part matches, else Custom; derived from current values and never stored. */
export function qualityLabel(scope: QualityScope): QualityPreset | 'custom' {
  return qualityPresets.find((preset) => matchesQuality(scope, preset)) ?? 'custom';
}
