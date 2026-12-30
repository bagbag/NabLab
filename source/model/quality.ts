import { clampDisplay, displayDefaults, type DisplaySettings, type Supersampling } from '../display';
import { approximateEmitterDetail, maxEmitterDetail, type EmitterProducer } from './complex-field';
import { defaultEmitterDetail } from './emitter';
import { defaultSliceRate } from './field-document';
import { gridSolverRows, type GridDefinition, type GridSolver } from './grid-field';

// The Quality section's presets (docs/architecture.md#quality). Each setting stays with its owner: the analysis budget
// and supersampling in this browser, Detail on each emitter, and the rest on each grid or the scene clock.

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
const quantumInitial = (key: string) =>
  gridSolverRows.quantum.params.find((setting) => setting.key === key)!.initial;
const fluidInitial = (key: string) =>
  gridSolverRows.fluid.params.find((setting) => setting.key === key)!.initial;

/** Each setting's Fast, Default and Accurate values; Default is always the setting's own default. */
export const qualityTable: Readonly<{
  analysisCells: Values<number>;
  supersampling: Values<Supersampling>;
  detail: Values<number>;
  sliceRate: Values<number>;
  grids: Readonly<Record<GridSolver, GridValues>>;
}> = {
  // Where the budget binds, a quarter of the default halves the drawn density and four times doubles it. The device
  // requests the adapter's own limits, so the cap lowers Accurate only on an adapter limited to the default 128 MiB
  // binding (4.2M cells), still above Default.
  analysisCells: { fast: 500_000, default: displayDefaults.analysisCells, accurate: 8_000_000 },
  // 2x2 costs 4 times the art; 4x4 (16 times) stays a manual choice.
  supersampling: { fast: 1, default: displayDefaults.supersampling, accurate: 2 },
  // The coarsest Detail not labelled approximate, the default, the finest.
  detail: { fast: approximateEmitterDetail, default: defaultEmitterDetail, accurate: maxEmitterDetail },
  // Motion slices per scene second: cost is linear in it and the leapfrog's energy error falls with the square of the
  // slice. A quarter and four times the default, as the budget. A 0.4-of-circular-speed orbit over 60 s: |dE/E| 1.2 at 60,
  // 9e-2 at 240, 5.8e-3 at 960, and 960 closes it (precession 357 of 360 degrees; 240 gives 318).
  sliceRate: { fast: defaultSliceRate / 4, default: defaultSliceRate, accurate: defaultSliceRate * 4 },
  grids: {
    wave: {
      // The 4-4 step's phase error falls as the step grows to its limit: worst over axis and diagonal at 6 cells per
      // wavelength, 0.60% at 0.1, 0.35% at 0.9, 0.29% at 0.99 (fixtures/wave-dispersion.ts; 12 cells: 0.02%). So the
      // largest stable step is both the cheapest and the most accurate for phase; Fast and Accurate coincide.
      timeStep: { fast: 0.99, default: wave.timeStep.initial, accurate: 0.99 },
      params: {
        // Band cells scale with the width; a wider band echoes less.
        bandWidth: { fast: 1, default: waveInitial('bandWidth'), accurate: 3 },
        // Costs nothing: Fast follows edits quicker (shimmer about 1/(2ωτ), 5% at 3.1 Hz), Accurate is calmer (0.5%).
        averaging: { fast: 0.5, default: waveInitial('averaging'), accurate: 5 },
      },
    },
    // As the wave row: the largest stable step is the cheapest, and its error is far below a cell's.
    light: {
      timeStep: { fast: 0.99, default: gridSolverRows.light.timeStep.initial, accurate: 0.8 },
      params: { bandWidth: { fast: 1, default: 1.5, accurate: 3 } },
    },
    // The explicit schemes' error is first order in the slice: Fast takes the largest, Accurate a third of the default.
    heat: {
      timeStep: { fast: 0.99, default: gridSolverRows.heat.timeStep.initial, accurate: 0.3 },
      params: {},
    },
    barkley: {
      timeStep: { fast: 0.99, default: gridSolverRows.barkley.timeStep.initial, accurate: 0.3 },
      params: {},
    },
    'gray-scott': {
      timeStep: { fast: 0.99, default: gridSolverRows['gray-scott'].timeStep.initial, accurate: 0.3 },
      params: {},
    },
    // The model step of a forward-Euler rule, in model time (its range is 0.01 to 0.2): Fast takes the largest, Accurate a third of the default.
    smoothlife: {
      timeStep: { fast: 0.2, default: gridSolverRows.smoothlife.timeStep.initial, accurate: 0.05 },
      params: {},
    },
    'cahn-hilliard': {
      timeStep: { fast: 0.5, default: gridSolverRows['cahn-hilliard'].timeStep.initial, accurate: 0.1 },
      params: {},
    },
    // Forward-backward is leapfrog for linear waves, so its phase error shrinks towards the limit: -4.19% at 0.4, -3.19% at
    // 0.8 and -2.44% at 0.99 at 6 cells per wavelength. The most accurate step is the largest, so Accurate equals Fast.
    'shallow-water': {
      timeStep: { fast: 0.99, default: gridSolverRows['shallow-water'].timeStep.initial, accurate: 0.99 },
      params: {},
    },
    // The leapfrog's phase error is second order in E·dt, small beside the stencil's (quantum.test.ts); a wider band echoes less.
    quantum: {
      timeStep: { fast: 0.99, default: gridSolverRows.quantum.timeStep.initial, accurate: 0.5 },
      params: { bandWidth: { fast: 1, default: quantumInitial('bandWidth'), accurate: 3 } },
    },
    // Wall hits make the energy drift first order in the slice: Accurate takes half the default.
    gas: {
      timeStep: { fast: 1, default: gridSolverRows.gas.timeStep.initial, accurate: 0.2 },
      params: {},
    },
    // The scheme is second order in space and time, so a smaller step only lowers the dissipation of its first-order fallback.
    'gas-dynamics': {
      timeStep: { fast: 0.8, default: gridSolverRows['gas-dynamics'].timeStep.initial, accurate: 0.3 },
      params: {},
    },
    // CG steps per slice (fx-tcgex): more close a drag in fewer slices, at the cost of each.
    poisson: {
      timeStep: { fast: 1, default: 1, accurate: 1 },
      params: { iterations: { fast: 2, default: gridSolverRows.poisson.params[0].initial, accurate: 8 } },
    },
    // A round of growth is a round: no setting trades accuracy for cost.
    growth: { timeStep: { fast: 1, default: 1, accurate: 1 }, params: {} },
    // A lattice step is a step: the time step does not apply, and the step rate is the scene's.
    lbm: { timeStep: { fast: 1, default: 1, accurate: 1 }, params: {} },
    // The second-order step's dispersion is lowest at its limit, as the wave row's.
    elastic: {
      timeStep: { fast: 0.99, default: gridSolverRows.elastic.timeStep.initial, accurate: 0.99 },
      params: {},
    },
    // A sweep is a sweep: the time step does not apply, and no setting trades accuracy for cost.
    ising: { timeStep: { fast: 1, default: 1, accurate: 1 }, params: {} },
    xy: { timeStep: { fast: 1, default: 1, accurate: 1 }, params: {} },
    // Velocity Verlet: the energy error is second order in the slice.
    crystal: {
      timeStep: { fast: 1, default: gridSolverRows.crystal.timeStep.initial, accurate: 0.25 },
      params: {},
    },
    // The time step is part of the creatures' rule.
    lenia: { timeStep: { fast: 0.1, default: 0.1, accurate: 0.1 }, params: {} },
    sound: { timeStep: { fast: 0.9, default: 0.9, accurate: 0.5 }, params: {} },
    radar: {
      timeStep: { fast: 0.99, default: 0.9, accurate: 0.8 },
      params: { bandWidth: { fast: 1, default: 1.5, accurate: 3 } },
    },
    magnets: { timeStep: { fast: 1, default: 1, accurate: 1 }, params: {} },
    brake: { timeStep: { fast: 1, default: 1, accurate: 1 }, params: {} },
    city: {
      timeStep: { fast: 1, default: 1, accurate: 1 },
      params: { detail: { fast: 1, default: 2, accurate: 2 } },
    },
    bridge: { timeStep: { fast: 1, default: 1, accurate: 1 }, params: {} },
    building: { timeStep: { fast: 1, default: 1, accurate: 1 }, params: {} },
    glass: { timeStep: { fast: 1, default: 1, accurate: 1 }, params: {} },
    wine: { timeStep: { fast: 1, default: 1, accurate: 1 }, params: {} },
    drop: { timeStep: { fast: 1, default: 1, accurate: 1 }, params: {} },
    plastic: { timeStep: { fast: 1, default: 1, accurate: 1 }, params: {} },
    tokamak: { timeStep: { fast: 1, default: 1, accurate: 1 }, params: {} },
    stirling: { timeStep: { fast: 1, default: 1, accurate: 1 }, params: {} },
    motor: { timeStep: { fast: 1, default: 1, accurate: 1 }, params: {} },
    'heat-pump': { timeStep: { fast: 1, default: 1, accurate: 1 }, params: {} },
    towers: { timeStep: { fast: 1, default: 1, accurate: 1 }, params: {} },
    tornado: { timeStep: { fast: 1, default: 1, accurate: 1 }, params: {} },
    tree: { timeStep: { fast: 1, default: 1, accurate: 1 }, params: {} },
    strings: { timeStep: { fast: 1, default: 1, accurate: 1 }, params: {} },
    avalanche: { timeStep: { fast: 1, default: 1, accurate: 1 }, params: {} },
    sand: { timeStep: { fast: 1, default: 1, accurate: 1 }, params: {} },
    'cloud-chamber': { timeStep: { fast: 1, default: 1, accurate: 1 }, params: {} },
    ship: { timeStep: { fast: 1, default: 1, accurate: 1 }, params: {} },
    rain: { timeStep: { fast: 1, default: 1, accurate: 1 }, params: {} },
    'machine-room': { timeStep: { fast: 1, default: 1, accurate: 1 }, params: {} },
    fault: { timeStep: { fast: 1, default: 1, accurate: 1 }, params: {} },
    'magnet-gas': { timeStep: { fast: 1, default: 1, accurate: 1 }, params: {} },
    steam: { timeStep: { fast: 1, default: 1, accurate: 1 }, params: {} },
    air: { timeStep: { fast: 1, default: 1, accurate: 1 }, params: {} },
    piston: { timeStep: { fast: 1, default: 1, accurate: 1 }, params: {} },
    vessel: { timeStep: { fast: 1, default: 1, accurate: 1 }, params: {} },
    chain: { timeStep: { fast: 1, default: 1, accurate: 1 }, params: {} },
    reactor: { timeStep: { fast: 1, default: 1, accurate: 1 }, params: {} },
    petrol: { timeStep: { fast: 1, default: 1, accurate: 1 }, params: {} },
    // Shorter slices follow a splash more closely; more pressure steps keep deep water stiffer.
    splash: {
      timeStep: { fast: 1, default: 1, accurate: 0.5 },
      params: {
        iterations: {
          fast: 2,
          default: gridSolverRows.splash.params.find(({ key }) => key === 'iterations')!.initial,
          accurate: 6,
        },
      },
    },
    'two-liquids': { timeStep: { fast: 1, default: 1, accurate: 0.5 }, params: {} },
    house: {
      timeStep: { fast: 3, default: gridSolverRows.house.timeStep.initial, accurate: 1 },
      params: { pressureSweeps: { fast: 3, default: 4, accurate: 12 } },
    },
    fluid: {
      // Cells the fastest authored speed moves per step: longer steps are cheaper, blur less and lag fast changes.
      timeStep: { fast: 3, default: gridSolverRows.fluid.timeStep.initial, accurate: 1 },
      // Fewer sweeps let the air squeeze a little where it changes fast.
      params: { pressureSweeps: { fast: 3, default: fluidInitial('pressureSweeps'), accurate: 12 } },
    },
  },
};

/** What the label reads: every grid and emitter of the scene, its motion rate, and this browser. */
export type QualityScope = Readonly<{
  grids: readonly GridDefinition[];
  emitters: readonly EmitterProducer[];
  /** The scene's motion slice rate; absent where the shown branch has no motion (Painted), so it takes no part. */
  sliceRate?: number;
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

function sceneQualityDifferences(scope: QualityScope, preset: QualityPreset): string[] {
  const differences: string[] = [];
  if (scope.sliceRate !== undefined && scope.sliceRate !== qualityTable.sliceRate[preset]) {
    differences.push('Motion slices per second');
  }
  for (const grid of scope.grids) {
    const target = qualityGrid(grid, preset);
    if (grid.timeStep !== target.timeStep) {
      differences.push(`${grid.solver} grid time step`);
    }
    for (const key of Object.keys(qualityTable.grids[grid.solver].params)) {
      if (grid.params[key] !== target.params[key]) {
        differences.push(`${grid.solver} grid ${key.replace(/[A-Z]/g, (part) => ` ${part.toLowerCase()}`)}`);
      }
    }
  }
  if (scope.emitters.some((emitter) => emitter.detail !== qualityTable.detail[preset])) {
    differences.push('Emitter detail');
  }
  return differences;
}

export function qualityDifferences(scope: QualityScope, preset: QualityPreset): string[] {
  const display = qualityDisplay(scope.display, preset, scope.maxAnalysisCells);
  return [
    ...new Set([
      ...sceneQualityDifferences(scope, preset),
      ...(scope.display.analysisCells !== display.analysisCells ? ['Analysis cells · here'] : []),
      ...(scope.display.supersampling !== display.supersampling ? ['Supersampling · here'] : []),
    ]),
  ];
}

/** Scene-owned differences identify which preset a saved scene last applied, independently of this browser's values. */
export function qualityScenePreset(scope: QualityScope): QualityPreset {
  const matches = qualityPresets.filter((preset) => sceneQualityDifferences(scope, preset).length === 0);
  if (matches.length === 1) {
    return matches[0];
  }
  const exact = qualityPresets.filter((preset) => qualityDifferences(scope, preset).length === 0);
  if (exact.length === 1) {
    return exact[0];
  }
  return matches.includes('default') ? 'default' : (matches[0] ?? 'default');
}

/** The last applied preset and its differences; Quality has no separate Custom state. */
export function qualityLabel(
  scope: QualityScope,
  preset: QualityPreset,
): Readonly<{
  preset: QualityPreset;
  differences: readonly string[];
}> {
  return { preset, differences: qualityDifferences(scope, preset) };
}
