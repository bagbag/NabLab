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

export const gridSolvers = [
  'wave',
  'heat',
  'barkley',
  'gray-scott',
  'fluid',
  'shallow-water',
  'quantum',
  'gas',
  'ising',
  'xy',
] as const;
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
 * wavelength (9e-6). 2π·σ, the energy-peak wavelength, sends back up to 1.4e-5
 * (`.scratch/ui-v2/phase-1/fx-0ll/steps5-7/band-measurements.md`).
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

/** The packet's wavenumber the band is sized for: |k|, floored by its width's own spread (1/σ) so a packet at rest has one. */
export const quantumBandWavenumber = (definition: GridDefinition) =>
  Math.max(
    Math.hypot(definition.params.momentumX, definition.params.momentumY),
    1 / definition.params.packetWidth,
  );

export const gridSizeRange = { min: 64, max: 2048, initial: 512 } as const;
export const gridExtentRange = { min: 0.05, max: 4, initial: 1 } as const;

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
    ],
    outputs: [
      { selection: { kind: 'scalar', output: 'value' }, label: 'Temperature', units: 'dimensionless' },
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
    outputs: [
      { selection: { kind: 'scalar', output: 'value' }, label: 'Excitation', units: 'dimensionless' },
    ],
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
    outputs: [{ selection: { kind: 'scalar', output: 'value' }, label: 'V', units: 'dimensionless' }],
    edges: ['reflect', 'wrap'],
  },
  fluid: {
    label: 'Fluid',
    // Cells the fastest authored speed moves per step (fx-03jul), not a fraction of a limit: Stable Fluids has none.
    timeStep: { key: 'timeStep', label: 'Time step', min: 0.1, max: 4, initial: 0.5 },
    // Speeds are world units per scene second, so none of them depends on the size.
    params: [
      // The speed of the open edges' flow, entering at the left edge and leaving at the right.
      { key: 'inflow', label: 'Inflow speed', min: 0, max: 4, initial: 0.5 },
      // The cap on a stir: it pushes at your drag speed up to this (fx-ptn7w) and the step basis reads it.
      { key: 'stirSpeed', label: 'Stir speed', min: 0.05, max: 4, initial: 1 },
      // A stir or dye poke is a Gaussian of this σ in world units.
      { key: 'dropWidth', label: 'Stir width', min: 0.005, max: 0.2, initial: 0.03 },
      // Signed upward acceleration per unit of dye in world units per second² (fx-rt9v7, Boussinesq without an ambient
      // term). The slice reads the range's end, since the speed it reaches, about 1.2·sqrt(β·L), is not authored.
      { key: 'buoyancy', label: 'Buoyancy', min: -4, max: 4, initial: 0 },
      // Dye decays at this rate per scene second, so a source that holds dye does not fill the box for good.
      { key: 'dyeFade', label: 'Dye fade', min: 0, max: 2, initial: 0 },
      // Jacobi iterations of each slice's pressure solve, warm-started from the last slice (fx-tj4tk).
      { key: 'pressureIterations', label: 'Pressure iterations', min: 1, max: 200, initial: 40 },
    ],
    // Obstacles are solid where the input exceeds the level (the walls' rule). A dye source holds the dye at least at
    // min(1, scale · input) inside its shape, under the same medium mappings.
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
    ],
    mask: 'obstacles',
    outputs: [
      {
        selection: { kind: 'vector', output: 'velocity', meaning: 'velocity' },
        label: 'Velocity',
        units: 'world/scene-second',
      },
      { selection: { kind: 'scalar', output: 'value' }, label: 'Dye', units: 'dimensionless' },
    ],
    // Reflect is a closed box, open a channel with inflow at the left and outflow at the right, wrap periodic.
    edges: ['reflect', 'open', 'wrap'],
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
    // The surface (ground plus depth) in the ground's datum; dry land publishes its ground.
    outputs: [{ selection: { kind: 'scalar', output: 'value' }, label: 'Surface', units: 'dimensionless' }],
    edges: ['reflect', 'wrap'],
  },
  quantum: {
    label: 'Quantum',
    // Visscher's limit |dt·E| ≤ 2 for the potential clamp and the grid's kinetic peak (runtime/grid-solvers/quantum.ts).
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
    outputs: [
      { selection: { kind: 'complex', output: 'amplitude' }, label: 'Wave function', units: 'dimensionless' },
    ],
    edges: ['open', 'reflect', 'wrap'],
    // The packet's de Broglie wavelength 2π/k, floored by its width's own spread (1/σ) so a packet at rest has a band.
    longestWavelength: (definition) => (2 * Math.PI) / quantumBandWavenumber(definition),
  },
  gas: {
    label: 'Gas',
    // The slice is 0.1·sqrt(1/stiffness) times this (mass 1). Wall hits make the energy drift first order in the slice:
    // under 1% over 5000 slices at 0.4 for a dilute gas, 1.7-2% at the scene's density (test/browser/grid-gas.test.ts).
    timeStep: { key: 'timeStep', label: 'Time step', min: 0.1, max: 1, initial: 0.4 },
    // Lengths are in cells and speeds in cells per scene second, so the gas is the lattice's, not the world's.
    params: [
      // Particles in the box; a change reseeds them. Up to particleCount.max in runtime/grid-particles.ts.
      { key: 'count', label: 'Particles', min: 100, max: 200000, initial: 20000 },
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
      { selection: { kind: 'scalar', output: 'value' }, label: 'Density', units: 'dimensionless' },
      {
        selection: { kind: 'vector', output: 'velocity', meaning: 'velocity' },
        label: 'Velocity',
        units: 'world/scene-second',
      },
    ],
    edges: ['reflect'],
  },
  ising: spinRow('Ising', 'Spin', 2.269, 'ising'),
  xy: spinRow('XY', 'Spin angle', 0.5, 'xy'),
};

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
      { key: 'seed', label: 'Seed', min: 0, max: 65535, initial: 1 },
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
      ? [{ selection: { kind: 'scalar', output: 'value' }, label: outputLabel, units: 'dimensionless' }]
      : [
          { selection: { kind: 'complex', output: 'amplitude' }, label: outputLabel, units: 'dimensionless' },
          {
            selection: { kind: 'vector', output: 'velocity', meaning: 'velocity' },
            label: 'Direction',
            units: 'world/scene-second',
          },
        ],
    edges: ['wrap'],
  };
}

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
  if (row.powerOfTwo) {
    for (const [axis, extent] of [
      ['width', definition.extent.width],
      ['height', definition.extent.height],
    ] as const) {
      const nodes = Math.round(extent * definition.size);
      if (!isPowerOfTwo(nodes)) {
        throw Error(`${row.label} grid ${axis} must span a power of two of nodes, not ${nodes}`);
      }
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
    const components = item.selection.kind === 'scalar' ? 1 : 2;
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
    (words, item) => words + (item.selection.kind === 'scalar' ? 1 : 2) * nodes,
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
