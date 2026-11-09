import { bind, createBindGroupLayout, type Buffer as VgpuBuffer } from 'vgpu/core';

import type { CompositionFrame } from '../composition';
import emitterWgsl from '../fields/emitter.wgsl?raw';
import gridCommonWgsl from '../fields/grid-common.wgsl?raw';
import orbitalWgsl from '../fields/orbital.wgsl?raw';
import type { EmitterProducer } from '../model/complex-field';
import { emitterTiming, steadyRampPeriods } from '../model/emitter';
import type { GridFieldObject } from '../model/field-document';
import {
  gridBandCells,
  gridCellTransform,
  gridEmitterWavelength,
  gridLattice,
  gridMediumRoles,
  gridOutputBlockWords,
  type GridDefinition,
  type GridEdges,
  type GridSolver,
} from '../model/grid-field';
import { emitterWaveforms, wrapWaveTime } from './complex-plan';
import { pruneWgsl } from './field-wgsl';
import { stepFraction, takeFixedSteps } from './fixed-steps';
import {
  createGridParticles,
  gridParticlesBytes,
  gridParticlesLayout,
  particleDeposit,
  particleSort,
} from './grid-particles';
import { fluidSolver } from './grid-solvers/fluid';
import { gasSolver } from './grid-solvers/gas';
import { quantumSolver } from './grid-solvers/quantum';
import { barkleySolver, grayScottSolver, heatSolver } from './grid-solvers/reaction-diffusion';
import { shallowWaterSolver } from './grid-solvers/shallow-water';
import { isingSolver, xySolver } from './grid-solvers/spins';
import { waveSolver } from './grid-solvers/wave';
import type { WebGpuContext } from './webgpu-context';

/** What the GPU needs of a solver; the document meaning is its row in `model/grid-field.ts`. */
export type GridSolverRecord = Readonly<{
  /**
   * Kernels composed after `fields/grid-common.wgsl`, `orbital.wgsl` and `emitter.wgsl`, with the bindings
   * `grid-wave.wgsl` declares: params, the current and previous levels, pokes, the medium (one plane per medium role),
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
  /** Up to eight floats of solver parameters after the shape, for an open band of `band` cells. */
  pack(definition: GridDefinition, band: number): Float32Array;
  /** An emitter's drive per unit source strength at carrier `omega`, which its footprint multiplies. */
  drive?(definition: GridDefinition, omega: number): number;
  /**
   * Per medium role of the solver's row, in order: a WGSL f32 expression of the input value `v` and the role's
   * mapping values `m` (a vec4f in the row's order), which the medium pass writes where the input has a value; 0
   * elsewhere and for an unbound role, so 0 must mean no effect.
   */
  medium: readonly string[];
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
  }>;
  /**
   * The poke's items for the poke entry, four floats each, from its centre in cells and the stir's velocity in world
   * units per scene second in the grid's own frame when the poke has one. The uniform holds at most 64 items.
   */
  poke(
    definition: GridDefinition,
    cell: Readonly<{ x: number; y: number }>,
    amplitude: number,
    velocity?: Readonly<{ x: number; y: number }>,
  ): readonly number[];
}>;

function solverOf(solver: GridSolver): GridSolverRecord {
  switch (solver) {
    case 'wave':
      return waveSolver;
    case 'heat':
      return heatSolver;
    case 'barkley':
      return barkleySolver;
    case 'gray-scott':
      return grayScottSolver;
    case 'fluid':
      return fluidSolver;
    case 'shallow-water':
      return shallowWaterSolver;
    case 'quantum':
      return quantumSolver;
    case 'gas':
      return gasSolver;
    case 'ising':
      return isingSolver;
    case 'xy':
      return xySolver;
  }
}

/** f32 of a grid's published outputs in `gridOutputs`, the one storage binding every field reader shares. */
export function gridOutputWords(node: GridFieldObject): number {
  const lattice = gridLattice(node.grid, node.frame);
  return gridOutputBlockWords(node.grid, lattice.nx * lattice.ny);
}

/**
 * A drop at a world position; its meaning (shape, width) is the solver's poke entry. A stir carries the drag's
 * velocity in world units per scene second, which the fluid applies in every slice of the frame (capped by its Stir
 * speed) and the other solvers ignore.
 */
export type GridPoke = Readonly<{
  x: number;
  y: number;
  amplitude: number;
  velocity?: Readonly<{ x: number; y: number }>;
}>;

/** An emitter of the grid's bound `emitters` group, at its world pose now. */
export type GridEmitter = Readonly<{ id: string; producer: EmitterProducer; world: CompositionFrame }>;

/** The most emitters one grid drives. */
export const maxGridEmitters = 64;

/** What the medium pass reads in one advance. */
export type GridMedium = Readonly<{
  /**
   * Per medium role of the solver's row (`gridMediumRoles`), in order: the bound entry's library from
   * `prepareFieldWgsl` (defining `fp_bound(world)`), or undefined where the role is unbound or its object disabled.
   */
  roles: readonly (string | undefined)[];
  /** The field program's parameter words, which the libraries read as `fieldParams`. */
  params: Uint32Array;
  /** The resident inputs the libraries read as `fieldInputs`; undefined when the program has none. */
  inputs: GPUBuffer | undefined;
  /** The grid's world frame now, which places its nodes and emitters. */
  world: CompositionFrame;
  /**
   * Whether the grid itself is compiled, so `roles` reflect its inputs: false while it or an ancestor is disabled or
   * Painted is shown (unbound roles then say nothing). The `init` entry and the fill after a resample wait for true;
   * absent means true.
   */
  compiled?: boolean;
}>;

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
   * (fx-fttue). A call replaces the previous reservation; `update` without one allocates unscoped.
   */
  reserve(node: GridFieldObject, emitters?: readonly GridEmitter[]): Promise<void>;
  /** Frees a reservation no `update` took, as when a later grid's reservation was refused. */
  release(): void;
  /**
   * Compiles the medium pass for these role libraries (`GridMedium.roles`) ahead of the `advance` that reads them, so
   * a compile failure refuses before anything is written. The last two calls' passes stay cached.
   */
  prepareMedium(roles: GridMedium['roles']): Promise<void>;
  /** Queued until the next `advance`, which applies them before its slices. */
  poke(pokes: readonly GridPoke[], world: CompositionFrame): void;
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
   * accumulator, and the medium with one plane of `mediumStride` bytes per medium role. A role's plane is cleared when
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
  }>;
  dispose(): void;
};

// After the shape and the solver's eight floats: a word an init entry reads, 1 when it fills resampled-in nodes.
const shapeBytes = 16,
  fillOffset = shapeBytes + 32,
  paramBytes = fillOffset + 16,
  resampleBytes = 80,
  maxPokes = 64,
  pokeBytes = 16 + maxPokes * 16,
  // Records: each emitter's newest version and the one it cross-fades from.
  maxSourceRecords = 2 * maxGridEmitters,
  sourceBytes = 16 + maxSourceRecords * 64,
  outputBytes = 16,
  placeBytes = 64,
  nodeSlicesPerSubmit = 1e9;

// The medium pass composed after a bound entry's library: the node's world position through the inverse of
// `gridCellTransform`, the entry's value there, the role's mapping, written to the role's plane.
const mediumWgsl = (map: string) => /* wgsl */ `
@group(0) @binding(0) var<storage,read> fieldParams: FpWords;
@group(0) @binding(1) var<storage,read> fieldInputs: FpWords;
struct GridPlace { nodes: vec2u, plane: u32, pad1: u32, x: vec4f, y: vec4f, m: vec4f, }
@group(0) @binding(2) var<uniform> place: GridPlace;
@group(0) @binding(3) var<storage,read_write> medium: array<f32>;
@compute @workgroup_size(8, 8)
fn grid_medium(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= place.nodes)) { return; }
  let cell = vec3f(vec2f(id.xy), 1.0);
  let input = fp_bound(vec2f(dot(place.x.xyz, cell), dot(place.y.xyz, cell)));
  let v = input.components.x;
  let m = place.m;
  medium[place.plane + id.y * place.nodes.x + id.x] = select(0.0, ${map}, input.valid != 0u);
}`;

// The resample pass: each new state node's position in the old state's cells, bilinear between the old nodes where
// it lies inside the old extent (up to half a cell past its end nodes, taps beyond them by the edge rule), rest
// elsewhere; the older levels keep the velocity at the new slice, and the mean square carries over. A solver with an
// init entry runs it afterwards (fill) from the held old state over the nodes outside the valid box.
const resampleWgsl = /* wgsl */ `
fn grid_value(index: u32) -> f32 { return 0.0; }
fn grid_wall(index: u32) -> bool { return false; }
struct GridResample { source: GridShape, nodes: vec2u, pad0: vec2u, scale: vec2f, offset: vec2f, ratio: f32, fill: u32, low: vec2f, high: vec2f, }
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
  let band = f32(resample.source.band);
  let extent = vec2f(resample.source.nodes) - 2.0 * band;
  let at0 = index * GRID_COMPONENTS;
  // Fill mode (after the init entry): only the nodes inside the valid box take their resampled values.
  if (resample.fill == 1u && (any(vec2f(id.xy) < resample.low) || any(vec2f(id.xy) > resample.high))) { return; }
  if (any(x - band < vec2f(-0.5)) || any(x - band > extent - 0.5)) {
    newMeanSquare[index] = 0.0;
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
  var m = 0.0;
  var weights = array<f32, 4>();
  var taps = array<u32, 4>();
  for (var k = 0; k < 4; k++) {
    let tap = vec2i(k & 1, k >> 1u);
    weights[k] = mix(1.0 - t.x, t.x, f32(tap.x)) * mix(1.0 - t.y, t.y, f32(tap.y));
    taps[k] = grid_index(resample.source, p + tap);
    m += weights[k] * oldMeanSquare[taps[k]];
  }
  newMeanSquare[index] = m;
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

/**
 * Throws when `node`'s state, its open band included, exceeds the device's storage or dispatch limits, or it has more
 * emitters than its uniform holds, so planning can refuse an edit before the update writes anything.
 */
export function checkGridLimits(
  context: WebGpuContext,
  node: GridFieldObject,
  emitters: readonly GridEmitter[] = [],
): void {
  const limits = context.capabilities.limits,
    { nodes, band } = stateLattice(node, emitters),
    count = nodes[0] * nodes[1];
  if (emitters.length > maxGridEmitters) {
    throw Error(
      `Grid '${node.id}' has ${emitters.length} emitters; a grid drives at most ${maxGridEmitters}`,
    );
  }
  if (
    count * 4 * Math.max(solverOf(node.grid.solver).components, gridMediumRoles(node.grid.solver).length) >
    Math.min(limits.maxStorageBufferBindingSize, limits.maxBufferSize)
  ) {
    throw Error(
      `Grid '${node.id}' needs ${nodes[0]}×${nodes[1]} nodes${band ? ' with its open band' : ''}, more than the device holds; lower its size or extent${band ? ', or its band or drop width' : ''}`,
    );
  }
  if (Math.ceil(Math.max(...nodes) / 8) > limits.maxComputeWorkgroupsPerDimension) {
    throw Error(`Grid '${node.id}' exceeds the device's dispatch size`);
  }
  const particles = solverOf(node.grid.solver).particles;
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
 * An emitter's signal clock at grid time `t`, reduced in f64 so f32 never holds raw scene seconds (fx-co0xb): time
 * since its start, which a steady emitter past its switch-on keeps between one and two carrier periods past the ramp
 * (whole periods of the f32 carrier the GPU sees, so its phase is exact), and a transient one stops at its end, where
 * the signal is zero. `floor` keeps a far-future start small without letting it turn positive within the frame.
 */
function signalClock(producer: EmitterProducer, t: number, floor: number): number {
  const timing = emitterTiming(producer),
    period = (2 * Math.PI) / Math.fround(timing.omega),
    ramp = steadyRampPeriods * period;
  let since = t - producer.start;
  if (producer.waveform.kind !== 'steady') {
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
  fadeFrom?: number;
  fadeOutFrom?: number;
  silent: boolean;
};

/** The emitter's carrier period as the GPU's f32 carrier gives it. */
function carrierPeriod(producer: EmitterProducer): number {
  return (2 * Math.PI) / Math.fround(emitterTiming(producer).omega);
}

/** The half-cosine over a 2.5-period switch-on, `t` after it began; `wave_fade` in grid-wave.wgsl. */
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
  if (producer.start >= at) {
    return { producer, world, silent: false };
  }
  if (producer.waveform.kind !== 'steady') {
    return { producer, world, silent: true };
  }
  // Never inside the emitter's own switch-on: two ramps multiplied would leave a net impulse.
  const from = Math.max(at, producer.start + steadyRampPeriods * period),
    fadeFrom = aligned ? producer.start + period * Math.ceil((from - producer.start) / period) : from;
  return { producer, world, fadeFrom, silent: false };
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
    since = t - producer.start,
    own =
      producer.waveform.kind === 'steady'
        ? switchOn(since, period)
        : Number(since > 0 && since < emitterTiming(producer).window);
  return (
    Number(!version.silent) *
    own *
    (fadeFrom === undefined ? 1 : switchOn(t - fadeFrom, period)) *
    (fadeOutFrom === undefined ? 1 : 1 - switchOn(t - fadeOutFrom, period))
  );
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
  const gpu = context.device.gpu,
    limits = context.capabilities.limits,
    solver = solverOf(node.grid.solver),
    roles = gridMediumRoles(node.grid.solver),
    indexStride = Math.max(16, limits.minUniformBufferOffsetAlignment);
  let current = node,
    sources = emitters,
    lattice = stateLattice(node, emitters);
  // Bindings 1, 2 and 5 rotate through the three levels, so they are read-write everywhere the module declares them.
  const layout = createBindGroupLayout(context.device, {
    entries: [
      bind.uniform(0, 'compute', { minBindingSize: paramBytes }),
      bind.storage(1, 'compute', { minBindingSize: 4 }),
      bind.storage(2, 'compute', { minBindingSize: 4 }),
      bind.uniform(3, 'compute', { minBindingSize: pokeBytes }),
      bind.readonlyStorage(4, 'compute', { minBindingSize: 4 }),
      bind.storage(5, 'compute', { minBindingSize: 4 }),
      bind.storage(6, 'compute', { minBindingSize: 4 }),
      bind.storage(7, 'compute', { minBindingSize: 4 }),
      bind.uniform(8, 'compute', { minBindingSize: sourceBytes }),
      bind.uniform(9, 'compute', { minBindingSize: 16, hasDynamicOffset: true }),
    ],
  });
  // The output pass reads the levels, the mean square and the lock-in reference, and nothing it would not use.
  const outputStateLayout = createBindGroupLayout(context.device, {
    entries: [
      bind.uniform(0, 'compute', { minBindingSize: paramBytes }),
      bind.storage(1, 'compute', { minBindingSize: 4 }),
      bind.storage(2, 'compute', { minBindingSize: 4 }),
      bind.storage(5, 'compute', { minBindingSize: 4 }),
      bind.storage(6, 'compute', { minBindingSize: 4 }),
      bind.uniform(8, 'compute', { minBindingSize: sourceBytes }),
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
  const skipLayout = createBindGroupLayout(context.device, { entries: [] });
  const module = context.device.createShader(
      `${gridCommonWgsl}\n${orbitalWgsl}\n${emitterWgsl}\n${solver.wgsl}`,
    ).gpu,
    // A particle solver's pipelines add the machinery as group 2, skipping the output pass's group 1.
    pipelineLayout = gpu.createPipelineLayout({
      bindGroupLayouts: solver.particles ? [layout, skipLayout, gridParticlesLayout(gpu)] : [layout],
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
          `${gridCommonWgsl}\nconst GRID_COMPONENTS = ${solver.components}u;\n${resampleWgsl}`,
        ).gpu,
        entryPoint: 'grid_resample',
      },
    }),
  ]);
  // Every entry a slice may run, by name; the solver's sequence picks them per definition.
  const slicePipelines = new Map([
    [solver.entries.step, stepPipeline],
    ...(await Promise.all(
      (solver.entries.extra ?? []).map(
        async (entryPoint) =>
          [
            entryPoint,
            await gpu.createComputePipelineAsync({ layout: pipelineLayout, compute: { module, entryPoint } }),
          ] as const,
      ),
    )),
  ]);
  // A particle solver's per-particle entries dispatch over its particles, the rest over the nodes; its group 2 comes
  // with every pass.
  const dispatch = (pass: GPUComputePassEncoder, entry: string) => {
    if (solver.particles) {
      pass.setBindGroup(2, sized.particles!.group);
    }
    if (solver.particles?.perParticle.includes(entry)) {
      pass.dispatchWorkgroups(Math.ceil(sized.particles!.count / 64));
    } else {
      pass.dispatchWorkgroups(sized.groups[0], sized.groups[1]);
    }
  };
  // Nodes that a resample leaves for the init entry to fill; a particle solver's init seeds its particles instead.
  const nodeFill = solver.entries.init !== undefined && !solver.particles;
  const sliceSequence = () => solver.sequence?.(current.grid) ?? [solver.entries.step];
  const initPipeline =
    solver.entries.init === undefined
      ? undefined
      : await gpu.createComputePipelineAsync({
          layout: pipelineLayout,
          compute: { module, entryPoint: solver.entries.init },
        });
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
  const params = buffer(paramBytes, ['uniform', 'copy_dst']),
    pokeBuffer = buffer(pokeBytes, ['uniform', 'copy_dst']),
    sourceBuffer = buffer(sourceBytes, ['uniform', 'copy_dst']),
    outputUniform = buffer(outputBytes, ['uniform', 'copy_dst']),
    resampleUniform = buffer(resampleBytes, ['uniform', 'copy_dst']),
    status = buffer(4, ['storage', 'copy_src', 'copy_dst']),
    places = roles.map(() => buffer(placeBytes, ['uniform', 'copy_dst']));
  // GPUBufferUsage MAP_READ | COPY_DST, as numbers: the globals are not in this build's types.
  const staging = gpu.createBuffer({ size: 4, usage: 0x01 | 0x08 });
  // Slice k's index at byte k·indexStride, constant, so it is written once per growth.
  let indexBuffer: VgpuBuffer | undefined,
    indexSlices = 0;
  const growIndex = (slices: number) => {
    if (slices <= indexSlices) {
      return false;
    }
    if (indexBuffer) {
      retire([indexBuffer]);
    }
    indexSlices = Math.max(1024, 2 ** Math.ceil(Math.log2(slices)));
    indexBuffer = buffer(indexSlices * indexStride, ['uniform', 'copy_dst']);
    const words = new Uint32Array((indexSlices * indexStride) / 4);
    for (let k = 0; k < indexSlices; k++) {
      words[(k * indexStride) / 4] = k;
    }
    gpu.queue.writeBuffer(indexBuffer.gpu, 0, words);
    return true;
  };
  growIndex(1);
  // Everything sized by the state's nodes. New buffers are zero: the state starts at rest, and a zero medium is no
  // wall, index 1 and no loss.
  const stateBuffers = (nodes: readonly [number, number], definition: GridDefinition) => {
    const count = nodes[0] * nodes[1];
    return {
      particles: solver.particles
        ? createGridParticles(gpu, {
            nodes,
            count: solver.particles.count(definition),
            speed: solver.particles.speed(definition),
            prefix: [layout, skipLayout],
          })
        : undefined,
      levels: [0, 1, 2].map(() => buffer(count * 4 * solver.components, ['storage', 'copy_dst', 'copy_src'])),
      meanSquare: buffer(count * 4, ['storage', 'copy_dst', 'copy_src']),
      medium: buffer(Math.max(1, roles.length) * count * 4, ['storage', 'copy_dst', 'copy_src']),
    };
  };
  const allocate = (
    nodes: readonly [number, number],
    { levels, meanSquare, medium, particles }: ReturnType<typeof stateBuffers>,
  ) => {
    const count = nodes[0] * nodes[1];
    return {
      nodes,
      particles,
      groups: [Math.ceil(nodes[0] / 8), Math.ceil(nodes[1] / 8)] as const,
      slicesPerSubmit: Math.max(1, Math.floor(nodeSlicesPerSubmit / count)),
      levels,
      meanSquare,
      medium,
      // Rotation k: level k is current, k + 2 previous and k + 1 the third, which a slice overwrites.
      rotation: (k: number) => [levels[k], levels[(k + 2) % 3], levels[(k + 1) % 3]] as const,
      stepGroups: [] as GPUBindGroup[],
      outputGroups: [0, 1, 2].map((k) => {
        const [now, before, third] = [levels[k], levels[(k + 2) % 3], levels[(k + 1) % 3]];
        return gpu.createBindGroup({
          layout: outputStateLayout,
          entries: [
            { binding: 0, resource: { buffer: params.gpu } },
            { binding: 1, resource: { buffer: now.gpu } },
            { binding: 2, resource: { buffer: before.gpu } },
            { binding: 5, resource: { buffer: third.gpu } },
            { binding: 6, resource: { buffer: meanSquare.gpu } },
            { binding: 8, resource: { buffer: sourceBuffer.gpu } },
          ],
        });
      }),
      zeroMedium: roles.map(() => true),
    };
  };
  const bindSteps = (target: ReturnType<typeof allocate>) => {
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
          { binding: 8, resource: { buffer: sourceBuffer.gpu } },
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
      made.levels.concat(made.meanSquare, made.medium).forEach((item) => {
        owned.splice(owned.indexOf(item), 1);
        item.destroy();
      });
      made.particles?.dispose();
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
  const writeParams = () => {
    const bytes = new ArrayBuffer(paramBytes);
    new Uint32Array(bytes, 0, 4).set([...sized.nodes, gridEdgeCode(current.grid.edges), lattice.band]);
    new Float32Array(bytes, shapeBytes, 8).set(solver.pack(current.grid, lattice.band));
    gpu.queue.writeBuffer(params.gpu, 0, bytes);
  };
  writeParams();
  let slice = solver.slice(node.grid),
    time = sceneTime + slice,
    owed = 0,
    latest = 0,
    clear = false,
    // The initial roles are applied at creation and Restart (after the medium pass), when the solver has them.
    initialize = solver.entries.init !== undefined,
    // Solvers with an init entry: the box of nodes (in state node coordinates) that hold resampled values; the rest were
    // padded with zeros and wait for the init entry's rest state at the next compiled advance (undefined: all valid).
    valid: Readonly<{ x0: number; x1: number; y0: number; y1: number }> | undefined,
    disposed = false,
    halted = false,
    reading = false,
    // Restarts so far: a status read issued before the latest one must not halt the fresh state.
    restarts = 0;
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
  // The queued poke items, four floats each, and whether the poke uniform still holds the last frame's (a stir acts in
  // every slice, so the next frame without pokes clears it).
  let pending: (readonly number[])[] = [],
    pokesLive = false;
  // The output pass's bind group, kept while the session's output buffer stays the same.
  let outputGroup: Readonly<{ buffer: GPUBuffer; group: GPUBindGroup }> | undefined;
  // Medium pass pipelines by their composed code and the field program's words they read.
  const mediumPipelines = new Map<string, Promise<GPUComputePipeline>>(),
    readyPipelines = new Map<string, GPUComputePipeline>();
  let preparedCodes: readonly string[] = [],
    fieldWords: VgpuBuffer | undefined,
    mediumGroups:
      | Readonly<{
          words: GPUBuffer;
          inputs: GPUBuffer;
          medium: VgpuBuffer;
          groups: readonly GPUBindGroup[];
        }>
      | undefined;
  const mediumCode = (library: string, role: number) => `${library}\n${mediumWgsl(solver.medium[role])}`;
  const runMedium = (encoder: GPUCommandEncoder, input: GridMedium | undefined) => {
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
      return;
    }
    const bytes = Math.max(4, input.params.byteLength);
    if (!fieldWords || fieldWords.options.size < bytes) {
      if (fieldWords) {
        retire([fieldWords]);
      }
      fieldWords = buffer(bytes, ['storage', 'copy_dst']);
    }
    gpu.queue.writeBuffer(fieldWords.gpu, 0, input.params);
    const inputs = input.inputs ?? fieldWords.gpu;
    if (
      mediumGroups?.words !== fieldWords.gpu ||
      mediumGroups.inputs !== inputs ||
      mediumGroups.medium !== medium
    ) {
      mediumGroups = {
        words: fieldWords.gpu,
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
    const pass = encoder.beginComputePass();
    roles.forEach((role, k) => {
      const library = bound[k];
      if (library === undefined) {
        return;
      }
      const pipeline = readyPipelines.get(mediumCode(library, k));
      if (!pipeline) {
        throw Error(`Grid '${node.id}' medium pass for ${role.key} was not prepared`);
      }
      const mapping = current.grid.inputs[role.key]?.mapping ?? {};
      new Uint32Array(place, 0, 3).set([...nodes, k * plane]);
      new Float32Array(place, 48, 4).set(
        role.mapping.slice(0, 4).map((setting) => mapping[setting.key] ?? 0),
      );
      gpu.queue.writeBuffer(places[k].gpu, 0, place);
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, mediumGroups!.groups[k]);
      pass.dispatchWorkgroups(groups[0], groups[1]);
      zeroMedium[k] = false;
    });
    pass.end();
  };
  // The emitters' records for slices from grid time `t0` on, and the lock-in reference's clock at grid time `now`,
  // the latest level's after them.
  const writeSources = (world: CompositionFrame, t0: number, slices: number, now: number) => {
    const words = new ArrayBuffer(sourceBytes),
      uints = new Uint32Array(words),
      floats = new Float32Array(words),
      [a, b, c, d, e, f] = gridCellTransform(current, world),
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
    // Only churn through more than 64 emitters within one fade overflows the records: the faintest fades are cut.
    fadingOut.sort((p, q) => versionLevel(q, t0) - versionLevel(p, t0));
    records.push(...fadingOut.slice(0, maxSourceRecords - records.length));
    uints[0] = records.length;
    records.forEach(({ producer, world: pose, fadeFrom, fadeOutFrom }, i) => {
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
          signalClock(producer, t0, floor),
          clock(fadeFrom, 2 * ramp),
          clock(fadeOutFrom, floor),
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
      uints[1] = 1;
      floats[2] = Math.fround(omega);
      floats[3] = wrapWaveTime(now - reference.producer.start, omega);
    }
    gpu.queue.writeBuffer(sourceBuffer.gpu, 0, words);
  };
  const fits = (next: GridFieldObject) => next.grid.solver === current.grid.solver;
  // Writes the running state onto `next`'s nodes, each at its own position in the parent frame, and the older levels
  // at the new slice.
  let reserved: { nodes: readonly [number, number]; state: typeof sized } | undefined;
  const release = () => {
    if (reserved) {
      const { levels, meanSquare, medium, particles } = reserved.state;
      [...levels, meanSquare, medium].forEach((item) => {
        owned.splice(owned.indexOf(item), 1);
        item.destroy();
      });
      particles?.dispose();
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
  const resample = (next: ReturnType<typeof stateLattice>, ratio: number, nextDefinition: GridDefinition) => {
    const old = sized;
    const taken =
      reserved && reserved.nodes.every((count, axis) => count === next.nodes[axis]) ? reserved : undefined;
    if (!taken) {
      release();
    }
    sized = taken?.state ?? allocate(next.nodes, stateBuffers(next.nodes, nextDefinition));
    reserved = undefined;
    bindSteps(sized);
    const scale = lattice.size / next.size;
    const words = new ArrayBuffer(resampleBytes);
    new Uint32Array(words, 0, 6).set([
      ...old.nodes,
      gridEdgeCode(current.grid.edges),
      lattice.band,
      ...next.nodes,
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
  return {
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
    fits,
    update(next, emitters = sources) {
      alive();
      reconcile(emitters, time);
      sources = emitters;
      const nextLattice = stateLattice(next, emitters);
      if (next === current && nextLattice.band === lattice.band) {
        return;
      }
      if (!fits(next)) {
        throw Error(`Grid '${node.id}' changed its solver`);
      }
      const nextSlice = solver.slice(next.grid);
      if (moves(nextLattice, nextSlice, next.grid)) {
        resample(nextLattice, nextSlice / slice, next.grid);
      }
      // Grid time leads scene time by slice·(1 − owed); keep that lead at one new slice (fx-9g3nm). Owed may go
      // below 0 (down to 1 − slice/nextSlice), and then no slices are taken until scene time catches up.
      owed = (owed * slice + nextSlice - slice) / nextSlice;
      slice = nextSlice;
      current = next;
      lattice = nextLattice;
      writeParams();
      sized.particles?.setSpeed(solver.particles!.speed(next.grid));
    },
    async reserve(next, emitters = sources) {
      alive();
      release();
      const nextLattice = stateLattice(next, emitters);
      if (!fits(next) || !moves(nextLattice, solver.slice(next.grid), next.grid)) {
        return;
      }
      const state = await allocateScoped(nextLattice.nodes, next.grid);
      reserved = { nodes: nextLattice.nodes, state };
      if (disposed) {
        release();
      }
    },
    release,
    async prepareMedium(libraries) {
      alive();
      const codes = libraries.flatMap((library, k) =>
        library === undefined ? [] : [mediumCode(library, k)],
      );
      for (const code of codes) {
        if (!mediumPipelines.has(code)) {
          const shader = context.device.createShader(pruneWgsl(code, ['grid_medium'])).gpu;
          mediumPipelines.set(
            code,
            gpu
              .createComputePipelineAsync({
                layout: mediumPipelineLayout,
                compute: { module: shader, entryPoint: 'grid_medium' },
              })
              .then((pipeline) => {
                readyPipelines.set(code, pipeline);
                return pipeline;
              }),
          );
        }
      }
      const kept = new Set([...preparedCodes, ...codes]);
      preparedCodes = codes;
      for (const code of mediumPipelines.keys()) {
        if (!kept.has(code)) {
          mediumPipelines.delete(code);
          readyPipelines.delete(code);
        }
      }
      try {
        await Promise.all(codes.map((code) => mediumPipelines.get(code)));
      } catch (error) {
        codes.forEach((code) => mediumPipelines.delete(code));
        throw error;
      }
    },
    poke(pokes, world) {
      alive();
      const [a, b, c, d, e, f] = gridCellTransform(current, world),
        band = lattice.band,
        size = current.grid.size;
      const items = pokes.map((item) =>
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
      );
      if ([...pending, ...items].reduce((count, item) => count + item.length / 4, 0) > maxPokes) {
        throw Error(`A grid takes at most ${maxPokes} poke items a frame (a fluid poke is two)`);
      }
      pending.push(...items);
    },
    restart(at) {
      alive();
      clear = true;
      initialize = solver.entries.init !== undefined;
      valid = undefined;
      dropHeld();
      halted = false;
      restarts++;
      pending = [];
      owed = 0;
      time = at + slice;
      joinAll(at);
    },
    advance(seconds, outputs, offset, input) {
      alive();
      // A halted grid freezes: no slices, nothing owed, grid time stopped.
      owed = halted ? 0 : owed + seconds / slice;
      const slices = Math.max(0, takeFixedSteps(owed)),
        poked = pending.length > 0;
      owed -= slices;
      if (growIndex(slices)) {
        bindSteps(sized);
      }
      const { levels, meanSquare, groups, stepGroups, outputGroups, slicesPerSubmit } = sized;
      writeSources(input?.world ?? current.frame, time, slices, time + slices * slice);
      let encoder = gpu.createCommandEncoder();
      if (clear) {
        [...levels, meanSquare].forEach((item) => encoder.clearBuffer(item.gpu));
        encoder.clearBuffer(status.gpu);
        clear = false;
      }
      let fillDone = false;
      // The initial state and the fill of resampled-in nodes read the medium, which is only meaningful once the grid
      // itself is compiled; until then they wait (a frozen grid's roles are all unbound).
      const filling = initPipeline && (initialize || valid) && input?.compiled !== false;
      if (poked || slices || filling) {
        runMedium(encoder, input);
      }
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
        initialize = false;
        valid = undefined;
        // Retired once this advance's submit is queued.
        fillDone = true;
      }
      if (pending.length || pokesLive) {
        const items = pending.flat(),
          words = new ArrayBuffer(pokeBytes);
        new Uint32Array(words, 0, 1)[0] = items.length / 4;
        new Float32Array(words, 16).set(items);
        gpu.queue.writeBuffer(pokeBuffer.gpu, 0, words);
        pokesLive = pending.length > 0;
      }
      if (pending.length) {
        pending = [];
        const pass = encoder.beginComputePass();
        pass.setPipeline(pokePipeline);
        pass.setBindGroup(0, stepGroups[latest], [0]);
        dispatch(pass, solver.entries.poke);
        pass.end();
      }
      const sequence = sliceSequence().map((entry) => ({ entry, pipeline: slicePipelines.get(entry) }));
      for (let done = 0; done < slices;) {
        if (done > 0) {
          context.submit(encoder);
          encoder = gpu.createCommandEncoder();
        }
        const pass = encoder.beginComputePass(),
          end = Math.min(slices, done + Math.max(1, Math.floor(slicesPerSubmit / sequence.length)));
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
      time += slices * slice;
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
        };
      }
      // The leftover owed fraction places scene time between the two levels: the output runs one slice behind
      // grid time (fx-obwle). A slice change can leave owed outside 0..1 until the next advance.
      const words = new ArrayBuffer(outputBytes);
      new Uint32Array(words, 0, 1)[0] = offset;
      new Float32Array(words, 4, 1)[0] = stepFraction(owed);
      gpu.queue.writeBuffer(outputUniform.gpu, 0, words);
      const pass = encoder.beginComputePass();
      pass.setPipeline(outputPipeline);
      pass.setBindGroup(0, outputGroups[latest]);
      pass.setBindGroup(1, outputGroup.group);
      pass.dispatchWorkgroups(groups[0], groups[1]);
      pass.end();
      const check = (poked || slices > 0) && !reading && !halted;
      if (check) {
        encoder.copyBufferToBuffer(status.gpu, 0, staging, 0, 4);
      }
      context.submit(encoder);
      // The copies the merge read are free once their submit is queued.
      if (fillDone) {
        dropHeld();
      }
      if (check) {
        reading = true;
        const issued = restarts;
        staging.mapAsync(0x01).then(
          () => {
            reading = false;
            if (disposed) {
              return;
            }
            const word = new Uint32Array(staging.getMappedRange())[0];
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
      };
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      const retired = owned.splice(0),
        particles = [sized.particles, reserved?.state.particles];
      context.deferCleanup(() => {
        retired.forEach((item) => item.destroy());
        particles.forEach((item) => item?.dispose());
        staging.destroy();
      });
    },
  };
}
