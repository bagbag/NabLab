import { bind, createBindGroupLayout, type Buffer as VgpuBuffer } from 'vgpu/core';

import type { CompositionFrame } from '../composition';
import emitterWgsl from '../fields/emitter.wgsl?raw';
import gridCommonWgsl from '../fields/grid-common.wgsl?raw';
import orbitalWgsl from '../fields/orbital.wgsl?raw';
import type { EmitterProducer } from '../model/complex-field';
import { emitterRepeat, emitterTiming, pulseTime, steadyRampPeriods } from '../model/emitter';
import type { GridFieldObject } from '../model/field-document';
import { outputName, readsPhase, type FieldRef } from '../model/field-output';
import type { SentShock } from '../model/gas-bubble-scene';
import {
  gridBandCells,
  gridCellTransform,
  gridEmitterWavelength,
  gridLattice,
  gridMediumRoles,
  gridOutputBlockWords,
  gridOutputPlane,
  gridSolverRows,
  type GridDefinition,
  type GridEdges,
  type GridSolver,
} from '../model/grid-field';
import type { ViewPoint } from '../model/view-transform';
import { avalancheKernelsOf, createAvalancheAdapter, type AvalanchePicture } from './avalanche-grid';
import { withCharges, type Charge } from './blast-charges';
import { withBolt, type BoltPicture } from './bolt-grid';
import { createBridgeAdapter, type BridgePicture } from './bridge-grid';
import { buildingKernelsOf, createBuildingAdapter, type BuildingPicture } from './building-grid';
import { createChainReaction, type ChainReaction, type ChainSettings } from './chain-reaction';
import { cityKernelsOf, createCityAdapter, type CityPicture } from './city-grid';
import {
  cloudChamberKernelsOf,
  createCloudChamberAdapter,
  type CloudChamberPicture,
} from './cloud-chamber-grid';
import { poolKernelsOf } from './coil-pool';
import { emitterWaveforms, wrapWaveTime } from './complex-plan';
import { gasKernelsOf } from './compressor-gas';
import { createDropAdapter, dropKernelsOf, type DropPicture } from './drop-grid';
import { createFaultAdapter, faultKernelsOf, type FaultPicture } from './fault-grid';
import type { FieldAtoms } from './field-atoms';
import { pruneWgsl } from './field-wgsl';
import { stepFraction, takeFixedSteps } from './fixed-steps';
import { createGlassAdapter, glassKernelsOf, type GlassPicture } from './glass-grid';
import { createFft } from './gpu-fft';
import {
  createGridParticles,
  gridParticlesBytes,
  gridParticlesLayout,
  particleDeposit,
  particleSort,
} from './grid-particles';
import { airSolver } from './grid-solvers/air';
import { cahnHilliardSolver } from './grid-solvers/cahn-hilliard';
import { chainSolver } from './grid-solvers/chain';
import { crystalSolver } from './grid-solvers/crystal';
import { elasticSolver } from './grid-solvers/elastic';
import { fluidSolver } from './grid-solvers/fluid';
import { gasSolver } from './grid-solvers/gas';
import { gasDynamicsSolver } from './grid-solvers/gas-dynamics';
import { givenGrowthSolver, growthSolver } from './grid-solvers/growth';
import { houseSolver } from './grid-solvers/house';
import { lbmSolver } from './grid-solvers/lbm';
import { leniaSolver } from './grid-solvers/lenia';
import { lampBytes, lightSolver, packLamp } from './grid-solvers/light';
import { brakeSolver, magnetsSolver } from './grid-solvers/magnets';
import { pistonSolver, type PistonHeard, type PistonState } from './grid-solvers/piston';
import { poissonSolver } from './grid-solvers/poisson';
import { quantumSolver } from './grid-solvers/quantum';
import type { ElectronPicture, ElectronScreen } from './grid-solvers/quantum-detector';
import { radarSolver } from './grid-solvers/radar';
import { barkleySolver, grayScottSolver, heatSolver } from './grid-solvers/reaction-diffusion';
import { shallowWaterSolver } from './grid-solvers/shallow-water';
import { smoothLifeSolver } from './grid-solvers/smoothlife';
import { soundSolver } from './grid-solvers/sound';
import { isingSolver, xySolver } from './grid-solvers/spins';
import { splashSolver } from './grid-solvers/splash';
import { twoLiquidsSolver } from './grid-solvers/two-liquids';
import { vesselSolver } from './grid-solvers/vessel';
import { waveSolver } from './grid-solvers/wave';
import { withHarbour, type HarbourPicture } from './harbour-grid';
import { createHeatPumpAdapter, type HeatPumpPicture } from './heat-pump-grid';
import { tankKernelsOf } from './heat-tank';
import { createMachineRoomAdapter, type MachineRoomPicture } from './machine-room-grid';
import { magnetTableBytes } from './magnet-table';
import { createMotorAdapter, loadMotorFields, motorFieldsLoaded, type MotorPicture } from './motor-grid';
import { createPipelineCache, programCacheLimit, type PipelineCache } from './pipeline-cache';
import { createPlasticAdapter, plasticKernelsOf, type PlasticPicture } from './plastic-grid';
import { withRadar, type RadarReading } from './radar-grid';
import { createRainAdapter, rainKernelsOf, type RainPicture, type Shower } from './rain-grid';
import { reactorKernelsOf } from './reactor-core';
import { createReactorAdapter, type ReactorPicture } from './reactor-grid';
import { roomKernelsOf } from './room-air';
import { createSandAdapter, sandKernelsOf, type SandPicture } from './sand-grid';
import { createShipAdapter, shipKernelsOf, type ShipPicture } from './ship-grid';
import { createSolarWindAdapter, solarWindKernelsOf, type SolarWindPicture } from './solar-wind-grid';
import { createSteamAdapter, steamKernelsOf, type SteamPicture } from './steam-grid';
import { createStirlingAdapter, type StirlingPicture } from './stirling-grid';
import { withStorm, type StormPicture } from './storm-grid';
import { createStringsAdapter, type StringsPicture } from './strings-grid';
import { createTokamakAdapter, type TokamakPicture } from './tokamak-grid';
import { tornadoKernelsOf } from './tornado-air';
import { createTornadoAdapter, type TornadoPicture } from './tornado-grid';
import { createTowersAdapter, type TowersPicture } from './towers-grid';
import { treeKernelsOf } from './tree-air';
import { createTreeAdapter, type TreePicture } from './tree-grid';
import type { WebGpuContext } from './webgpu-context';
import { createWineAdapter, wineKernelsOf, type WinePicture } from './wine-grid';

/** What the GPU needs of a solver; the document meaning is its row in `model/grid-field.ts`. */
export type GridSolverRecord = Readonly<{
  /**
   * Kernels composed after `fields/grid-common.wgsl`, `orbital.wgsl` and `emitter.wgsl`, with the bindings
   * `grid-wave.wgsl` and `grid-wave-emitters.wgsl` declare: params, the current and previous levels, pokes, the medium (one plane per medium role),
   * the third level, the mean-square accumulator, the status word (an atomic u32 the kernels OR on a runaway value),
   * the emitters and the slice index.
   */
  wgsl: string;
  /**
   * f32 per node in each of the three state levels. A level is the state one slice before the next, so a slice
   * change rescales their differences from the first (Refine, a time-step edit).
   */
  components: number;
  /** Scene seconds per slice, from authored values only (fx-yino). */
  slice(definition: GridDefinition): number;
  /**
   * Up to eleven floats of solver parameters after the shape, for an open band of `band` cells: the first eight in
   * the params block, the rest after the `fill` word.
   */
  pack(definition: GridDefinition, band: number): Float32Array;
  /** The float of `pack` that takes the grid time each frame's slices start from, for solvers driven by a clock. */
  clock?: number;
  /** That time counts from the last event the user set off, and is `never` before the first. */
  clockFromEvent?: true;
  /**
   * A crank the solver turns by itself towards what the settings ask, a step an advance. `write` gives the floats of
   * `pack` from index `at` for an advance that took it from `before` to `after` in `slices` slices.
   */
  crank?: Readonly<{
    start(definition: GridDefinition): CrankState;
    follow(state: CrankState, definition: GridDefinition, seconds: number): CrankState;
    at: number;
    write(before: CrankState, after: CrankState, slices: number): readonly number[];
    /** Sets it off on a turn and back. */
    turn(state: CrankState): CrankState;
  }>;
  /** A wing that a motor turns to the tilt the settings ask, a step an advance; `write` as a crank's. */
  wing?: Readonly<{
    start(definition: GridDefinition): WingState;
    follow(state: WingState, definition: GridDefinition, seconds: number): WingState;
    at: number;
    write(before: WingState, after: WingState, slices: number): readonly number[];
  }>;
  /**
   * A piston the hand moves against its atoms, a step an advance; `write` as a crank's. The four words eight before the end
   * of the accumulator's first plane are what the chip heard of the atoms, which `follow` gets a few frames late.
   */
  piston?: Readonly<{
    start(definition: GridDefinition): PistonState;
    follow(
      state: PistonState,
      definition: GridDefinition,
      seconds: number,
      heard: PistonHeard | undefined,
    ): PistonState;
    at: number;
    write(before: PistonState, after: PistonState, slices: number): readonly number[];
  }>;
  /**
   * Planes of one f32 per node in the accumulator (binding 6, the mean-square buffer); 1 without. A resample
   * interpolates every plane and Restart clears them.
   */
  planes?: number;
  /**
   * A detector screen (fx-htpl1, quantum): the poke entry takes the items `hit` and `launch` return, and `plane` holds,
   * at node column `column`, what has arrived since the last hit. While armed, the adapter reads that column back every
   * few scene seconds without waiting, and a `watch` that finds the packet arrived names the rows to hit.
   */
  screen?: Readonly<{
    plane: number;
    column(definition: GridDefinition, band: number): number;
    watch(): ElectronScreen;
    /** The poke item of a hit at row `row` of the extent. */
    hit(definition: GridDefinition, band: number, row: number): readonly number[];
    /** The poke item that fires the next packet. */
    launch(definition: GridDefinition, band: number): readonly number[];
    /** Whether each hit fires the next packet by itself. */
    repeats(definition: GridDefinition): boolean;
  }>;
  /** Binding 8 holds the bound lamp (runtime/grid-solvers/light.ts) instead of emitters. */
  lamp?: true;
  /**
   * Binding 8 holds the pieces of a magnet table (runtime/magnet-table.ts) instead of emitters. Slices do not follow time:
   * a moved piece makes them due, paused or not.
   */
  magnets?: true;
  /** The table has metal strips: slices follow time while anything moves and until the currents have faded. */
  metal?: true;
  /**
   * What happens on the grid is worked out on the CPU (runtime/chain-reaction.ts): a poke starts a neutron there, and
   * its heat is written into the latest level before the output pass.
   */
  chain?(definition: GridDefinition): ChainSettings;
  /**
   * Moves a disc of its own, the row's `body` role: the last sixteen words of the accumulator's first plane are its
   * orders, written before each advance (position, velocity, 0 to leave it alone, 1 for a held one or 2 to place it, the
   * slices, radius, unused), and its state (position, velocity, four unused), in cells and cells per second.
   */
  body?: true;
  /** An emitter's drive per unit source strength at carrier `omega`, which its footprint multiplies. */
  drive?(definition: GridDefinition, omega: number): number;
  /**
   * Per medium role of the solver's row, in order: a WGSL f32 expression of the input value `v` and the role's
   * mapping values `m` (a vec4f in the row's order), which the medium pass writes where the input has a value.
   * Missing values give 0, or Heat's Held level. An unbound role gives 0.
   */
  medium: readonly string[];
  /**
   * What the step wants to know of a node's surroundings in the medium, worked out with every medium pass rather than in
   * every slice: a kernel composed after `fields/grid-common.wgsl` with the grid's shape (binding 0) and the medium
   * (binding 1), which it gives one more plane, after the roles'. New planes are zero.
   */
  mediumMark?: Readonly<{ wgsl: string; entry: string }>;
  /**
   * Nothing moves in it before a poke. This many seconds after the last one, what little is left is cleared (the levels
   * and the accumulator's first plane), and until the next it takes no slices and publishes again only what has changed
   * around it.
   */
  rests?: number;
  /** An object the hand moves passes evenly over the way during the next slices instead of jumping to its end. */
  sweeps?: true;
  /** The output shows the medium itself, so a change to it is due while paused too. */
  showsMedium?: true;
  /**
   * `output` writes the published outputs, the value blended by the leftover slice fraction. `init`, for solvers
   * with initial roles, sets all three levels from the medium planes at creation and Restart; on the fill after a
   * resample it runs over every node (the resampled ones are restored over it), so it must write the solver's rest state
   * there, which it reads from the `fill` word after the solver's eight floats (1 on a fill, 0 at creation and Restart). Without `init` the state starts at zero, so rest must be zero.
   */
  entries: Readonly<{ step: string; poke: string; output: string; init?: string; extra?: readonly string[] }>;
  /**
   * The entry points one slice runs in order, for solvers whose slice takes several passes (`step` alone without it);
   * `extra` lists those besides `step` that it names. Each pass sees the previous one's writes.
   */
  sequence?(definition: GridDefinition): readonly string[];
  /** Workgroups of a slice entry that needs fewer than one invocation per node; undefined takes the whole grid. */
  groups?(entry: string, nodes: readonly [number, number]): readonly [number, number] | undefined;
  /**
   * A spectral slice packs two real fields, transforms both, runs step in frequency space, then unpacks the inverse.
   * With `kernel`, that entry fills the second field instead, which is transformed only after a parameter change.
   */
  fft?: Readonly<{ pack: string; unpack: string; kernel?: string }>;
  /**
   * Entry points run in order, one dispatch each, after a fresh `init` (creation, Restart) and after each poke batch, for
   * solvers whose levels need rebuilding from the current one (quantum's previous level).
   */
  start?: readonly string[];
  /** False where a poke changes nothing that `start` would rebuild. */
  startAfterPoke?: false;
  /**
   * Entry points run in order once per advance, after its slices and before the output pass, for solvers whose level is
   * only a picture of their particles: binding 1 is then the latest level. `extra` lists them.
   */
  publish?: readonly string[];
  /**
   * Solvers whose state includes particles (`runtime/grid-particles.ts`, fx-qbfee): their pipelines take the particle
   * machinery as bind group 2, and the sequence may name `particleSort` and `particleDeposit`. Particles live in the
   * grid's parent frame, so a resample remaps them instead of interpolating, and a changed `count` reallocates and
   * reseeds them through `init`, which such a solver must have.
   */
  particles?: Readonly<{
    count(definition: GridDefinition): number;
    /** The bound on a particle's speed in node units per scene second, which the deposit scales its momentum by. */
    speed(definition: GridDefinition): number;
    /** The entries (init, poke, slice) that run once per particle rather than per node. */
    perParticle: readonly string[];
    /**
     * Set for a solver whose particles are drawn as atoms (`runtime/field-atoms.ts`): their radius in cells, and the
     * cells a slice moves one per unit of its velocity.
     */
    radius?(definition: GridDefinition): number;
    travel?(definition: GridDefinition): number;
    /** Atoms are coloured by their own kinetic energy: that of a middling one, in the solver's units. */
    warmth?: number;
  }>;
  /**
   * The poke's items for the poke entry, four floats each, from its centre in cells and the stir's velocity in world
   * units per scene second in the grid's own frame when the poke has one. The uniform holds at most 64 items, or
   * `pokeItems`.
   */
  poke(
    definition: GridDefinition,
    cell: Readonly<{ x: number; y: number }>,
    amplitude: number,
    velocity?: Readonly<{ x: number; y: number }>,
  ): readonly number[];
  pokeItems?: number;
  /** Scene seconds after a Restart before the first slice. */
  hold?(definition: GridDefinition): number;
  /**
   * A speed the whole state is brought to by and by after a Restart, from 0: `follow` gives it `seconds` later, or
   * undefined where the definition has none. `at` is its float in `pack`, and `poke` the item that adds a change.
   */
  cruise?: Readonly<{
    at: number;
    follow(speed: number, definition: GridDefinition, seconds: number): number | undefined;
    poke(change: number): readonly number[];
  }>;
  /** The poke items of a shock that the user sends. */
  shock?(definition: GridDefinition): readonly (readonly number[])[];
  /** The pokes that fall by themselves from `from` to before `to`, scene seconds since Restart; x and y from the middle. */
  drops?(
    definition: GridDefinition,
    from: number,
    to: number,
  ): readonly Readonly<{ x: number; y: number; amplitude: number }>[];
}>;

/** Where a crank stands, in turns since the drops went in, and its speed in turns a second. */
export type CrankState = Readonly<{
  turns: number;
  speed: number;
  /** Turns it had made before that. */
  base: number;
  /** Seconds into the turn it makes and takes back by itself; undefined once that is over or a hand took over. */
  alone: number | undefined;
  /** The settings it last followed. */
  asked: number;
  drops: number;
}>;

/** The tilt a wing has turned to, in degrees. */
export type WingState = Readonly<{ tilt: number }>;

/**
 * Every row but those with an adapter of their own (runtime/city-grid.ts, bridge-grid.ts, heat-pump-grid.ts,
 * towers-grid.ts, sand-grid.ts, cloud-chamber-grid.ts, ship-grid.ts,
 * glass-grid.ts, wine-grid.ts, drop-grid.ts, plastic-grid.ts, building-grid.ts, rain-grid.ts, tree-grid.ts, fault-grid.ts,
 * strings-grid.ts, machine-room-grid.ts, tornado-grid.ts, avalanche-grid.ts, reactor-grid.ts, motor-grid.ts, stirling-grid.ts, solar-wind-grid.ts,
 * steam-grid.ts, tokamak-grid.ts).
 */
type NodeSolver = Exclude<
  GridSolver,
  | 'city'
  | 'bridge'
  | 'heat-pump'
  | 'towers'
  | 'sand'
  | 'cloud-chamber'
  | 'glass'
  | 'wine'
  | 'drop'
  | 'ship'
  | 'plastic'
  | 'building'
  | 'rain'
  | 'tree'
  | 'fault'
  | 'steam'
  | 'strings'
  | 'machine-room'
  | 'tornado'
  | 'avalanche'
  | 'reactor'
  | 'motor'
  | 'stirling'
  | 'tokamak'
  | 'magnet-gas'
>;
function solverOf(solver: NodeSolver): GridSolverRecord {
  switch (solver) {
    case 'wave':
      return waveSolver;
    case 'light':
      return lightSolver;
    case 'heat':
      return heatSolver;
    case 'barkley':
      return barkleySolver;
    case 'gray-scott':
      return grayScottSolver;
    case 'smoothlife':
      return smoothLifeSolver;
    case 'cahn-hilliard':
      return cahnHilliardSolver;
    case 'lenia':
      return leniaSolver;
    case 'fluid':
      return fluidSolver;
    case 'house':
      return houseSolver;
    case 'shallow-water':
      return shallowWaterSolver;
    case 'quantum':
      return quantumSolver;
    case 'gas':
      return gasSolver;
    case 'gas-dynamics':
      return gasDynamicsSolver;
    case 'poisson':
      return poissonSolver;
    case 'growth':
      return growthSolver;
    case 'air':
      return airSolver;
    case 'lbm':
      return lbmSolver;
    case 'elastic':
      return elasticSolver;
    case 'ising':
      return isingSolver;
    case 'xy':
      return xySolver;
    case 'crystal':
      return crystalSolver;
    case 'splash':
      return splashSolver;
    case 'two-liquids':
      return twoLiquidsSolver;
    case 'vessel':
      return vesselSolver;
    case 'piston':
      return pistonSolver;
    case 'magnets':
      return magnetsSolver;
    case 'brake':
      return brakeSolver;
    case 'chain':
      return chainSolver;
    case 'sound':
      return soundSolver;
    case 'radar':
      return radarSolver;
  }
}

/** f32 of a grid's published outputs in `gridOutputs`, the one storage binding every field reader shares. */
export function gridOutputWords(node: GridFieldObject): number {
  const lattice = gridLattice(node.grid, node.frame);
  return gridOutputBlockWords(node.grid, lattice.nx * lattice.ny);
}

/**
 * A drop at a world position; its meaning (shape, width) is the solver's poke entry. A stir carries the drag's
 * velocity in world units per scene second. The fluid, the two liquids and splashing water apply it in every slice of
 * the frame, shallow water once; each caps it. Lenia reads its direction, and the other solvers ignore it.
 */
export type GridPoke = Readonly<{
  x: number;
  y: number;
  amplitude: number;
  velocity?: Readonly<{ x: number; y: number }>;
  /** In a tilted picture the way to the eye, of length 1: across, down the flat picture and up from it. */
  eye?: readonly [number, number, number];
  /** The hand on the thing a grid lets it hold: true takes it here, false lets go. */
  holds?: boolean;
  /** What the solver's `poke` would give, where the caller has made it. */
  items?: readonly number[];
}>;

/** An emitter of the grid's bound `emitters` group, at its world pose now. */
export type GridEmitter = Readonly<{ id: string; producer: EmitterProducer; world: CompositionFrame }>;

/** Applied thermal support in the grid's parent frame: left, top, right, bottom. */
export type HeatFootprint = readonly [number, number, number, number];

type HeatMediumRetention = Readonly<{
  /** Applied input libraries placed using their captured parent frame. */
  medium: Omit<GridMedium, 'retainedHeat'>;
  inputs: GridDefinition['inputs'];
  footprint: HeatFootprint;
}>;

/** A disc's position and velocity in world units. */
export type GridBody = Readonly<{ x: number; y: number; velocity: Readonly<{ x: number; y: number }> }>;

/** What the medium pass reads in one advance. */
export type GridMedium = Readonly<{
  /**
   * Per medium role of the solver's row (`gridMediumRoles`), in order: the bound entry's library from
   * `prepareFieldWgsl` (defining `fp_bound(world)`), or undefined where the role is unbound or its object disabled.
   */
  roles: readonly (string | undefined)[];
  /** The field program's parameter words, which the libraries read as `fieldParams`. */
  params: Uint32Array;
  /** Where in `params` each frame starts (`FieldWgslPreparation.places`); without them nothing sweeps. */
  places?: readonly number[];
  /** The resident inputs the libraries read as `fieldInputs`; undefined when the program has none. */
  inputs: GPUBuffer | undefined;
  /** The grid's world frame now, which places its nodes and emitters. */
  world: CompositionFrame;
  /** The disc bound to the `body` role, in world units; `order` when the hand or a restart has a say in where it is. */
  body?: GridBody & Readonly<{ radius: number; order?: 'held' | 'placed' }>;
  /** Uniform increment to n = 1 inside this Wave grid's bound Index object. */
  waveIndexIncrement?: number;
  /** What lies on a magnet table (runtime/magnet-table.ts). */
  magnets?: Float32Array<ArrayBuffer>;
  /** World frame of a Light grid's bound lamp while it is enabled. */
  lamp?: CompositionFrame;
  /** World frame of the bar behind a radar's Van Atta row while it is enabled. */
  row?: CompositionFrame;
  /** The showers over a weather radar, the oldest first. */
  showers?: readonly Shower[];
  /**
   * Whether the grid itself is compiled, so `roles` reflect its inputs: false while it or an ancestor is disabled or
   * Painted is shown (unbound roles then say nothing). The `init` entry and the fill after a resample wait for true;
   * absent means true.
   */
  compiled?: boolean;
  /** Required on a no-slice Heat remap with applied Held or Conductivity sources. */
  retainedHeat?: HeatMediumRetention;
}>;

/** Whether a medium pass would give the same again. */
const sameMedium = (a: GridMedium | undefined, b: GridMedium | undefined) =>
  a === b ||
  (!!a &&
    !!b &&
    a.inputs === b.inputs &&
    a.compiled === b.compiled &&
    a.params.length === b.params.length &&
    a.roles.every((role, k) => role === b.roles[k]) &&
    a.params.every((word, k) => word === b.params[k]) &&
    JSON.stringify(a.world) === JSON.stringify(b.world));

/** What a wave on its way to a screen depends on, but for what is bound to the grid. */
const experimentOf = ({ params, ...grid }: GridDefinition) =>
  JSON.stringify([grid, { ...params, fireRepeatedly: 0 }]);

export type GridAdapter = {
  readonly id: string;
  readonly definition: GridDefinition;
  /** Scene seconds per slice. */
  readonly slice: number;
  /** The grid's own continuous time: it advances only by the slices this adapter takes; frozen while halted. */
  readonly time: number;
  /** State nodes per axis, the open band included; `inspect`'s buffers hold this many. */
  readonly nodes: readonly [number, number];
  /** Open-band cells beyond each side of the extent. */
  readonly band: number;
  /** A value ran away (|x| ≥ 2^64): the grid takes no slices until Restart. */
  readonly halted: boolean;
  /** Where the crank stands, for a solver that turns one. */
  readonly crank: CrankState | undefined;
  /** Where the wing stands, for a solver that can hold one. */
  readonly wing?: WingState | undefined;
  /** Where the piston stands and what the atoms do, for a solver that has one. */
  readonly piston?: PistonState | undefined;
  /** Scene seconds since its Restart. */
  readonly since: number;
  /** What an electron screen has taken since then. */
  readonly electrons?: ElectronPicture;
  /** The last shock that was sent into a gas since then. */
  readonly shock?: SentShock | undefined;
  /** How often it has published, for one that does so only when something has changed. */
  readonly published?: number;
  /** The strikes of a valley under thunderclouds. */
  readonly storm?: StormPicture;
  /** The bolt over a plain, grown in space. */
  readonly bolt?: BoltPicture;
  /** What a radar has heard of its last pulse. */
  readonly radar?: RadarReading;
  /** A radar's waves run faster than anyone can follow, since many pulses are due. */
  readonly quick?: boolean;
  /** The charges that went off lately in a gas that has them. */
  readonly charges?: readonly Charge[];
  /** Whether the scene's own charge has not gone off yet. */
  readonly hangs?: boolean;
  /** The speed the state has been brought to, for a solver that does so. */
  readonly cruise: number | undefined;
  /** The sheet of nuclei, for a solver that runs one. */
  readonly chain: ChainReaction | undefined;
  /** How far the state has gone at that speed since its Restart, in world units. */
  readonly flown: number;
  /** What draws a block of buildings, and how much of it stands. */
  readonly city?: CityPicture;
  /** Tells one that is heard from a place where in the world its microphone hangs now, if it has one. */
  hearFrom?(at: ViewPoint | undefined): void;
  /** What draws a bridge, and how its crossing stands. */
  readonly bridge?: BridgePicture;
  /** What draws a pane of glass. */
  readonly glass?: GlassPicture;
  /** What draws a wine glass, and how it fares. */
  readonly wine?: WinePicture;
  /** What draws a glass drop, and how it fares. */
  readonly drop?: DropPicture;
  /** What draws a shape of clear plastic, and how hard it is pulled. */
  readonly plastic?: PlasticPicture;
  /** What draws an electric machine, and what it takes and gives. */
  readonly motor?: MotorPicture;
  /** What draws a Stirling engine, and what it takes and gives. */
  readonly stirling?: StirlingPicture;
  /** What draws a tokamak, and how its ring fares. */
  readonly tokamak?: TokamakPicture;
  /** What draws a house that falls in three dimensions, and how much of it stands. */
  readonly building?: BuildingPicture;
  /** What draws two plates along a fault, and their years and quakes. */
  readonly fault?: FaultPicture;
  /** What draws a locomotive, and what its instruments say. */
  readonly steam?: SteamPicture;
  /** What draws a room with two machines, and its readings. */
  readonly machineRoom?: MachineRoomPicture;
  /** What draws the Earth in the solar wind, and its northern lights. */
  readonly solarWind?: SolarWindPicture;
  /** What draws a cooling circuit, and its readings. */
  readonly heatPump?: HeatPumpPicture;
  /** What draws the shaken towers, and how they fare. */
  readonly towers?: TowersPicture;
  /** What draws a tree in the wind, and what gave way. */
  readonly tree?: TreePicture;
  /** What draws two strings, and lends them to the sound. */
  readonly strings?: StringsPicture;
  readonly tornado?: TornadoPicture;
  /** What draws a mountainside under snow, and what became of it. */
  readonly avalanche?: AvalanchePicture;
  /** What draws a reactor's core, its rods and its gauge. */
  readonly reactor?: ReactorPicture;
  /** What draws sand, and where its load goes. */
  readonly sand?: SandPicture;
  /** What draws a cloud chamber, and what stands in it. */
  readonly cloudChamber?: CloudChamberPicture;
  /** What draws a ship on the sea, and how it fares. */
  readonly ship?: ShipPicture;
  /** What draws a land under rain, and the map its radar makes. */
  readonly rain?: RainPicture;
  readonly harbour?: HarbourPicture;
  /** The particles to draw, for a solver that draws them; undefined while the grid is not compiled. */
  readonly atoms: FieldAtoms | undefined;
  /** Whether `node` keeps this adapter's solver, so `update` can take it once `checkGridLimits` admits it. */
  fits(node: GridFieldObject): boolean;
  /**
   * New settings that `fits`, and the emitters of its bound group now (kept when omitted): their carriers size the
   * open band, their poses place them in the following `advance`. Grid time stays scene time plus one slice at the new slice. When the
   * nodes move in the parent frame (a frame move, Refine, Expand, a band change) the running state is resampled onto
   * them, bilinear, with nodes outside the old extent at rest; a new slice rescales the velocity. Only Restart
   * restarts.
   */
  update(node: GridFieldObject, emitters?: readonly GridEmitter[]): void;
  /**
   * Allocates, ahead of the `update` that takes it, the state `update(node, emitters)` would resample onto, inside an
   * out-of-memory error scope. Throws when the device has no memory for it, with the grid and the device untouched
   * (fx-fttue). A call replaces the previous reservation. An update that needs new storage requires a matching
   * reservation and fails before mutating the adapter when one is absent.
   */
  reserve(node: GridFieldObject, emitters?: readonly GridEmitter[]): Promise<void>;
  /** Frees a reservation no `update` took, as when a later grid's reservation was refused. */
  release(): void;
  /**
   * Compiles the medium pass for these role libraries (`GridMedium.roles`) ahead of the `advance` that reads them, so
   * a compile failure refuses before anything is written. The newest programs' passes stay cached, so a program that
   * compiled ahead or an Undo back to an earlier one starts at once.
   */
  prepareMedium(roles: GridMedium['roles']): Promise<void>;
  /** Whether `prepareMedium` for these roles waits on no compile. */
  mediumReady(roles: GridMedium['roles']): boolean;
  /** Matches the next Heat submission without changing the accepted levels or source placement. */
  planHeat(
    next: GridFieldObject,
    seconds: number,
    compiled: boolean,
    restart: boolean,
  ): Readonly<{ apply: boolean; remap: boolean; footprint?: HeatFootprint }>;
  /** Reserves the buffers and bindings that the upcoming update and advance may need. */
  prepareAdvance(
    next: GridFieldObject,
    emitters: readonly GridEmitter[],
    seconds: number,
    restarting: boolean,
    medium: GridMedium | undefined,
    outputs: GPUBuffer,
  ): Promise<void>;
  /** Validates a poke batch before any local Restart or grid mutation. */
  preparePokes(pokes: readonly GridPoke[], world: CompositionFrame, restarting?: boolean): () => void;
  /** Queued until the next `advance`, which applies them before its slices. */
  poke(pokes: readonly GridPoke[], world: CompositionFrame): void;
  /** Makes a thing happen that the solver knows by this name (`SceneEvents` in model/scene-play.ts), from the next `advance`. */
  trigger?(event: string): void;
  /**
   * Rest state (a solver with an `init` entry starts from its initial roles), nothing owed, grid time at scene time plus one slice (fx-9g3nm), emitters fading in (fx-zm8vy), the
   * halt and status cleared; the clear lands at `advance`.
   */
  restart(sceneTime: number): void;
  /**
   * Submits queued input, then the whole slices `seconds` of scene time owe, each driven by the emitters at its own
   * grid time, then the output pass, which writes the published outputs at word `offset` of `outputs`. Before pokes
   * or slices the medium pass evaluates each bound role at every node (none bound without `medium`). Slices go out
   * in submits of about 1e9 node-slices, so a large grid at high Speed stays clear of GPU watchdogs. After them the
   * status word is copied for a read nobody waits for; a nonzero word halts the grid and calls `onHalt`. Returns how
   * many slices it took.
   */
  advance(seconds: number, outputs: GPUBuffer, offset: number, medium?: GridMedium): number;
  /**
   * Borrowed until the next `advance`: the latest state, the one before it and the one before that, the mean-square
   * accumulator, and the medium with one plane of `mediumStride` bytes per medium role, then the mark's. A role's plane is cleared when
   * its binding goes away, so a write to an unbound role's plane stays until one binds it.
   */
  inspect(): Readonly<{
    current: GPUBuffer;
    previous: GPUBuffer;
    third: GPUBuffer;
    meanSquare: GPUBuffer;
    medium: GPUBuffer;
    mediumStride: number;
    /** The particles of a solver that has them: `particleStride` floats each (position, velocity, force). */
    particles?: GPUBuffer;
    /** What their passes share, in words (fields/grid-particles-common.wgsl). */
    particleData?: GPUBuffer;
  }>;
  /**
   * Where the `body` role's disc is after `seconds` more: the last read, which nothing waited for, moved on at its
   * speed. Undefined without one, and while an order to place it waits for a slice.
   */
  body(world: CompositionFrame, seconds: number): GridBody | undefined;
  dispose(): void;
};

// After the shape and the solver's eight floats: a word an init entry reads, 1 when it fills resampled-in nodes, then
// the solver's remaining floats (up to seven).
const shapeBytes = 16,
  fillOffset = shapeBytes + 32,
  paramBytes = fillOffset + 48,
  resampleBytes = 80,
  pokeRoom = ({ pokeItems = 64 }: GridSolverRecord) => 16 + pokeItems * 16,
  // Header, then one 64-byte record per emitter version in force: its newest and the one it cross-fades from. The
  // buffer is sized to the records and grows with them.
  sourceHeader = 16,
  sourceRecordBytes = 64,
  outputBytes = 16,
  /** Scene seconds after the last movement until the currents in metal have faded. */
  currentsFade = 2,
  placeBytes = 80,
  // The most planes a spline row publishes (wave: value, strength, lock-in amplitude).
  splinePlanes = 4,
  nodeSlicesPerSubmit = 1e9;

// The B-spline prefilter (Unser) of the published planes into their coefficient planes (fx-pblzl), one axis per entry
// point and one invocation per line: c = 6 f through the causal recurrence c+[k] = c[k] + z c+[k-1], then the
// anticausal c-[k] = z (c-[k+1] - c+[k]), with z = sqrt(3) - 2. The x pass reads the nodes and writes the
// coefficients; the y pass works on them in place. The ends follow `fp_grid_at`: a half-sample mirror (the end node
// repeats), or periodic for wrap, each started from the truncated sum of its infinite series (z^16 < 1e-9).
const splineWgsl = /* wgsl */ `
struct SplinePlane { word: u32, components: u32, coefficients: u32, pad0: u32, }
struct SplineLines { nodes: vec2u, wrap: u32, planes: u32, plane: array<SplinePlane, 4>, }
@group(0) @binding(0) var<uniform> lines: SplineLines;
@group(0) @binding(1) var<storage, read_write> data: array<f32>;
const Z = -0.2679491924311227;
const TERMS = 16;
fn fold(k: i32, n: i32) -> i32 {
  if (lines.wrap != 0u) { return ((k % n) + n) % n; }
  let m = ((k % (2 * n)) + 2 * n) % (2 * n);
  return select(m, 2 * n - 1 - m, m >= n);
}
fn run(src: u32, dst: u32, stride: u32, n: i32) {
  var zk = 1.0;
  var init = 0.0;
  for (var m = 0; m < TERMS; m++) {
    init += zk * data[src + stride * u32(fold(-m, n))];
    zk *= Z;
  }
  var c = 6.0 * init;
  data[dst] = c;
  for (var k = 1; k < n; k++) {
    c = 6.0 * data[src + stride * u32(k)] + Z * c;
    data[dst + stride * u32(k)] = c;
  }
  if (lines.wrap != 0u) {
    zk = 1.0;
    c = 0.0;
    for (var m = 0; m < TERMS; m++) {
      c -= Z * zk * data[dst + stride * u32((n - 1 + m) % n)];
      zk *= Z;
    }
  } else {
    c *= Z / (Z - 1.0);
  }
  data[dst + stride * u32(n - 1)] = c;
  for (var k = n - 2; k >= 0; k--) {
    let at = dst + stride * u32(k);
    c = Z * (c - data[at]);
    data[at] = c;
  }
}
fn along(id: u32, alongX: bool) {
  let nx = lines.nodes.x;
  var rest = id;
  for (var p = 0u; p < lines.planes; p++) {
    let c = lines.plane[p].components;
    let count = c * select(nx, lines.nodes.y, alongX);
    if (rest >= count) { rest -= count; continue; }
    let line = rest / c;
    let shift = rest % c + c * select(line, line * nx, alongX);
    let dst = lines.plane[p].coefficients + shift;
    run(select(dst, lines.plane[p].word + shift, alongX), dst, select(c * nx, c, alongX), i32(select(lines.nodes.y, nx, alongX)));
    return;
  }
}
@compute @workgroup_size(64) fn spline_x(@builtin(global_invocation_id) id: vec3u) { along(id.x, true); }
@compute @workgroup_size(64) fn spline_y(@builtin(global_invocation_id) id: vec3u) { along(id.x, false); }
`;

/** World units a hand may move something in one frame; anything farther is a jump, such as an Undo. */
const longestSweep = 0.2;
/** Cells it goes between two places, less than any source is thick. */
const sweepStep = 2;
/** How far, in world units, the farthest of the frames at `places` went between two states of the parameter words. */
function sweptDistance(from: Uint32Array, to: Uint32Array, places: readonly number[]): number {
  const a = new Float32Array(from.buffer, from.byteOffset, from.length),
    b = new Float32Array(to.buffer, to.byteOffset, to.length);
  return Math.max(
    0,
    ...places.map(
      (at) => Math.hypot(b[at + 2] - a[at + 2], b[at + 5] - a[at + 5]) / Math.hypot(b[at], b[at + 3]),
    ),
  );
}
/** `to` with its frames only the share `t` of their way from where they are in `from`. */
function sweptParams(from: Uint32Array, to: Uint32Array, places: readonly number[], t: number): Uint32Array {
  const result = to.slice(),
    a = new Float32Array(from.buffer, from.byteOffset, from.length),
    b = new Float32Array(result.buffer);
  for (const at of places) {
    for (let k = at; k < at + 6; k++) {
      b[k] = a[k] + (b[k] - a[k]) * t;
    }
  }
  return result;
}

// The medium pass composed after a bound entry's library: the node's world position through the inverse of
// `gridCellTransform`, the entry's value there, the role's mapping, written to the role's plane.
const mediumWgsl = (map: string, unavailable: string, clips: boolean) => /* wgsl */ `
@group(0) @binding(0) var<storage,read> fieldParams: FpWords;
@group(0) @binding(1) var<storage,read> fieldInputs: FpWords;
struct GridPlace { nodes: vec2u, plane: u32, clipped: u32, x: vec4f, y: vec4f, m: vec4f, bounds: vec4f, }
@group(0) @binding(2) var<uniform> place: GridPlace;
@group(0) @binding(3) var<storage,read_write> medium: array<f32>;
@compute @workgroup_size(8, 8)
fn grid_medium(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= place.nodes)) { return; }
  let cell = vec3f(vec2f(id.xy), 1.0);
  let m = place.m;
  ${
    clips
      ? `if (place.clipped != 0u && (any(cell.xy < place.bounds.xy) || any(cell.xy > place.bounds.zw))) {
    medium[place.plane + id.y * place.nodes.x + id.x] = ${unavailable};
    return;
  }`
      : ''
  }
  let input = fp_bound(vec2f(dot(place.x.xyz, cell), dot(place.y.xyz, cell)));
  let v = input.components.x;
  medium[place.plane + id.y * place.nodes.x + id.x] = select(${unavailable}, ${map}, input.valid != 0u);
}`;

// The resample pass: each new state node's position in the old state's cells, bilinear between the old nodes where
// it lies inside the old extent (up to half a cell past its end nodes, taps beyond them by the edge rule), rest
// elsewhere; the older levels keep the velocity at the new slice, and the mean square carries over. A solver with an
// init entry runs it afterwards (fill) from the held old state over the nodes outside the valid box.
const resampleWgsl = /* wgsl */ `
fn grid_value(index: u32) -> f32 { return 0.0; }
fn grid_wall(index: u32) -> bool { return false; }
struct GridResample { source: GridShape, nodes: vec2u, keepBand: u32, pad0: u32, scale: vec2f, offset: vec2f, ratio: f32, fill: u32, low: vec2f, high: vec2f, }
@group(0) @binding(0) var<uniform> resample: GridResample;
@group(0) @binding(1) var<storage, read> oldCurrent: array<f32>;
@group(0) @binding(2) var<storage, read> oldPrevious: array<f32>;
@group(0) @binding(3) var<storage, read> oldThird: array<f32>;
@group(0) @binding(4) var<storage, read> oldMeanSquare: array<f32>;
@group(0) @binding(5) var<storage, read_write> newCurrent: array<f32>;
@group(0) @binding(6) var<storage, read_write> newPrevious: array<f32>;
@group(0) @binding(7) var<storage, read_write> newThird: array<f32>;
@group(0) @binding(8) var<storage, read_write> newMeanSquare: array<f32>;
@compute @workgroup_size(8, 8)
fn grid_resample(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= resample.nodes)) { return; }
  let index = id.y * resample.nodes.x + id.x;
  let x = resample.scale * vec2f(id.xy) + resample.offset;
  let band = select(f32(resample.source.band), 0.0, resample.keepBand != 0u);
  let extent = vec2f(resample.source.nodes) - 2.0 * band;
  let at0 = index * GRID_COMPONENTS;
  // Fill mode (after the init entry): only the nodes inside the valid box take their resampled values.
  if (resample.fill == 1u && (any(vec2f(id.xy) < resample.low) || any(vec2f(id.xy) > resample.high))) { return; }
  let oldCount = resample.source.nodes.x * resample.source.nodes.y;
  let newCount = resample.nodes.x * resample.nodes.y;
  if (any(x - band < vec2f(-0.5)) || any(x - band > extent - 0.5)) {
    for (var q = 0u; q < GRID_PLANES; q++) {
      newMeanSquare[q * newCount + index] = 0.0;
    }
    for (var q = 0u; q < GRID_COMPONENTS; q++) {
      newCurrent[at0 + q] = 0.0;
      newPrevious[at0 + q] = 0.0;
      newThird[at0 + q] = 0.0;
    }
    return;
  }
  let corner = floor(x);
  let t = x - corner;
  let p = vec2i(corner);
  var weights = array<f32, 4>();
  var taps = array<u32, 4>();
  for (var k = 0; k < 4; k++) {
    let tap = vec2i(k & 1, k >> 1u);
    weights[k] = mix(1.0 - t.x, t.x, f32(tap.x)) * mix(1.0 - t.y, t.y, f32(tap.y));
    taps[k] = grid_index(resample.source, p + tap);
  }
  for (var q = 0u; q < GRID_PLANES; q++) {
    var m = 0.0;
    for (var k = 0; k < 4; k++) {
      m += weights[k] * oldMeanSquare[q * oldCount + taps[k]];
    }
    newMeanSquare[q * newCount + index] = m;
  }
  // Each state component on its own, interleaved per node. New previous: c − ratio·(c − b), the backward difference at
  // the new slice, exactly b at ratio 1; the third level likewise.
  for (var q = 0u; q < GRID_COMPONENTS; q++) {
    var c = 0.0;
    var b = 0.0;
    var o = 0.0;
    for (var k = 0; k < 4; k++) {
      let at = taps[k] * GRID_COMPONENTS + q;
      c += weights[k] * oldCurrent[at];
      b += weights[k] * oldPrevious[at];
      o += weights[k] * oldThird[at];
    }
    newCurrent[at0 + q] = c;
    newPrevious[at0 + q] = mix(c, b, resample.ratio);
    newThird[at0 + q] = mix(c, o, resample.ratio);
  }
}`;

/**
 * How taps past the state's end nodes read, in the solver's shape and in `grid-sample`: wrap, else reflect. Open edges
 * reflect behind their band, and `grid-sample`, which reads only the extent, mirrors the last half cell.
 */
export function gridEdgeCode(edges: GridEdges): number {
  return edges === 'wrap' ? 1 : 0;
}

/** The state's node counts and where its node 0 sits in the parent frame's 1/size lattice. */
function stateLattice(node: GridFieldObject, emitters: readonly GridEmitter[]) {
  const lattice = gridLattice(node.grid, node.frame),
    band = gridBandCells(node.grid, gridEmitterWavelength(emitters.map((item) => item.producer)));
  return {
    band,
    nodes: [lattice.nx + 2 * band, lattice.ny + 2 * band] as const,
    origin: [lattice.i0 - band, lattice.j0 - band] as const,
    size: node.grid.size,
  };
}

export function gridHeatFootprint(node: GridFieldObject): HeatFootprint {
  const { i0, j0, nx, ny, h } = gridLattice(node.grid, node.frame);
  return [(i0 - 0.5) * h, (j0 - 0.5) * h, (i0 + nx - 0.5) * h, (j0 + ny - 0.5) * h];
}

function intersectHeatFootprint(a: HeatFootprint, b: HeatFootprint): HeatFootprint {
  return [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
}

const resizedOwed = (owed: number, slice: number, next: number) => (owed * slice + next - slice) / next;
/** Seconds since an event that has not happened. */
const never = 1e6;
const gridSlicesDue = (owed: number) => Math.max(0, takeFixedSteps(owed));

/**
 * Throws when `node`'s state, its open band included, exceeds the device's storage or dispatch limits, so planning can
 * refuse an edit before the update writes anything.
 */
export function checkGridLimits(
  context: WebGpuContext,
  node: GridFieldObject,
  emitters: readonly GridEmitter[] = [],
): void {
  const { solver: kind } = node.grid;
  if (
    kind === 'city' ||
    kind === 'bridge' ||
    kind === 'heat-pump' ||
    kind === 'towers' ||
    kind === 'sand' ||
    kind === 'cloud-chamber' ||
    kind === 'ship' ||
    kind === 'glass' ||
    kind === 'wine' ||
    kind === 'drop' ||
    kind === 'plastic' ||
    kind === 'motor' ||
    kind === 'stirling' ||
    kind === 'tokamak' ||
    kind === 'building' ||
    kind === 'rain' ||
    kind === 'tree' ||
    kind === 'fault' ||
    kind === 'steam' ||
    kind === 'strings' ||
    kind === 'machine-room' ||
    kind === 'tornado' ||
    kind === 'avalanche' ||
    kind === 'reactor' ||
    kind === 'magnet-gas'
  ) {
    return;
  }
  const limits = context.capabilities.limits,
    { nodes, band } = stateLattice(node, emitters),
    solver = solverOf(kind),
    count = nodes[0] * nodes[1];
  if (
    count *
      4 *
      Math.max(
        solver.components,
        solver.planes ?? 1,
        gridMediumRoles(node.grid.solver).length,
        solver.fft ? 2 : 0,
      ) >
    Math.min(limits.maxStorageBufferBindingSize, limits.maxBufferSize)
  ) {
    throw Error(
      `Grid '${node.id}' needs ${nodes[0]}×${nodes[1]} nodes${band ? ' with its open band' : ''}, more than the device holds; lower its size or extent${band ? ', or its band or drop width' : ''}`,
    );
  }
  if (Math.ceil(Math.max(...nodes) / 8) > limits.maxComputeWorkgroupsPerDimension) {
    throw Error(`Grid '${node.id}' exceeds the device's dispatch size`);
  }
  const particles = solver.particles;
  if (
    particles &&
    gridParticlesBytes(nodes, particles.count(node.grid)) >
      Math.min(limits.maxStorageBufferBindingSize, limits.maxBufferSize)
  ) {
    throw Error(
      `Grid '${node.id}' needs ${particles.count(node.grid)} particles on ${nodes[0]}×${nodes[1]} nodes, more than the device holds; lower its particles, size or extent`,
    );
  }
}

const outOfMemory = (id: string, nodes: readonly [number, number]) =>
  `Grid '${id}' needs ${nodes[0]}×${nodes[1]} nodes (and any particles), more GPU memory than is free; lower its size or extent, its particle count, or its band or drop width. The grid keeps running unchanged`;

/**
 * The lock-in reference (fx-84eip): the grid's setting while it names a steady emitter of its group, else the
 * strongest steady one (the first of equals); undefined without a steady emitter.
 */
export function gridLockInReference(
  definition: GridDefinition,
  emitters: readonly GridEmitter[],
): GridEmitter | undefined {
  const steady = emitters.filter((item) => item.producer.waveform.kind === 'steady');
  return (
    steady.find((item) => item.id === definition.reference) ??
    steady.reduce<GridEmitter | undefined>(
      (best, item) =>
        !best || Math.hypot(...item.producer.amplitude) > Math.hypot(...best.producer.amplitude)
          ? item
          : best,
      undefined,
    )
  );
}

/**
 * Whether `ref` reads a phase this grid does not have (fx-bya7i): a wave grid with no steady emitter has no lock-in
 * reference and publishes phase 0 with its mean-square amplitude.
 */
export function gridPhaseUnavailable(
  node: GridFieldObject,
  emitters: readonly GridEmitter[],
  ref: FieldRef,
): boolean {
  return node.grid.solver === 'wave' && readsPhase(ref) && !gridLockInReference(node.grid, emitters);
}

/**
 * An emitter's signal clock at grid time `t`, reduced in f64 so f32 never holds raw scene seconds (fx-co0xb): time
 * since its start, which a steady emitter past its switch-on keeps between one and two carrier periods past the ramp
 * (whole periods of the f32 carrier the GPU sees, so its phase is exact), and a transient one stops at its end, where
 * the signal is zero. `floor` keeps a far-future start small without letting it turn positive within the frame.
 */
function signalClock({ producer, start }: EmitterVersion, t: number, floor: number): number {
  const timing = emitterTiming(producer),
    period = (2 * Math.PI) / Math.fround(timing.omega),
    ramp = steadyRampPeriods * period,
    repeat = emitterRepeat(producer);
  let since = t - start;
  if (repeat > 0) {
    // Folded to its own pulse; the shader folds again where the frame's slices cross the next start.
    since = pulseTime(repeat, since);
  } else if (producer.waveform.kind !== 'steady') {
    since = Math.min(since, timing.window);
  } else if (since > ramp + 2 * period) {
    since -= period * (Math.floor((since - ramp) / period) - 1);
  }
  return Math.max(since, floor);
}

/**
 * One version of an emitter's signal in a running grid. A change to an emitter's signal or membership never starts or
 * stops its source term abruptly, which would leave a net impulse that drifts a closed lossless grid: the old version
 * fades out from where it is and the new one fades in, both over the switch-on's half-cosine. `fadeFrom` is the grid
 * time its fade-in began (none when its signal starts after it joined: its own switch-on covers it), `fadeOutFrom`
 * when its fade-out began. A transient that started before it joined is `silent`: a pulse that already fired does not
 * fire again, and a mid-play fade-in would not be zero-mean.
 */
type EmitterVersion = {
  producer: EmitterProducer;
  world: CompositionFrame;
  /** The grid time of its first pulse (a repeating transient joined mid-pulse waits for the next one). */
  start: number;
  fadeFrom?: number;
  fadeOutFrom?: number;
  silent: boolean;
};

/** The emitter's carrier period as the GPU's f32 carrier gives it. */
function carrierPeriod(producer: EmitterProducer): number {
  return (2 * Math.PI) / Math.fround(emitterTiming(producer).omega);
}

/** The half-cosine over a 2.5-period switch-on, `t` after it began; `wave_fade` in grid-wave-emitters.wgsl. */
function switchOn(t: number, period: number): number {
  const ramp = steadyRampPeriods * period;
  return t <= 0 ? 0 : t >= ramp ? 1 : 0.5 - 0.5 * Math.cos((Math.PI * t) / ramp);
}

/** Everything of a producer the grid's drive reads; the pose is not part of the signal. */
function signalKey(producer: EmitterProducer): string {
  const { waveform, frequency, amplitude, phaseRate, start } = producer;
  return JSON.stringify([waveform, frequency, amplitude, phaseRate, start]);
}

/**
 * `item`'s version joining at grid time `at`. After a Restart (`aligned`) the fade-in starts at a whole carrier period
 * from the emitter's start, the shape its own fresh switch-on has; an edit's starts at once. Either waits for the end of
 * the emitter's own switch-on, which costs up to one ramp of silence.
 */
function joinVersion(item: GridEmitter, at: number, aligned: boolean): EmitterVersion {
  const { producer, world } = item,
    period = carrierPeriod(producer);
  const { start } = producer,
    repeat = emitterRepeat(producer);
  if (start >= at) {
    return { producer, world, start, silent: false };
  }
  if (producer.waveform.kind !== 'steady') {
    return repeat > 0
      ? { producer, world, start: start + repeat * Math.ceil((at - start) / repeat), silent: false }
      : { producer, world, start, silent: true };
  }
  // Never inside the emitter's own switch-on: two ramps multiplied would leave a net impulse.
  const from = Math.max(at, producer.start + steadyRampPeriods * period),
    fadeFrom = aligned ? producer.start + period * Math.ceil((from - producer.start) / period) : from;
  return { producer, world, start, fadeFrom, silent: false };
}

/**
 * Whether a steady version's envelope still ramps up at grid time `t`, by its fade-in or its own switch-on: fading
 * it out then would not null its DC. A transient's play is not waited for, which could outlast one ramp; fading it
 * out mid-play leaves 0.3-1.7% of its peak.
 */
function rampingUp(version: EmitterVersion | undefined, t: number): boolean {
  if (!version || version.silent || version.producer.waveform.kind !== 'steady') {
    return false;
  }
  if (version.fadeFrom !== undefined && t <= version.fadeFrom) {
    return false; // still silent: level 0 until the fade-in begins, so fading it out leaves nothing
  }
  const ramp = steadyRampPeriods * carrierPeriod(version.producer),
    since = t - version.producer.start;
  return (since > 0 && since < ramp) || (version.fadeFrom !== undefined && t - version.fadeFrom < ramp);
}

/** The version's envelope at grid time `t`, its own switch-on included; 0 once it has nothing left to drive. */
function versionLevel(version: EmitterVersion, t: number): number {
  const { producer, fadeFrom, fadeOutFrom } = version,
    period = carrierPeriod(producer),
    since = t - version.start,
    pulse = pulseTime(emitterRepeat(producer), since),
    own =
      producer.waveform.kind === 'steady'
        ? switchOn(since, period)
        : Number(pulse > 0 && pulse < emitterTiming(producer).window);
  return (
    Number(!version.silent) *
    own *
    (fadeFrom === undefined ? 1 : switchOn(t - fadeFrom, period)) *
    (fadeOutFrom === undefined ? 1 : 1 - switchOn(t - fadeOutFrom, period))
  );
}

/** The bind group layouts and pipelines a solver's adapters share: built once per context, never per grid. */
async function buildSolverSet(context: WebGpuContext, solverId: NodeSolver) {
  const gpu = context.device.gpu,
    solver = solverOf(solverId),
    // Only the wave and light rows read their sources; binding them elsewhere would cost every row a storage buffer per stage.
    readsSources = gridSolverRows[solverId].roles.some(({ kind }) => kind !== undefined && kind !== 'row'),
    sourcesLayout = readsSources
      ? [
          bind.readonlyStorage(8, 'compute', {
            minBindingSize: solver.lamp
              ? lampBytes
              : solver.magnets
                ? magnetTableBytes
                : sourceHeader + sourceRecordBytes,
          }),
        ]
      : [];
  // Bindings 1, 2 and 5 rotate through the three levels, so they are read-write everywhere the module declares them.
  const layout = createBindGroupLayout(context.device, {
    entries: [
      bind.uniform(0, 'compute', { minBindingSize: paramBytes }),
      bind.storage(1, 'compute', { minBindingSize: 4 }),
      bind.storage(2, 'compute', { minBindingSize: 4 }),
      bind.uniform(3, 'compute', { minBindingSize: pokeRoom(solver) }),
      bind.readonlyStorage(4, 'compute', { minBindingSize: 4 }),
      bind.storage(5, 'compute', { minBindingSize: 4 }),
      bind.storage(6, 'compute', { minBindingSize: 4 }),
      bind.storage(7, 'compute', { minBindingSize: 4 }),
      ...sourcesLayout,
      bind.uniform(9, 'compute', { minBindingSize: 16, hasDynamicOffset: true }),
    ],
  });
  // The output pass reads the levels, the medium, the mean square and the lock-in reference, and nothing it would not use.
  const outputStateLayout = createBindGroupLayout(context.device, {
    entries: [
      bind.uniform(0, 'compute', { minBindingSize: paramBytes }),
      bind.storage(1, 'compute', { minBindingSize: 4 }),
      bind.storage(2, 'compute', { minBindingSize: 4 }),
      bind.readonlyStorage(4, 'compute', { minBindingSize: 4 }),
      bind.storage(5, 'compute', { minBindingSize: 4 }),
      bind.storage(6, 'compute', { minBindingSize: 4 }),
      ...sourcesLayout,
    ],
  });
  const resampleLayout = createBindGroupLayout(context.device, {
    entries: [
      bind.uniform(0, 'compute', { minBindingSize: resampleBytes }),
      ...[1, 2, 3, 4].map((k) => bind.readonlyStorage(k, 'compute', { minBindingSize: 4 })),
      ...[5, 6, 7, 8].map((k) => bind.storage(k, 'compute', { minBindingSize: 4 })),
    ],
  });
  const outputLayout = createBindGroupLayout(context.device, {
    entries: [
      bind.uniform(0, 'compute', { minBindingSize: outputBytes }),
      bind.storage(1, 'compute', { minBindingSize: 4 }),
    ],
  });
  const mediumLayout = createBindGroupLayout(context.device, {
    entries: [
      bind.readonlyStorage(0, 'compute', { minBindingSize: 4 }),
      bind.readonlyStorage(1, 'compute', { minBindingSize: 4 }),
      bind.uniform(2, 'compute', { minBindingSize: placeBytes }),
      bind.storage(3, 'compute', { minBindingSize: 4 }),
    ],
  });
  const markLayout = createBindGroupLayout(context.device, {
    entries: [
      bind.uniform(0, 'compute', { minBindingSize: shapeBytes }),
      bind.storage(1, 'compute', { minBindingSize: 4 }),
    ],
  });
  const markPipeline =
    solver.mediumMark &&
    (await gpu.createComputePipelineAsync({
      layout: gpu.createPipelineLayout({ bindGroupLayouts: [markLayout] }),
      compute: {
        module: context.device.createShader(`${gridCommonWgsl}\n${solver.mediumMark.wgsl}`).gpu,
        entryPoint: solver.mediumMark.entry,
      },
    }));
  const skipLayout = createBindGroupLayout(context.device, { entries: [] });
  const fftLayout = solver.fft
    ? createBindGroupLayout(context.device, {
        entries: [
          bind.storage(0, 'compute', { minBindingSize: 8 }),
          bind.storage(1, 'compute', { minBindingSize: 8 }),
        ],
      })
    : undefined;
  const workLayout = solver.particles ? gridParticlesLayout(gpu) : fftLayout;
  const module = context.device.createShader(
      `${gridCommonWgsl}\n${orbitalWgsl}\n${emitterWgsl}\n${solver.wgsl}`,
    ).gpu,
    // Solver work buffers use group 2, skipping the output pass's group 1.
    pipelineLayout = gpu.createPipelineLayout({
      bindGroupLayouts: workLayout ? [layout, skipLayout, workLayout] : [layout],
    }),
    outputPipelineLayout = gpu.createPipelineLayout({ bindGroupLayouts: [outputStateLayout, outputLayout] }),
    mediumPipelineLayout = gpu.createPipelineLayout({ bindGroupLayouts: [mediumLayout] });
  const [stepPipeline, pokePipeline, outputPipeline, resamplePipeline] = await Promise.all([
    ...[solver.entries.step, solver.entries.poke].map((entryPoint) =>
      gpu.createComputePipelineAsync({ layout: pipelineLayout, compute: { module, entryPoint } }),
    ),
    gpu.createComputePipelineAsync({
      layout: outputPipelineLayout,
      compute: { module, entryPoint: solver.entries.output },
    }),
    gpu.createComputePipelineAsync({
      layout: gpu.createPipelineLayout({ bindGroupLayouts: [resampleLayout] }),
      compute: {
        module: context.device.createShader(
          `${gridCommonWgsl}\nconst GRID_COMPONENTS = ${solver.components}u;\nconst GRID_PLANES = ${solver.planes ?? 1}u;\n${resampleWgsl}`,
        ).gpu,
        entryPoint: 'grid_resample',
      },
    }),
  ]);
  // Every entry a slice may run, by name; the solver's sequence picks them per definition.
  const slicePipelines = new Map([
    [solver.entries.step, stepPipeline],
    ...(await Promise.all(
      [
        ...(solver.entries.extra ?? []),
        ...(solver.start ?? []),
        ...(solver.fft
          ? [solver.fft.pack, solver.fft.unpack, ...(solver.fft.kernel ? [solver.fft.kernel] : [])]
          : []),
      ].map(
        async (entryPoint) =>
          [
            entryPoint,
            await gpu.createComputePipelineAsync({ layout: pipelineLayout, compute: { module, entryPoint } }),
          ] as const,
      ),
    )),
  ]);
  // The prefilter of a B-spline row's published planes (fx-pblzl): a pipeline per axis over one layout.
  const splineBytes = 16 + 16 * splinePlanes,
    splineLayout = createBindGroupLayout(context.device, {
      entries: [
        bind.uniform(0, 'compute', { minBindingSize: splineBytes }),
        bind.storage(1, 'compute', { minBindingSize: 4 }),
      ],
    }),
    splinePipelines = gridSolverRows[solverId].spline
      ? await Promise.all(
          ['spline_x', 'spline_y'].map(async (entryPoint) =>
            gpu.createComputePipelineAsync({
              layout: gpu.createPipelineLayout({ bindGroupLayouts: [splineLayout] }),
              compute: { module: context.device.createShader(splineWgsl).gpu, entryPoint },
            }),
          ),
        )
      : undefined;
  const initPipeline =
    solver.entries.init === undefined
      ? undefined
      : await gpu.createComputePipelineAsync({
          layout: pipelineLayout,
          compute: { module, entryPoint: solver.entries.init },
        });
  return {
    layout,
    outputStateLayout,
    resampleLayout,
    outputLayout,
    mediumLayout,
    mediumPipelineLayout,
    markLayout,
    markPipeline,
    pokePipeline,
    outputPipeline,
    resamplePipeline,
    slicePipelines,
    splineLayout,
    splineBytes,
    splinePipelines,
    initPipeline,
    module,
    skipLayout,
    fftLayout,
  };
}

const solverSets = new WeakMap<WebGpuContext, PipelineCache<Awaited<ReturnType<typeof buildSolverSet>>>>();
function solverSetsOf(context: WebGpuContext) {
  let sets = solverSets.get(context);
  if (!sets) {
    sets = createPipelineCache((id) => buildSolverSet(context, id as NodeSolver), programCacheLimit);
    solverSets.set(context, sets);
  }
  return sets;
}
/** These work on the processor alone: nothing to compile. */
const compilesNothing = (
  solver: GridSolver,
): solver is 'bridge' | 'towers' | 'strings' | 'stirling' | 'tokamak' =>
  solver === 'bridge' ||
  solver === 'towers' ||
  solver === 'strings' ||
  solver === 'stirling' ||
  solver === 'tokamak';
/** Whether a grid of this solver can be created without waiting on a compile. */
export function gridSolverReady(context: WebGpuContext, solver: GridSolver): boolean {
  return (
    compilesNothing(solver) ||
    (solver === 'city'
      ? cityKernelsOf(context).ready
      : solver === 'heat-pump'
        ? gasKernelsOf(context).ready && poolKernelsOf(context).ready && tankKernelsOf(context).ready
        : solver === 'sand'
          ? sandKernelsOf(context).ready
          : solver === 'cloud-chamber'
            ? cloudChamberKernelsOf(context).ready
            : solver === 'ship'
              ? shipKernelsOf(context).ready
              : solver === 'glass'
                ? glassKernelsOf(context).ready
                : solver === 'reactor'
                  ? reactorKernelsOf(context).ready
                  : solver === 'tornado'
                    ? tornadoKernelsOf(context).ready
                    : solver === 'avalanche'
                      ? avalancheKernelsOf(context).ready
                      : solver === 'tree'
                        ? treeKernelsOf(context).ready
                        : solver === 'fault'
                          ? faultKernelsOf(context).ready
                          : solver === 'machine-room'
                            ? roomKernelsOf(context).ready
                            : solver === 'wine'
                              ? wineKernelsOf(context).ready
                              : solver === 'plastic'
                                ? plasticKernelsOf(context).ready
                                : solver === 'building'
                                  ? buildingKernelsOf(context).ready
                                  : solver === 'rain'
                                    ? rainKernelsOf(context).ready
                                    : solver === 'motor'
                                      ? motorFieldsLoaded()
                                      : solver === 'drop'
                                        ? dropKernelsOf(context).ready
                                        : solver === 'magnet-gas'
                                          ? solarWindKernelsOf(context).ready
                                          : solver === 'steam'
                                            ? steamKernelsOf(context).ready
                                            : solverSetsOf(context).ready(solver))
  );
}
/** Compiles a solver's pipelines ahead of the update that creates the first grid of it; rejects if the driver refuses one. */
export async function compileGridSolver(context: WebGpuContext, solver: GridSolver): Promise<void> {
  if (compilesNothing(solver)) {
    return;
  }
  await (solver === 'city'
    ? cityKernelsOf(context).kernels
    : solver === 'heat-pump'
      ? Promise.all([
          gasKernelsOf(context).kernels,
          poolKernelsOf(context).kernels,
          tankKernelsOf(context).kernels,
        ])
      : solver === 'sand'
        ? sandKernelsOf(context).kernels
        : solver === 'cloud-chamber'
          ? cloudChamberKernelsOf(context).kernels
          : solver === 'ship'
            ? shipKernelsOf(context).kernels
            : solver === 'glass'
              ? glassKernelsOf(context).kernels
              : solver === 'reactor'
                ? reactorKernelsOf(context).kernels
                : solver === 'tornado'
                  ? tornadoKernelsOf(context).kernels
                  : solver === 'avalanche'
                    ? avalancheKernelsOf(context).kernels
                    : solver === 'tree'
                      ? treeKernelsOf(context).kernels
                      : solver === 'fault'
                        ? faultKernelsOf(context).kernels
                        : solver === 'machine-room'
                          ? roomKernelsOf(context).kernels
                          : solver === 'wine'
                            ? wineKernelsOf(context).kernels
                            : solver === 'plastic'
                              ? plasticKernelsOf(context).kernels
                              : solver === 'building'
                                ? buildingKernelsOf(context).kernels
                                : solver === 'rain'
                                  ? rainKernelsOf(context).kernels
                                  : solver === 'motor'
                                    ? loadMotorFields()
                                    : solver === 'drop'
                                      ? dropKernelsOf(context).kernels
                                      : solver === 'magnet-gas'
                                        ? solarWindKernelsOf(context).kernels
                                        : solver === 'steam'
                                          ? steamKernelsOf(context).kernels
                                          : solverSetsOf(context).get(solver));
}

/**
 * Creates the adapter and its state at rest, as Restart leaves it. Throws before allocating when the grid exceeds the
 * device's storage or dispatch limits, so a refused update writes nothing. `onHalt` is called once a status read finds
 * a runaway value, after the advance that copied it. `emitters` are its bound group's, as `update` takes them.
 */
export async function createGridAdapter(
  context: WebGpuContext,
  node: GridFieldObject,
  sceneTime: number,
  onHalt?: () => void,
  emitters: readonly GridEmitter[] = [],
): Promise<GridAdapter> {
  checkGridLimits(context, node, emitters);
  if (node.grid.solver === 'city') {
    return createCityAdapter(context, node, onHalt);
  }
  if (node.grid.solver === 'bridge') {
    return createBridgeAdapter(context, node);
  }
  if (node.grid.solver === 'drop') {
    return createDropAdapter(context, node);
  }
  if (node.grid.solver === 'glass') {
    return createGlassAdapter(context, node);
  }
  if (node.grid.solver === 'wine') {
    return createWineAdapter(context, node);
  }
  if (node.grid.solver === 'plastic') {
    return createPlasticAdapter(context, node);
  }
  if (node.grid.solver === 'fault') {
    return createFaultAdapter(context, node);
  }
  if (node.grid.solver === 'machine-room') {
    return createMachineRoomAdapter(context, node);
  }
  if (node.grid.solver === 'motor') {
    return createMotorAdapter(context, node, await loadMotorFields());
  }
  if (node.grid.solver === 'tokamak') {
    return createTokamakAdapter(context, node);
  }
  if (node.grid.solver === 'stirling') {
    return createStirlingAdapter(context, node);
  }
  if (node.grid.solver === 'magnet-gas') {
    return createSolarWindAdapter(context, node);
  }
  if (node.grid.solver === 'steam') {
    return createSteamAdapter(context, node);
  }
  if (node.grid.solver === 'building') {
    return createBuildingAdapter(context, node);
  }
  if (node.grid.solver === 'heat-pump') {
    return createHeatPumpAdapter(context, node);
  }
  if (node.grid.solver === 'towers') {
    return createTowersAdapter(context, node);
  }
  if (node.grid.solver === 'strings') {
    return createStringsAdapter(context, node);
  }
  if (node.grid.solver === 'tornado') {
    return createTornadoAdapter(context, node);
  }
  if (node.grid.solver === 'tree') {
    return createTreeAdapter(context, node);
  }
  if (node.grid.solver === 'avalanche') {
    return createAvalancheAdapter(context, node);
  }
  if (node.grid.solver === 'reactor') {
    return createReactorAdapter(context, node);
  }
  if (node.grid.solver === 'rain') {
    return createRainAdapter(context, node);
  }
  if (node.grid.solver === 'sand') {
    return createSandAdapter(context, node, onHalt);
  }
  if (node.grid.solver === 'cloud-chamber') {
    return createCloudChamberAdapter(context, node);
  }
  if (node.grid.solver === 'ship') {
    return createShipAdapter(context, node, onHalt);
  }
  const gpu = context.device.gpu,
    limits = context.capabilities.limits,
    solver = node.appearance === 'storm-plain' ? givenGrowthSolver : solverOf(node.grid.solver),
    roles = gridMediumRoles(node.grid.solver),
    indexStride = Math.max(16, limits.minUniformBufferOffsetAlignment),
    // Only the wave and light rows read their sources; binding them elsewhere would cost every row a storage buffer per stage.
    readsSources = gridSolverRows[node.grid.solver].roles.some(
      ({ kind }) => kind !== undefined && kind !== 'row',
    );
  let current = node,
    sources = emitters,
    lattice = stateLattice(node, emitters);
  const {
    layout,
    outputStateLayout,
    resampleLayout,
    outputLayout,
    mediumLayout,
    mediumPipelineLayout,
    markLayout,
    markPipeline,
    pokePipeline,
    outputPipeline,
    resamplePipeline,
    slicePipelines,
    splineLayout,
    splineBytes,
    splinePipelines,
    initPipeline,
    skipLayout,
    fftLayout,
  } = await solverSetsOf(context).get(node.grid.solver);
  // A particle solver's per-particle entries dispatch over its particles, the rest over the nodes; its group 2 comes
  // with every pass.
  const dispatch = (pass: GPUComputePassEncoder, entry: string) => {
    if (solver.particles) {
      pass.setBindGroup(2, sized.particles!.group);
    }
    if (sized.spectral) {
      pass.setBindGroup(2, sized.spectral.group);
    }
    if (solver.particles?.perParticle.includes(entry)) {
      pass.dispatchWorkgroups(Math.ceil(sized.particles!.count / 64));
    } else {
      pass.dispatchWorkgroups(...(solver.groups?.(entry, sized.nodes) ?? sized.groups));
    }
  };
  const isHeat = node.grid.solver === 'heat';
  const heatHeldRole = isHeat ? roles.findIndex((role) => role.key === 'held') : -1;
  // Heat's new nodes are already at rest after the resampler. Its retained sources are reapplied over the overlap.
  const nodeFill = solver.entries.init !== undefined && !solver.particles && !isHeat;
  const sliceSequence = () => solver.sequence?.(current.grid) ?? [solver.entries.step];
  const owned: VgpuBuffer[] = [];
  const buffer = (size: number, usage: Parameters<typeof context.device.createBuffer>[0]['usage']) => {
    const result = context.device.createBuffer({ size, usage });
    owned.push(result);
    return result;
  };
  const retire = (items: readonly VgpuBuffer[]) => {
    items.forEach((item) => owned.splice(owned.indexOf(item), 1));
    context.deferCleanup(() => items.forEach((item) => item.destroy()));
  };
  let sourceRecords = 2 * Math.max(1, emitters.length),
    sourceBuffer = buffer(
      solver.lamp
        ? lampBytes
        : solver.magnets
          ? magnetTableBytes
          : sourceHeader + sourceRecords * sourceRecordBytes,
      ['storage', 'copy_dst'],
    );
  const params = buffer(paramBytes, ['uniform', 'copy_dst']),
    pokeBuffer = buffer(pokeRoom(solver), ['uniform', 'copy_dst']),
    outputUniform = buffer(outputBytes, ['uniform', 'copy_dst']),
    resampleUniform = buffer(resampleBytes, ['uniform', 'copy_dst']),
    status = buffer(4, ['storage', 'copy_src', 'copy_dst']),
    places = roles.map(() => buffer(placeBytes, ['uniform', 'copy_dst']));
  // GPUBufferUsage MAP_READ | COPY_DST, as numbers: the globals are not in this build's types.
  const staging = gpu.createBuffer({
    size: solver.body || solver.piston ? 20 : 4,
    usage: 0x01 | 0x08,
  });
  // The body as last ordered or read, in cells at grid time `at`; reads issued before the last order are stale.
  const bodyOrders = solver.body && buffer(32, ['copy_src', 'copy_dst']);
  let bodyAt: Readonly<{ x: number; y: number; vx: number; vy: number; at: number }> | undefined,
    bodyRadius = 0,
    placeBody = true,
    orders = 0;
  // Slice k's index at byte k·indexStride, constant, so it is written once per growth.
  let indexBuffer: VgpuBuffer | undefined,
    indexSlices = 0;
  const indexCapacity = (slices: number) => Math.max(1024, 2 ** Math.ceil(Math.log2(slices)));
  const installIndex = (next: VgpuBuffer, count: number, words: Uint32Array<ArrayBuffer>) => {
    if (indexBuffer) {
      retire([indexBuffer]);
    }
    indexBuffer = next;
    indexSlices = count;
    gpu.queue.writeBuffer(next.gpu, 0, words);
  };
  const indexWords = (count: number) => {
    const words = new Uint32Array((count * indexStride) / 4);
    for (let k = 0; k < count; k++) {
      words[(k * indexStride) / 4] = k;
    }
    return words;
  };
  const growIndex = (slices: number) => {
    if (slices <= indexSlices) {
      return false;
    }
    const count = indexCapacity(slices);
    const words = indexWords(count);
    installIndex(buffer(count * indexStride, ['uniform', 'copy_dst']), count, words);
    return true;
  };
  growIndex(1);
  // Everything sized by the state's nodes. New buffers are zero: the state starts at rest, and a zero medium is no
  // wall, index 1 and no loss.
  const stateBuffers = (nodes: readonly [number, number], definition: GridDefinition) => {
    const count = nodes[0] * nodes[1];
    return {
      spectral: solver.fft
        ? {
            plan: createFft(gpu, { width: nodes[0], height: nodes[1] }),
            buffers: [
              buffer(count * 8, ['storage', 'copy_dst']),
              buffer(count * 8, ['storage', 'copy_dst']),
            ] as const,
          }
        : undefined,
      particles: solver.particles
        ? createGridParticles(gpu, {
            nodes,
            count: solver.particles.count(definition),
            speed: solver.particles.speed(definition),
            prefix: [layout, skipLayout],
          })
        : undefined,
      levels: [0, 1, 2].map(() => buffer(count * 4 * solver.components, ['storage', 'copy_dst', 'copy_src'])),
      meanSquare: buffer(count * 4 * (solver.planes ?? 1), ['storage', 'copy_dst', 'copy_src']),
      medium: buffer(Math.max(1, roles.length + (solver.mediumMark ? 1 : 0)) * count * 4, [
        'storage',
        'copy_dst',
        'copy_src',
      ]),
    };
  };
  const allocate = (
    nodes: readonly [number, number],
    { levels, meanSquare, medium, particles, spectral }: ReturnType<typeof stateBuffers>,
  ) => {
    const count = nodes[0] * nodes[1];
    return {
      nodes,
      particles,
      spectral: spectral && {
        ...spectral,
        group: gpu.createBindGroup({
          layout: fftLayout!,
          entries: spectral.buffers.map((item, binding) => ({ binding, resource: { buffer: item.gpu } })),
        }),
      },
      groups: [Math.ceil(nodes[0] / 8), Math.ceil(nodes[1] / 8)] as const,
      slicesPerSubmit: Math.max(1, Math.floor(nodeSlicesPerSubmit / count)),
      levels,
      meanSquare,
      medium,
      // Rotation k: level k is current, k + 2 previous and k + 1 the third, which a slice overwrites.
      rotation: (k: number) => [levels[k], levels[(k + 2) % 3], levels[(k + 1) % 3]] as const,
      stepGroups: [] as GPUBindGroup[],
      outputGroups: [] as GPUBindGroup[],
      zeroMedium: roles.map(() => true),
      markGroup: undefined as GPUBindGroup | undefined,
    };
  };
  const bindSteps = (target: ReturnType<typeof allocate>) => {
    target.outputGroups = [0, 1, 2].map((k) => {
      const [now, before, third] = [target.levels[k], target.levels[(k + 2) % 3], target.levels[(k + 1) % 3]];
      return gpu.createBindGroup({
        layout: outputStateLayout,
        entries: [
          { binding: 0, resource: { buffer: params.gpu } },
          { binding: 1, resource: { buffer: now.gpu } },
          { binding: 2, resource: { buffer: before.gpu } },
          { binding: 4, resource: { buffer: target.medium.gpu } },
          { binding: 5, resource: { buffer: third.gpu } },
          { binding: 6, resource: { buffer: target.meanSquare.gpu } },
          ...(readsSources ? [{ binding: 8, resource: { buffer: sourceBuffer.gpu } }] : []),
        ],
      });
    });
    target.markGroup =
      solver.mediumMark &&
      gpu.createBindGroup({
        layout: markLayout,
        entries: [
          { binding: 0, resource: { buffer: params.gpu } },
          { binding: 1, resource: { buffer: target.medium.gpu } },
        ],
      });
    target.stepGroups = [0, 1, 2].map((k) => {
      const [now, before, third] = target.rotation(k);
      return gpu.createBindGroup({
        layout,
        entries: [
          { binding: 0, resource: { buffer: params.gpu } },
          { binding: 1, resource: { buffer: now.gpu } },
          { binding: 2, resource: { buffer: before.gpu } },
          { binding: 3, resource: { buffer: pokeBuffer.gpu } },
          { binding: 4, resource: { buffer: target.medium.gpu } },
          { binding: 5, resource: { buffer: third.gpu } },
          { binding: 6, resource: { buffer: target.meanSquare.gpu } },
          { binding: 7, resource: { buffer: status.gpu } },
          ...(readsSources ? [{ binding: 8, resource: { buffer: sourceBuffer.gpu } }] : []),
          { binding: 9, resource: { buffer: indexBuffer!.gpu, size: 16 } },
        ],
      });
    });
  };
  // The buffers are made inside an out-of-memory error scope and the bind groups after it: a buffer that failed is
  // invalid, and a bind group over it would be a validation error, which fails the context. A failure frees what was
  // made and leaves the device usable (fx-fttue).
  const allocateScoped = async (nodes: readonly [number, number], definition: GridDefinition) => {
    gpu.pushErrorScope('out-of-memory');
    const made = stateBuffers(nodes, definition),
      failed = await gpu.popErrorScope();
    if (failed) {
      [...made.levels, made.meanSquare, made.medium, ...(made.spectral?.buffers ?? [])].forEach((item) => {
        owned.splice(owned.indexOf(item), 1);
        item.destroy();
      });
      made.particles?.dispose();
      made.spectral?.plan.dispose();
      throw Error(outOfMemory(node.id, nodes));
    }
    return allocate(nodes, made);
  };
  let sized: Awaited<ReturnType<typeof allocateScoped>>;
  try {
    sized = await allocateScoped(lattice.nodes, node.grid);
  } catch (error) {
    owned.splice(0).forEach((item) => item.destroy());
    staging.destroy();
    throw error;
  }
  bindSteps(sized);
  let heatApplied: Readonly<{
    diffusivity: number;
    held: GridDefinition['inputs']['held'];
    footprint?: HeatFootprint;
  }> = { diffusivity: node.grid.params.diffusivity, held: undefined };
  let heatMediumDirty = false;
  // A spectral kernel follows the parameters and lives in storage a resample replaces; both write the parameters.
  let kernelDirty = false;
  const writeParams = () => {
    const bytes = new ArrayBuffer(paramBytes);
    new Uint32Array(bytes, 0, 4).set([...sized.nodes, gridEdgeCode(current.grid.edges), lattice.band]);
    const packed = solver.pack(current.grid, lattice.band);
    if (isHeat) {
      const { diffusivity, held } = heatApplied;
      packed[2] = diffusivity * current.grid.size;
      packed[4] = held?.mapping.level ?? 0;
      packed[5] = held?.mapping.scale ?? 0;
      packed[7] = held ? 1 : 0;
    }
    new Float32Array(bytes, shapeBytes, 8).set(packed.subarray(0, 8));
    new Float32Array(bytes, fillOffset + 4, (paramBytes - fillOffset - 4) / 4).set(packed.subarray(8));
    gpu.queue.writeBuffer(params.gpu, 0, bytes);
    kernelDirty = solver.fft?.kernel !== undefined;
  };
  writeParams();
  let slice = solver.slice(node.grid),
    time = sceneTime + slice,
    owed = 0,
    latest = 0,
    // Slices since creation or Restart, which the lamp's phase counts.
    taken = 0,
    // Where the outputs of a grid with a lamp or one that rests last went; they change only with a slice, a poke or its
    // settings, and of the latter with what lies on it.
    published: Readonly<{ outputs: GPUBuffer; offset: number }> | undefined,
    publishes = 0,
    // Seconds until a grid that rests does.
    awake = 0,
    clear = false,
    // The initial roles are applied at creation and Restart (after the medium pass), when the solver has them.
    initialize = solver.entries.init !== undefined,
    // Solvers with an init entry: the box of nodes (in state node coordinates) that hold resampled values; the rest were
    // padded with zeros and wait for the init entry's rest state at the next compiled advance (undefined: all valid).
    valid: Readonly<{ x0: number; x1: number; y0: number; y1: number }> | undefined,
    crank = solver.crank?.start(node.grid),
    wing = solver.wing?.start(node.grid),
    piston = solver.piston?.start(node.grid),
    heard: PistonHeard | undefined,
    cruise = solver.cruise?.follow(0, node.grid, 0),
    chain =
      solver.chain &&
      createChainReaction(solver.chain(node.grid), {
        size: node.grid.size,
        nx: sized.nodes[0],
        ny: sized.nodes[1],
      }),
    disposed = false,
    halted = false,
    reading = false,
    // Restarts so far: a status read issued before the latest one must not halt the fresh state.
    restarts = 0,
    // The grid's world frame at the last advance that found it compiled.
    placed: CompositionFrame | undefined;
  // Beside metal every solve is a step in time: whether one was made since the last Restart, the seconds and frames since
  // then, how long nothing has moved, and the pieces as last seen.
  let stepped = false,
    stepSeconds = 0,
    stepFrames = 0,
    quiet = 0,
    seen: Float32Array | undefined;
  const brakeSlices = (table: Float32Array, seconds: number) => {
    if (!seen || table.some((value, k) => value !== seen![k])) {
      seen = table.slice();
      quiet = 0;
    }
    if (seconds <= 0 || quiet > currentsFade) {
      return 0;
    }
    quiet += seconds;
    stepSeconds += seconds;
    stepFrames++;
    // At high frame rates every few frames is enough.
    return stepped && stepSeconds < 1 / 130 && stepFrames < 4 ? 0 : 1;
  };
  // A magnet table as last solved for, the slices it still needs to settle, and the wait since the last one.
  let solved: { table: Float32Array; due: number; seconds: number; frames: number } | undefined;
  const magnetSlices = (table: Float32Array, seconds: number) => {
    if (!solved || table.some((value, k) => value !== solved!.table[k])) {
      solved = { table: table.slice(), due: 10, seconds: solved?.seconds ?? 1, frames: solved?.frames ?? 0 };
    }
    if (!solved.due) {
      return 0;
    }
    solved.seconds += seconds;
    solved.frames++;
    // Paused, no later frame would finish it. At high frame rates every few frames is enough.
    if (seconds > 0 && solved.seconds < 1 / 130 && solved.frames < 4) {
      return 0;
    }
    const slices = seconds > 0 ? 1 : Math.min(5, solved.due);
    Object.assign(solved, { due: solved.due - slices, seconds: 0, frames: 0 });
    return slices;
  };
  // Per emitter id, its newest version and the one fading out under it (at most two each, or one once it left).
  // `pending` is the change (an emitter state, or its leaving) that waits for the running fades to finish.
  type VersionSlot = { newest?: EmitterVersion; outgoing?: EmitterVersion; pending?: GridEmitter | 'leave' };
  let versions = new Map<string, VersionSlot>();
  // Restart and creation: every emitter joins the cleared state afresh (fx-zm8vy).
  const joinAll = (at: number) => {
    versions = new Map(sources.map((item) => [item.id, { newest: joinVersion(item, at, true) }]));
  };
  joinAll(sceneTime);
  // A fade still running, out or in: a change waits for it, coalescing, so every version's envelope stays zero-mean.
  const fading = (slot: VersionSlot, t: number) => slot.outgoing !== undefined || rampingUp(slot.newest, t);
  // The newest version fades out from where it is at grid time `t`; one with nothing left to drive just ends.
  const fadeOutNewest = (slot: VersionSlot, t: number) => {
    const newest = slot.newest;
    slot.newest = undefined;
    if (newest && versionLevel(newest, t) > 0) {
      slot.outgoing = { ...newest, fadeOutFrom: t };
    }
  };
  // Follows the bound group's emitters at grid time `t`: a new, changed or left emitter cross-fades, or waits as the
  // pending change while a fade runs; a rejoin after a leave starts at once, as nothing drives to be faded. A pose
  // change moves all of its versions.
  const reconcile = (group: readonly GridEmitter[], t: number) => {
    const present = new Set<string>();
    for (const item of group) {
      present.add(item.id);
      const slot = versions.get(item.id) ?? {};
      versions.set(item.id, slot);
      const key = signalKey(item.producer),
        driving = slot.newest && signalKey(slot.newest.producer) === key,
        next =
          slot.pending === undefined
            ? driving
            : slot.pending !== 'leave' && signalKey(slot.pending.producer) === key;
      if (!next) {
        if (slot.newest && fading(slot, t)) {
          slot.pending = driving ? undefined : item;
        } else {
          fadeOutNewest(slot, t);
          slot.newest = joinVersion(item, t, false);
          // A change waiting for a fade that has just ended is this one, now started.
          slot.pending = undefined;
        }
      }
      if (slot.newest) {
        slot.newest = { ...slot.newest, world: item.world, ...(driving ? { producer: item.producer } : {}) };
      }
      if (slot.outgoing) {
        slot.outgoing.world = item.world;
      }
      if (slot.pending !== undefined && slot.pending !== 'leave') {
        slot.pending = item;
      }
    }
    for (const [id, slot] of versions) {
      if (!present.has(id)) {
        if (fading(slot, t)) {
          slot.pending = slot.newest ? 'leave' : undefined;
        } else {
          fadeOutNewest(slot, t);
        }
      }
    }
  };
  /** Where the body's orders start in the accumulator. */
  const bodyWord = () => sized.nodes[0] * sized.nodes[1] - 16;
  // The queued poke items, four floats each, and the state of the poke uniform: a stir acts in every slice of the first
  // advance that takes any, however many without slices come between; the advance after that clears it.
  // Drops that fall by themselves, until one by hand: the scene seconds since Restart, undefined once they stopped.
  /** The grid time at which the user last set something off. */
  let setOff: number | undefined;
  let dripping: number | undefined = 0,
    sinceRestart = 0,
    shock: SentShock | undefined,
    flown = 0;
  // What the last advance read, and what it read before the hand moved things that no slice has seen yet.
  let lastInput: GridMedium | undefined,
    sweepFrom: GridMedium | undefined,
    sweepWords: VgpuBuffer | undefined;
  let pending: (readonly number[])[] = [],
    uploaded: 'none' | 'waiting' | 'spent' = 'none';
  // The detector screen's watch, armed by the initial packet, Restart and every launch (fx-htpl1); `watching` is a
  // column read in flight.
  let watch = solver.screen?.watch(),
    watching = false,
    preparedColumn: GPUBuffer | undefined;
  // The output pass's bind group, kept while the session's output buffer stays the same.
  let outputGroup: Readonly<{ buffer: GPUBuffer; group: GPUBindGroup; spline?: GPUBindGroup }> | undefined;
  const splineUniform = buffer(splineBytes, ['uniform', 'copy_dst']);
  const bindOutput = (outputs: GPUBuffer) => {
    if (outputGroup?.buffer !== outputs) {
      outputGroup = {
        buffer: outputs,
        group: gpu.createBindGroup({
          layout: outputLayout,
          entries: [
            { binding: 0, resource: { buffer: outputUniform.gpu } },
            { binding: 1, resource: { buffer: outputs } },
          ],
        }),
        spline: splinePipelines
          ? gpu.createBindGroup({
              layout: splineLayout,
              entries: [
                { binding: 0, resource: { buffer: splineUniform.gpu } },
                { binding: 1, resource: { buffer: outputs } },
              ],
            })
          : undefined,
      };
    }
  };
  // Medium pass pipelines by their composed code and the field program's words they read.
  const mediumPipelines = createPipelineCache(
    (code) =>
      gpu.createComputePipelineAsync({
        layout: mediumPipelineLayout,
        compute: {
          module: context.device.createShader(pruneWgsl(code, ['grid_medium'])).gpu,
          entryPoint: 'grid_medium',
        },
      }),
    programCacheLimit,
  );
  let fieldWords: VgpuBuffer | undefined,
    mediumGroups:
      | Readonly<{
          words: GPUBuffer;
          inputs: GPUBuffer;
          medium: VgpuBuffer;
          groups: readonly GPUBindGroup[];
        }>
      | undefined;
  const mediumCode = (library: string, role: number) =>
    `${library}\n${mediumWgsl(
      solver.medium[role],
      role === heatHeldRole ? 'm.x' : '0.0',
      isHeat && (role === heatHeldRole || roles[role].key === 'conductivity'),
    )}`;
  const mediumCodes = (libraries: GridMedium['roles']) =>
    libraries.flatMap((library, k) => (library === undefined ? [] : [mediumCode(library, k)]));
  const bindMedium = (medium: VgpuBuffer, input: Pick<GridMedium, 'inputs'>) => {
    const inputs = input.inputs ?? fieldWords!.gpu;
    if (
      mediumGroups?.words !== fieldWords!.gpu ||
      mediumGroups.inputs !== inputs ||
      mediumGroups.medium !== medium
    ) {
      mediumGroups = {
        words: fieldWords!.gpu,
        inputs,
        medium,
        groups: roles.map((_, k) =>
          gpu.createBindGroup({
            layout: mediumLayout,
            entries: [
              { binding: 0, resource: { buffer: fieldWords!.gpu } },
              { binding: 1, resource: { buffer: inputs } },
              { binding: 2, resource: { buffer: places[k].gpu } },
              { binding: 3, resource: { buffer: medium.gpu } },
            ],
          }),
        ),
      };
    }
  };
  /**
   * In how many even steps what the hand moved goes its way over `slices` slices, the parameter words of each written to
   * `sweepWords`; undefined when nothing moved a cell.
   */
  const sweepOf = (from: GridMedium | undefined, to: GridMedium, slices: number) => {
    const places = to.places!;
    if (
      !from ||
      slices < 2 ||
      from.params.length !== to.params.length ||
      from.roles.some((role, k) => role !== to.roles[k]) ||
      from.places!.some((at, k) => at !== places[k])
    ) {
      return undefined;
    }
    const distance = sweptDistance(from.params, to.params, places),
      [a, , , d] = gridCellTransform(current, to.world);
    const cells = distance * Math.hypot(a, d);
    if (cells <= 1 || distance > longestSweep) {
      return undefined;
    }
    const steps = Math.min(slices, Math.max(2, Math.ceil(cells / sweepStep))),
      bytes = to.params.byteLength;
    if (!sweepWords || sweepWords.options.size < steps * bytes) {
      if (sweepWords) {
        retire([sweepWords]);
      }
      sweepWords = buffer(steps * bytes, ['copy_src', 'copy_dst']);
    }
    for (let k = 0; k < steps; k++) {
      gpu.queue.writeBuffer(
        sweepWords.gpu,
        k * bytes,
        sweptParams(from.params, to.params, places, (k + 1) / steps),
      );
    }
    return steps;
  };
  // With every medium pass, also one that has nothing to write: whatever changed the planes, the mark follows.
  const markMedium = (encoder: GPUCommandEncoder) => {
    if (markPipeline) {
      const pass = encoder.beginComputePass();
      pass.setPipeline(markPipeline);
      pass.setBindGroup(0, sized.markGroup!);
      pass.dispatchWorkgroups(sized.groups[0], sized.groups[1]);
      pass.end();
    }
  };
  const runMedium = (
    encoder: GPUCommandEncoder,
    input: GridMedium | undefined,
    retention?: HeatMediumRetention,
    /** The step of a sweep whose words in `sweepWords` stand in for the input's. */
    step?: number,
  ) => {
    if (input && input.roles.length !== roles.length) {
      throw Error(`Grid '${node.id}' medium has ${input.roles.length} roles, not ${roles.length}`);
    }
    const bound = roles.map((_, k) => input?.roles[k]),
      { medium, zeroMedium, nodes, groups } = sized,
      plane = nodes[0] * nodes[1];
    roles.forEach((_, k) => {
      if (bound[k] === undefined && !zeroMedium[k]) {
        encoder.clearBuffer(medium.gpu, k * plane * 4, plane * 4);
        zeroMedium[k] = true;
      }
    });
    if (!input || bound.every((library) => library === undefined)) {
      markMedium(encoder);
      return;
    }
    const bytes = Math.max(4, input.params.byteLength);
    if (!fieldWords || fieldWords.options.size < bytes) {
      if (fieldWords) {
        retire([fieldWords]);
      }
      fieldWords = buffer(bytes, ['storage', 'copy_dst']);
    }
    if (step === undefined) {
      gpu.queue.writeBuffer(fieldWords.gpu, 0, input.params);
    } else {
      encoder.copyBufferToBuffer(sweepWords!.gpu, step * bytes, fieldWords.gpu, 0, bytes);
    }
    bindMedium(sized.medium, input);
    // State node (i, j) to world: the inverse of the world-to-cell map pokes and `grid-sample` use, whose cells
    // start at the extent, `band` nodes in.
    const [a, b, c, d, e, f] = gridCellTransform(current, input.world),
      det = a * e - b * d,
      band = lattice.band;
    const place = new ArrayBuffer(placeBytes);
    new Float32Array(place, 16, 8).set([
      e / det,
      -b / det,
      (b * f - e * c) / det - (band * (e - b)) / det,
      0,
      -d / det,
      a / det,
      (d * c - a * f) / det - (band * (a - d)) / det,
      0,
    ]);
    if (retention) {
      const [x0, y0, x1, y1] = retention.footprint;
      const [x, y] = lattice.origin;
      const n = lattice.size;
      new Float32Array(place, 64, 4).set([x0 * n - x, y0 * n - y, x1 * n - x, y1 * n - y]);
    }
    const pass = encoder.beginComputePass();
    roles.forEach((role, k) => {
      const library = bound[k];
      if (library === undefined) {
        return;
      }
      const pipeline = mediumPipelines.peek(mediumCode(library, k));
      if (!pipeline) {
        throw Error(`Grid '${node.id}' medium pass for ${role.key} was not prepared`);
      }
      const mapping = (retention?.inputs ?? current.grid.inputs)[role.key]?.mapping ?? {};
      new Uint32Array(place, 0, 4).set([...nodes, k * plane, retention ? 1 : 0]);
      const words = new Float32Array(place, 48, 4);
      if (current.grid.solver === 'wave' && role.key === 'index') {
        words[0] = input.waveIndexIncrement ?? 0;
      } else {
        words.set(role.mapping.slice(0, 4).map((setting) => mapping[setting.key] ?? 0));
      }
      gpu.queue.writeBuffer(places[k].gpu, 0, place);
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, mediumGroups!.groups[k]);
      pass.dispatchWorkgroups(groups[0], groups[1]);
      zeroMedium[k] = false;
    });
    pass.end();
    markMedium(encoder);
  };
  // The emitters' records for slices from grid time `t0` on, and the lock-in reference's clock at grid time `now`,
  // the latest level's after them.
  const writeSources = (world: CompositionFrame, t0: number, slices: number, now: number) => {
    const [a, b, c, d, e, f] = gridCellTransform(current, world),
      band = lattice.band,
      floor = -(slices + 1) * slice,
      records: EmitterVersion[] = [],
      fadingOut: EmitterVersion[] = [];
    for (const [id, slot] of versions) {
      const out = slot.outgoing;
      if (out && t0 - out.fadeOutFrom! >= steadyRampPeriods * carrierPeriod(out.producer)) {
        slot.outgoing = undefined;
      }
      const change = slot.pending;
      if (change !== undefined && !fading(slot, t0)) {
        slot.pending = undefined;
        fadeOutNewest(slot, t0);
        if (change !== 'leave') {
          slot.newest = joinVersion(change, t0, false);
        }
      }
      if (!slot.newest && !slot.outgoing) {
        versions.delete(id);
        continue;
      }
      if (slot.newest && !slot.newest.silent) {
        records.push(slot.newest);
      }
      if (slot.outgoing) {
        fadingOut.push(slot.outgoing);
      }
    }
    records.push(...fadingOut);
    if (records.length > sourceRecords) {
      retire([sourceBuffer]);
      sourceRecords = Math.max(records.length, 2 * versions.size);
      sourceBuffer = buffer(sourceHeader + sourceRecords * sourceRecordBytes, ['storage', 'copy_dst']);
      bindSteps(sized);
    }
    const words = new ArrayBuffer(sourceHeader + records.length * sourceRecordBytes),
      uints = new Uint32Array(words),
      floats = new Float32Array(words);
    uints[0] = records.length;
    records.forEach((version, i) => {
      const { producer, world: pose, fadeFrom, fadeOutFrom } = version;
      const timing = emitterTiming(producer),
        ramp = steadyRampPeriods * carrierPeriod(producer),
        // Fade clocks past the ramp hold at twice it, so f32 rounding of the ramp never shows.
        clock = (from: number | undefined, otherwise: number) =>
          from === undefined ? otherwise : Math.max(floor, Math.min(2 * ramp, t0 - from)),
        at = 4 + 16 * i;
      uints[at] = emitterWaveforms.indexOf(producer.waveform.kind);
      floats.set(
        [
          producer.amplitude[0],
          producer.amplitude[1],
          timing.omega,
          timing.omegaEnd,
          producer.phaseRate,
          timing.window,
          solver.drive?.(current.grid, timing.omega) ?? 0,
          a * pose.x + b * pose.y + c + band,
          d * pose.x + e * pose.y + f + band,
          signalClock(version, t0, floor),
          clock(fadeFrom, 2 * ramp),
          clock(fadeOutFrom, floor),
          emitterRepeat(producer),
        ],
        at + 1,
      );
    });
    // The reference among the versions driving now, so a pending edit moves it only once it drives.
    const reference = gridLockInReference(
      current.grid,
      sources.flatMap((item) => {
        const newest = versions.get(item.id)?.newest;
        return newest ? [{ ...item, producer: newest.producer }] : [];
      }),
    );
    if (reference) {
      const omega = emitterTiming(reference.producer).omega;
      const oneCarrier = records.every(
        ({ producer }) => producer.waveform.kind === 'steady' && emitterTiming(producer).omega === omega,
      );
      uints[1] = oneCarrier ? 2 : 1;
      floats[2] = Math.fround(omega);
      floats[3] = wrapWaveTime(now - reference.producer.start, omega);
    }
    gpu.queue.writeBuffer(sourceBuffer.gpu, 0, words);
  };
  const fits = (next: GridFieldObject) => next.grid.solver === current.grid.solver;
  // Writes the running state onto `next`'s nodes, each at its own position in the parent frame, and the older levels
  // at the new slice.
  let reserved: typeof sized | undefined;
  const release = () => {
    if (reserved) {
      const { levels, meanSquare, medium, particles, spectral } = reserved;
      [...levels, meanSquare, medium, ...(spectral?.buffers ?? [])].forEach((item) => {
        owned.splice(owned.indexOf(item), 1);
        item.destroy();
      });
      particles?.dispose();
      spectral?.plan.dispose();
      reserved = undefined;
    }
  };
  // Whether `update` to these resamples the running state onto new buffers.
  const moves = (next: ReturnType<typeof stateLattice>, nextSlice: number, definition: GridDefinition) =>
    nextSlice !== slice ||
    (solver.particles !== undefined && solver.particles.count(definition) !== sized.particles?.count) ||
    next.size !== lattice.size ||
    next.band !== lattice.band ||
    next.nodes.some((count, axis) => count !== sized.nodes[axis]) ||
    next.origin.some((index, axis) => index !== lattice.origin[axis]);
  // The old state a pending fill reads (levels as [current, previous, third]) and its resample uniform.
  let held: { levels: VgpuBuffer[]; meanSquare: VgpuBuffer; words: ArrayBuffer } | undefined;
  const dropHeld = () => {
    if (held) {
      retire([...held.levels, held.meanSquare]);
      held = undefined;
    }
  };
  const resample = (
    next: ReturnType<typeof stateLattice>,
    ratio: number,
    nextDefinition: GridDefinition,
    nextStorage: typeof sized,
  ) => {
    const old = sized;
    sized = nextStorage;
    placeBody = true;
    heatMediumDirty ||= isHeat;
    bindSteps(sized);
    const scale = lattice.size / next.size;
    const words = new ArrayBuffer(resampleBytes);
    // Where only the band's width changes, the waves in it stay: cut off at the extent, they leave a step whose finest
    // ripples hardly move and stay in the picture.
    const keepBand =
      !nodeFill &&
      scale === 1 &&
      [0, 1].every(
        (axis) =>
          next.origin[axis] + next.band === lattice.origin[axis] + lattice.band &&
          next.nodes[axis] - 2 * next.band === old.nodes[axis] - 2 * lattice.band,
      );
    new Uint32Array(words, 0, 7).set([
      ...old.nodes,
      gridEdgeCode(current.grid.edges),
      lattice.band,
      ...next.nodes,
      Number(keepBand),
    ]);
    new Float32Array(words, 32, 5).set([
      scale,
      scale,
      scale * next.origin[0] - lattice.origin[0],
      scale * next.origin[1] - lattice.origin[1],
      ratio,
    ]);
    gpu.queue.writeBuffer(resampleUniform.gpu, 0, words);
    if (nodeFill) {
      dropHeld();
      const [ox, oy] = [
          scale * next.origin[0] - lattice.origin[0],
          scale * next.origin[1] - lattice.origin[1],
        ],
        band = lattice.band,
        // A fill still pending: only the old nodes inside its box hold resampled values (the rest hold zeros, not the
        // initial state), so the new box keeps to those nodes and no bilinear tap reads a zero across its rim.
        before = valid
          ? {
              x0: Math.ceil(valid.x0),
              x1: Math.floor(valid.x1),
              y0: Math.ceil(valid.y0),
              y1: Math.floor(valid.y1),
            }
          : { x0: -Infinity, x1: Infinity, y0: -Infinity, y1: Infinity };
      // The new node i reads the old state at scale·i + offset, valid inside the old extent and the old valid box.
      valid = {
        x0: (Math.max(before.x0, band - 0.5) - ox) / scale,
        x1: (Math.min(before.x1, old.nodes[0] - band - 0.5) - ox) / scale,
        y0: (Math.max(before.y0, band - 0.5) - oy) / scale,
        y1: (Math.min(before.y1, old.nodes[1] - band - 0.5) - oy) / scale,
      };
    }
    const encoder = gpu.createCommandEncoder(),
      pass = encoder.beginComputePass(),
      [now, before, third] = old.rotation(latest);
    pass.setPipeline(resamplePipeline);
    pass.setBindGroup(
      0,
      gpu.createBindGroup({
        layout: resampleLayout,
        entries: [
          resampleUniform,
          now,
          before,
          third,
          old.meanSquare,
          sized.levels[0],
          sized.levels[2],
          sized.levels[1],
          sized.meanSquare,
        ].map((item, binding) => ({ binding, resource: { buffer: item.gpu } })),
      }),
    );
    pass.dispatchWorkgroups(sized.groups[0], sized.groups[1]);
    pass.end();
    // The particles stay where they are in the parent frame: the new lattice reads the old as x_old = scale·x + offset. A
    // changed count has nothing to carry over and reseeds at the next compiled advance.
    if (sized.particles && old.particles && sized.particles.count === old.particles.count) {
      sized.particles.adopt(
        encoder,
        old.particles,
        { x: scale, y: scale },
        {
          x: scale * next.origin[0] - lattice.origin[0],
          y: scale * next.origin[1] - lattice.origin[1],
        },
      );
    } else if (sized.particles) {
      initialize = true;
    }
    context.submit(encoder);
    latest = 0;
    if (old.particles) {
      const stale = old.particles;
      context.deferCleanup(() => stale.dispose());
    }
    if (old.spectral) {
      const stale = old.spectral;
      retire(stale.buffers);
      context.deferCleanup(() => stale.plan.dispose());
    }
    if (nodeFill) {
      // The fill re-reads the old levels, so they live until it runs; it allocates nothing.
      held = { levels: [now, before, third], meanSquare: old.meanSquare, words };
      retire([old.medium, ...old.levels.filter((level) => !held!.levels.includes(level))]);
    } else {
      retire([...old.levels, old.meanSquare, old.medium]);
    }
  };
  const alive = () => {
    if (disposed) {
      throw Error(`Grid '${node.id}' adapter is disposed`);
    }
  };
  const preparePokes: GridAdapter['preparePokes'] = (pokes, world, restarting) => {
    alive();
    const [a, b, c, d, e, f] = gridCellTransform(current, world),
      band = lattice.band,
      size = current.grid.size;
    if (chain) {
      return () =>
        pokes.forEach(({ x, y }) =>
          chain.fire((a * x + b * y + c + 0.5) / size, (d * x + e * y + f + 0.5) / size),
        );
    }
    const items = pokes.map(
        (item) =>
          item.items ??
          solver.poke(
            current.grid,
            { x: a * item.x + b * item.y + c + band, y: d * item.x + e * item.y + f + band },
            item.amplitude,
            // World to the grid's frame: the linear part of the cell map in cells per second, over the nodes per unit.
            item.velocity && {
              x: (a * item.velocity.x + b * item.velocity.y) / size,
              y: (d * item.velocity.x + e * item.velocity.y) / size,
            },
          ),
      ),
      { pokeItems = 64 } = solver;
    if (
      [...(restarting ? [] : pending), ...items].reduce((count, item) => count + item.length / 4, 0) >
      pokeItems
    ) {
      throw Error(`A grid takes at most ${pokeItems} poke items a frame (a fluid poke is two)`);
    }
    return () => {
      // A stir leaves the drops that fall by themselves running.
      if (pokes.some(({ velocity }) => !velocity)) {
        dripping = undefined;
      }
      pending.push(...items);
      watch?.arm();
    };
  };
  const adapter: GridAdapter = {
    id: node.id,
    get definition() {
      return current.grid;
    },
    get slice() {
      return slice;
    },
    get time() {
      return time;
    },
    get nodes() {
      return sized.nodes;
    },
    get band() {
      return lattice.band;
    },
    get halted() {
      return halted;
    },
    get crank() {
      return crank;
    },
    get wing() {
      return wing;
    },
    get piston() {
      return piston;
    },
    get published() {
      return publishes;
    },
    get shock() {
      return shock;
    },
    get since() {
      return sinceRestart;
    },
    get electrons() {
      return watch?.picture;
    },
    get cruise() {
      return cruise;
    },
    get chain() {
      return chain;
    },
    get flown() {
      return flown;
    },
    get atoms() {
      const drawn = solver.particles,
        particles = sized.particles;
      return drawn?.radius && particles && placed
        ? {
            buffer: particles.buffers.particles,
            count: particles.count,
            nodes: sized.nodes,
            radius: drawn.radius(current.grid),
            // The output runs one slice behind grid time, by the leftover slice fraction.
            behind: (1 - stepFraction(owed)) * (drawn.travel?.(current.grid) ?? 0),
            ...(drawn.warmth && { warmth: drawn.warmth }),
            toCells: gridCellTransform(current, placed),
          }
        : undefined;
    },
    fits,
    update(next, emitters = sources) {
      alive();
      const nextLattice = stateLattice(next, emitters);
      if (!fits(next)) {
        throw Error(`Grid '${node.id}' changed its solver`);
      }
      const nextSlice = solver.slice(next.grid);
      const needsResample = moves(nextLattice, nextSlice, next.grid),
        nextStorage = needsResample ? reserved : undefined;
      if (
        needsResample &&
        (!nextStorage ||
          nextStorage.nodes.some((count, axis) => count !== nextLattice.nodes[axis]) ||
          nextStorage.particles?.count !== solver.particles?.count(next.grid))
      ) {
        throw Error(`Grid '${node.id}' needs matching reserved storage before update`);
      }
      reconcile(emitters, time);
      sources = emitters;
      if (next === current && nextLattice.band === lattice.band) {
        return;
      }
      if (nextStorage) {
        reserved = undefined;
        resample(nextLattice, nextSlice / slice, next.grid, nextStorage);
      }
      // Grid time leads scene time by slice·(1 − owed); keep that lead at one new slice (fx-9g3nm). Owed may go
      // below 0 (down to 1 − slice/nextSlice), and then no slices are taken until scene time catches up.
      owed = resizedOwed(owed, slice, nextSlice);
      slice = nextSlice;
      published = undefined;
      solved = undefined;
      if (watch && experimentOf(next.grid) !== experimentOf(current.grid)) {
        watch.changed();
      }
      current = next;
      lattice = nextLattice;
      writeParams();
      chain?.change(solver.chain!(next.grid));
      sized.particles?.setSpeed(solver.particles!.speed(next.grid));
    },
    async reserve(next, emitters = sources) {
      alive();
      release();
      const nextLattice = stateLattice(next, emitters);
      if (!fits(next) || !moves(nextLattice, solver.slice(next.grid), next.grid)) {
        return;
      }
      reserved = await allocateScoped(nextLattice.nodes, next.grid);
      if (disposed) {
        release();
      }
    },
    release,
    mediumReady(libraries) {
      return mediumCodes(libraries).every((code) => mediumPipelines.ready(code));
    },
    async prepareMedium(libraries) {
      alive();
      await Promise.all(mediumCodes(libraries).map((code) => mediumPipelines.get(code)));
    },
    planHeat(next, seconds, compiled, restart) {
      const nextLattice = stateLattice(next, []);
      const nextSlice = solver.slice(next.grid);
      const nextOwed = next === current ? owed : resizedOwed(owed, slice, nextSlice);
      const slices =
        !compiled || restart || halted || seconds === 0 ? 0 : gridSlicesDue(nextOwed + seconds / nextSlice);
      const apply = compiled && (restart || initialize || slices > 0);
      const footprint = gridHeatFootprint(next);
      return {
        apply,
        remap: moves(nextLattice, nextSlice, next.grid),
        footprint: apply
          ? footprint
          : heatApplied.footprint && intersectHeatFootprint(heatApplied.footprint, footprint),
      };
    },
    async prepareAdvance(next, nextEmitters, seconds, restarting, input, outputs) {
      alive();
      const nextSlice = solver.slice(next.grid);
      const nextOwed = restarting ? 0 : next === current ? owed : resizedOwed(owed, slice, nextSlice);
      const slices =
        (!restarting && halted) || (isHeat && seconds === 0)
          ? 0
          : gridSlicesDue(nextOwed + seconds / nextSlice);
      // Each emitter keeps at most its newest and outgoing version. The union includes emitters still fading out.
      const sourceCapacity = readsSources
        ? Math.max(
            sourceRecords,
            2 * new Set([...(!restarting ? versions.keys() : []), ...nextEmitters.map(({ id }) => id)]).size,
          )
        : sourceRecords;
      const sourceBytes =
        sourceCapacity > sourceRecords ? sourceHeader + sourceCapacity * sourceRecordBytes : 0;
      const target = reserved ?? sized;
      const nextLattice = stateLattice(next, nextEmitters);
      const columnBytes = solver.screen ? 4 * (target.nodes[1] - 2 * nextLattice.band) : 0;
      const growColumn = columnBytes > 0 && columnBytes !== preparedColumn?.size;
      const count = slices > indexSlices ? indexCapacity(slices) : 0;
      const bytes = input?.roles.some((role) => role !== undefined)
        ? Math.max(4, input.params.byteLength)
        : 0;
      const growMedium = bytes > (fieldWords?.options.size ?? 0);
      const { maxBufferSize, maxStorageBufferBindingSize } = context.capabilities.limits;
      if (
        count * indexStride > maxBufferSize ||
        Math.max(bytes, sourceBytes) > Math.min(maxBufferSize, maxStorageBufferBindingSize)
      ) {
        throw Error(`Grid '${node.id}' advance exceeds the device's buffer limits`);
      }
      if (count || growMedium || sourceBytes || growColumn) {
        const words = count ? indexWords(count) : undefined;
        const made: VgpuBuffer[] = [];
        const stage = (...args: Parameters<typeof buffer>) => {
          const resource = buffer(...args);
          made.push(resource);
          return resource;
        };
        let indexNext: VgpuBuffer | undefined, mediumNext: VgpuBuffer | undefined;
        let sourceNext: VgpuBuffer | undefined, columnNext: GPUBuffer | undefined;
        try {
          gpu.pushErrorScope('out-of-memory');
          let failed: GPUError | null;
          try {
            indexNext = count ? stage(count * indexStride, ['uniform', 'copy_dst']) : undefined;
            mediumNext = growMedium ? stage(bytes, ['storage', 'copy_dst']) : undefined;
            sourceNext = sourceBytes ? stage(sourceBytes, ['storage', 'copy_dst']) : undefined;
            columnNext = growColumn ? gpu.createBuffer({ size: columnBytes, usage: 0x01 | 0x08 }) : undefined;
          } finally {
            failed = await gpu.popErrorScope();
          }
          if (failed) {
            throw Error(`Grid '${node.id}' advance buffers could not be reserved: ${failed.message}`);
          }
        } catch (error) {
          retire(made);
          columnNext?.destroy();
          throw error;
        }
        if (indexNext) {
          installIndex(indexNext, count, words!);
        }
        if (sourceNext) {
          retire([sourceBuffer]);
          sourceBuffer = sourceNext;
          sourceRecords = sourceCapacity;
        }
        if (indexNext || sourceNext) {
          bindSteps(sized);
        }
        if (columnNext) {
          preparedColumn?.destroy();
          preparedColumn = columnNext;
        }
        if (mediumNext) {
          if (fieldWords) {
            retire([fieldWords]);
          }
          fieldWords = mediumNext;
        }
      }
      if (input && bytes) {
        bindMedium(target.medium, input);
      }
      bindOutput(outputs);
    },
    preparePokes,
    poke(pokes, world) {
      preparePokes(pokes, world)();
    },
    trigger(event) {
      alive();
      setOff = time;
      watch?.press(event, sinceRestart > 0);
      const items = solver.shock?.(current.grid) ?? [];
      if (items.length) {
        pending.push(...items);
        shock = { at: sinceRestart, mach: current.grid.params.shock };
      }
      chain?.start();
      crank = crank && solver.crank!.turn(crank);
    },
    restart(at) {
      alive();
      setOff = undefined;
      clear = true;
      initialize = solver.entries.init !== undefined;
      placeBody = true;
      valid = undefined;
      dropHeld();
      halted = false;
      restarts++;
      sweepFrom = lastInput = undefined;
      pending = [];
      dripping = 0;
      sinceRestart = 0;
      awake = 0;
      shock = undefined;
      flown = 0;
      uploaded = 'spent';
      watch = solver.screen?.watch();
      crank = solver.crank?.start(current.grid);
      wing = solver.wing?.start(current.grid);
      piston = solver.piston?.start(current.grid);
      heard = undefined;
      cruise = solver.cruise?.follow(0, current.grid, 0);
      chain?.restart();
      owed = 0;
      time = at + slice;
      taken = 0;
      published = undefined;
      solved = undefined;
      stepped = false;
      seen = undefined;
      stepSeconds = 0;
      joinAll(at);
    },
    advance(seconds, outputs, offset, input) {
      alive();
      // A halted grid freezes: no slices, nothing owed, grid time stopped.
      const free = Math.min(
        seconds,
        Math.max(0, sinceRestart + seconds - (solver.hold?.(current.grid) ?? 0)),
      );
      sinceRestart += seconds;
      const stirred = awake > 0;
      awake = pending.length ? (solver.rests ?? 0) : Math.max(0, awake - free);
      const rests = solver.rests !== undefined && !awake,
        settles = rests && stirred;
      if (rests && !settles && !clear && published?.outputs === outputs && published.offset === offset) {
        if (sameMedium(lastInput, input)) {
          return 0;
        }
        published = undefined;
      }
      owed = halted || rests ? 0 : owed + free / slice;
      if (solver.cruise && cruise !== undefined && !halted) {
        const before = cruise;
        cruise = solver.cruise.follow(before, current.grid, free) ?? before;
        flown += cruise * free;
        if (cruise !== before) {
          pending.push(solver.cruise.poke(cruise - before));
        }
        gpu.queue.writeBuffer(params.gpu, shapeBytes + 4 * solver.cruise.at, new Float32Array([cruise]));
      }
      if (solver.drops && dripping !== undefined && !halted) {
        const { size, extent } = current.grid;
        for (const { x, y, amplitude } of solver.drops(current.grid, dripping, dripping + seconds)) {
          pending.push(
            solver.poke(
              current.grid,
              {
                x: (x + extent.width / 2) * size - 0.5 + lattice.band,
                y: (y + extent.height / 2) * size - 0.5 + lattice.band,
              },
              amplitude,
            ),
          );
        }
        dripping += seconds;
      }
      if (solver.screen && watch && !halted && seconds > 0) {
        if (lastInput && !sameMedium(lastInput, input)) {
          watch.changed();
        }
        const { screen } = solver,
          due = watch.take(time, screen.repeats(current.grid), 64 - pending.flat().length / 4);
        pending.push(
          ...due.rows.map((row) => screen.hit(current.grid, lattice.band, row)),
          ...(due.launch ? [screen.launch(current.grid, lattice.band)] : []),
        );
      }
      let slices = isHeat && seconds === 0 ? 0 : gridSlicesDue(owed);
      const poked = pending.length > 0;
      owed -= slices;
      if (solver.magnets) {
        // Halted or not yet compiled, the pieces stay due.
        slices =
          input?.magnets && !halted && input.compiled !== false
            ? (solver.metal ? brakeSlices : magnetSlices)(input.magnets, seconds)
            : 0;
      }
      if (growIndex(slices)) {
        bindSteps(sized);
      }
      if (solver.lamp) {
        const lamp = input?.lamp,
          [a, b, c, d, e, f] = gridCellTransform(current, input?.world ?? current.frame);
        let pose: Parameters<typeof packLamp>[1];
        if (lamp) {
          const x = Math.cos(lamp.rotation),
            y = Math.sin(lamp.rotation),
            dx = a * x + b * y,
            dy = d * x + e * y,
            scale = Math.hypot(dx, dy);
          pose = {
            x: a * lamp.x + b * lamp.y + c + lattice.band,
            y: d * lamp.x + e * lamp.y + f + lattice.band,
            dx: dx / scale,
            dy: dy / scale,
            half: lamp.size * scale,
          };
        }
        gpu.queue.writeBuffer(sourceBuffer.gpu, 0, packLamp(current.grid, pose, taken, slices));
        taken += slices;
      } else if (solver.magnets) {
        if (input?.magnets) {
          gpu.queue.writeBuffer(sourceBuffer.gpu, 0, input.magnets);
        }
        if (solver.metal && slices) {
          gpu.queue.writeBuffer(sourceBuffer.gpu, 8, new Float32Array([stepped ? stepSeconds : 0]));
          stepped = true;
          stepSeconds = 0;
          stepFrames = 0;
        }
      } else {
        writeSources(input?.world ?? current.frame, time, slices, time + slices * slice);
      }
      placed = input?.compiled === false ? undefined : input?.world;
      const { levels, meanSquare, groups, stepGroups, outputGroups, slicesPerSubmit } = sized;
      if (chain) {
        chain.advance(seconds);
        gpu.queue.writeBuffer(levels[(latest + slices) % 3].gpu, 0, chain.heat);
        published = undefined;
      }
      const sequence = sliceSequence().map((entry) => ({ entry, pipeline: slicePipelines.get(entry) }));
      const spectral = sized.spectral;
      const fftEntries = solver.fft;
      const passCost = spectral
        ? 3 * (1 + Math.log2(sized.nodes[0]) + Math.log2(sized.nodes[1])) + 3
        : sequence.length;
      const perSubmit = Math.max(1, Math.floor(slicesPerSubmit / passCost));
      // Only an edit changes the input without time passing; a thing's own motion goes on as it is.
      if (solver.sweeps && seconds === 0 && lastInput && input && lastInput.params !== input.params) {
        sweepFrom ??= lastInput;
      }
      lastInput = input;
      const sweep = slices <= perSubmit && input?.places ? sweepOf(sweepFrom, input, slices) : undefined;
      if (slices) {
        sweepFrom = undefined;
      }
      let encoder = gpu.createCommandEncoder();
      if (clear) {
        [...levels, meanSquare].forEach((item) => encoder.clearBuffer(item.gpu));
        encoder.clearBuffer(status.gpu);
        clear = false;
      }
      if (settles) {
        levels.forEach((item) => encoder.clearBuffer(item.gpu));
        encoder.clearBuffer(meanSquare.gpu, 0, 4 * sized.nodes[0] * sized.nodes[1]);
        published = undefined;
      }
      if (bodyOrders) {
        const words = new Float32Array(8);
        if (input?.body) {
          const { body } = input;
          const [a, b, c, d, e, f] = gridCellTransform(current, input.world),
            { x, y } = body.order === 'held' ? { x: 0, y: 0 } : body.velocity;
          placeBody ||= body.order === 'placed';
          words.set([
            a * body.x + b * body.y + c + lattice.band,
            d * body.x + e * body.y + f + lattice.band,
            a * x + b * y,
            d * x + e * y,
            placeBody ? 2 : body.order ? 1 : 0,
            slices,
            body.radius * Math.sqrt(Math.abs(a * e - b * d)),
          ]);
          bodyRadius = words[6];
          if (words[4]) {
            bodyAt = {
              x: words[0],
              y: words[1],
              vx: words[2],
              vy: words[3],
              at: time + (slices + owed) * slice,
            };
            orders++;
          }
          placeBody &&= slices === 0;
        }
        gpu.queue.writeBuffer(bodyOrders.gpu, 0, words);
        encoder.copyBufferToBuffer(bodyOrders.gpu, 0, meanSquare.gpu, bodyWord() * 4, 32);
      }
      if (solver.clock !== undefined) {
        gpu.queue.writeBuffer(
          params.gpu,
          (solver.clock < 8 ? shapeBytes : fillOffset + 4 - 32) + 4 * solver.clock,
          new Float32Array([solver.clockFromEvent ? (setOff === undefined ? never : time - setOff) : time]),
        );
      }
      if (solver.crank && crank && !halted) {
        const before = crank;
        crank = solver.crank.follow(before, current.grid, slices * slice);
        gpu.queue.writeBuffer(
          params.gpu,
          fillOffset + 4 + 4 * (solver.crank.at - 8),
          new Float32Array(solver.crank.write(before, crank, slices)),
        );
      }
      if (solver.wing && wing && !halted) {
        const before = wing;
        wing = solver.wing.follow(before, current.grid, slices * slice);
        gpu.queue.writeBuffer(
          params.gpu,
          fillOffset + 4 + 4 * (solver.wing.at - 8),
          new Float32Array(solver.wing.write(before, wing, slices)),
        );
      }
      if (solver.piston && piston && !halted) {
        const before = piston;
        piston = solver.piston.follow(before, current.grid, slices * slice, heard);
        gpu.queue.writeBuffer(
          params.gpu,
          fillOffset + 4 + 4 * (solver.piston.at - 8),
          new Float32Array(solver.piston.write(before, piston, slices)),
        );
      }
      let fillDone = false,
        starting = false;
      // The initial state and the fill of resampled-in nodes read the medium, which is only meaningful once the grid
      // itself is compiled; until then they wait (a frozen grid's roles are all unbound).
      const filling = initPipeline && (initialize || valid) && input?.compiled !== false;
      const heatStarting = isHeat && (slices > 0 || (filling && initialize));
      const heatRemap = heatMediumDirty && !heatStarting;
      if (heatStarting) {
        const heldInput = input?.roles[heatHeldRole] ? current.grid.inputs.held : undefined;
        const diffusivity = current.grid.params.diffusivity;
        const rewrite = diffusivity !== heatApplied.diffusivity || heldInput !== heatApplied.held;
        heatApplied = { diffusivity, held: heldInput, footprint: gridHeatFootprint(current) };
        if (rewrite) {
          writeParams();
        }
      }
      if (heatRemap) {
        const retention = input?.retainedHeat;
        runMedium(encoder, retention?.medium, retention);
        heatApplied = {
          ...heatApplied,
          footprint:
            heatApplied.footprint &&
            intersectHeatFootprint(heatApplied.footprint, gridHeatFootprint(current)),
        };
      } else if (heatStarting || (!isHeat && (poked || slices || filling || solver.showsMedium))) {
        runMedium(encoder, input, undefined, sweep && 0);
      }
      heatMediumDirty = false;
      if (filling) {
        gpu.queue.writeBuffer(params.gpu, fillOffset, new Uint32Array([initialize ? 0 : 1]));
        const pass = encoder.beginComputePass();
        pass.setPipeline(initPipeline);
        pass.setBindGroup(0, stepGroups[latest], [0]);
        dispatch(pass, solver.entries.init!);
        pass.end();
        if (!initialize && held && valid) {
          // The init entry overwrote every node: bring the resampled ones back over it.
          const words = held.words.slice(0);
          new Uint32Array(words, 52, 1)[0] = 1;
          new Float32Array(words, 56, 4).set([valid.x0, valid.y0, valid.x1, valid.y1]);
          gpu.queue.writeBuffer(resampleUniform.gpu, 0, words);
          const fill = encoder.beginComputePass();
          fill.setPipeline(resamplePipeline);
          fill.setBindGroup(
            0,
            gpu.createBindGroup({
              layout: resampleLayout,
              entries: [
                resampleUniform,
                ...held.levels,
                held.meanSquare,
                sized.levels[0],
                sized.levels[2],
                sized.levels[1],
                sized.meanSquare,
              ].map((item, binding) => ({ binding, resource: { buffer: item.gpu } })),
            }),
          );
          fill.dispatchWorkgroups(groups[0], groups[1]);
          fill.end();
        }
        starting = initialize;
        initialize = false;
        valid = undefined;
        // Retired once this advance's submit is queued.
        fillDone = true;
      }
      if ((heatStarting || (heatRemap && input?.retainedHeat)) && heatApplied.held) {
        const pass = encoder.beginComputePass();
        pass.setPipeline(slicePipelines.get('heat_constrain')!);
        pass.setBindGroup(0, stepGroups[latest], [0]);
        dispatch(pass, 'heat_constrain');
        pass.end();
      }
      if (pending.length || uploaded === 'spent') {
        const items = pending.flat(),
          words = new ArrayBuffer(pokeRoom(solver));
        new Uint32Array(words, 0, 1)[0] = items.length / 4;
        new Float32Array(words, 16).set(items);
        gpu.queue.writeBuffer(pokeBuffer.gpu, 0, words);
        uploaded = pending.length ? 'waiting' : 'none';
      }
      if (slices && uploaded === 'waiting') {
        uploaded = 'spent';
      }
      if (pending.length) {
        pending = [];
        const pass = encoder.beginComputePass();
        pass.setPipeline(pokePipeline);
        pass.setBindGroup(0, stepGroups[latest], [0]);
        dispatch(pass, solver.entries.poke);
        pass.end();
      }
      if (solver.start && (starting || (poked && solver.startAfterPoke !== false))) {
        for (const entry of solver.start) {
          const pass = encoder.beginComputePass();
          pass.setPipeline(slicePipelines.get(entry)!);
          pass.setBindGroup(0, stepGroups[latest], [0]);
          dispatch(pass, entry);
          pass.end();
        }
      }
      let step = 0;
      for (let done = 0; done < slices;) {
        if (done > 0 && sweep) {
          runMedium(encoder, input, undefined, step);
        } else if (done > 0) {
          context.submit(encoder);
          encoder = gpu.createCommandEncoder();
        }
        step++;
        const end = sweep ? Math.round((step * slices) / sweep) : Math.min(slices, done + perSubmit);
        if (spectral && fftEntries) {
          const [field, nonlinear] = spectral.buffers;
          for (; done < end; done++) {
            const run = (entry: string) => {
              const pass = encoder.beginComputePass();
              pass.setPipeline(slicePipelines.get(entry)!);
              pass.setBindGroup(0, stepGroups[latest], [done * indexStride]);
              dispatch(pass, entry);
              pass.end();
            };
            if (fftEntries.kernel && kernelDirty) {
              kernelDirty = false;
              run(fftEntries.kernel);
              spectral.plan.forward(encoder, nonlinear.gpu);
            }
            run(fftEntries.pack);
            spectral.plan.forward(encoder, field.gpu);
            if (!fftEntries.kernel) {
              spectral.plan.forward(encoder, nonlinear.gpu);
            }
            run(solver.entries.step);
            spectral.plan.inverse(encoder, field.gpu);
            run(fftEntries.unpack);
            latest = (latest + 1) % 3;
          }
          continue;
        }
        const pass = encoder.beginComputePass({
          timestampWrites: context.profiling.timestampWrites(encoder, 'grid.steps'),
        });
        for (; done < end; done++) {
          pass.setBindGroup(0, stepGroups[latest], [done * indexStride]);
          let active: GPUComputePipeline | undefined;
          for (const { entry, pipeline } of sequence) {
            if (entry === particleSort || entry === particleDeposit) {
              (entry === particleSort ? sized.particles!.binSort : sized.particles!.deposit)(pass);
              active = undefined;
              continue;
            }
            if (pipeline !== active) {
              pass.setPipeline(pipeline!);
              active = pipeline;
            }
            dispatch(pass, entry);
          }
          latest = (latest + 1) % 3;
        }
        pass.end();
      }
      if (solver.publish) {
        const pass = encoder.beginComputePass();
        pass.setBindGroup(0, stepGroups[latest], [0]);
        for (const entry of solver.publish) {
          if (entry === particleSort) {
            sized.particles!.binSort(pass);
          } else {
            pass.setPipeline(slicePipelines.get(entry)!);
            dispatch(pass, entry);
          }
        }
        pass.end();
      }
      time += slices * slice;
      bindOutput(outputs);
      // The leftover owed fraction places scene time between the two levels: the output runs one slice behind
      // grid time (fx-obwle). A slice change can leave owed outside 0..1 until the next advance.
      const words = new ArrayBuffer(outputBytes);
      new Uint32Array(words, 0, 1)[0] = offset;
      new Float32Array(words, 4, 1)[0] = stepFraction(owed);
      gpu.queue.writeBuffer(outputUniform.gpu, 0, words);
      const pass = encoder.beginComputePass();
      if (slices || poked || published?.outputs !== outputs || published.offset !== offset) {
        pass.setPipeline(outputPipeline);
        pass.setBindGroup(0, outputGroups[latest]);
        pass.setBindGroup(1, outputGroup!.group);
        pass.dispatchWorkgroups(groups[0], groups[1]);
        published = solver.lamp || solver.rests !== undefined ? { outputs, offset } : undefined;
        publishes++;
      }
      if (splinePipelines) {
        // The coefficient planes: along x from the nodes, then along y in place, which sees the first pass's writes.
        const [nx, ny] = [sized.nodes[0] - 2 * lattice.band, sized.nodes[1] - 2 * lattice.band],
          planes = gridSolverRows[current.grid.solver].outputs.map((item) =>
            gridOutputPlane(current.grid, nx * ny, outputName(item.selection)),
          ),
          uniform = new Uint32Array(splineBytes / 4);
        uniform.set([nx, ny, gridEdgeCode(current.grid.edges), planes.length]);
        planes.forEach(({ word, components, coefficientWord }, k) =>
          uniform.set([offset + word, components, offset + coefficientWord!], 4 + 4 * k),
        );
        gpu.queue.writeBuffer(splineUniform.gpu, 0, uniform);
        pass.setBindGroup(0, outputGroup!.spline!);
        for (const [axis, lines] of [
          [0, ny],
          [1, nx],
        ] as const) {
          pass.setPipeline(splinePipelines[axis]);
          pass.dispatchWorkgroups(
            Math.ceil((planes.reduce((sum, plane) => sum + plane.components, 0) * lines) / 64),
          );
        }
      }
      pass.end();
      const check = (poked || slices > 0) && !reading && !halted;
      if (check) {
        encoder.copyBufferToBuffer(status.gpu, 0, staging, 0, 4);
        if (solver.body || solver.piston) {
          encoder.copyBufferToBuffer(meanSquare.gpu, (bodyWord() + 8) * 4, staging, 4, 16);
        }
      }
      // The screen's arrival column, a row per word, read without waiting: one hit per launch once it settles.
      const screen = solver.screen,
        column = screen && watch && !watching && !halted && watch.due(time) ? screen : undefined,
        rows = sized.nodes[1] - 2 * lattice.band;
      let columnStaging: GPUBuffer | undefined;
      if (column) {
        if (preparedColumn?.size === 4 * rows) {
          columnStaging = preparedColumn;
          preparedColumn = undefined;
        } else {
          columnStaging = gpu.createBuffer({ size: 4 * rows, usage: 0x01 | 0x08 });
        }
      }
      if (column && columnStaging) {
        const count = sized.nodes[0] * sized.nodes[1],
          at = column.plane * count + column.column(current.grid, lattice.band);
        for (let row = 0; row < rows; row++) {
          encoder.copyBufferToBuffer(
            sized.meanSquare.gpu,
            4 * (at + (row + lattice.band) * sized.nodes[0]),
            columnStaging,
            4 * row,
            4,
          );
        }
      }
      context.submit(encoder);
      // The copies the merge read are free once their submit is queued.
      if (fillDone) {
        dropHeld();
      }
      if (column && columnStaging) {
        watching = true;
        const issued = restarts,
          at = time;
        columnStaging.mapAsync(0x01).then(
          () => {
            watching = false;
            const arrival = new Float32Array(columnStaging.getMappedRange().slice(0));
            columnStaging.destroy();
            if (!disposed && issued === restarts) {
              watch?.observe(arrival, at);
            }
          },
          // Disposal destroys the buffer under a pending read.
          () => {
            watching = false;
            columnStaging.destroy();
          },
        );
      }
      if (check) {
        reading = true;
        const issued = restarts,
          ordered = orders,
          at = time;
        staging.mapAsync(0x01).then(
          () => {
            reading = false;
            if (disposed) {
              return;
            }
            const read = staging.getMappedRange(),
              word = new Uint32Array(read)[0];
            if (solver.body && ordered === orders && issued === restarts) {
              const [x, y, vx, vy] = new Float32Array(read, 4);
              bodyAt = { x, y, vx, vy, at };
            }
            if (solver.piston && issued === restarts) {
              const [pressure, temperature, liquid, heat] = new Float32Array(read, 4);
              heard = { pressure, temperature, liquid, heat };
            }
            staging.unmap();
            if (word !== 0 && issued === restarts && !halted) {
              halted = true;
              onHalt?.();
            }
          },
          // Disposal destroys the staging buffer under a pending read.
          () => (reading = false),
        );
      }
      return slices;
    },
    body(world, seconds) {
      if (!bodyAt || placeBody) {
        return undefined;
      }
      const [a, b, c, d, e, f] = gridCellTransform(current, world),
        det = a * e - b * d,
        // A read long overdue says little about now.
        ahead = halted ? 0 : Math.min(0.1, time + owed * slice + seconds - bodyAt.at),
        { vx, vy } = bodyAt,
        // It cannot have left a closed grid, however fast it was at the last read.
        within = (value: number, nodes: number) =>
          current.grid.edges === 'reflect'
            ? Math.max(bodyRadius - 0.5, Math.min(nodes - 0.5 - bodyRadius, value))
            : value,
        x = within(bodyAt.x + vx * ahead, sized.nodes[0]) - lattice.band - c,
        y = within(bodyAt.y + vy * ahead, sized.nodes[1]) - lattice.band - f;
      return {
        x: (e * x - b * y) / det,
        y: (a * y - d * x) / det,
        velocity: { x: (e * vx - b * vy) / det, y: (a * vy - d * vx) / det },
      };
    },
    inspect() {
      alive();
      const [now, before, third] = sized.rotation(latest);
      return {
        current: now.gpu,
        previous: before.gpu,
        third: third.gpu,
        meanSquare: sized.meanSquare.gpu,
        medium: sized.medium.gpu,
        mediumStride: sized.nodes[0] * sized.nodes[1] * 4,
        particles: sized.particles?.buffers.particles,
        particleData: sized.particles?.buffers.data,
      };
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      preparedColumn?.destroy();
      const retired = owned.splice(0),
        particles = [sized.particles, reserved?.particles],
        spectral = [sized.spectral, reserved?.spectral];
      context.deferCleanup(() => {
        retired.forEach((item) => item.destroy());
        particles.forEach((item) => item?.dispose());
        spectral.forEach((item) => item?.plan.dispose());
        staging.destroy();
      });
    },
  };
  return node.grid.solver === 'sound'
    ? withStorm(adapter)
    : node.appearance === 'storm-plain'
      ? withBolt(adapter, context)
      : node.grid.solver === 'radar'
        ? (node.appearance === 'harbour' ? withHarbour : withRadar)(adapter, node, context)
        : node.appearance === 'blast-field' || node.appearance === 'district'
          ? withCharges(adapter, node.frame)
          : adapter;
}
