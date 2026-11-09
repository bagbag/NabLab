import {
  compositionTransformPoint,
  compositionTransformVector,
  inverseCompositionFrame,
  type CompositionFrame,
} from '../composition';
import type { EmitterProducer } from './complex-field';
import { emitterTiming, openSpaceSpeed } from './emitter';
import type { AmplitudeUnit, FieldSelection, ScalarUnit } from './field-output';

/**
 * Open-space wave speed c0 in world units per scene second, a constant of the wave model so the exact view
 * (k = ω/c0) and the wave grid cannot disagree. Scenes slow waves through the index input. Slices per scene second
 * scale with c0 · size; 0.25 (the lead's choice from fx-0ll's step-2 measurements) crosses a unit view in 4 s at
 * Speed 1, and a 512 grid's 733 slices a frame at Speed 100 take about 10-20 ms on an Apple GPU.
 */
export const waveSpeed = 0.25;

export const gridSolvers = ['wave'] as const;
export type GridSolver = (typeof gridSolvers)[number];
export const gridEdges = ['open', 'reflect', 'wrap'] as const;
export type GridEdges = (typeof gridEdges)[number];

/** One medium or initial role's binding: the object whose scalar output feeds it, and the role's mapping values. */
export type GridInput = Readonly<{ object: string; mapping: Readonly<Record<string, number>> }>;
export type GridDefinition = Readonly<{
  solver: GridSolver;
  /** Nodes per world unit; the step is 1/size. */
  size: number;
  /** World units, centred on the frame position. */
  extent: Readonly<{ width: number; height: number }>;
  /** The slice as a fraction of the solver's stability limit for its clamps (fx-fjnux). */
  timeStep: number;
  edges: GridEdges;
  params: Readonly<Record<string, number>>;
  inputs: Readonly<Partial<Record<string, GridInput>>>;
  /**
   * The lock-in reference (fx-84eip): an emitter id in the bound `emitters` group. Unset, gone or no longer steady,
   * the strongest steady emitter stands in, so a dangling id is valid.
   */
  reference?: string;
}>;

export type GridSetting = Readonly<{ key: string; label: string; min: number; max: number; initial: number }>;
export type GridRole = Readonly<{
  key: string;
  label: string;
  mapping: readonly GridSetting[];
  /**
   * `emitters` binds a coherent group whose emitters drive the grid, packed each frame with their world poses; every
   * other role is a medium role, mapped per node by the medium pass.
   */
  kind?: 'emitters';
}>;
export type GridOutput = Readonly<{
  selection: FieldSelection;
  label: string;
  units: ScalarUnit | AmplitudeUnit;
}>;
/** What a solver means to the document: settings, input roles, published outputs (first is native) and edges. */
export type GridSolverRow = Readonly<{
  label: string;
  timeStep: GridSetting;
  params: readonly GridSetting[];
  roles: readonly GridRole[];
  /**
   * The role whose input masks the published value per pixel (walls): its margin is the input minus the role's
   * `level` mapping, applied after reconstruction so cubic overshoot never smears a wall.
   */
  mask?: string;
  outputs: readonly GridOutput[];
  /** The first is a new grid's. */
  edges: readonly GridEdges[];
  /**
   * The longest wavelength on the grid in world units, given the bound emitters' longest carrier wavelength (0
   * without), which open edges size their absorbing band by (fx-nfb76, fx-moouu); its multiple is the row's
   * `bandWidth` param. Rows that allow open edges define both.
   */
  longestWavelength?: (definition: GridDefinition, emitterWavelength: number) => number;
}>;

/**
 * A drop's wavelength in drop widths (σ) for the open band (fx-moouu): the smallest round factor at which a drop's echo
 * from a band of 1.5 of it (about 2e-6 of its energy) stays below a carrier's at normal incidence from 1.5 of its
 * wavelength (9e-6). 2π·σ, the energy-peak wavelength, sends back up to 1.4e-5
 * (`.scratch/ui-v2/phase-1/fx-0ll/steps5-7/band-measurements.md`).
 */
export const waveDropWavelength = 8;

export const gridSizeRange = { min: 64, max: 2048, initial: 512 } as const;
export const gridExtentRange = { min: 0.05, max: 4, initial: 1 } as const;

export const gridSolverRows: Readonly<Record<GridSolver, GridSolverRow>> = {
  wave: {
    label: 'Wave',
    // 0.57 of the 0.612 h/c0 limit is 0.35 h/c0, set by phase accuracy at 6 cells per wavelength.
    timeStep: { key: 'timeStep', label: 'Time step', min: 0.1, max: 0.99, initial: 0.57 },
    params: [
      // A drop is a zero-mean Mexican hat of this σ in world units; the open band also reads its wavelength.
      { key: 'dropWidth', label: 'Drop width', min: 0.002, max: 0.2, initial: 0.01 },
      // Open edges' absorbing band beyond the extent, in the longest wavelength on the grid (fx-nfb76).
      { key: 'bandWidth', label: 'Band width', min: 0.5, max: 4, initial: 1.5 },
      // The mean-square strength's EMA time constant in scene seconds (fx-sbh5s): it shimmers about 1/(2ωτ), under 2%
      // from 5 periods; 2 s is 6 periods of the scenes' 3.1 Hz carrier.
      { key: 'averaging', label: 'Averaging time', min: 0.05, max: 60, initial: 2 },
    ],
    // Index is the refractive index n = 1 + value, never below 1, so waves run at c0 / n, c0 is the fastest speed and
    // the slice needs no other clamp; loss is the damping rate scale · max(0, value) per scene second, stable at any
    // rate and time step (runtime/grid-solvers/wave.ts, fields/grid-wave.wgsl).
    roles: [
      {
        key: 'walls',
        label: 'Walls',
        mapping: [{ key: 'level', label: 'Level', min: -1e3, max: 1e3, initial: 0.5 }],
      },
      { key: 'index', label: 'Index', mapping: [] },
      {
        key: 'loss',
        label: 'Loss',
        mapping: [{ key: 'scale', label: 'Scale', min: 0, max: 1e3, initial: 1 }],
      },
      { key: 'emitters', label: 'Emitters', mapping: [], kind: 'emitters' },
    ],
    mask: 'walls',
    outputs: [
      { selection: { kind: 'scalar', output: 'value' }, label: 'Wave', units: 'dimensionless' },
      // 2·mean(u²), |A|² under the shared calibration, as an incoherent density is.
      {
        selection: { kind: 'scalar', output: 'density' },
        label: 'Mean-square strength',
        units: 'dimensionless',
      },
      {
        selection: { kind: 'complex', output: 'amplitude' },
        label: 'Lock-in amplitude',
        units: 'dimensionless',
      },
    ],
    edges: ['reflect', 'wrap', 'open'],
    longestWavelength: (definition, emitterWavelength) =>
      Math.max(waveDropWavelength * definition.params.dropWidth, emitterWavelength),
  },
};

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function inRange(value: unknown, setting: Pick<GridSetting, 'min' | 'max'>, label: string): void {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < setting.min || value > setting.max) {
    throw Error(`${label} must be between ${setting.min} and ${setting.max}`);
  }
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[], label: string): void {
  const own = Object.keys(value);
  if (own.length !== keys.length || own.some((key) => !keys.includes(key))) {
    throw Error(`${label} requires exactly ${keys.length ? keys.join(', ') : 'no values'}`);
  }
}

/** Shape and ranges only; binding targets are checked against the whole tree by the document owner. */
export function validateGridDefinition(definition: GridDefinition): void {
  if (!record(definition)) {
    throw Error('Grid definition is required');
  }
  const row = gridSolverRows[definition.solver];
  if (!(gridSolvers as readonly string[]).includes(definition.solver) || !row) {
    throw Error(`Unknown grid solver '${String(definition.solver)}'`);
  }
  if (!Number.isSafeInteger(definition.size)) {
    throw Error('Grid size must be an integer');
  }
  inRange(definition.size, gridSizeRange, 'Grid size');
  if (!record(definition.extent)) {
    throw Error('Grid extent is required');
  }
  inRange(definition.extent.width, gridExtentRange, 'Grid width');
  inRange(definition.extent.height, gridExtentRange, 'Grid height');
  inRange(definition.timeStep, row.timeStep, 'Grid time step');
  if (!row.edges.includes(definition.edges)) {
    throw Error(`${row.label} grids allow ${row.edges.join(' or ')} edges`);
  }
  if (!record(definition.params)) {
    throw Error('Grid params are required');
  }
  exactKeys(
    definition.params,
    row.params.map(({ key }) => key),
    `${row.label} params`,
  );
  for (const setting of row.params) {
    inRange(definition.params[setting.key], setting, setting.label);
  }
  if (!record(definition.inputs)) {
    throw Error('Grid inputs are required');
  }
  for (const [key, input] of Object.entries(definition.inputs)) {
    const role = row.roles.find((candidate) => candidate.key === key);
    if (!role) {
      throw Error(`${row.label} grids have no '${key}' input`);
    }
    if (!record(input) || typeof input.object !== 'string' || !input.object || !record(input.mapping)) {
      throw Error(`${role.label} input requires an object and its mapping`);
    }
    exactKeys(
      input.mapping,
      role.mapping.map(({ key: mappingKey }) => mappingKey),
      `${role.label} mapping`,
    );
    for (const setting of role.mapping) {
      inRange(input.mapping[setting.key], setting, `${role.label} ${setting.label}`);
    }
  }
  if (
    definition.reference !== undefined &&
    (typeof definition.reference !== 'string' || !definition.reference)
  ) {
    throw Error('Grid lock-in reference must be an emitter id');
  }
}

const pick = (settings: readonly GridSetting[], values: Readonly<Record<string, number>>) =>
  Object.fromEntries(settings.map(({ key }) => [key, values[key]]));

/** Only authored grid data, dropping foreign fields and caller aliases. */
export function copyGridDefinition(definition: GridDefinition): GridDefinition {
  validateGridDefinition(definition);
  const row = gridSolverRows[definition.solver];
  return {
    solver: definition.solver,
    size: definition.size,
    extent: { width: definition.extent.width, height: definition.extent.height },
    timeStep: definition.timeStep,
    edges: definition.edges,
    params: pick(row.params, definition.params),
    inputs: Object.fromEntries(
      row.roles.flatMap(({ key, mapping }) => {
        const input = definition.inputs[key];
        return input ? [[key, { object: input.object, mapping: pick(mapping, input.mapping) }]] : [];
      }),
    ),
    ...(definition.reference === undefined ? {} : { reference: definition.reference }),
  };
}

export function sameGridDefinition(a: GridDefinition, b: GridDefinition): boolean {
  return JSON.stringify(copyGridDefinition(a)) === JSON.stringify(copyGridDefinition(b));
}

/** A new grid of `solver` at every setting's initial value, unbound. */
export function defaultGridDefinition(solver: GridSolver): GridDefinition {
  const row = gridSolverRows[solver];
  return {
    solver,
    size: gridSizeRange.initial,
    extent: { width: gridExtentRange.initial, height: gridExtentRange.initial },
    timeStep: row.timeStep.initial,
    edges: row.edges[0],
    params: Object.fromEntries(row.params.map(({ key, initial }) => [key, initial])),
    inputs: {},
  };
}

/** The native output, used by groups without `childOutputs`: the row's first. */
export function gridNativeSelection(definition: GridDefinition): FieldSelection {
  return gridSolverRows[definition.solver].outputs[0].selection;
}

/**
 * Nodes on multiples of 1/size in the grid's parent frame, a fixed count per axis so a frame move shifts the lattice
 * by whole cells and never resizes it: node (i, j) sits at ((i0 + i) / size, (j0 + j) / size).
 */
export function gridLattice(
  definition: GridDefinition,
  center: Readonly<{ x: number; y: number }>,
): Readonly<{ i0: number; j0: number; nx: number; ny: number; h: number }> {
  const nx = Math.max(2, Math.round(definition.extent.width * definition.size)),
    ny = Math.max(2, Math.round(definition.extent.height * definition.size));
  return {
    i0: Math.round(center.x * definition.size - (nx - 1) / 2),
    j0: Math.round(center.y * definition.size - (ny - 1) / 2),
    nx,
    ny,
    h: 1 / definition.size,
  };
}

/** The row's medium roles, in order: every role but `emitters`. */
export function gridMediumRoles(solver: GridSolver): readonly GridRole[] {
  return gridSolverRows[solver].roles.filter((role) => role.kind !== 'emitters');
}

/** The longest carrier wavelength among a grid's emitters in world units (a chirp's lower end, a pulse's peak); 0 without. */
export function gridEmitterWavelength(emitters: readonly EmitterProducer[]): number {
  return emitters.reduce((longest, emitter) => {
    const { omega, omegaEnd } = emitterTiming(emitter);
    return Math.max(longest, (2 * Math.PI * openSpaceSpeed) / Math.min(omega, omegaEnd));
  }, 0);
}

/**
 * Cells of absorbing band beyond each side of the extent: none unless the edges are open. `emitterWavelength` is
 * `gridEmitterWavelength` of the bound emitters.
 */
export function gridBandCells(definition: GridDefinition, emitterWavelength = 0): number {
  const wavelength = gridSolverRows[definition.solver].longestWavelength;
  if (definition.edges !== 'open' || !wavelength) {
    return 0;
  }
  return Math.ceil(definition.params.bandWidth * wavelength(definition, emitterWavelength) * definition.size);
}

/**
 * Where each published output sits in a grid's block of `gridOutputs`: the row's outputs in order, each `nodes`
 * words per component (a complex output interleaves its two). The solver's output kernel writes this layout.
 */
export function gridOutputPlane(
  definition: GridDefinition,
  nodes: number,
  output: string,
): Readonly<{ word: number; components: 1 | 2 }> {
  let word = 0;
  for (const item of gridSolverRows[definition.solver].outputs) {
    const components = item.selection.kind === 'complex' ? 2 : 1;
    if (item.selection.output === output) {
      return { word, components };
    }
    word += components * nodes;
  }
  throw Error(`${gridSolverRows[definition.solver].label} grids publish no ${output} output`);
}

/** Words of a grid's block in `gridOutputs` for `nodes` published nodes: every output of its row. */
export function gridOutputBlockWords(definition: GridDefinition, nodes: number): number {
  return gridSolverRows[definition.solver].outputs.reduce(
    (words, item) => words + (item.selection.kind === 'complex' ? 2 : 1) * nodes,
    0,
  );
}

/**
 * World position to cell coordinates (node (i, j) at (i, j)) as [a, b, c, d, e, f]: cell = (a·x + b·y + c,
 * d·x + e·y + f). Pokes and `grid-sample` both map through it.
 */
export function gridCellTransform(
  node: Readonly<{ grid: GridDefinition; frame: Readonly<{ x: number; y: number }> }>,
  world: CompositionFrame,
): readonly number[] {
  const toLocal = inverseCompositionFrame(world),
    n = node.grid.size,
    lattice = gridLattice(node.grid, node.frame),
    p = compositionTransformPoint(toLocal, 0, 0),
    x = compositionTransformVector(toLocal, 1, 0),
    y = compositionTransformVector(toLocal, 0, 1);
  // The grid's own frame sits in its parent by a shift alone (size 1, rotation 0), and nodes sit on 1/n there.
  return [
    n * x.x,
    n * y.x,
    (p.x - 0.5 + node.frame.x) * n - lattice.i0,
    n * x.y,
    n * y.y,
    (p.y - 0.5 + node.frame.y) * n - lattice.j0,
  ];
}
