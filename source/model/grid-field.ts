import {
  compositionTransformPoint,
  compositionTransformVector,
  inverseCompositionFrame,
  type CompositionFrame,
} from '../composition';
import { beamLength, jointAllowed, longestBeam, mostBeams, type BridgeBeam } from './bridge';
import type { EmitterProducer } from './complex-field';
import { emitterTiming, openSpaceSpeed } from './emitter';
import type { FieldObjectDefinition } from './field-document';
import { outputName, type AmplitudeUnit, type FieldSelection, type ScalarUnit } from './field-output';
import { kindOf } from './quantity';

/**
 * Open-space wave speed c0 in world units per scene second, a constant of the wave model so the exact view
 * (k = ω/c0) and the wave grid cannot disagree. Scenes slow waves through the index input. Slices per scene second
 * scale with c0 · size; 0.25 (the lead's choice from fx-0ll's step-2 measurements) crosses a unit view in 4 s at
 * Speed 1, and a 512 grid's 733 slices a frame at Speed 100 take about 10-20 ms on an Apple GPU.
 */
export const waveSpeed = 0.25;

export const gridSolvers = [
  'wave',
  'light',
  'heat',
  'barkley',
  'gray-scott',
  'smoothlife',
  'cahn-hilliard',
  'fluid',
  'house',
  'shallow-water',
  'quantum',
  'gas',
  'gas-dynamics',
  'poisson',
  'growth',
  'lbm',
  'air',
  'elastic',
  'ising',
  'xy',
  'crystal',
  'lenia',
  'splash',
  'two-liquids',
  'vessel',
  'piston',
  'magnets',
  'brake',
  'chain',
  'sound',
  'radar',
  'city',
  'bridge',
  'heat-pump',
  'towers',
  'sand',
  'cloud-chamber',
  'ship',
  'glass',
  'drop',
  'plastic',
  'wine',
  'motor',
  'stirling',
  'tokamak',
  'building',
  'rain',
  'tree',
  'fault',
  'strings',
  'steam',
  'machine-room',
  'tornado',
  'avalanche',
  'reactor',
  'petrol',
  'magnet-gas',
] as const;
export type GridSolver = (typeof gridSolvers)[number];
export const gridEdges = ['open', 'reflect', 'wrap', 'open-air'] as const;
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
  /** The unit convention its emitter frequencies and lengths read in (fx-j56vu); absent is Radio, and Radio is never saved. */
  units?: Exclude<GridUnits, 'radio'>;
  /** A bridge's beams; without them the valley is empty. */
  beams?: readonly BridgeBeam[];
  /** It stands as it opens, and again after a Replay, until the user sets it off. */
  waits?: true;
  /** LBM's characteristic length in world units. Omit to use the default. */
  reynoldsLength?: number;
}>;

/** The compressible gas solver injects its inflow at the left boundary. */
export const gasInflows = (definition: GridDefinition): boolean =>
  definition.solver === 'gas-dynamics' && definition.edges === 'open' && definition.params.inflowSpeed > 0;

/** The fastest shock a gas is sent, in speeds of sound: its slice allows for it at any time. */
export const strongestShock = 2;

/** `integer`: a whole number; a fraction is refused, not rounded. */
export type GridSetting = Readonly<{
  key: string;
  label: string;
  min: number;
  max: number;
  initial: number;
  integer?: true;
  /** What the spinner and arrow keys move by; by default one derived from the range (`numberStep`). */
  step?: number;
  /** What each whole number from 0 on stands for, said beside it. */
  words?: readonly string[];
}>;
export type GridRole = Readonly<{
  key: string;
  label: string;
  mapping: readonly GridSetting[];
  /**
   * `emitters` binds a coherent group whose emitters drive the grid, packed each frame with their world poses; `showers` binds the group whose discs are showers of rain; `lamp`
   * binds an object whose pose places a beam; `row` binds a bar whose pose places a row of antennas; `body` binds a disc the grid itself moves; `pieces` binds the group of
   * what lies on a magnet table; every other role is a medium role, mapped per node by the medium pass.
   */
  kind?: 'emitters' | 'lamp' | 'body' | 'pieces' | 'row' | 'showers';
}>;
/**
 * One published output. A row declares extra scalar or vector outputs as `{ kind: 'scalar' | 'vector', output: 'named',
 * name }` with their own label and units; each `outputName` is unique within the row.
 */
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
  /**
   * A row that names one of its own published scalar planes as its mask source (fx-52ike): where that plane is below
   * `threshold`, a fixed internal value and no authored setting, the point is dry and reads as no value, with the
   * margin applied after reconstruction. `output` is the plane's `outputName`.
   */
  wet?: Readonly<{ output: string; threshold: number }>;
  /**
   * Wave and quantum pictures reconstruct with a prefiltered cubic B-spline (fx-84vzq): the publish pass writes each
   * published plane's coefficients into a second block after the nodes (`gridOutputPlane`), which `fp_grid` evaluates
   * unless the view's Look asks for Catmull-Rom of the nodes. Other rows read the nodes by Catmull-Rom.
   */
  spline?: true;
  /**
   * Every output is drawn with thin lines over its nodes' values (`fp_strands` in runtime/field-wgsl.ts), sharp at any
   * zoom however coarse the grid. The solver publishes them as a second block laid out like the outputs.
   */
  strands?: true;
  /** Planes of one value per node published after the outputs for the skin alone. */
  instruments?: number;
  outputs: readonly GridOutput[];
  /** The first is a new grid's. */
  edges: readonly GridEdges[];
  /**
   * Spectral solvers (runtime/gpu-fft.ts): every axis's node count, extent·size, is a power of two.
   * `validateGridDefinition` refuses a load that does not; the first spectral solver to land wires `snapExtent` into
   * grid creation and the Extent and Size (Refine) edits, and the panel then shows the snapped extent.
   */
  powerOfTwo?: true;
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
 * wavelength (9e-6). 2π·σ, the energy-peak wavelength, sends back up to 1.4e-5.
 */
export const waveDropWavelength = 8;

/**
 * Model steps per scene second of the Gray-Scott reaction: the model's literature values (Pearson's feed 0.0545, kill
 * 0.062, one step each) run in scene seconds as feed and kill times this, so a 512 grid forms its pattern in about
 * ten seconds. Its stiffness bound (one step) is the slice's cap (runtime/grid-solvers/reaction-diffusion.ts).
 */
export const grayScottRate = 200;

/**
 * Gravity of the shallow-water solver in world units per scene second squared, so a wave runs at sqrt(g·h): in water
 * 0.1 deep it crosses a unit tank in about 3 s.
 */
export const waterGravity = 1;

/**
 * ħ/m of the quantum solver in world units² per scene second, with ħ = 1 (so a potential is a rate per scene second):
 * a packet of wavenumber k moves at α·k, 0.25 per second at k = 100, about 16 cells per wavelength on a 256 grid.
 */
export const quantumHbarOverMass = 0.0025;
/** What a user sets off at an electron screen: one more particle, or a hundred drawn from the wave that arrived last. */
export const particleEvent = 'particle',
  crowdEvent = 'crowd';

/** The packet's wavenumber the band is sized for: |k|, floored by its width's own spread (1/σ) so a packet at rest has one. */
export const quantumBandWavenumber = (definition: GridDefinition) =>
  Math.max(
    Math.hypot(definition.params.momentumX, definition.params.momentumY),
    1 / definition.params.packetWidth,
  );

/**
 * A grid's unit convention (fx-ixebx, fx-j56vu): the model is unchanged, and only labels and typed values convert.
 * One scene Hz is `frequencyScale` of the label's unit: Radio's c0 (0.25) stands for light speed, so 1.2 GHz; Sound's
 * for 343 m/s, so 1372 Hz; Scaled is the raw model.
 */
export const gridUnitsPresets = ['radio', 'sound', 'scaled'] as const;
export type GridUnits = (typeof gridUnitsPresets)[number];
export type GridUnitsRow = Readonly<{
  label: string;
  length: string;
  frequency: string;
  frequencyScale: number;
}>;
export const gridUnitsRows: Readonly<Record<GridUnits, GridUnitsRow>> = {
  radio: { label: 'Radio (m, GHz)', length: 'm', frequency: 'GHz', frequencyScale: 1.2 },
  sound: { label: 'Sound (m, Hz)', length: 'm', frequency: 'Hz', frequencyScale: 1372 },
  scaled: {
    label: 'Scaled (world units, scene Hz)',
    length: 'unit',
    frequency: 'scene Hz',
    frequencyScale: 1,
  },
};
/** The convention of `grid`; without one (an unbound emitter) Radio. */
export const gridUnitsOf = (grid?: Pick<GridDefinition, 'units'>) => gridUnitsRows[grid?.units ?? 'radio'];

/**
 * The convention an emitter reads: that of the first grid in tree order whose emitters input is the emitter's group
 * or one of its ancestors; Radio when none binds it.
 */
export function emitterUnits(root: FieldObjectDefinition, emitter: string) {
  const grids: GridDefinition[] = [];
  let ancestors: string[] | undefined;
  const visit = (node: FieldObjectDefinition, path: readonly string[]): void => {
    if (node.kind === 'grid') {
      grids.push(node.grid);
    } else if (node.kind === 'group') {
      node.children.forEach((child) => visit(child, [...path, node.id]));
    } else if (node.id === emitter) {
      ancestors = [...path];
    }
  };
  visit(root, []);
  const binding = (grid: GridDefinition) =>
    gridSolverRows[grid.solver].roles.find((role) => role.kind === 'emitters');
  return gridUnitsOf(
    grids.find((grid) => {
      const object = grid.inputs[binding(grid)?.key ?? '']?.object;
      return object !== undefined && ancestors?.includes(object);
    }),
  );
}

export const gridSizeRange = { min: 64, max: 2048, initial: 512 } as const;
/** The Poisson and growth solvers compile at most 8 coarsening levels from 8 nodes per side. */
export const poissonMaxNodesPerAxis = 2048;
export const gridExtentRange = { min: 0.05, max: 10, initial: 1 } as const;
export const lbmReynoldsLengthRange = { min: 0.001, max: gridExtentRange.max, initial: 0.1 } as const;

/** A heat source in air gives in over this many °C past its limit, down to this share of its power. */
export const sourceGivesIn = { over: 10, least: 0.2 } as const;
export const sourceShare = (temperature: number, limit: number) =>
  Math.min(1, Math.max(sourceGivesIn.least, 1 - (temperature - limit) / sourceGivesIn.over));

export const gridSolverRows: Readonly<Record<GridSolver, GridSolverRow>> = {
  wave: {
    label: 'Wave',
    // 0.9 of the 4-4 step's 0.707 h/c0 limit is 0.64 h/c0 (fx-csu7u).
    timeStep: { key: 'timeStep', label: 'Time step', min: 0.1, max: 0.99, initial: 0.9 },
    params: [
      // A drop is a zero-mean Mexican hat of this σ in world units; the open band also reads its wavelength.
      { key: 'dropWidth', label: 'Drop width', min: 0.002, max: 0.2, initial: 0.01 },
      // Open edges' absorbing band beyond the extent, in the longest wavelength on the grid (fx-nfb76).
      { key: 'bandWidth', label: 'Band width', min: 0.5, max: 4, initial: 1.5 },
      // The mean-square strength's EMA time constant in scene seconds (fx-sbh5s). With bursts or several frequencies
      // it shimmers about 1/(2ωτ), under 2% from 5 periods; 2 s is 6 periods of the scenes' 3.1 Hz carrier.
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
    spline: true,
    outputs: [
      { selection: { output: 'value' }, label: 'Wave', units: 'dimensionless' },
      // 2·mean(u²), |A|² under the shared calibration, as an incoherent density is.
      {
        selection: { output: 'density' },
        label: 'Mean-square strength',
        units: 'dimensionless',
      },
      {
        selection: { output: 'amplitude' },
        label: 'Lock-in amplitude',
        units: 'dimensionless',
      },
    ],
    edges: ['reflect', 'wrap', 'open'],
    longestWavelength: (definition, emitterWavelength) =>
      Math.max(waveDropWavelength * definition.params.dropWidth, emitterWavelength),
  },
  light: {
    label: 'Light',
    timeStep: { key: 'timeStep', label: 'Time step', min: 0.3, max: 0.99, initial: 0.95 },
    params: [
      { key: 'color', label: 'Lamp colour (nm)', min: 404, max: 700, initial: 550 },
      { key: 'spread', label: 'Colour spread (nm)', min: 0, max: 400, initial: 400 },
      { key: 'brightness', label: 'Brightness', min: 0, max: 20, initial: 1 },
      // How sharply the beam gathers, one over the distance to its narrowest point; 0 shines parallel.
      { key: 'focus', label: 'Beam focus', min: 0, max: 4, initial: 0 },
      // World units of yellow light in empty space: long waves spread more, short ones act like rays.
      { key: 'wavelength', label: 'Wavelength', min: 0.02, max: 0.1, initial: 0.027 },
      // Fades the picture from the wave (0) to rays through the same things (1), model/light-rays.ts.
      { key: 'rays', label: 'Rays instead of the wave', min: 0, max: 1, initial: 0 },
      // 1 draws the light on past the grid, straight on from where the lamp's beam passes closest to the glass. It
      // suits light that fans out from one place; wide beams crossing the rim would bend there.
      { key: 'runOn', label: 'Light drawn past the grid', min: 0, max: 1, integer: true, initial: 0 },
      { key: 'bandWidth', label: 'Band width', min: 0.5, max: 4, initial: 1.5 },
    ],
    roles: [
      {
        key: 'glass',
        label: 'Glass',
        mapping: [
          { key: 'index', label: 'Index', min: 1, max: 1.8, initial: 1.52 },
          // The share of the glass's bending that comes from its resonance. At 1, blue (486 nm) and red (656 nm) part 14
          // (water, n = 1.333) to 17 times (n = 1.55) as far as in the real material.
          { key: 'dispersion', label: 'Dispersion (1 = about 15× real)', min: 0, max: 1, initial: 1 },
        ],
      },
      { key: 'mirrors', label: 'Mirrors and walls', mapping: [] },
      { key: 'lamp', label: 'Lamp', mapping: [], kind: 'lamp' },
    ],
    outputs: [
      { selection: { output: 'value' }, label: 'Wave in slow motion', units: 'dimensionless' },
      { selection: { output: 'density' }, label: 'Light', units: 'dimensionless' },
      ...(['red', 'green', 'blue'] as const).map((name) => ({
        selection: { output: 'named' as const, name, kind: 'scalar' as const },
        label: `${name[0].toUpperCase()}${name.slice(1)} light`,
        units: 'dimensionless' as const,
      })),
    ],
    edges: ['open', 'reflect'],
    longestWavelength: ({ params }) => (params.wavelength * 700) / 589,
  },
  heat: {
    label: 'Heat',
    timeStep: { key: 'timeStep', label: 'Time step', min: 0.1, max: 0.99, initial: 0.9 },
    params: [
      // World units² per scene second at conductivity 1.
      { key: 'diffusivity', label: 'Diffusivity', min: 1e-5, max: 0.05, initial: 0.002 },
      // A poke adds a Gaussian of this σ in world units.
      { key: 'dropWidth', label: 'Drop width', min: 0.002, max: 0.2, initial: 0.03 },
    ],
    // Conductivity k = clamp(1 + gain · max(input, 0), min, max) relative to the diffusivity: 0 is a perfect insulator, and the
    // slice takes the largest k, the clamp's max (1 while the role is unbound). Initial: the temperature scale · max(input, 0)
    // at Restart.
    roles: [
      {
        key: 'conductivity',
        label: 'Conductivity',
        mapping: [
          { key: 'gain', label: 'Gain', min: -1e3, max: 1e3, initial: 1 },
          { key: 'min', label: 'Smallest', min: 0, max: 1, initial: 0 },
          { key: 'max', label: 'Largest', min: 1, max: 100, initial: 4 },
        ],
      },
      {
        key: 'initial',
        label: 'Initial temperature',
        mapping: [{ key: 'scale', label: 'Scale', min: -1e3, max: 1e3, initial: 1 }],
      },
      {
        key: 'held',
        label: 'Held temperature',
        mapping: [
          { key: 'level', label: 'Level', min: -1e3, max: 1e3, initial: 0 },
          { key: 'scale', label: 'Scale', min: -1e3, max: 1e3, initial: 1 },
        ],
      },
      {
        key: 'capacity',
        label: 'Capacity',
        mapping: [
          { key: 'gain', label: 'Gain', min: -1e3, max: 1e3, initial: 1 },
          { key: 'min', label: 'Smallest', min: 0.01, max: 1, initial: 0.1 },
          { key: 'max', label: 'Largest', min: 1, max: 100, initial: 4 },
        ],
      },
      {
        key: 'cooling',
        label: 'Ambient cooling',
        mapping: [
          { key: 'gain', label: 'Gain', min: 0, max: 1e3, initial: 1 },
          { key: 'max', label: 'Largest', min: 0, max: 1e3, initial: 4 },
          { key: 'ambient', label: 'Ambient temperature', min: -1e3, max: 1e3, initial: 0 },
        ],
      },
    ],
    outputs: [
      { selection: { output: 'value' }, label: 'Temperature', units: 'dimensionless' },
      {
        selection: { kind: 'vector', output: 'named', name: 'flux' },
        label: 'Flux',
        units: 'world/scene-second',
      },
    ],
    edges: ['reflect', 'wrap'],
  },
  barkley: {
    label: 'Barkley',
    timeStep: { key: 'timeStep', label: 'Time step', min: 0.1, max: 0.99, initial: 0.9 },
    params: [
      // u_t = u(1 − u)(u − (v + b) / a) / ε + D∇²u, v_t = (u − v) / τ (Barkley 1991): world units² and seconds.
      { key: 'diffusivity', label: 'Diffusivity', min: 1e-5, max: 1e-3, initial: 2.4e-4 },
      { key: 'a', label: 'a', min: 0.4, max: 1.5, initial: 0.75 },
      { key: 'b', label: 'b', min: 0, max: 0.3, initial: 0.06 },
      { key: 'epsilon', label: 'Excitation time ε', min: 0.002, max: 0.05, initial: 0.005 },
      { key: 'tau', label: 'Recovery time τ', min: 0.02, max: 2, initial: 0.25 },
      // A wipe resets a disc of this radius in world units to rest.
      { key: 'dropWidth', label: 'Wipe radius', min: 0.005, max: 0.3, initial: 0.06 },
    ],
    // Both initial roles are read at Restart: the excited front u and the refractory tail v behind it, each clamped to
    // 0..1. A front broken by an end curls into a spiral.
    roles: [
      {
        key: 'excited',
        label: 'Initial front',
        mapping: [{ key: 'scale', label: 'Scale', min: 0, max: 1e3, initial: 1 }],
      },
      {
        key: 'refractory',
        label: 'Initial recovery',
        mapping: [{ key: 'scale', label: 'Scale', min: 0, max: 1e3, initial: 1 }],
      },
    ],
    outputs: [{ selection: { output: 'value' }, label: 'Excitation', units: 'dimensionless' }],
    edges: ['reflect', 'wrap'],
  },
  'gray-scott': {
    label: 'Gray-Scott',
    timeStep: { key: 'timeStep', label: 'Time step', min: 0.1, max: 0.99, initial: 0.8 },
    params: [
      // U_t = Du∇²U − R·UV² + F(1 − U), V_t = Dv∇²V + R·UV² − (F + k)V with R = grayScottRate; Du ≈ 2 Dv forms patterns.
      { key: 'diffusionU', label: 'Diffusivity U', min: 1e-5, max: 5e-3, initial: 6.1e-4 },
      { key: 'diffusionV', label: 'Diffusivity V', min: 1e-5, max: 5e-3, initial: 3.05e-4 },
      { key: 'feed', label: 'Feed F', min: 0, max: 40, initial: 10.9 },
      { key: 'kill', label: 'Kill k', min: 0, max: 40, initial: 12.4 },
      // A poke seeds a disc of this radius in world units.
      { key: 'dropWidth', label: 'Seed radius', min: 0.002, max: 0.2, initial: 0.015 },
    ],
    // Seeds, read at Restart: where the clamped input is 1 the cells start at U = 0.5, V = 0.25 (Pearson).
    roles: [
      {
        key: 'seed',
        label: 'Seeds',
        mapping: [{ key: 'scale', label: 'Scale', min: 0, max: 1e3, initial: 1 }],
      },
    ],
    outputs: [{ selection: { output: 'value' }, label: 'V', units: 'dimensionless' }],
    edges: ['reflect', 'wrap'],
  },
  smoothlife: {
    label: 'SmoothLife',
    // The model step dt of f' = f + dt (2s − 1) (fx-03jul); the slice is dt / Rate (runtime/grid-solvers/smoothlife.ts).
    timeStep: { key: 'timeStep', label: 'Time step', min: 0.01, max: 0.2, initial: 0.15 },
    // The accepted rule of Rafler 2011: a disc of R/3 and an annulus of R
    // cells fill the transition between a birth and a death interval. The radius is in cells, as the rule is a lattice
    // one, so Refine does not keep the picture's scale. An interval must increase (low < high), or nothing is born.
    params: [
      // Model time units per scene second: 5 at the default step is about 33 steps a second.
      { key: 'rate', label: 'Rate', min: 0.5, max: 30, initial: 5 },
      { key: 'radius', label: 'Radius (cells)', min: 4, max: 8, initial: 6 },
      { key: 'birthLow', label: 'Birth from', min: 0, max: 1, initial: 0.278 },
      { key: 'birthHigh', label: 'Birth to', min: 0, max: 1, initial: 0.365 },
      { key: 'deathLow', label: 'Death from', min: 0, max: 1, initial: 0.267 },
      { key: 'deathHigh', label: 'Death to', min: 0, max: 1, initial: 0.445 },
      // A poke seeds a noise disc of this radius in world units.
      { key: 'dropWidth', label: 'Seed radius', min: 0.005, max: 0.2, initial: 0.03 },
    ],
    // Seeds, read at Restart: occupancy starts as the clamped input times uniform noise, so a blob grows spots.
    roles: [
      {
        key: 'seed',
        label: 'Seeds',
        mapping: [{ key: 'scale', label: 'Scale', min: 0, max: 1e3, initial: 1 }],
      },
    ],
    outputs: [{ selection: { output: 'value' }, label: 'Occupancy', units: 'dimensionless' }],
    edges: ['wrap'],
  },
  'cahn-hilliard': {
    label: 'Cahn–Hilliard',
    timeStep: { key: 'timeStep', label: 'Time step (model time)', min: 0.1, max: 0.5, initial: 0.25 },
    params: [
      { key: 'rate', label: 'Rate (model time/s)', min: 0.5, max: 30, initial: 30 },
      { key: 'gamma', label: 'Interface coefficient γ (model length²)', min: 1.5, max: 8, initial: 1.5 },
      { key: 'mean', label: 'Mean composition', min: -1, max: 1, initial: 0.12 },
      { key: 'noise', label: 'Noise amplitude', min: 0, max: 0.3, initial: 0.15 },
      { key: 'dropWidth', label: 'Stir radius', min: 0.005, max: 0.2, initial: 0.08 },
    ],
    roles: [
      {
        key: 'initial',
        label: 'Initial composition',
        mapping: [{ key: 'scale', label: 'Scale', min: -100, max: 100, initial: 1 }],
      },
    ],
    outputs: [{ selection: { output: 'value' }, label: 'Composition', units: 'dimensionless' }],
    edges: ['wrap'],
    powerOfTwo: true,
  },
  fluid: {
    label: 'Fluid',
    // Cells the fastest authored speed moves per step (fx-03jul), not a fraction of a limit: Stable Fluids has none.
    timeStep: { key: 'timeStep', label: 'Time step', min: 0.1, max: 4, initial: 2 },
    // Speeds are world units per scene second, so none of them depends on the size.
    params: [
      // The speed of the open edges' flow, entering at the left edge and leaving at the right.
      { key: 'inflow', label: 'Inflow speed', min: 0, max: 4, initial: 0.5 },
      // The cap on a stir: it pushes at your drag speed up to this (fx-ptn7w) and the step basis reads it.
      { key: 'stirSpeed', label: 'Stir speed', min: 0.05, max: 4, initial: 1 },
      // A stir or dye poke is a Gaussian of this σ in world units.
      { key: 'dropWidth', label: 'Stir width', min: 0.005, max: 0.2, initial: 0.03 },
      // Signed upward acceleration per unit of dye in world units per second² (fx-rt9v7, Boussinesq without an ambient
      // term). The slice reads the current value: the speed it reaches is about 1.2·sqrt(|β|·H) (fx-fo1kk).
      { key: 'buoyancy', label: 'Buoyancy', min: -4, max: 4, initial: 0 },
      // Dye decays at this rate per scene second, so a source that holds dye does not fill the box for good.
      { key: 'dyeFade', label: 'Dye fade', min: 0, max: 2, initial: 0 },
      // A flat flow has no depth for its swirls to break up in; they lose this share of their speed per scene second.
      { key: 'eddyBreakup', label: 'Eddy breakup', min: 0, max: 5, initial: 0 },
      // Sweeps of each slice's pressure solve over the nodes, after its coarse correction.
      { key: 'pressureSweeps', label: 'Pressure sweeps', min: 1, max: 100, initial: 4, integer: true },
      // The dye of the air round an open-air grid, which its own air fades to and rises or sinks in.
      { key: 'surroundings', label: 'Surroundings (open air)', min: -1, max: 1, initial: 0 },
    ],
    // The dye is signed, 0 at rest, so it doubles as a temperature: warm air above 0, cold air below. Obstacles are solid
    // where the input exceeds the level (the walls' rule). A dye source holds the dye at least at min(1, scale · input)
    // inside its shape. Vents and leaks act where their input is positive. Vents (one setting for all) blow the air at
    // Speed along Direction in the grid's frame and bring its dye to Supply; leaks take the dye toward Outside at Rate
    // per scene second. Every source stays within -1..1.
    roles: [
      {
        key: 'obstacles',
        label: 'Obstacles',
        mapping: [{ key: 'level', label: 'Level', min: -1e3, max: 1e3, initial: 0.5 }],
      },
      {
        key: 'dyeSource',
        label: 'Dye source',
        mapping: [{ key: 'scale', label: 'Scale', min: 0, max: 1e3, initial: 1 }],
      },
      {
        key: 'vents',
        label: 'Vents',
        mapping: [
          { key: 'speed', label: 'Speed', min: 0, max: 4, initial: 0.5 },
          { key: 'direction', label: 'Direction (°, 90 is down)', min: -180, max: 180, initial: 90 },
          { key: 'supply', label: 'Supply', min: -1, max: 1, initial: -1 },
        ],
      },
      {
        key: 'leaks',
        label: 'Leaks',
        mapping: [
          { key: 'rate', label: 'Rate', min: 0, max: 100, initial: 2 },
          { key: 'outside', label: 'Outside', min: -1, max: 1, initial: 1 },
        ],
      },
      // A heater of a given power: it warms whatever air is in it, so faster air leaves it less warm.
      {
        key: 'heat',
        label: 'Heat source',
        mapping: [{ key: 'rate', label: 'Warming per second', min: 0, max: 10, initial: 0.1 }],
      },
    ],
    mask: 'obstacles',
    outputs: [
      {
        selection: { output: 'velocity', meaning: 'velocity' },
        label: 'Velocity',
        units: 'world/scene-second',
      },
      { selection: { output: 'value' }, label: 'Dye', units: 'dimensionless' },
    ],
    // Reflect is a closed box, open a channel with inflow at the left and outflow at the right, open-air the ground with
    // air that leaves and enters at the sides and the top, wrap periodic.
    edges: ['reflect', 'open', 'open-air', 'wrap'],
  },
  // The fluid with its air's own cargo (runtime/grid-solvers/house.ts): the same passes, roles and dye, which is the
  // temperature here (`houseCelsius`).
  house: {
    label: 'House air',
    timeStep: { key: 'timeStep', label: 'Time step', min: 0.1, max: 4, initial: 2 },
    params: [
      { key: 'outside', label: 'Outside (°C)', min: -20, max: 40, initial: 5 },
      // Walls, floors and radiators bring the air indoors back to 20 °C, closing this share of the gap per second.
      { key: 'warming', label: 'Walls warm the air (per second)', min: 0, max: 1, initial: 0.02 },
      { key: 'stirSpeed', label: 'Stir speed', min: 0.05, max: 4, initial: 0.2 },
      { key: 'dropWidth', label: 'Stir width', min: 0.005, max: 0.2, initial: 0.03 },
      { key: 'buoyancy', label: 'Buoyancy', min: 0, max: 4, initial: 0 },
      { key: 'eddyBreakup', label: 'Eddy breakup', min: 0, max: 5, initial: 0.12 },
      { key: 'pressureSweeps', label: 'Pressure sweeps', min: 1, max: 100, initial: 4, integer: true },
      { key: 'unit', label: 'Ventilation unit', min: 0, max: 1, initial: 0, integer: true },
      { key: 'fan', label: 'Fan (m³ an hour)', min: 0, max: 400, initial: 120 },
      { key: 'recovery', label: 'Heat recovery', min: 0, max: 1, initial: 1, integer: true },
      { key: 'humidity', label: 'Humidity outside (%)', min: 0, max: 100, initial: 80 },
      { key: 'shower', label: 'Shower', min: 0, max: 1, initial: 0, integer: true },
      { key: 'pot', label: 'Boiling pot', min: 0, max: 1, initial: 0, integer: true },
    ],
    roles: [
      {
        key: 'obstacles',
        label: 'Walls and what is shut',
        mapping: [{ key: 'level', label: 'Level', min: -1e3, max: 1e3, initial: 0 }],
      },
      {
        key: 'dyeSource',
        label: 'Held warm',
        mapping: [{ key: 'scale', label: 'Scale', min: 0, max: 1e3, initial: 1 }],
      },
      {
        key: 'vents',
        label: 'Wind',
        mapping: [
          { key: 'speed', label: 'Speed', min: 0, max: 4, initial: 0 },
          { key: 'direction', label: 'Direction (°, 90 is down)', min: -180, max: 180, initial: 0 },
        ],
      },
      // Everywhere else is outdoors, where the air turns to the outside's at the rate.
      {
        key: 'indoors',
        label: 'Indoors',
        mapping: [{ key: 'mixing', label: 'Outdoors mixes (per second)', min: 0, max: 100, initial: 1 }],
      },
      {
        key: 'heat',
        label: 'Fire',
        mapping: [{ key: 'rate', label: 'Warming per second', min: 0, max: 10, initial: 0.1 }],
      },
    ],
    mask: 'obstacles',
    outputs: [
      {
        selection: { output: 'velocity', meaning: 'velocity' },
        label: 'Velocity',
        units: 'world/scene-second',
      },
      { selection: { output: 'value' }, label: 'Temperature (°C)', units: 'dimensionless' },
      {
        selection: { kind: 'scalar', output: 'named', name: 'stale' },
        label: 'Stale air',
        units: 'dimensionless',
      },
      {
        selection: { kind: 'scalar', output: 'named', name: 'humidity' },
        label: 'Humidity (%)',
        units: 'dimensionless',
      },
      // Per kg of air; in a wall's first cell the water that lies on its face.
      {
        selection: { kind: 'scalar', output: 'named', name: 'moisture' },
        label: 'Water (g/kg)',
        units: 'dimensionless',
      },
    ],
    edges: ['open-air'],
  },
  'shallow-water': {
    label: 'Shallow water',
    timeStep: { key: 'timeStep', label: 'Time step', min: 0.1, max: 0.99, initial: 0.8 },
    params: [
      // Where the water stands at Restart, in the ground's datum; a drop raises it by a Gaussian of dropWidth.
      { key: 'seaLevel', label: 'Sea level', min: -10, max: 10, initial: 0 },
      // Water above sea level the slice allows for drops and run-up, on top of the deepest water at rest.
      { key: 'depthMargin', label: 'Depth margin', min: 0.001, max: 1, initial: 0.05 },
      { key: 'dropWidth', label: 'Drop width', min: 0.002, max: 0.2, initial: 0.02 },
      { key: 'f0', label: 'Coriolis frequency', min: -12, max: 12, initial: 0 },
      // How much of its own momentum the water carries along (1: all of it), and the bed's drag coefficient.
      { key: 'advection', label: 'Advection', min: 0, max: 1, initial: 0 },
      { key: 'drag', label: 'Bottom drag', min: 0, max: 0.5, initial: 0 },
      // The swell open edges let in: its height from trough to crest over the deepest water, its main period, and the
      // direction it travels in degrees, clockwise from the right.
      { key: 'swellHeight', label: 'Swell height', min: 0, max: 0.05, initial: 0 },
      { key: 'swellPeriod', label: 'Swell period', min: 0.3, max: 5, initial: 0.9 },
      { key: 'swellDirection', label: 'Swell direction', min: -180, max: 180, initial: 0 },
      // 1: the water starts in stripes of two dyes and every drop carries one, in place of foam. The water then also
      // finds back to the sea level over 40 s, so its amount is not kept.
      { key: 'dye', label: 'Dye', min: 0, max: 1, initial: 0, integer: true },
      // Scene seconds between drops that fall by themselves until the first one by hand; 0 for none.
      { key: 'dropEvery', label: 'Drop every', min: 0, max: 60, initial: 0 },
    ],
    // Ground is the bed's height scale · (input - level), never below -deepest: the clamp bounds the deepest water, which
    // sets the slice (runtime/grid-solvers/shallow-water.ts). The coastline is where it meets the sea level. Unbound, the
    // bed is flat at -deepest.
    roles: [
      {
        key: 'ground',
        label: 'Ground',
        mapping: [
          { key: 'level', label: 'Level', min: -1e3, max: 1e3, initial: 0 },
          { key: 'scale', label: 'Scale', min: -1e3, max: 1e3, initial: 0.5 },
          { key: 'deepest', label: 'Deepest', min: 0.001, max: 10, initial: 0.1 },
        ],
      },
    ],
    // The surface (ground plus depth) in the ground's datum, and the depth itself: below the wet threshold a point is dry,
    // no value, so the shore antialiases and moves with the swash.
    outputs: [
      { selection: { output: 'value' }, label: 'Surface', units: 'dimensionless' },
      {
        selection: { kind: 'scalar', output: 'named', name: 'depth' },
        label: 'Depth',
        units: 'dimensionless',
      },
      {
        selection: { output: 'velocity', meaning: 'velocity' },
        label: 'Velocity',
        units: 'world/scene-second',
      },
      // Left by breaking waves (open edges, Advection or Bottom drag; else none): the share of the surface foam
      // covers, and how wet the ground still is. With Dye, foam is the dye: one colour above 0, the other below.
      { selection: { kind: 'scalar', output: 'named', name: 'foam' }, label: 'Foam', units: 'dimensionless' },
      {
        selection: { kind: 'scalar', output: 'named', name: 'wetness' },
        label: 'Wet ground',
        units: 'dimensionless',
      },
    ],
    wet: { output: 'depth', threshold: 1e-3 },
    // Open edges are the sea going on: they hold the sea level, let waves out and the swell in.
    edges: ['reflect', 'wrap', 'open'],
  },
  quantum: {
    label: 'Quantum',
    // The complex leapfrog's limit |dt·E| < 1 for the potential clamp and the grid's kinetic peak (runtime/grid-solvers/quantum.ts).
    timeStep: { key: 'timeStep', label: 'Time step', min: 0.1, max: 0.99, initial: 0.9 },
    params: [
      // The packet at Restart (and every launch): its centre as a fraction of the extent, the σ of its density in world
      // units, and its wavenumber in radians per world unit (the speed is α·k, y down).
      { key: 'packetX', label: 'Packet x', min: 0, max: 1, initial: 0.2 },
      { key: 'packetY', label: 'Packet y', min: 0, max: 1, initial: 0.5 },
      { key: 'packetWidth', label: 'Packet width', min: 0.01, max: 0.5, initial: 0.05 },
      { key: 'momentumX', label: 'Momentum x', min: -1e3, max: 1e3, initial: 100 },
      { key: 'momentumY', label: 'Momentum y', min: -1e3, max: 1e3, initial: 0 },
      // Open edges' absorbing band beyond the extent, in the longest de Broglie wavelength on the grid (fx-nfb76).
      { key: 'bandWidth', label: 'Band width', min: 0.5, max: 4, initial: 1.5 },
      // The detector screen (fx-htpl1): its column as a fraction of the extent, and whether each hit launches the next
      // packet (0 or 1; from 0.5 up).
      { key: 'screenX', label: 'Screen x', min: 0, max: 1, initial: 0.9 },
      { key: 'fireRepeatedly', label: 'Fire repeatedly', min: 0, max: 1, initial: 0 },
      // The average density's EMA time constant in scene seconds (fx-gouyx): long enough to cover several crossings of
      // the packet's orbit, or the picture follows the packet instead of its paths.
      { key: 'averaging', label: 'Averaging time', min: 0.05, max: 60, initial: 10 },
      // The Aharonov-Bohm solenoid (fx-sdgox): its flux in flux quanta (0 is none) and its centre as a fraction of the
      // extent. The wall that pins the packet off the solenoid is the scene's (the walls role); the branch cut of the
      // Peierls phase runs from the centre's column to the +x edge, between the rows either side of the centre.
      { key: 'flux', label: 'Flux', min: -3, max: 3, initial: 0 },
      { key: 'solenoidX', label: 'Solenoid x', min: 0, max: 1, initial: 0.5 },
      { key: 'solenoidY', label: 'Solenoid y', min: 0, max: 1, initial: 0.5 },
    ],
    // Walls pin ψ = 0 (opaque slits and boxes cost no slice). The potential V = clamp(scale · input, min, max) in rad per
    // scene second is the finite barrier or well; both ends of the clamp bound the slice, and an unbound role is V = 0.
    roles: [
      {
        key: 'walls',
        label: 'Walls',
        mapping: [{ key: 'level', label: 'Level', min: -1e3, max: 1e3, initial: 0.5 }],
      },
      {
        key: 'potential',
        label: 'Potential',
        mapping: [
          { key: 'scale', label: 'Scale', min: -1e4, max: 1e4, initial: 1 },
          { key: 'min', label: 'Lowest', min: -1e3, max: 0, initial: -50 },
          { key: 'max', label: 'Highest', min: 0, max: 1e3, initial: 50 },
        ],
      },
    ],
    mask: 'walls',
    spline: true,
    outputs: [
      { selection: { output: 'amplitude' }, label: 'Wave function', units: 'dimensionless' },
      // The detector screen's dots: one Gaussian of σ one cell per packet that arrived, kept until Restart.
      { selection: { kind: 'scalar', output: 'named', name: 'hits' }, label: 'Hits', units: 'dimensionless' },
      // The EMA of the conserved density Re(ψ_n* ψ_n+1) in grid time: a packet's long-time paths, scars in a stadium.
      { selection: { output: 'density' }, label: 'Average density', units: 'dimensionless' },
    ],
    edges: ['open', 'reflect', 'wrap'],
    // The packet's de Broglie wavelength 2π/k, floored by its width's own spread (1/σ) so a packet at rest has a band.
    longestWavelength: (definition) => (2 * Math.PI) / quantumBandWavenumber(definition),
  },
  gas: {
    label: 'Gas',
    // The slice is 0.1·sqrt(1/stiffness) times this (mass 1).
    timeStep: { key: 'timeStep', label: 'Time step', min: 0.1, max: 1, initial: 0.4 },
    // Lengths are in cells and speeds in cells per scene second, so the gas is the lattice's, not the world's.
    params: [
      // Particles in the box; a change reseeds them. Up to particleCount.max in runtime/grid-particles.ts.
      { key: 'count', label: 'Particles', min: 100, max: 200000, initial: 20000, integer: true },
      // The contact distance in cells; the neighbour search covers one cell around, so it stops there.
      { key: 'radius', label: 'Radius', min: 0.05, max: 1, initial: 0.5 },
      // Acceleration of a pair in contact at zero separation, cells per second squared.
      { key: 'stiffness', label: 'Stiffness', min: 1, max: 10000, initial: 400 },
      // The spread of the initial speeds, cells per scene second.
      { key: 'temperature', label: 'Temperature', min: 0, max: 200, initial: 10 },
      // A poke gathers a fraction of the particles into a disc of this radius in world units.
      { key: 'dropWidth', label: 'Poke radius', min: 0.005, max: 0.3, initial: 0.04 },
    ],
    // Walls are solid where the input exceeds the level (the obstacles' rule). Initial density: where the bound input is
    // positive each cell keeps a particle with probability min(scale · input, 1), none where it is not; an even fill
    // where the role has no value.
    roles: [
      {
        key: 'walls',
        label: 'Walls',
        mapping: [{ key: 'level', label: 'Level', min: -1e3, max: 1e3, initial: 0.5 }],
      },
      {
        key: 'initial',
        label: 'Initial density',
        mapping: [{ key: 'scale', label: 'Scale', min: 0, max: 1e3, initial: 1 }],
      },
    ],
    mask: 'walls',
    // The deposited particle count per node, and their mean velocity.
    outputs: [
      { selection: { output: 'value' }, label: 'Density', units: 'dimensionless' },
      {
        selection: { output: 'velocity', meaning: 'velocity' },
        label: 'Velocity',
        units: 'world/scene-second',
      },
    ],
    edges: ['reflect'],
  },
  'gas-dynamics': {
    label: 'Gas dynamics',
    // The step as a fraction of the signal speed bound S (runtime/grid-solvers/gas-dynamics.ts): unsplit 2D MUSCL-Hancock
    // is stable to a Courant number near 1 summed over the axes, and S already carries the margin param.
    timeStep: { key: 'timeStep', label: 'Time step', min: 0.1, max: 1, initial: 0.5 },
    // An ideal gas, gamma 1.4, in world units and scene seconds. The ambient state fills the grid except where the
    // initial roles say otherwise. The inflow state enters at the left edge of open edges when its speed is above 0
    // (else open edges copy the edge cell).
    params: [
      { key: 'density', label: 'Density', min: 1e-3, max: 1e3, initial: 1 },
      { key: 'pressure', label: 'Pressure', min: 1e-3, max: 1e4, initial: 1 },
      { key: 'inflowSpeed', label: 'Inflow speed', min: 0, max: 100, initial: 0 },
      // Above 0, the gas starts at rest and is brought to the inflow speed as a whole, as air is for whoever flies through
      // it, and the slice allows for flows this fast at any time.
      { key: 'topSpeed', label: 'Top speed', min: 0, max: 100, initial: 0 },
      { key: 'inflowDensity', label: 'Inflow density', min: 1e-3, max: 1e3, initial: 1 },
      { key: 'inflowPressure', label: 'Inflow pressure', min: 1e-3, max: 1e4, initial: 1 },
      // The slice assumes no signal outruns this multiple of the fastest the authored states allow; a flow that does
      // runs away and halts the grid.
      { key: 'margin', label: 'Speed margin', min: 1, max: 8, initial: 2 },
      // A drop sets off a charge: a disc of hot gas at rest (0: a drop does nothing). The first goes off
      // as the grid's time starts, unless a drop starts it, `burstX` right of the middle and `burstY` below it.
      { key: 'burstPressure', label: 'Charge pressure', min: 0, max: 1e4, initial: 0 },
      { key: 'burstDensity', label: 'Charge density', min: 1e-3, max: 1e3, initial: 1 },
      { key: 'burstRadius', label: 'Charge radius', min: 0.005, max: 0.2, initial: 0.04 },
      { key: 'burstX', label: 'First charge across', min: -5, max: 5, initial: 0 },
      { key: 'burstY', label: 'First charge down', min: -5, max: 5, initial: 0 },
      // A charge at the pressure of the air at rest is a bubble instead: air there as dense as the charge, as hot or cold air
      // is. Above 1, a shock this many times as fast as sound can be sent from the left, and before each one such bubbles
      // fill the initial density region.
      { key: 'shock', label: 'Shock', min: 0, max: strongestShock, initial: 0 },
      // Hot gas gives off its heat as light until it is a little warmer than the air (0: it keeps it).
      { key: 'cooling', label: 'Cooling time', min: 0, max: 100, initial: 0 },
      // The share of the water it could hold that the air at rest does: what it cannot hold as it expands is fog
      // (fields/fog.wgsl). The gas itself does not feel it.
      { key: 'humidity', label: 'Humidity', min: 0, max: 1, initial: 0 },
      // Scene seconds the gas is held after a Restart, as behind a diaphragm.
      { key: 'hold', label: 'Hold', min: 0, max: 100, initial: 0 },
      // Whether each cell keeps the highest pressure it has felt since Restart, as one more plane behind the outputs.
      { key: 'keeps', label: 'Keep the highest pressure', min: 0, max: 1, initial: 0, integer: true },
    ],
    // Walls reflect where the input exceeds the level. An initial region holds its value where the input exceeds its
    // level (the ambient state elsewhere); the slice's speed bound reads these values.
    roles: [
      {
        key: 'walls',
        label: 'Walls',
        mapping: [{ key: 'level', label: 'Level', min: -1e3, max: 1e3, initial: 0.5 }],
      },
      {
        key: 'density',
        label: 'Initial density',
        mapping: [
          { key: 'level', label: 'Level', min: -1e3, max: 1e3, initial: 0 },
          { key: 'value', label: 'Density', min: 1e-3, max: 1e3, initial: 1 },
        ],
      },
      {
        key: 'pressure',
        label: 'Initial pressure',
        mapping: [
          { key: 'level', label: 'Level', min: -1e3, max: 1e3, initial: 0 },
          { key: 'value', label: 'Pressure', min: 1e-3, max: 1e4, initial: 1 },
        ],
      },
    ],
    mask: 'walls',
    // Pressure, the Mach number |u|/c and the raw relative density gradient |∇ρ|h/ρ for schlieren
    // (fields/grid-gas-dynamics.wgsl). The planes are in this order.
    outputs: [
      { selection: { output: 'value' }, label: 'Density', units: 'dimensionless' },
      {
        selection: { output: 'velocity', meaning: 'velocity' },
        label: 'Velocity',
        units: 'world/scene-second',
      },
      {
        selection: { kind: 'scalar', output: 'named', name: 'pressure' },
        label: 'Pressure',
        units: 'dimensionless',
      },
      { selection: { kind: 'scalar', output: 'named', name: 'mach' }, label: 'Mach', units: 'dimensionless' },
      {
        selection: { kind: 'scalar', output: 'named', name: 'schlieren' },
        label: 'Schlieren',
        units: 'dimensionless',
      },
    ],
    // Open edges copy the edge cell, with the authored inflow at the left.
    edges: ['reflect', 'open', 'wrap'],
  },
  sound: {
    label: 'Sound over land',
    timeStep: { key: 'timeStep', label: 'Time step', min: 0.1, max: 0.99, initial: 0.9 },
    params: [
      // World units per scene second; at 2 km a unit, still air of 20 °C in true time.
      { key: 'speed', label: 'Speed of sound', min: 0.01, max: 2, initial: 0.1715 },
      // σ of the pulse across the bolt, in world units: 7 m, so that its waves are about 30 m long (11 Hz).
      { key: 'dropWidth', label: 'Pulse width', min: 0.002, max: 0.05, initial: 0.0035 },
      { key: 'bandWidth', label: 'Band width', min: 0.5, max: 4, initial: 1.5 },
      // World units from the grid's middle down to the flat ground; whether a storm strikes by itself.
      { key: 'ground', label: 'Ground', min: -5, max: 5, initial: 0.49 },
      { key: 'storm', label: 'Storm', min: 0, max: 1, integer: true, initial: 0 },
    ],
    // Rock where the input, a depth in world units, exceeds the level; the solver breaks its slopes into cliffs.
    roles: [
      {
        key: 'walls',
        label: 'Land',
        mapping: [{ key: 'level', label: 'Level', min: -1e3, max: 1e3, initial: 0 }],
      },
    ],
    outputs: [{ selection: { output: 'value' }, label: 'Pressure', units: 'dimensionless' }],
    instruments: 12,
    edges: ['open'],
    longestWavelength: (definition) => waveDropWavelength * definition.params.dropWidth,
  },
  // The wave grid with an antenna in it: a row of emitters near the lower edge, which sends a pulse and then listens
  // (runtime/radar-grid.ts, fields/grid-radar.wgsl).
  radar: {
    label: 'Radar',
    timeStep: { key: 'timeStep', label: 'Time step', min: 0.5, max: 0.99, initial: 0.9 },
    params: [
      { key: 'aim', label: 'Beam (degrees from ahead)', min: -60, max: 60, initial: 0 },
      // World units per scene second.
      { key: 'speed', label: 'Speed of the waves', min: 0.1, max: 4, initial: 0.5 },
      { key: 'wavelength', label: 'Wavelength', min: 0.0125, max: 0.03, initial: 1 / 60 },
      { key: 'emitters', label: 'Emitters', min: 2, max: 16, initial: 12, integer: true },
      { key: 'pulse', label: 'Pulse length (waves)', min: 3, max: 12, initial: 5 },
      { key: 'bandWidth', label: 'Band width', min: 0.5, max: 4, initial: 1.5 },
      // The receiver's own noise after one pulse, in decibels against what was sent; none at the lowest.
      { key: 'noise', label: 'Noise (dB)', min: -60, max: -10, initial: -60 },
      { key: 'pulses', label: 'Pulses added up', min: 1, max: 16, initial: 1, integer: true },
      // Scene seconds from the first beam to the last. The waves run as much faster as that takes.
      { key: 'turn', label: 'Time of a sweep (s)', min: 5, max: 60, initial: 10 },
    ],
    // Metal where the input, a depth in world units, exceeds the level. Loss: the damping rate scale · (input + skin) per period where that
    // is positive, so an object bound to both is metal in a skin that swallows waves, the more the deeper they get.
    roles: [
      {
        key: 'walls',
        label: 'Metal',
        mapping: [{ key: 'level', label: 'Level', min: -1e3, max: 1e3, initial: 0 }],
      },
      { key: 'index', label: 'Index', mapping: [] },
      {
        key: 'loss',
        label: 'Loss',
        mapping: [
          { key: 'scale', label: 'Scale', min: 0, max: 1e3, initial: 240 },
          { key: 'skin', label: 'Skin', min: 0, max: 0.1, initial: 1 / 60 },
        ],
      },
      // The metal behind a row of antennas, each wired to the one that mirrors it.
      { key: 'row', label: 'Van Atta row', mapping: [], kind: 'row' },
    ],
    outputs: [{ selection: { output: 'value' }, label: 'Wave', units: 'dimensionless' }],
    instruments: 4,
    edges: ['open'],
    longestWavelength: ({ params }) => params.wavelength,
  },
  poisson: {
    label: 'Poisson',
    // A steady solve has no time step: a slice is 1/60 scene second (runtime/grid-solvers/poisson.ts).
    timeStep: { key: 'timeStep', label: 'Time step', min: 1, max: 1, initial: 1 },
    params: [
      // Preconditioned conjugate-gradient steps in each slice, warm-started from the last (fx-yhjro). One step per slice
      // stalls (restarted CG at 512² never reaches 1e-4); 4 reaches it from cold in 6-13 slices and after a 5-cell drag in
      // 1-5.
      { key: 'iterations', label: 'Iterations per slice', min: 2, max: 16, initial: 4, integer: true },
    ],
    // -div(k grad phi) = rho. Conductivity k = clamp(1 + gain · max(input, 0), min, max) between nodes by harmonic mean;
    // charge rho = scale · max(input, 0). A conductor holds phi at `held` and a ground at 0 where its input exceeds the
    // level: a shape's input is its depth, so the potential is a constant of the role, not the input, and two potentials
    // need two roles.
    roles: [
      {
        key: 'conductivity',
        label: 'Conductivity',
        mapping: [
          { key: 'gain', label: 'Gain', min: -1e3, max: 1e3, initial: 1 },
          { key: 'min', label: 'Smallest', min: 0, max: 1, initial: 0 },
          { key: 'max', label: 'Largest', min: 1, max: 100, initial: 4 },
        ],
      },
      {
        key: 'charge',
        label: 'Charge',
        mapping: [{ key: 'scale', label: 'Scale', min: -1e3, max: 1e3, initial: 1 }],
      },
      {
        key: 'conductor',
        label: 'Conductor',
        mapping: [
          { key: 'level', label: 'Level', min: -1e3, max: 1e3, initial: 0.5 },
          { key: 'held', label: 'Potential', min: -1e3, max: 1e3, initial: 1 },
        ],
      },
      {
        key: 'ground',
        label: 'Ground',
        mapping: [{ key: 'level', label: 'Level', min: -1e3, max: 1e3, initial: 0.5 }],
      },
    ],
    // phi in the units of the conductor potentials and charge; Field −∇phi and Flux k·Field (current in a plate, water
    // flow in soil) per world unit (fx-dcp2y). The native output stays first.
    outputs: [
      { selection: { output: 'value' }, label: 'Potential', units: 'dimensionless' },
      {
        selection: { kind: 'vector', output: 'named', name: 'field' },
        label: 'Field',
        units: 'dimensionless',
      },
      { selection: { kind: 'vector', output: 'named', name: 'flux' }, label: 'Flux', units: 'dimensionless' },
    ],
    edges: ['reflect', 'wrap'],
  },
  growth: {
    label: 'Growth',
    // A slice is one solve and one round of growth, 120 a scene second (runtime/grid-solvers/growth.ts).
    timeStep: { key: 'timeStep', label: 'Time step', min: 1, max: 1, initial: 1 },
    params: [
      // Growth goes as the field to this power: 0 fills in like moss, 1 is diffusion-limited aggregation, 6 a bare streak.
      { key: 'exponent', label: 'Exponent', min: 0, max: 8, initial: 2 },
      // Cells the strongest tip grows in a scene second; at most one a slice.
      { key: 'speed', label: 'Growth speed', min: 2, max: 240, initial: 120 },
      // How readily more branches leave the seed after the first: 0 is a single bolt.
      { key: 'leaders', label: 'Side leaders', min: 0, max: 1, initial: 1 },
      // Brightness of the flash when a tip reaches the ground.
      { key: 'flash', label: 'Flash', min: 0, max: 1, initial: 1 },
      // Scene seconds from reaching the ground to the next growth.
      { key: 'pause', label: 'Pause', min: 1, max: 60, initial: 2.5 },
      // Whether growths follow each other by themselves; without it each is asked for (`trigger` of the grid's adapter).
      { key: 'storm', label: 'Again and again', min: 0, max: 1, integer: true, initial: 1 },
    ],
    // The Poisson row's planes in its order, as the solve reads them. Growth starts at the conductor, held at 1.
    roles: [
      {
        key: 'conductivity',
        label: 'Conductivity',
        mapping: [
          { key: 'gain', label: 'Gain', min: -1e3, max: 1e3, initial: 1 },
          { key: 'min', label: 'Smallest', min: 0, max: 1, initial: 0 },
          { key: 'max', label: 'Largest', min: 1, max: 100, initial: 4 },
        ],
      },
      {
        key: 'charge',
        label: 'Charge',
        mapping: [{ key: 'scale', label: 'Scale', min: -1e3, max: 1e3, initial: 1 }],
      },
      {
        key: 'conductor',
        label: 'Seed',
        mapping: [{ key: 'level', label: 'Level', min: -1e3, max: 1e3, initial: 0 }],
      },
      {
        key: 'ground',
        label: 'Ground',
        mapping: [{ key: 'level', label: 'Level', min: -1e3, max: 1e3, initial: 0 }],
      },
    ],
    strands: true,
    // How bright a flash is now and the column it came down in.
    instruments: 1,
    // Light glows at the tips and flashes along the channel; Age runs from the seed's 0.25 to the newest tip's 1.
    outputs: [
      { selection: { output: 'value' }, label: 'Light', units: 'dimensionless' },
      { selection: { kind: 'scalar', output: 'named', name: 'age' }, label: 'Age', units: 'dimensionless' },
      {
        selection: { kind: 'scalar', output: 'named', name: 'potential' },
        label: 'Potential',
        units: 'dimensionless',
      },
    ],
    edges: ['reflect'],
  },
  lbm: {
    label: 'Lattice Boltzmann',
    // A slice is one lattice step and the rate follows the Lattice speed param: the time step does not apply (runtime/grid-solvers/lbm.ts).
    timeStep: { key: 'timeStep', label: 'Time step', min: 1, max: 1, initial: 1 },
    // D2Q9 in lattice units mapped to the world by the step rate and the size: a lattice step is a slice (lbmSlice) and
    // a node 1/size world units. Speeds are world units per scene second and the viscosity world units² per second, so
    // Re = speed · length / viscosity for any length in world units.
    params: [
      { key: 'latticeSpeed', label: 'Lattice speed', min: 0.01, max: 0.3, initial: 0.04 },
      // Entering at the left edge; the Lattice speed sets the steps a second, latticeSpeed / (inflow · size), at least 60.
      { key: 'inflow', label: 'Inflow speed', min: 0, max: 4, initial: 0.2 },
      // Kinematic viscosity before the eddy viscosity, floored at lattice 1e-4 (relaxation time 0.5003).
      { key: 'viscosity', label: 'Viscosity', min: 1e-6, max: 0.1, initial: 2e-4 },
      // The Smagorinsky constant of the eddy viscosity that keeps a low viscosity stable; 0 is plain BGK.
      { key: 'smagorinsky', label: 'Smagorinsky constant', min: 0, max: 0.3, initial: 0.1 },
      // Speeds of moving walls in inflow speeds: the obstacles' surface, positive clockwise as drawn (which lifts,
      // the wind coming from the left), and the floor; a floor at 0 is frictionless, like the ceiling.
      { key: 'spin', label: 'Surface spin', min: -4, max: 4, initial: 0 },
      { key: 'road', label: 'Road speed', min: 0, max: 2, initial: 0 },
      // A NACA 0012 on a pivot (model/naca-wing.ts): its chord in world units, 0 for none, and the tilt it turns to in degrees.
      { key: 'chord', label: 'Wing chord', min: 0, max: 0.6, initial: 0 },
      { key: 'tilt', label: 'Wing tilt', min: -30, max: 30, initial: 0 },
    ],
    // Obstacles are solid where the input exceeds the level (the walls' rule), with halfway bounce-back at their per-node
    // staircase and the mask applied per pixel in display.
    roles: [
      {
        key: 'obstacles',
        label: 'Obstacles',
        mapping: [{ key: 'level', label: 'Level', min: -1e3, max: 1e3, initial: 0.5 }],
      },
    ],
    mask: 'obstacles',
    outputs: [
      {
        selection: { output: 'velocity', meaning: 'velocity' },
        label: 'Velocity',
        units: 'world/scene-second',
      },
      // Positive counterclockwise as drawn, like the Flow's curl reading.
      { selection: { output: 'value' }, label: 'Vorticity', units: '1/scene-second' },
      { selection: { output: 'density' }, label: 'Density', units: 'dimensionless' },
      // p = c_s² (ρ − 1) in lattice units, the gauge pressure of the rest density 1: the physical name for Density.
      {
        selection: { kind: 'scalar', output: 'named', name: 'pressure' },
        label: 'Pressure',
        units: 'dimensionless',
      },
    ],
    // Open: inflow at the left, zero-gradient outflow at the right, slip walls above and below.
    edges: ['open'],
  },
  elastic: {
    label: 'Elastic waves',
    // The staggered velocity-stress step's limit is dt = h / (√2 · vp), in fractions of it at the authored maximum P speed
    // (runtime/grid-solvers/elastic.ts).
    timeStep: { key: 'timeStep', label: 'Time step', min: 0.1, max: 0.99, initial: 0.9 },
    // Speeds in world units per scene second, the density in any mass unit (only ratios matter). The ambient medium fills
    // the grid except where a role's region says otherwise; an S speed of 0 is a liquid. The source is an isotropic stress
    // (explosion, 0) or a shear stress (fault slip, 1; from 0.5 up) in a Gaussian of the drop width, set at Restart at the
    // fractions of the extent (y down) and by every poke. Its strength is in ambient P moduli, 0 for none at Restart.
    params: [
      { key: 'pSpeed', label: 'P speed', min: 1e-3, max: 10, initial: 0.6 },
      // sqrt(3) apart is Poisson's ratio 0.25 (a surface wave at 0.92 of the S speed). Above 0.7071 of the P speed it is
      // held there (a Lamé λ of 0).
      { key: 'sSpeed', label: 'S speed', min: 0, max: 10, initial: 0.3464 },
      { key: 'density', label: 'Density', min: 1e-3, max: 1e3, initial: 1 },
      { key: 'dropWidth', label: 'Source width', min: 0.002, max: 0.2, initial: 0.02 },
      // Open edges' absorbing band beyond the extent, in the longest wavelength on the grid (8 source widths).
      { key: 'bandWidth', label: 'Band width', min: 0.5, max: 4, initial: 1.5 },
      // 0 an explosion, 1 a slip along a fault, a mix between.
      { key: 'sourceKind', label: 'Source kind', min: 0, max: 1, initial: 0 },
      { key: 'faultDip', label: 'Fault angle', min: -90, max: 90, initial: 0 },
      { key: 'sourceX', label: 'Source x', min: 0, max: 1, initial: 0.5 },
      { key: 'sourceY', label: 'Source y', min: 0, max: 1, initial: 0.5 },
      { key: 'sourceStrength', label: 'Source strength', min: -1e3, max: 1e3, initial: 1 },
      // The ground: 0 uniform, 1 the town's cut, 2 the whole Earth (fields/quake-ground.wgsl).
      { key: 'ground', label: 'Ground', min: 0, max: 2, initial: 0, integer: true },
      { key: 'softDepth', label: 'Soft ground depth', min: 0, max: 0.2, initial: 0.08 },
      // Seconds from one quake of a bound origin to the next; 0 for a single one after Restart.
      { key: 'repeat', label: 'Quake every', min: 0, max: 60, initial: 0 },
      // How far a bound origin's slip runs along the fault (fields/quake-ground.wgsl); 0 for one break at the origin.
      { key: 'rupture', label: 'Rupture length', min: 0, max: 1.5, initial: 0 },
      // 1 lets the skin's camera shake with the ground, unless the system asks for reduced motion.
      { key: 'shake', label: 'Camera shake', min: 0, max: 1, initial: 0, integer: true },
      // 1 hangs what the seismograph has written in the sky of the skin.
      { key: 'record', label: 'Seismogram', min: 0, max: 1, initial: 0, integer: true },
      // How many times larger than simulated the skin draws the ground's motion.
      { key: 'exaggeration', label: 'Drawn motion', min: 0, max: 200, initial: 1 },
    ],
    // A region holds its role's value where the input exceeds the level (the ambient parameter elsewhere); the slice's
    // speed bound reads the P speed values.
    roles: [
      {
        key: 'pSpeed',
        label: 'P speed',
        mapping: [
          { key: 'level', label: 'Level', min: -1e3, max: 1e3, initial: 0 },
          { key: 'value', label: 'P speed', min: 1e-3, max: 10, initial: 0.6 },
        ],
      },
      {
        key: 'sSpeed',
        label: 'S speed',
        mapping: [
          { key: 'level', label: 'Level', min: -1e3, max: 1e3, initial: 0 },
          { key: 'value', label: 'S speed', min: 0, max: 10, initial: 0.3464 },
        ],
      },
      {
        key: 'density',
        label: 'Density',
        mapping: [
          { key: 'level', label: 'Level', min: -1e3, max: 1e3, initial: 0 },
          { key: 'value', label: 'Density', min: 1e-3, max: 1e3, initial: 1 },
        ],
      },
      // A round source object whose centre is where the quake starts, instead of the Source x and y.
      {
        key: 'quake',
        label: 'Quake origin',
        mapping: [{ key: 'centre', label: 'Value at its centre', min: 0, max: 10, initial: 0.02 }],
      },
    ],
    // The divergence of the velocity (P waves) first, then the curl (S waves, positive counterclockwise as drawn) and the
    // velocity (fields/grid-elastic.wgsl).
    outputs: [
      { selection: { output: 'value' }, label: 'Divergence (P)', units: '1/scene-second' },
      {
        selection: { kind: 'scalar', output: 'named', name: 'curl' },
        label: 'Curl (S)',
        units: '1/scene-second',
      },
      {
        selection: { output: 'velocity', meaning: 'velocity' },
        label: 'Velocity',
        units: 'world/scene-second',
      },
      {
        selection: { kind: 'vector', output: 'named', name: 'displacement' },
        label: 'Displacement',
        units: 'world',
      },
    ],
    instruments: 2,
    // Open: the top edge is a free surface (stress imaging), the others absorb in a graded band.
    edges: ['open'],
    longestWavelength: (definition) => waveDropWavelength * definition.params.dropWidth,
  },
  ising: spinRow('Ising', 'Spin', 2.269, 'ising'),
  xy: spinRow('XY', 'Spin angle', 0.5, 'xy'),
  crystal: {
    label: 'Crystal',
    // The slice is 0.01 τ times this, τ the reduced time unit; energy holds at the default with the bath off
    // (test/chip/grid-crystal.test.ts).
    timeStep: { key: 'timeStep', label: 'Time step', min: 0.1, max: 1, initial: 0.5 },
    // Lennard-Jones atoms in reduced units: temperatures in bond energies ε, times in τ = σ·sqrt(m/ε).
    params: [
      { key: 'temperature', label: 'Temperature', min: 0, max: 2, initial: 0.3, step: 0.02 },
      // The Langevin friction in 1/τ: how fast the atoms take the set temperature. 0 isolates them.
      { key: 'exchange', label: 'Heat exchange', min: 0, max: 5, initial: 0.3, step: 0.05 },
      // τ per scene second.
      { key: 'pace', label: 'Pace', min: 0.5, max: 40, initial: 10 },
      // Atoms in the box, at most what fits it; a change starts them over.
      { key: 'count', label: 'Atoms', min: 2, max: 20000, initial: 3000, integer: true },
      // The atom size σ in world units.
      { key: 'atomSize', label: 'Atom size', min: 0.005, max: 0.05, initial: 0.0135 },
      // At Restart: 0 spreads the atoms over the box, 1 packs them into one crystal in the middle.
      { key: 'start', label: 'Start as a crystal', min: 0, max: 1, initial: 0, integer: true },
      // A poke heats the atoms in a disc of this radius in world units.
      { key: 'dropWidth', label: 'Poke radius', min: 0.005, max: 0.3, initial: 0.08 },
    ],
    // Heat adds its temperature to the bath's where the input exceeds the level: a hot plate.
    roles: [
      {
        key: 'heat',
        label: 'Heat',
        mapping: [
          { key: 'level', label: 'Level', min: -1e3, max: 1e3, initial: 0 },
          { key: 'value', label: 'Added temperature', min: 0, max: 5, initial: 1 },
        ],
      },
    ],
    // The order ψ6 of the atoms round a node: its size is 1 in a crystal and near 0 in a liquid or gas, its angle six times
    // the turn of the lattice, so each grain has its own.
    outputs: [
      {
        selection: { output: 'amplitude' },
        label: 'Crystal grains',
        units: 'dimensionless',
      },
      { selection: { output: 'value' }, label: 'Temperature', units: 'dimensionless' },
    ],
    edges: ['reflect'],
  },
  lenia: {
    label: 'Lenia',
    // The model step 1/T is part of a creature's rule (T 10), not an accuracy choice, so its range is the one value.
    timeStep: { key: 'timeStep', label: 'Time step', min: 0.1, max: 0.1, initial: 0.1 },
    // The original single-ring rule (fields/grid-lenia.wgsl). The radius is in world units, so Refine keeps the picture.
    params: [
      { key: 'steps', label: 'Steps per second', min: 1, max: 240, initial: 60 },
      { key: 'radius', label: 'Radius', min: 0.02, max: 0.1, initial: 0.05 },
      { key: 'center', label: 'Growth center', min: 0.05, max: 0.5, initial: 0.15 },
      { key: 'width', label: 'Growth width', min: 0.005, max: 0.1, initial: 0.015 },
      // How hard growth falls where the mean occupancy of 4.5 radii around passes the limit; 0 is the original rule.
      { key: 'crowding', label: 'Crowding', min: 0, max: 20, initial: 0 },
      { key: 'crowdLimit', label: 'Crowd limit', min: 0.02, max: 0.3, initial: 0.07 },
      // The occupancy a wall counts as to the cells near it.
      { key: 'wallTouch', label: 'Wall touch', min: 0, max: 0.3, initial: 0.12 },
      // Orbiums Restart scatters over the pool, and which scatter.
      { key: 'creatures', label: 'Creatures', min: 0, max: 40, initial: 8, integer: true, step: 1 },
      { key: 'seed', label: 'Seed', min: 0, max: 65535, initial: 1, integer: true, step: 1 },
    ],
    roles: [
      {
        key: 'walls',
        label: 'Walls',
        mapping: [{ key: 'level', label: 'Level', min: -1e3, max: 1e3, initial: 0 }],
      },
    ],
    mask: 'walls',
    outputs: [{ selection: { output: 'value' }, label: 'Occupancy', units: 'dimensionless' }],
    edges: ['wrap'],
    spline: true,
    powerOfTwo: true,
  },
  splash: {
    label: 'Splashing water',
    // In slices of 1/120 scene second (runtime/grid-solvers/splash.ts): nothing here has a stability limit.
    timeStep: { key: 'timeStep', label: 'Time step', min: 0.25, max: 1, initial: 1 },
    params: [
      // World units per second squared, down the grid; a unit is about 3 m at the initial value.
      { key: 'gravity', label: 'Gravity', min: 0, max: 20, initial: 3 },
      // How much of its own motion each particle keeps beyond what the grid resolves: 0 is thick, 1 is wild.
      { key: 'splash', label: 'Splashiness', min: 0, max: 1, initial: 0.9 },
      { key: 'foam', label: 'Foam', min: 0, max: 3, initial: 1 },
      // The tap's speed, down the grid, in world units per second.
      { key: 'flow', label: 'Tap flow', min: 0, max: 3, initial: 0.8 },
      // The most water the grid can hold, in world units squared; a tap runs dry at it. Changing it restarts the grid.
      { key: 'capacity', label: 'Most water', min: 0.01, max: 10, initial: 0.6 },
      // A poke carries or throws the water within this σ in world units.
      { key: 'dropWidth', label: 'Poke radius', min: 0.005, max: 0.3, initial: 0.05 },
      // Conjugate-gradient steps of each slice's pressure solve, warm-started from the last.
      { key: 'iterations', label: 'Pressure iterations', min: 1, max: 16, initial: 2, integer: true },
    ],
    // Walls are solid where the input exceeds the level (the obstacles' rule). Water starts where the initial input is
    // positive, and keeps coming where the tap's is.
    roles: [
      {
        key: 'walls',
        label: 'Walls',
        mapping: [{ key: 'level', label: 'Level', min: -1e3, max: 1e3, initial: 0 }],
      },
      { key: 'initial', label: 'Water at the start', mapping: [] },
      { key: 'tap', label: 'Tap', mapping: [] },
      { key: 'ball', label: 'Floating ball', mapping: [], kind: 'body' },
    ],
    mask: 'walls',
    // Cover is 1 in the water and 0 in the air, its surface at 0.5. Water above is what light crosses to reach a point,
    // in world units. The Water drawing reads all four (fields/field-art-water.wgsl) by this order.
    outputs: [
      { selection: { output: 'value' }, label: 'Cover', units: 'dimensionless' },
      {
        selection: { output: 'velocity', meaning: 'velocity' },
        label: 'Velocity',
        units: 'world/scene-second',
      },
      {
        selection: { kind: 'scalar', output: 'named', name: 'above' },
        label: 'Water above',
        units: 'dimensionless',
      },
      { selection: { kind: 'scalar', output: 'named', name: 'foam' }, label: 'Foam', units: 'dimensionless' },
    ],
    // Reflect is a closed tank; open lets the water leave at the edges.
    edges: ['reflect', 'open'],
  },
  'two-liquids': {
    label: 'Two liquids',
    // Of the longest slice that keeps ripples, the surface and thickness in step (runtime/grid-solvers/two-liquids.ts).
    timeStep: { key: 'timeStep', label: 'Time step', min: 0.25, max: 1, initial: 1 },
    // Lengths are world units and times scene seconds. The oil's share is conserved, so a change of Amount restarts.
    params: [
      { key: 'amount', label: 'Oil', min: 0.05, max: 0.6, initial: 0.3 },
      // Surface tension over density; soap (0 or 1) leaves a tenth of it.
      { key: 'tension', label: 'Surface tension', min: 0.0005, max: 0.02, initial: 0.005 },
      { key: 'soap', label: 'Soap', min: 0, max: 1, initial: 0, integer: true },
      // Kinematic viscosity, one for both liquids.
      { key: 'thickness', label: 'Thickness', min: 0.0001, max: 0.01, initial: 0.0005 },
      // The oil's upward acceleration, and what each unit of warmth above the middle adds to it.
      { key: 'buoyancy', label: 'Buoyancy', min: 0, max: 4, initial: 1.5 },
      { key: 'heat', label: 'Heat from below', min: 0, max: 8, initial: 0 },
      // The speed of the rolling flow in the first 1.6 seconds.
      { key: 'shake', label: 'How hard Shake shakes', min: 0, max: 2, initial: 0 },
      // The cap on a stir, and the speed the surface is kept sharp at.
      { key: 'stirSpeed', label: 'Stir speed', min: 0.2, max: 2, initial: 0.8 },
      { key: 'dropWidth', label: 'Stir width', min: 0.005, max: 0.2, initial: 0.045 },
    ],
    roles: [],
    // The Water drawing reads all four by this order (fields/field-art-liquids.wgsl): the surface lies at an oil share of
    // one half, Depth is the cells from it into the oil, and Body the oil's share blurred over a tenth of the height.
    outputs: [
      { selection: { output: 'value' }, label: 'Oil', units: 'dimensionless' },
      {
        selection: { output: 'velocity', meaning: 'velocity' },
        label: 'Velocity',
        units: 'world/scene-second',
      },
      {
        selection: { kind: 'scalar', output: 'named', name: 'depth' },
        label: 'Depth',
        units: 'dimensionless',
      },
      { selection: { kind: 'scalar', output: 'named', name: 'body' }, label: 'Body', units: 'dimensionless' },
    ],
    edges: ['reflect'],
  },
  city: {
    label: 'City block',
    // The step follows from the size of the pieces (runtime/city-grid.ts): the time step does not apply.
    timeStep: { key: 'timeStep', label: 'Time step', min: 1, max: 1, initial: 1 },
    params: [
      // What stands ready to wreck it: 0 charges, 1 a wrecking ball on its chain, 2 stones from a sling, 3 the ground, which
      // on soil shakes by the waves of a fault under it.
      { key: 'tool', label: 'Wreck it with', min: 0, max: 3, initial: 0, integer: true, step: 1 },
      // How strong a charge or the shaking is, and how heavy the ball or a stone.
      { key: 'strength', label: 'Size of charge, ball, stone or shaking', min: 0.25, max: 64, initial: 1 },
      // What stands there, in the order of `cityStreets` (model/city-block.ts).
      { key: 'street', label: 'Street', min: 0, max: 6, initial: 0, integer: true, step: 1 },
      // What the houses stand on: 0 a fixed floor, or soil with streets of its own: 1 loose, 2 firm, 3 soft, 4 stiff.
      // In an earthquake about as much falls on 3 as on 4, so it is no choice for the card (docs/field-experiments.md).
      {
        key: 'ground',
        label: 'Ground',
        min: 0,
        max: 4,
        initial: 0,
        integer: true,
        step: 1,
        words: [
          'fixed',
          'loose',
          'firm',
          'soft: about as much falls as on stiff',
          'stiff: about as much falls as on soft',
        ],
      },
      // City seconds per scene second.
      { key: 'pace', label: 'Speed of time', min: 0.05, max: 1, initial: 0.4 },
      // Pieces to half a metre: 1 makes about 8000; 2 makes four times as many, in steps half as long.
      { key: 'detail', label: 'Detail', min: 1, max: 2, initial: 2, integer: true, step: 1 },
      // As for a gas: what the air cannot hold as a blast thins it is fog. Less than this hardly shows any.
      { key: 'humidity', label: 'Humidity', min: 0, max: 1, initial: 0.95 },
      // 0 hides nothing behind dust and smoke; what breaks and falls stays the same.
      { key: 'dust', label: 'Dust', min: 0, max: 1, initial: 1, integer: true, step: 1 },
    ],
    roles: [],
    outputs: [{ selection: { output: 'value' }, label: 'Dust', units: 'dimensionless' }],
    edges: ['open'],
  },
  bridge: {
    label: 'Bridge',
    // The step is fixed (runtime/bridge-solver.ts): the time step does not apply.
    timeStep: { key: 'timeStep', label: 'Time step', min: 1, max: 1, initial: 1 },
    params: [
      // Bridge seconds per scene second.
      { key: 'pace', label: 'Speed of time', min: 0.05, max: 1, initial: 0.6 },
    ],
    roles: [],
    outputs: [{ selection: { output: 'value' }, label: 'Load on the beams', units: 'dimensionless' }],
    edges: ['open'],
  },
  building: {
    label: 'Building',
    // The step is fixed (runtime/building-grid.ts): the time step does not apply.
    timeStep: { key: 'timeStep', label: 'Time step', min: 1, max: 1, initial: 1 },
    params: [
      // What stands there, by `buildingPlaces` (model/building-block.ts): 0 the block, 1 the single house.
      { key: 'place', label: 'Houses', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      // What a click sets off: 0 a charge, 1 a thrown ball.
      { key: 'tool', label: 'Wreck it with', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      { key: 'strength', label: 'Size of charge or ball', min: 0.35, max: 1.4, initial: 1 },
      // The house's seconds per scene second.
      { key: 'pace', label: 'Speed of time', min: 0.05, max: 1, initial: 1 },
      // 0 hides nothing behind dust and smoke; what breaks and falls stays the same.
      { key: 'dust', label: 'Dust', min: 0, max: 1, initial: 1, integer: true, step: 1 },
    ],
    roles: [],
    outputs: [{ selection: { output: 'value' }, label: 'Height in m', units: 'dimensionless' }],
    edges: ['open'],
  },
  glass: {
    label: 'Glass pane',
    // The step is fixed (runtime/glass-grid.ts): the time step does not apply.
    timeStep: { key: 'timeStep', label: 'Time step', min: 1, max: 1, initial: 1 },
    params: [
      // Whether its core is pulled and its skin pressed.
      { key: 'toughened', label: 'Toughened', min: 0, max: 1, initial: 1, integer: true, step: 1 },
      { key: 'strength', label: 'Blow', min: 0.5, max: 2, initial: 1 },
      // Microseconds per scene second.
      { key: 'pace', label: 'Speed of time', min: 2, max: 50, initial: 10 },
    ],
    roles: [],
    outputs: [{ selection: { output: 'value' }, label: 'Stress in MPa', units: 'dimensionless' }],
    edges: ['open'],
  },
  wine: {
    label: 'Wine glass',
    // The step is fixed (runtime/wine-grid.ts): the time step does not apply.
    timeStep: { key: 'timeStep', label: 'Time step', min: 1, max: 1, initial: 1 },
    params: [
      { key: 'pitch', label: 'Pitch of the loudspeaker (Hz)', min: 200, max: 1000, initial: 500 },
      { key: 'fine', label: 'Fine pitch (Hz)', min: -4, max: 4, initial: 0 },
      // Whether the loudspeaker takes its pitch from the glass.
      {
        key: 'follow',
        label: 'Speaker follows the glass',
        min: 0,
        max: 1,
        initial: 0,
        integer: true,
        step: 1,
      },
      // At the glass.
      { key: 'loud', label: 'Loudness (dB)', min: 60, max: 145, initial: 120 },
      // Share of the bowl's height.
      { key: 'water', label: 'Water (%)', min: 0, max: 100, initial: 0 },
      // The pull that the rim holds for a second.
      { key: 'bears', label: 'Strength of the glass (N/mm²)', min: 60, max: 400, initial: 120 },
    ],
    roles: [],
    outputs: [{ selection: { output: 'value' }, label: 'Swing of the rim in mm', units: 'dimensionless' }],
    edges: ['open'],
  },
  fault: {
    label: 'Fault between two plates',
    // The step is fixed (runtime/fault-grid.ts): the time step does not apply.
    timeStep: { key: 'timeStep', label: 'Time step', min: 1, max: 1, initial: 1 },
    params: [
      // How fast the plates pass each other once they are pushed.
      { key: 'push', label: 'Speed (mm/year)', min: 5, max: 200, initial: 35 },
      // How much stronger some spots of the fault hold than others: the spread of the logarithm.
      { key: 'rough', label: 'Roughness of the fault', min: 0, max: 1.2, initial: 0.7 },
      // The share of the squeeze on the fault that water takes off. It soaks in over years.
      { key: 'water', label: 'Water in the fault', min: 0, max: 0.6, initial: 0 },
    ],
    roles: [],
    outputs: [{ selection: { output: 'value' }, label: 'Load in MPa', units: 'dimensionless' }],
    edges: ['open'],
  },
  'machine-room': {
    label: 'Room with two machines',
    // The step is fixed (model/two-machines.ts): the time step does not apply.
    timeStep: { key: 'timeStep', label: 'Time step', min: 1, max: 1, initial: 1 },
    params: [
      // 0 winter, 1 summer: whether the machines warm or cool, and the picture.
      { key: 'season', label: 'Season', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      { key: 'outside', label: 'Outside (°C)', min: -15, max: 40, initial: -5 },
      // As the person is to feel it.
      { key: 'wanted', label: 'Wanted (°C)', min: 17, max: 28, initial: 21 },
      { key: 'sun', label: 'Sun through the window (kW)', min: 0, max: 1, initial: 0 },
      { key: 'moisture', label: 'Moisture (g in a kg of air)', min: 3, max: 18, initial: 6 },
    ],
    roles: [],
    outputs: [{ selection: { output: 'value' }, label: 'Air at this height in °C', units: 'dimensionless' }],
    edges: ['open'],
  },
  drop: {
    label: 'Glass drop',
    // The step is fixed (runtime/drop-grid.ts): the time step does not apply.
    timeStep: { key: 'timeStep', label: 'Time step', min: 1, max: 1, initial: 1 },
    params: [
      // Whether it cools so slowly that nothing is frozen in.
      { key: 'slowly', label: 'Cooled slowly', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      { key: 'blow', label: 'Blow (kN)', min: 1, max: 10, initial: 8 },
      // Microseconds per scene second.
      { key: 'pace', label: 'Speed of time', min: 2, max: 50, initial: 10 },
    ],
    roles: [],
    outputs: [{ selection: { output: 'value' }, label: 'Torn (%)', units: 'dimensionless' }],
    edges: ['open'],
  },
  'magnet-gas': {
    label: 'Magnetised gas',
    // The step is fixed (runtime/solar-wind-grid.ts): the time step does not apply.
    timeStep: { key: 'timeStep', label: 'Time step', min: 1, max: 1, initial: 1 },
    params: [
      // The field the wind brings along, up being north, in the units of model/solar-wind.ts.
      { key: 'field', label: 'Field of the wind', min: -0.3, max: 0.05, initial: 0 },
      // Against the one that holds the usual wind off at ten Earth radii.
      { key: 'magnet', label: 'Strength of the magnet', min: 0.4, max: 1.4, initial: 1 },
    ],
    roles: [],
    outputs: [{ selection: { output: 'value' }, label: 'Density', units: 'dimensionless' }],
    edges: ['open'],
  },
  steam: {
    label: 'Steam locomotive',
    // The step is fixed (model/mallet.ts): the time step does not apply.
    timeStep: { key: 'timeStep', label: 'Time step', min: 1, max: 1, initial: 1 },
    params: [
      // Whether the forces are drawn on the engine.
      { key: 'forces', label: 'Forces', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      // 0, or which of the five tasks is under way (model/steam-scene.ts).
      { key: 'task', label: 'Task', min: 0, max: 5, initial: 0, integer: true, step: 1 },
      // What follows the tender: 63.5 t each.
      { key: 'wagons', label: 'Coal wagons', min: 0, max: 10, initial: 4, integer: true, step: 1 },
      { key: 'rain', label: 'Wet rails', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      { key: 'throttle', label: 'Steam', min: 0, max: 1, initial: 0 },
      // How far the valve travels, and so for how long steam comes in; below 0 the wheels turn the other way.
      { key: 'lever', label: 'Valve lever', min: -1, max: 1, initial: 1 },
      { key: 'brake', label: 'Brake', min: 0, max: 1, initial: 0 },
      // What the front unit's valves have beside the lever: an experiment, the real engine had one lever for both.
      { key: 'front', label: 'Front lever, beside the other', min: -0.6, max: 0.6, initial: 0 },
      // All four cylinders take fresh steam.
      { key: 'boost', label: 'Boost', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      // 1 under the rear wheels, 2 under the front ones, 3 under both.
      { key: 'sand', label: 'Sand', min: 0, max: 3, initial: 0, integer: true, step: 1 },
      { key: 'drains', label: 'Cylinder cocks', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      { key: 'damper', label: 'Air to the fire', min: 0, max: 1, initial: 1 },
      { key: 'blower', label: 'Blower', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      { key: 'injector', label: 'Water in', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      { key: 'whistle', label: 'Whistle', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      { key: 'stoker', label: 'Coal feed', min: 0, max: 1, initial: 0.4 },
      { key: 'ownThrottle', label: 'Steam by hand', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      { key: 'ownLever', label: 'Valve lever by hand', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      { key: 'ownBrake', label: 'Brake by hand', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      { key: 'ownBoost', label: 'Boost by hand', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      { key: 'ownSand', label: 'Sand by hand', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      {
        key: 'ownDrains',
        label: 'Cylinder cocks by hand',
        min: 0,
        max: 1,
        initial: 0,
        integer: true,
        step: 1,
      },
      { key: 'ownDamper', label: 'Air by hand', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      { key: 'ownBlower', label: 'Blower by hand', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      { key: 'ownInjector', label: 'Water by hand', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      { key: 'ownWhistle', label: 'Whistle by hand', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      { key: 'ownCoal', label: 'Coal by hand', min: 0, max: 1, initial: 0, integer: true, step: 1 },
    ],
    roles: [],
    outputs: [{ selection: { output: 'value' }, label: 'Steam pressure in bar', units: 'dimensionless' }],
    edges: ['open'],
  },
  plastic: {
    label: 'Clear plastic',
    // It is at rest at once under every pull: the time step does not apply.
    timeStep: { key: 'timeStep', label: 'Time step', min: 1, max: 1, initial: 1 },
    params: [
      // Which one, in the order of plasticShapes (model/plastic.ts).
      { key: 'shape', label: 'Shape', min: 0, max: 5, initial: 0, integer: true, step: 1 },
      { key: 'thickness', label: 'Thickness (mm)', min: 1, max: 20, initial: 4 },
      { key: 'stiffness', label: 'Stiffness (N/mm²)', min: 1, max: 20, initial: 4 },
      // Discs of 50 g that hang on the hook (model/plastic-load.ts).
      { key: 'weights', label: 'Weights of 50 g', min: 0, max: 6, initial: 1, integer: true, step: 1 },
      // White, or one colour.
      { key: 'light', label: 'One colour of light', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      // Whether the hand's place stays when it lets go.
      { key: 'keep', label: 'Keep holding', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      { key: 'tears', label: 'Can tear', min: 0, max: 1, initial: 1, integer: true, step: 1 },
    ],
    roles: [],
    outputs: [{ selection: { output: 'value' }, label: 'Stress in N/mm²', units: 'dimensionless' }],
    edges: ['open'],
  },
  motor: {
    label: 'Electric machine',
    // The steps are fixed (model/motor.ts): the time step does not apply.
    timeStep: { key: 'timeStep', label: 'Time step', min: 1, max: 1, initial: 1 },
    params: [
      // Whether a battery feeds its coils (1), or they feed the houses' lamps (0).
      { key: 'battery', label: 'On the battery', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      { key: 'lamps', label: 'Houses on each coil', min: 0, max: 4, initial: 2, integer: true, step: 1 },
      { key: 'volts', label: 'Battery (V)', min: 1, max: 6, initial: 4 },
      { key: 'lines', label: 'Field lines', min: 0, max: 1, initial: 1, integer: true, step: 1 },
    ],
    roles: [],
    outputs: [{ selection: { output: 'value' }, label: 'Flux density in tesla', units: 'dimensionless' }],
    edges: ['open'],
  },
  stirling: {
    label: 'Stirling engine',
    // The steps are fixed (model/stirling.ts): the time step does not apply.
    timeStep: { key: 'timeStep', label: 'Time step', min: 1, max: 1, initial: 1 },
    params: [
      // What the left end is in, in the order of `stirlingUnder` (model/stirling-scene.ts).
      {
        key: 'under',
        label: 'Left end (air, flame, ice)',
        min: 0,
        max: 2,
        initial: 0,
        integer: true,
        step: 1,
      },
      // N m of an eddy brake at a turn a second.
      { key: 'brake', label: 'Brake', min: 0, max: 0.15, initial: 0 },
      // Millimetres from end to end.
      { key: 'stroke', label: 'Piston stroke', min: 10, max: 40, initial: 28 },
      { key: 'mesh', label: 'Regenerator', min: 0, max: 1, initial: 1, integer: true, step: 1 },
    ],
    roles: [],
    outputs: [{ selection: { output: 'value' }, label: 'Temperature in °C', units: 'dimensionless' }],
    edges: ['open'],
  },
  tokamak: {
    label: 'Fusion reactor',
    // The steps are fixed (model/tokamak.ts): the time step does not apply.
    timeStep: { key: 'timeStep', label: 'Time step', min: 1, max: 1, initial: 1 },
    params: [
      { key: 'heating', label: 'Heating (MW)', min: 0, max: 120, initial: 100 },
      { key: 'current', label: 'Current in the ring (MA)', min: 9, max: 12, initial: 9 },
      { key: 'steers', label: 'Machine steers', min: 0, max: 1, initial: 0, integer: true, step: 1 },
    ],
    roles: [],
    outputs: [{ selection: { output: 'value' }, label: 'Temperature in million °C', units: 'dimensionless' }],
    edges: ['open'],
  },
  'heat-pump': {
    label: 'Cooling circuit',
    // The step is fixed (runtime/heat-pump-grid.ts): the time step does not apply.
    timeStep: { key: 'timeStep', label: 'Time step', min: 1, max: 1, initial: 1 },
    params: [
      // Whether it is the simple machine (`simplified` in model/heat-pump-scene.ts).
      { key: 'simple', label: 'Simple machine', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      // Turns a second, which the machine takes back by itself near its pressure limits.
      { key: 'speed', label: 'Compressor', min: 0, max: 90, initial: 60 },
      // Which one, in the order of compressorKinds (model/heat-pump.ts).
      { key: 'compressor', label: 'Kind of compressor', min: 0, max: 3, initial: 0, integer: true, step: 1 },
      // Share of its opening, which counts while the valve does not set itself (1).
      { key: 'valve', label: 'Valve', min: 0.02, max: 1, initial: 0.2 },
      { key: 'auto', label: 'Valve sets itself', min: 0, max: 1, initial: 1, integer: true, step: 1 },
      // K of superheat that the valve holds while it sets itself, and kg of propane in the machine.
      { key: 'superheat', label: 'Superheat wanted (K)', min: 0, max: 20, initial: 5 },
      { key: 'filling', label: 'Propane (kg)', min: 0.1, max: 0.7, initial: 0.36, step: 0.01 },
      // Whether the four-way valve is asked to turn the propane round, so that the machine cools the house (1).
      { key: 'cools', label: 'Cools the house', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      // Winter or summer (1): the card's temperatures and what can stand indoors go by it.
      { key: 'season', label: 'Summer', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      // What it heats or cools, in the order of `indoorKinds` (model/heat-pump-scene.ts): two kinds of water, air, or a tank.
      {
        key: 'indoors',
        label: 'Indoors (floor, radiator, air, tank)',
        min: 0,
        max: 3,
        initial: 0,
        integer: true,
        step: 1,
      },
      // °C of the air at the lower coil.
      { key: 'outside', label: 'Outside air', min: -20, max: 45, initial: 7 },
      // °C of the water. It comes out warmer than it goes in, or colder where it cools (field-edits.ts).
      { key: 'waterIn', label: 'Water in', min: 5, max: 70, initial: 30 },
      { key: 'waterOut', label: 'Water out', min: 5, max: 70, initial: 35 },
      // Litres a minute, which count while the pump does not find the flow for the wanted outlet itself (1).
      { key: 'flow', label: 'Water flow (l/min)', min: 3, max: 40, initial: 15 },
      { key: 'pump', label: 'Pump sets itself', min: 0, max: 1, initial: 1, integer: true, step: 1 },
      // °C of the air at the upper coil, where that heats or cools air.
      { key: 'room', label: 'Room air', min: 15, max: 60, initial: 22 },
      // Whether the machine's water goes through a coil in the tank, or into its water.
      { key: 'coil', label: 'Coil in the tank', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      // Whether the tank's tap is open.
      { key: 'tap', label: 'Tap open', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      // Whether gas is let into the compressor half way (model/gas-injection.ts), where that can be (model/heat-pump-scene.ts).
      { key: 'injection', label: 'Gas injection', min: 0, max: 1, initial: 0, integer: true, step: 1 },
    ],
    roles: [],
    outputs: [{ selection: { output: 'value' }, label: 'Temperature (°C)', units: 'dimensionless' }],
    edges: ['open'],
  },
  towers: {
    label: 'Towers',
    // The step is fixed (model/towers.ts): the time step does not apply.
    timeStep: { key: 'timeStep', label: 'Time step', min: 1, max: 1, initial: 1 },
    params: [
      // What shakes them: 0 an earthquake, 1 wind.
      {
        key: 'source',
        label: 'Shaken by (earthquake, wind)',
        min: 0,
        max: 1,
        initial: 0,
        integer: true,
        step: 1,
      },
      // The top speed of the ground in m/s; the seconds of its main rhythm, which 1 makes its only one.
      { key: 'strength', label: 'Ground speed (m/s)', min: 0.02, max: 1.5, initial: 0.4 },
      { key: 'rhythm', label: 'Shaking swings in (s)', min: 0.4, max: 10, initial: 2 },
      { key: 'pure', label: 'One pure rhythm', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      { key: 'wind', label: 'Wind (km/h)', min: 20, max: 300, initial: 135 },
      // Seconds a whole tower takes to swing on them, their share of critical damping in %, metres to the edge of the pit.
      { key: 'bearings', label: 'Bearings swing in (s)', min: 0.8, max: 10, initial: 5 },
      { key: 'bearingDamping', label: 'Damping of the bearings (%)', min: 0, max: 60, initial: 20 },
      { key: 'gap', label: 'Gap round the bearings (m)', min: 0.1, max: 0.6, initial: 0.45 },
      {
        key: 'locked',
        label: 'Bearings held fast in wind',
        min: 0,
        max: 1,
        initial: 1,
        integer: true,
        step: 1,
      },
      // Seconds the weight swings in, its damping, its share of the tower's mass in %.
      { key: 'weight', label: 'Weight swings in (s)', min: 0.8, max: 2.8, initial: 2.13 },
      { key: 'weightDamping', label: 'Damping of the weight (%)', min: 0, max: 60, initial: 18 },
      { key: 'share', label: 'Weight, share of the tower (%)', min: 0.5, max: 6, initial: 2.5 },
      { key: 'damping', label: 'Damping of the towers (%)', min: 0.5, max: 10, initial: 2 },
      // Tower seconds per scene second.
      { key: 'pace', label: 'Speed of time', min: 0.1, max: 2, initial: 1 },
    ],
    roles: [],
    outputs: [
      { selection: { output: 'value' }, label: 'Bend of a storey (% of its height)', units: 'dimensionless' },
    ],
    edges: ['open'],
  },
  tornado: {
    label: 'Whirlwind',
    // The step is fixed (model/tornado.ts): the time step does not apply.
    timeStep: { key: 'timeStep', label: 'Time step', min: 1, max: 1, initial: 1 },
    params: [
      { key: 'rise', label: 'Updraft (m/s)', min: 30, max: 100, initial: 80 },
      // How the air turns around the storm: the way round it times the wind along it.
      {
        key: 'circulation',
        label: 'Circulation (m²/s)',
        min: 20000,
        max: 150000,
        initial: 50000,
        step: 1000,
      },
      // `cut` of runtime/tornado-grid.ts.
      {
        key: 'show',
        label: 'Show (storm, wind, pressure)',
        min: 0,
        max: 2,
        initial: 0,
        integer: true,
        step: 1,
      },
      // `tornadoWatch` of model/tornado.ts.
      { key: 'watch', label: 'Watch from (road, farm)', min: 0, max: 1, initial: 0, integer: true, step: 1 },
    ],
    roles: [],
    outputs: [{ selection: { output: 'value' }, label: 'No values (always 0)', units: 'dimensionless' }],
    edges: ['open'],
  },
  tree: {
    label: 'Tree in the wind',
    // The step is fixed (model/tree.ts): the time step does not apply.
    timeStep: { key: 'timeStep', label: 'Time step', min: 1, max: 1, initial: 1 },
    params: [
      // The mean 10 m up, and how far the gusts stray from it (their standard deviation over the mean).
      { key: 'wind', label: 'Wind (km/h)', min: 10, max: 180, initial: 90 },
      { key: 'gusts', label: 'Gusts (%)', min: 0, max: 40, initial: 18 },
      // `groundKinds` in model/tree.ts.
      {
        key: 'ground',
        label: 'Ground (firm, deep roots, wet, shallow)',
        min: 0,
        max: 3,
        initial: 0,
        integer: true,
        step: 1,
      },
    ],
    roles: [],
    outputs: [
      { selection: { output: 'value' }, label: 'Load of the wood (1 breaks)', units: 'dimensionless' },
    ],
    edges: ['open'],
  },
  strings: {
    label: 'Two strings',
    // The step is one sample of the sound (model/strings.ts): the time step does not apply.
    timeStep: { key: 'timeStep', label: 'Time step', min: 1, max: 1, initial: 1 },
    params: [
      { key: 'second', label: 'Upper string (Hz)', min: 92, max: 147, initial: 98 },
      // Times the force that gives a clear tone (model/string-play.ts).
      { key: 'press', label: 'Bow pressed', min: 0.1, max: 6, initial: 1 },
      // A share of the length from the nut, 0 for no finger.
      { key: 'finger', label: 'Finger at', min: 0, max: 0.5, initial: 0 },
      { key: 'slower', label: 'Times slower', min: 1, max: 300, initial: 1 },
    ],
    roles: [],
    outputs: [{ selection: { output: 'value' }, label: 'Swing (mm)', units: 'dimensionless' }],
    edges: ['open'],
  },
  rain: {
    label: 'Weather radar',
    // Nothing is stepped (runtime/rain-grid.ts): the time step does not apply.
    timeStep: { key: 'timeStep', label: 'Time step', min: 1, max: 1, initial: 1 },
    params: [
      // Of a shower with a strength of 1, in mm an hour at its middle.
      { key: 'amount', label: 'Rain (mm/h)', min: 1, max: 150, initial: 40 },
      // How wide drops are against usual ones in the same amount of rain.
      { key: 'wide', label: 'Width of the drops', min: 0.5, max: 2.5, initial: 1 },
      { key: 'hail', label: 'Hail in heavy rain', min: 0, max: 1, initial: 0 },
      // In the order of `rainWaves` (model/rain.ts).
      { key: 'wave', label: 'Wave', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      { key: 'turn', label: 'Time of a turn (s)', min: 3, max: 60, initial: 10 },
      // Of the beam over the horizon. Snow melts 1.7 km up (model/snow.ts).
      { key: 'tilt', label: 'Tilt of the beam (degrees)', min: 0.5, max: 6, initial: 0.6 },
      // The same for all heights, towards the east-south-east as the clouds go.
      { key: 'wind', label: 'Wind (m/s)', min: 0, max: 30, initial: 6 },
      // What the radar's map shows: 0 rain, 1 the wind along the beam.
      { key: 'show', label: 'Map of the wind', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      // 1 shows the beam from the side (app/rain-side.tsx).
      { key: 'side', label: 'Side view', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      // 1 opens the window with single drops in the beam (runtime/rain-close.ts).
      { key: 'close', label: 'Single drops', min: 0, max: 1, initial: 0, integer: true, step: 1 },
    ],
    roles: [{ key: 'showers', label: 'Showers', mapping: [], kind: 'showers' }],
    outputs: [{ selection: { output: 'value' }, label: 'Rain (mm/h)', units: 'dimensionless' }],
    edges: ['open'],
  },
  avalanche: {
    label: 'Snow on a slope',
    // The step follows from the size of the cells (runtime/avalanche-grid.ts): the time step does not apply.
    timeStep: { key: 'timeStep', label: 'Time step', min: 1, max: 1, initial: 1 },
    params: [
      // What the hand does: 0 saws, 1 presses, 2 lets it snow.
      { key: 'tool', label: 'Hand', min: 0, max: 2, initial: 0, integer: true, step: 1 },
      // Degrees.
      { key: 'angle', label: 'Slope', min: 28, max: 45, initial: 38, step: 1 },
      // What the weak layer bears, in kPa.
      { key: 'strength', label: 'Weak layer', min: 24, max: 60, initial: 24, step: 1 },
      // What stands in the way, in the order of `snowBarriers` (model/snowslide.ts), and where, in metres from the left.
      { key: 'barrier', label: 'In the way', min: 0, max: 2, initial: 0, integer: true, step: 1 },
      { key: 'place', label: 'Place', min: 14.5, max: 34, initial: 30 },
    ],
    roles: [],
    outputs: [{ selection: { output: 'value' }, label: 'Powder in the air', units: 'dimensionless' }],
    edges: ['open'],
  },
  sand: {
    label: 'Sand',
    // The step follows from the size of the grains (runtime/sand-grid.ts): the time step does not apply.
    timeStep: { key: 'timeStep', label: 'Time step', min: 1, max: 1, initial: 1 },
    params: [
      // What it lies in, in the order of `sandPlaces` (model/sand.ts).
      { key: 'place', label: 'Sand in', min: 0, max: 2, initial: 0, integer: true, step: 1 },
      // What the hand does: 0 pushes, 1 pours.
      { key: 'tool', label: 'Hand', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      // Metres that the silo's floor is open.
      { key: 'outlet', label: 'Outlet', min: 0, max: 5, initial: 0 },
      // Of the grains on each other and on the walls.
      { key: 'friction', label: 'Friction', min: 0, max: 1.5, initial: 0.6 },
      // About their diameter in metres. Fine ones are many, and their steps are short.
      { key: 'grain', label: 'Grains', min: 0.16, max: 0.6, initial: 0.22 },
    ],
    roles: [],
    outputs: [{ selection: { output: 'value' }, label: 'Pressure on the grains', units: 'dimensionless' }],
    edges: ['open'],
  },
  'cloud-chamber': {
    label: 'Cloud chamber',
    // It keeps its own steps (runtime/cloud-chamber-grid.ts): the time step does not apply.
    timeStep: { key: 'timeStep', label: 'Time step', min: 1, max: 1, initial: 1 },
    params: [
      // Which source, and which plate beside it, in the order of model/cloud-chamber-scene.ts.
      { key: 'source', label: 'Source', min: 0, max: 5, initial: 0, integer: true, step: 1 },
      { key: 'plate', label: 'Plate', min: 0, max: 3, initial: 0, integer: true, step: 1 },
      // In tesla, straight up.
      { key: 'field', label: 'Magnetic field', min: 0, max: 1.5, initial: 0 },
      // Whether muons from the sky are let in.
      { key: 'sky', label: 'Particles from the sky', min: 0, max: 1, initial: 0, integer: true, step: 1 },
    ],
    roles: [],
    outputs: [{ selection: { output: 'value' }, label: 'Droplets (µg/cm²)', units: 'dimensionless' }],
    edges: ['reflect'],
  },
  ship: {
    label: 'Ship and sea',
    // A slice is 1/120 s (model/floating.ts): the time step does not apply.
    timeStep: { key: 'timeStep', label: 'Time step', min: 1, max: 1, initial: 1 },
    params: [
      { key: 'storm', label: 'Storm', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      { key: 'hole', label: 'Hole in the floor', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      { key: 'bulkheads', label: 'Bulkheads', min: 0, max: 1, initial: 0, integer: true, step: 1 },
    ],
    roles: [],
    outputs: [{ selection: { output: 'value' }, label: 'Water', units: 'dimensionless' }],
    edges: ['open'],
  },
  air: {
    label: 'Air and heat',
    // A slice is one lattice step (runtime/grid-solvers/air.ts): the time step does not apply.
    timeStep: { key: 'timeStep', label: 'Time step', min: 1, max: 1, initial: 1 },
    params: [
      // World units per scene second, which sets the steps a second; much faster air is calculated wrongly.
      { key: 'fastest', label: 'Fastest air', min: 0.1, max: 4, initial: 1 },
      // World units² per second; heat spreads in the air 1.4 times as fast.
      { key: 'viscosity', label: 'Viscosity', min: 1e-5, max: 0.1, initial: 2e-4 },
      { key: 'smagorinsky', label: 'Smagorinsky constant', min: 0, max: 0.3, initial: 0.1 },
      // Upward acceleration per °C above the room, in world units per second².
      { key: 'buoyancy', label: 'Buoyancy', min: 0, max: 0.1, initial: 0.003 },
      { key: 'room', label: 'Room temperature', min: -100, max: 1000, initial: 20 },
      // What conducts at least ten times better than air starts this warm.
      { key: 'start', label: 'Metal starts at (°C)', min: -100, max: 1000, initial: 20 },
      // The heat a solid holds, in the same volume of air: real metal holds some 2000 times as much and warms for minutes.
      { key: 'capacity', label: 'Heat a solid holds', min: 1, max: 100, initial: 2.5 },
      // °C a second that one unit of power per world unit² gives to air.
      { key: 'warming', label: 'Warming per power', min: 0, max: 10, initial: 0.03 },
    ],
    // Solids are where the input is above 0.001, and its value times Conductivity is how many times better than air they
    // conduct; an explicit step takes at most about 0.2 · capacity of a node a step, and more counts as that. Behind is metal
    // behind the picture that air passes in front of. A source gives its power per world unit² where it lies in a solid and
    // gives in from the limit on, down to a fifth. A fan pushes toward Speed along Direction; 90 is down.
    roles: [
      {
        key: 'solids',
        label: 'Solids',
        mapping: [{ key: 'conductivity', label: 'Conductivity', min: 0, max: 1e4, initial: 75 }],
      },
      {
        key: 'behind',
        label: 'Metal behind',
        mapping: [{ key: 'conductivity', label: 'Conductivity', min: 0, max: 1e4, initial: 75 }],
      },
      {
        key: 'source',
        label: 'Heat source',
        mapping: [
          { key: 'power', label: 'Power', min: 0, max: 1e5, initial: 100 },
          { key: 'limit', label: 'Gives in from (°C)', min: -100, max: 1e4, initial: 1e4 },
        ],
      },
      {
        key: 'fan',
        label: 'Fan',
        mapping: [
          { key: 'speed', label: 'Speed', min: 0, max: 4, initial: 0.4 },
          { key: 'direction', label: 'Direction (°, 90 is down)', min: -180, max: 180, initial: 0 },
        ],
      },
    ],
    outputs: [
      { selection: { output: 'value' }, label: 'Temperature', units: 'dimensionless' },
      {
        selection: { output: 'velocity', meaning: 'velocity' },
        label: 'Velocity',
        units: 'world/scene-second',
      },
    ],
    // A room at rest beyond every edge.
    edges: ['open'],
  },
  vessel: {
    label: 'Stirred bowl',
    // A slice is one lattice step at a fixed rate (runtime/grid-solvers/vessel.ts): the time step does not apply.
    timeStep: { key: 'timeStep', label: 'Time step', min: 1, max: 1, initial: 1 },
    params: [
      // Kinematic viscosity in world units² per scene second. For a bowl 10 cm wide at the scene's size, 0.175 is corn
      // syrup and 8.7e-5 is water; thicker than syrup looks the same and is calculated worse.
      { key: 'viscosity', label: 'Thickness', min: 8.7e-5, max: 0.175, initial: 0.175 },
      // Where the crank is asked to stand, in turns clockwise since the drops went in. It follows at up to half a turn a second.
      { key: 'turns', label: 'Turns', min: -50, max: 50, initial: 0 },
      // Counts the times the drops were put back: a new number puts them back, and the turns count from there.
      { key: 'drops', label: 'New drops', min: 0, max: 1e6, initial: 0, integer: true, step: 1 },
      // In bowl radii: how thick the rod is and how far from the middle it stands (0 is a cylinder in the middle).
      { key: 'rodRadius', label: 'Rod radius', min: 0.05, max: 0.5, initial: 0.13 },
      { key: 'rodArm', label: 'Rod distance', min: 0, max: 0.8, initial: 0.5 },
      { key: 'smagorinsky', label: 'Smagorinsky constant', min: 0, max: 0.3, initial: 0.1 },
      {
        key: 'points',
        label: 'Dye points',
        min: 600,
        max: 300_000,
        initial: 100_000,
        integer: true,
        step: 600,
      },
    ],
    roles: [],
    outputs: [
      {
        selection: { output: 'velocity', meaning: 'velocity' },
        label: 'Velocity',
        units: 'world/scene-second',
      },
      { selection: { output: 'value' }, label: 'Vorticity', units: '1/scene-second' },
    ],
    edges: ['reflect'],
  },
  piston: {
    label: 'Cylinder with a piston',
    // The steps are fixed at 0.02 τ (model/piston-scene.ts): 0.03 τ already heats the atoms by itself.
    timeStep: { key: 'timeStep', label: 'Time step', min: 1, max: 1, initial: 1 },
    // Reduced units as Crystal's.
    params: [
      // Where the hand holds the piston, 0 pushed in and 1 pulled out; it follows at up to 0.5 σ/τ and stops at a set push.
      { key: 'stroke', label: 'Handle', min: 0, max: 1, initial: 0.22 },
      // 0: nobody holds it, and the atoms and the air outside move it.
      { key: 'held', label: 'Hand on the handle', min: 0, max: 1, initial: 0, integer: true },
      // The room's, which the glass has with neither heater nor cooler under it.
      { key: 'temperature', label: 'Room temperature', min: 0.3, max: 0.8, initial: 0.41, step: 0.005 },
      // Where they stand, in atom sizes from the closed end; under the glass they set its temperature.
      { key: 'heater', label: 'Heater', min: -20, max: 230, initial: 150 },
      { key: 'cooler', label: 'Cooler', min: -20, max: 230, initial: 198 },
      // 0: no heat goes through the panes.
      { key: 'exchange', label: 'Heat exchange', min: 0, max: 1, initial: 1, integer: true },
      // τ per scene second.
      { key: 'pace', label: 'Pace', min: 1, max: 60, initial: 60 },
      { key: 'count', label: 'Atoms', min: 200, max: 2000, initial: 800, integer: true },
      // The atom size σ in world units.
      { key: 'atomSize', label: 'Atom size', min: 0.004, max: 0.01, initial: 0.006 },
    ],
    roles: [],
    outputs: [{ selection: { output: 'value' }, label: 'Temperature', units: 'dimensionless' }],
    edges: ['reflect'],
  },
  magnets: {
    label: 'Magnet table',
    // A still field has no time: it is solved again when a piece moves (runtime/grid-solvers/magnets.ts).
    timeStep: { key: 'timeStep', label: 'Time step', min: 1, max: 1, initial: 1 },
    params: [
      // Relative permeability of the iron pieces. 1 is wood; above some 50 the picture no longer changes.
      { key: 'permeability', label: 'Permeability', min: 1, max: 1000, initial: 100 },
      {
        key: 'filings',
        label: 'Filings',
        min: 1000,
        max: 300_000,
        initial: 100_000,
        integer: true,
        step: 1000,
      },
      { key: 'iterations', label: 'Iterations per slice', min: 2, max: 16, initial: 2, integer: true },
      // 1: after a Restart the first magnet swings slowly until something is touched.
      { key: 'opening', label: 'Move by itself at the start', min: 0, max: 1, initial: 0, integer: true },
    ],
    roles: [{ key: 'pieces', label: 'Pieces', kind: 'pieces', mapping: [] }],
    // Lengths in half sheet heights; a magnet's field in its own strength.
    outputs: [
      { selection: { output: 'value' }, label: 'Field lines', units: 'dimensionless' },
      {
        selection: { kind: 'vector', output: 'named', name: 'field' },
        label: 'Magnetic field',
        units: 'dimensionless',
      },
    ],
    // What the iron adds to both, for the filings.
    instruments: 3,
    edges: ['open'],
    // Sixteen cells beyond the sheet, which grow outwards (fields/grid-magnets.wgsl).
    longestWavelength: ({ size }) => 16 / size,
  },
  brake: {
    label: 'Magnetic brake',
    // Steps follow the frames (runtime/grid-webgpu.ts).
    timeStep: { key: 'timeStep', label: 'Time step', min: 1, max: 1, initial: 1 },
    params: [
      // Copper's, times mu0, in seconds per table unit squared; aluminium has 0.63 of it. Tested up to the end.
      { key: 'conductivity', label: 'Conductivity', min: 0.1, max: 18, initial: 9 },
      { key: 'iterations', label: 'Iterations per slice', min: 1, max: 16, initial: 1, integer: true },
    ],
    roles: [{ key: 'pieces', label: 'Pieces', kind: 'pieces', mapping: [] }],
    outputs: [
      { selection: { output: 'value' }, label: 'Field lines', units: 'dimensionless' },
      {
        selection: { kind: 'vector', output: 'named', name: 'field' },
        label: 'Magnetic field',
        units: 'dimensionless',
      },
    ],
    // What the currents add to both, and the current in the metal, for the picture.
    instruments: 4,
    edges: ['open'],
    longestWavelength: ({ size }) => 16 / size,
  },
  chain: {
    label: 'Sheet of nuclei',
    // The neutrons keep their own time (runtime/chain-reaction.ts).
    timeStep: { key: 'timeStep', label: 'Time step', min: 1, max: 1, initial: 1 },
    params: [
      { key: 'density', label: 'Nuclei per square unit', min: 50, max: 1050, initial: 410 },
      // The sheet's sides as a share of the grid's.
      { key: 'sheet', label: 'Size of the sheet', min: 0.1, max: 1, initial: 0.85 },
      { key: 'absorbers', label: 'Share of absorbers', min: 0, max: 0.6, initial: 0.15 },
    ],
    roles: [],
    outputs: [{ selection: { output: 'value' }, label: 'Heat', units: 'dimensionless' }],
    edges: ['reflect'],
  },
  petrol: {
    label: 'Combustion engine',
    // The engine keeps its own steps (model/petrol-run.ts): the time step does not apply.
    timeStep: { key: 'timeStep', label: 'Time step', min: 1, max: 1, initial: 1 },
    params: [
      // `machineOf` and `feeds` (model/petrol-scene.ts).
      {
        key: 'machine',
        label: 'Engine (small and fast 0, big and slow 1, hot bulb 2, Wankel 3)',
        min: 0,
        max: 3,
        initial: 0,
        integer: true,
        step: 1,
      },
      {
        key: 'feed',
        label: 'Fuel by (port injector 0, direct injection 1, carburettor 2, diesel 3)',
        min: 0,
        max: 3,
        initial: 0,
        integer: true,
        step: 1,
      },
      // The hot bulb's own.
      { key: 'lamp', label: 'Blowlamp', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      {
        key: 'backwards',
        label: 'Wished to run backwards',
        min: 0,
        max: 1,
        initial: 0,
        integer: true,
        step: 1,
      },
      // `boosts` (model/petrol-scene.ts); not with a carburettor.
      {
        key: 'boost',
        label: 'Boost (none 0, turbo 1, belt compressor 2)',
        min: 0,
        max: 2,
        initial: 0,
        integer: true,
        step: 1,
      },
      // Each engine, fuel and boost takes less of it (`boostLimitsOf` in model/petrol-scene.ts).
      { key: 'boost_limit', label: 'Boost limit (bar)', min: 0.2, max: 2, initial: 0.8 },
      // What one builds of a turbo (`TurboBuilt`, model/engine-machine.ts): times the engine's own.
      { key: 'turbo_wheels', label: 'Turbo wheels’ width (times)', min: 0.7, max: 1.6, initial: 1 },
      { key: 'turbo_housing', label: 'Turbine nozzle’s area (times)', min: 0.6, max: 1.6, initial: 1 },
      {
        key: 'lift_off',
        label: 'Lift-off valve (none 0, to the air 1, back to the intake 2)',
        min: 0,
        max: 2,
        initial: 0,
        integer: true,
        step: 1,
      },
      { key: 'airbox', label: 'Closed airbox', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      {
        key: 'gate_pipe',
        label: 'Wastegate through its own pipe',
        min: 0,
        max: 1,
        initial: 0,
        integer: true,
        step: 1,
      },
      // Of the petrol's direct injector (`directInjection` in model/injection.ts).
      {
        key: 'petrol_start',
        label: 'Direct petrol injection start (degrees before the top)',
        min: 30,
        max: 340,
        initial: 280,
      },
      { key: 'petrol_pressure', label: 'Direct petrol pressure (bar)', min: 100, max: 200, initial: 150 },
      // The diesel's own: its main lever, the injection and what helps a cold one.
      // A boosted diesel may get more than the most without (model/diesel-cylinder.ts).
      { key: 'fuel', label: 'Diesel fuel (mg a stroke)', min: 0, max: 1200, initial: 18 },
      {
        key: 'injection_start',
        label: 'Injection start (degrees before the top)',
        min: 0,
        max: 30,
        initial: 10,
      },
      {
        key: 'start_own',
        label: 'Injection start by hand',
        min: 0,
        max: 1,
        initial: 0,
        integer: true,
        step: 1,
      },
      { key: 'injection', label: 'Injection pressure (bar)', min: 300, max: 2000, initial: 800 },
      { key: 'diesel_compression', label: 'Diesel compression', min: 13, max: 20, initial: 17 },
      { key: 'glow', label: 'Glow plug', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      { key: 'cold', label: 'Cold start at -20 °C', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      { key: 'throttle', label: 'Throttle', min: 0, max: 1, initial: 0 },
      { key: 'spark', label: 'Ignition (degrees before the top)', min: -30, max: 50, initial: 18 },
      // Whether one sets it oneself; else the bench's controller does.
      { key: 'spark_own', label: 'Ignition by hand', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      { key: 'mixture', label: 'Mixture (fuel by what the air can burn)', min: 0.55, max: 1.75, initial: 1 },
      { key: 'mixture_own', label: 'Mixture by hand', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      { key: 'idle_own', label: 'Idle by hand', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      // Of an injector: what it does on the overrun.
      { key: 'pops', label: 'Pops on letting go', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      { key: 'anti_lag', label: 'Anti-lag', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      { key: 'launch_speed', label: 'Launch control holds (rpm)', min: 1000, max: 6000, initial: 3300 },
      { key: 'unlimited', label: 'Rev limiter off', min: 0, max: 1, initial: 0, integer: true, step: 1 },
      // Of `camshafts` (model/valve-train.ts).
      {
        key: 'camshaft',
        label: 'Camshaft (mild 0, sport 1, race 2)',
        min: 0,
        max: 2,
        initial: 0,
        integer: true,
        step: 1,
      },
      {
        key: 'springs',
        label: 'Valve springs (new 0, weak 1)',
        min: 0,
        max: 1,
        initial: 0,
        integer: true,
        step: 1,
      },
      // The carburettor's own.
      { key: 'choke', label: 'Choke (0 open to 1 shut)', min: 0, max: 1, initial: 0 },
      { key: 'screw', label: 'Idle screw (least throttle)', min: 0.02, max: 0.2, initial: 0.035 },
      { key: 'tap', label: 'Petrol tap open', min: 0, max: 1, initial: 1, integer: true, step: 1 },
      { key: 'pump', label: 'Accelerator pump', min: 0, max: 1, initial: 1, integer: true, step: 1 },
      { key: 'compression', label: 'Compression', min: 4, max: 13, initial: 9.5 },
      { key: 'octane', label: 'Octane', min: 85, max: 102, initial: 91 },
      {
        key: 'brake',
        label: 'Generator (free 0, holds the speed 1, off for launch control 2)',
        min: 0,
        max: 2,
        initial: 0,
        integer: true,
        step: 1,
      },
      { key: 'speed', label: 'Held speed (rpm)', min: 100, max: 6000, initial: 3000 },
      { key: 'load', label: 'Load (N m at full speed)', min: 0, max: 700, initial: 25 },
      // Of `petrolTasks` (model/petrol-tasks.ts) or `dieselTasks` (model/diesel-tasks.ts).
      { key: 'task', label: 'Task', min: 0, max: 9, initial: 0, integer: true, step: 1 },
      { key: 'flywheel', label: 'Flywheel (kg m²)', min: 0.05, max: 600, initial: 0.2 },
      {
        key: 'silencer',
        label: 'Silencer (none 0, straight-through 1, chambers 2)',
        min: 0,
        max: 2,
        initial: 2,
        integer: true,
        step: 1,
      },
      // Times the engine’s own (model/exhaust-line.ts).
      { key: 'silencer_size', label: 'Silencer’s volume (times)', min: 0.5, max: 2, initial: 1 },
      { key: 'header', label: 'Header’s length (times)', min: 0.6, max: 2, initial: 1 },
      { key: 'pipe_width', label: 'Exhaust pipe’s width (times)', min: 0.8, max: 1.3, initial: 1 },
      { key: 'tailpipe', label: 'Tailpipe (m)', min: 0.3, max: 1.5, initial: 0.7 },
      { key: 'slow', label: 'Picture slowed (times)', min: 1, max: 3000, initial: 40 },
      // From where one looks.
      {
        key: 'stand',
        label: 'Look at (chamber 0, engine 1, carburettor 2)',
        min: 0,
        max: 2,
        initial: 0,
        integer: true,
        step: 1,
      },
    ],
    roles: [],
    outputs: [{ selection: { output: 'value' }, label: 'Gas temperature in °C', units: 'dimensionless' }],
    edges: ['open'],
  },
  reactor: {
    label: 'Reactor core',
    // The core keeps its own steps (model/reactor-run.ts): the time step does not apply.
    timeStep: { key: 'timeStep', label: 'Time step', min: 1, max: 1, initial: 1 },
    params: [
      // Which of the four games of model/reactor-run.ts is played.
      {
        key: 'situation',
        label: 'Task (0 evening, 1 pumps off, 2 save the core, 3 catch the window)',
        min: 0,
        max: 3,
        initial: 0,
        integer: true,
        step: 1,
      },
      // From where one looks: at the open core, or over the whole plant.
      { key: 'plant', label: 'Whole plant', min: 0, max: 1, initial: 0, integer: true, step: 1 },
    ],
    roles: [],
    outputs: [
      {
        selection: { output: 'value' },
        label: 'Heat (°C of the cladding, upright cut through the middle)',
        units: 'dimensionless',
      },
    ],
    edges: ['open'],
  },
};

/** Ratio of specific heats for the ideal-gas grid. */
export const gasGamma = 1.4;

/** What a crystal grid's temperature means in plain words: 2D Lennard-Jones melts near 0.4 and has no liquid above 0.5. */
export const crystalState = (temperature: number) =>
  temperature < 0.4 ? 'frozen' : temperature < 0.5 ? 'liquid' : 'gas';

/** The Ising model's critical temperature 2 / ln(1 + √2) in units of J. */
export const isingCriticalTemperature = 2.269;
/** The XY model's Kosterlitz-Thouless temperature in units of J, about 0.89. */
export const xyTransitionTemperature = 0.893;

/**
 * An Ising or XY row (J = 1, edges wrap): checkerboard Metropolis sweeps at temperature T in a field h along the spins'
 * x axis, one sweep per slice, so the time basis is the sweeps per scene second (runtime/grid-solvers/spins.ts).
 * The temperature and field roles add to T and h per node, so a bound source can sweep them in time or space. The
 * time step does not apply: its range is the one value.
 */
function spinRow(
  label: string,
  outputLabel: string,
  temperature: number,
  solver: 'ising' | 'xy',
): GridSolverRow {
  const ising = solver === 'ising';
  return {
    label,
    timeStep: { key: 'timeStep', label: 'Time step', min: 1, max: 1, initial: 1 },
    params: [
      { key: 'temperature', label: 'Temperature T', min: 0.05, max: 10, initial: temperature },
      { key: 'field', label: 'Field h', min: -5, max: 5, initial: 0 },
      { key: 'sweeps', label: 'Sweeps per second', min: 1, max: 1000, initial: 60 },
      // XY only: a proposal turns the angle by up to ±π times this.
      ...(ising ? [] : [{ key: 'step', label: 'Step width', min: 0.01, max: 1, initial: 0.5 }]),
      // Whole numbers: the random stream's seed, the same start at every Restart.
      { key: 'seed', label: 'Seed', min: 0, max: 65535, initial: 1, integer: true, step: 1 },
      // A poke sets (Ising) or randomizes (XY) a disc of this radius in world units.
      { key: 'dropWidth', label: 'Poke radius', min: 0.005, max: 0.3, initial: 0.04 },
    ],
    // The start, read at Restart: Ising +1 where the input exceeds the level, else -1; XY the angle scale times the
    // input, in radians. Unbound nodes start random.
    roles: [
      {
        key: 'initial',
        label: 'Initial state',
        mapping: [
          ising
            ? { key: 'level', label: 'Level', min: -1e3, max: 1e3, initial: 0.5 }
            : { key: 'scale', label: 'Scale', min: -1e3, max: 1e3, initial: 1 },
        ],
      },
      {
        key: 'temperature',
        label: 'Temperature',
        mapping: [{ key: 'scale', label: 'Scale', min: -100, max: 100, initial: 1 }],
      },
      {
        key: 'field',
        label: 'Field',
        mapping: [{ key: 'scale', label: 'Scale', min: -100, max: 100, initial: 1 }],
      },
    ],
    outputs: ising
      ? [{ selection: { output: 'value' }, label: outputLabel, units: 'dimensionless' }]
      : [
          { selection: { output: 'amplitude' }, label: outputLabel, units: 'dimensionless' },
          {
            selection: { output: 'velocity', meaning: 'velocity' },
            label: 'Direction',
            units: 'world/scene-second',
          },
        ],
    edges: ['wrap'],
  };
}

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function inRange(value: unknown, setting: Pick<GridSetting, 'min' | 'max' | 'integer'>, label: string): void {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < setting.min || value > setting.max) {
    throw Error(`${label} must be between ${setting.min} and ${setting.max}`);
  }
  if (setting.integer && !Number.isInteger(value)) {
    throw Error(`${label} must be a whole number`);
  }
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[], label: string): void {
  const own = Object.keys(value);
  if (own.length !== keys.length || own.some((key) => !keys.includes(key))) {
    throw Error(`${label} requires exactly ${keys.length ? keys.join(', ') : 'no values'}`);
  }
}

/** The FFT's per-axis node counts (runtime/gpu-fft.ts): powers of two in this range. Nodes per axis, not per world unit. */
export const fftSizeRange = { min: 64, max: 2048 } as const;

export const isPowerOfTwo = (n: number) => Number.isInteger(n) && n > 0 && (n & (n - 1)) === 0;

/**
 * The extent whose node count (extent·size) is the nearest power of two (nearest in log2), kept within the FFT's
 * per-axis node range (`fftSizeRange`) and the extent range.
 */
export function snapExtent(extent: number, size: number): number {
  let nodes = 2 ** Math.round(Math.log2(Math.max(1, extent * size)));
  nodes = Math.min(fftSizeRange.max, Math.max(fftSizeRange.min, nodes));
  while (nodes / size < gridExtentRange.min) {
    nodes *= 2;
  }
  while (nodes / size > gridExtentRange.max) {
    nodes /= 2;
  }
  return nodes / size;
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
  for (const [axis, extent] of [
    ['width', definition.extent.width],
    ['height', definition.extent.height],
  ] as const) {
    const nodes = gridAxisNodes(definition, extent);
    if (
      (definition.solver === 'poisson' || definition.solver === 'growth') &&
      nodes > poissonMaxNodesPerAxis
    ) {
      throw Error(
        `${row.label} grids span at most ${poissonMaxNodesPerAxis} nodes a side (${axis} is ${nodes})`,
      );
    }
    if (row.powerOfTwo && (!isPowerOfTwo(nodes) || nodes < fftSizeRange.min || nodes > fftSizeRange.max)) {
      throw Error(
        `${row.label} grid ${axis} must span a power of two from ${fftSizeRange.min} to ${fftSizeRange.max} nodes, not ${nodes}`,
      );
    }
  }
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
  // The flux's branch cut ends at the seam on wrap edges, which would leave a second solenoid of opposite flux there.
  if (definition.solver === 'quantum' && definition.edges === 'wrap' && definition.params.flux !== 0) {
    throw Error('Quantum flux needs open or reflecting edges');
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
  if (definition.units !== undefined && !['sound', 'scaled'].includes(definition.units)) {
    throw Error("Grid units must be 'sound' or 'scaled' (Radio is unset)");
  }
  if (definition.waits !== undefined && definition.waits !== true) {
    throw Error('A grid waits or does not say so');
  }
  if (definition.beams !== undefined) {
    if (definition.solver !== 'bridge') {
      throw Error('Beams require a bridge');
    }
    if (
      !Array.isArray(definition.beams) ||
      definition.beams.length > mostBeams ||
      !definition.beams.every(
        (beam: BridgeBeam) =>
          Array.isArray(beam) &&
          beam.length === 4 &&
          jointAllowed(beam[0], beam[1]) &&
          jointAllowed(beam[2], beam[3]) &&
          beamLength(beam) > 0 &&
          beamLength(beam) <= longestBeam,
      )
    ) {
      throw Error(`A bridge takes up to ${mostBeams} beams of at most ${longestBeam} m between its joints`);
    }
  }
  if (definition.reynoldsLength !== undefined) {
    if (definition.solver !== 'lbm') {
      throw Error('Reynolds length requires a Lattice Boltzmann grid');
    }
    inRange(definition.reynoldsLength, lbmReynoldsLengthRange, 'Reynolds length');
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
    ...(definition.units === undefined ? {} : { units: definition.units }),
    ...(definition.beams === undefined
      ? {}
      : { beams: definition.beams.map(([x1, y1, x2, y2]): BridgeBeam => [x1, y1, x2, y2]) }),
    ...(definition.waits && { waits: true }),
    ...(definition.reynoldsLength === undefined ? {} : { reynoldsLength: definition.reynoldsLength }),
  };
}

export function sameGridDefinition(a: GridDefinition, b: GridDefinition): boolean {
  return JSON.stringify(copyGridDefinition(a)) === JSON.stringify(copyGridDefinition(b));
}

/** A new grid of `solver` at every setting's initial value, unbound. */
export function defaultGridDefinition(solver: GridSolver): GridDefinition {
  const row = gridSolverRows[solver],
    size = gridSizeRange.initial,
    extent = row.powerOfTwo ? snapExtent(gridExtentRange.initial, size) : gridExtentRange.initial;
  return {
    solver,
    size,
    extent: { width: extent, height: extent },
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

export function gridAxisNodes(definition: GridDefinition, extent: number): number {
  return Math.max(2, Math.round(extent * definition.size));
}

/** The launch centre in native cells, with no absorbing band. */
export function quantumPacketCell(definition: GridDefinition): readonly [number, number] {
  const { extent, params } = definition;
  return [
    params.packetX * (gridAxisNodes(definition, extent.width) - 1),
    params.packetY * (gridAxisNodes(definition, extent.height) - 1),
  ];
}

/** The exact detector column in native cells, with no absorbing band. */
export function quantumScreenCell(definition: GridDefinition): number {
  return Math.round(definition.params.screenX * (gridAxisNodes(definition, definition.extent.width) - 1));
}

/** Restart source in native cells of the visible elastic extent, before accounting for its absorbing band. */
export function elasticSourceCell(definition: GridDefinition): readonly [number, number] {
  return [
    definition.params.sourceX * gridAxisNodes(definition, definition.extent.width),
    definition.params.sourceY * gridAxisNodes(definition, definition.extent.height),
  ];
}

/**
 * Nodes on multiples of 1/size in the grid's parent frame, a fixed count per axis so a frame move shifts the lattice
 * by whole cells and never resizes it: node (i, j) sits at ((i0 + i) / size, (j0 + j) / size).
 */
export function gridLattice(
  definition: GridDefinition,
  center: Readonly<{ x: number; y: number }>,
): Readonly<{ i0: number; j0: number; nx: number; ny: number; h: number }> {
  const nx = gridAxisNodes(definition, definition.extent.width),
    ny = gridAxisNodes(definition, definition.extent.height);
  return {
    i0: Math.round(center.x * definition.size - (nx - 1) / 2),
    j0: Math.round(center.y * definition.size - (ny - 1) / 2),
    nx,
    ny,
    h: 1 / definition.size,
  };
}

/** A line just inside the inflowing column, in the same frame as the active gas lattice. */
export function gasInletLine(
  node: Readonly<{ grid: GridDefinition; frame: CompositionFrame }>,
  world: CompositionFrame,
): readonly [readonly [number, number], readonly [number, number]] | undefined {
  if (!gasInflows(node.grid)) {
    return;
  }
  const { i0, j0, ny, h } = gridLattice(node.grid, node.frame);
  const x = 0.5 + (i0 + 0.5) * h - node.frame.x;
  const point = (row: number): readonly [number, number] => {
    const position = compositionTransformPoint(world, x, 0.5 + row * h - node.frame.y);
    return [position.x, position.y];
  };
  return [point(j0), point(j0 + ny - 1)];
}

/** The row's medium roles, in order: those mapped per node. */
export function gridMediumRoles(solver: GridSolver): readonly GridRole[] {
  return gridSolverRows[solver].roles.filter((role) => role.kind === undefined);
}

/** The longest carrier wavelength among a grid's emitters in world units (a chirp's lower end, a pulse's peak); 0 without. */
export function gridEmitterWavelength(emitters: readonly EmitterProducer[]): number {
  return emitters.reduce((longest, emitter) => {
    const { omega, omegaEnd } = emitterTiming(emitter);
    return Math.max(longest, (2 * Math.PI * openSpaceSpeed) / Math.min(omega, omegaEnd));
  }, 0);
}

/** The accuracy basis of the 4th-order stencil (fx-pm6g): cells per shortest wavelength. */
export const cellsPerWavelength = 6;

/** The highest frequency the `emitters` carry in scene Hz (`emitterTiming`); 0 without. */
export const gridTopFrequency = (emitters: readonly EmitterProducer[]) =>
  emitters.reduce((top, emitter) => Math.max(top, emitterTiming(emitter).topFrequency), 0);

/**
 * The size (nodes per unit) at which the shortest wavelength among `emitters` spans `cellsPerWavelength` cells, rounded
 * up; 0 without emitters. A grid whose size is below it under-resolves them.
 */
export const gridNeededSize = (emitters: readonly EmitterProducer[]) =>
  Math.ceil((gridTopFrequency(emitters) * cellsPerWavelength) / openSpaceSpeed);

/**
 * Cells of absorbing band beyond each side of the extent: none unless the edges are open. `emitterWavelength` is
 * `gridEmitterWavelength` of the bound emitters.
 */
export function gridBandCells(definition: GridDefinition, emitterWavelength = 0): number {
  const wavelength = gridSolverRows[definition.solver].longestWavelength;
  if (definition.edges !== 'open' || !wavelength) {
    return 0;
  }
  return Math.ceil(
    (definition.params.bandWidth ?? 1) * wavelength(definition, emitterWavelength) * definition.size,
  );
}

/**
 * Where each published output sits in a grid's block of `gridOutputs`: the row's outputs in order, each `nodes`
 * words per component (a complex output interleaves its two). The solver's output kernel writes this layout. A row
 * with `spline` or `strands` repeats the block after it as B-spline coefficients or lines: `coefficientWord` is the
 * output's plane there.
 */
export function gridOutputPlane(
  definition: GridDefinition,
  nodes: number,
  output: string,
): Readonly<{ word: number; components: 1 | 2; coefficientWord?: number }> {
  const row = gridSolverRows[definition.solver];
  let word = 0;
  if (output === 'named') {
    throw Error('A named output is found by its name (outputName)');
  }
  for (const item of row.outputs) {
    const components = kindOf(item.selection) === 'scalar' ? 1 : 2;
    if (outputName(item.selection) === output) {
      return row.spline || row.strands
        ? { word, components, coefficientWord: nodeWords(definition, nodes) + word }
        : { word, components };
    }
    word += components * nodes;
  }
  throw Error(`${row.label} grids publish no ${output} output`);
}

const nodeWords = (definition: GridDefinition, nodes: number) =>
  gridSolverRows[definition.solver].outputs.reduce(
    (words, item) => words + (kindOf(item.selection) === 'scalar' ? 1 : 2) * nodes,
    0,
  );

/** Words of a grid's block in `gridOutputs` for `nodes` published nodes: every output of its row, and its coefficients. */
export function gridOutputBlockWords(definition: GridDefinition, nodes: number): number {
  const { spline, strands, instruments = 0 } = gridSolverRows[definition.solver];
  return (
    nodeWords(definition, nodes) * (spline || strands ? 2 : 1) +
    (instruments + (definition.params.keeps ?? 0)) * nodes
  );
}

/** The world origin and axes of the displayed extent's cell coordinates, excluding any absorbing band. */
export function gridCellAxes(
  node: Readonly<{ grid: GridDefinition; frame: Readonly<{ x: number; y: number }> }>,
  world: CompositionFrame,
) {
  const { i0, j0, h } = gridLattice(node.grid, node.frame);
  return {
    origin: compositionTransformPoint(world, 0.5 + i0 * h - node.frame.x, 0.5 + j0 * h - node.frame.y),
    column: compositionTransformVector(world, h, 0),
    row: compositionTransformVector(world, 0, h),
  };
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
