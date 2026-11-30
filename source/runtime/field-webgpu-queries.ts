import { Buffer } from 'vgpu/core';

import {
  maxAttackSeconds,
  maxHoldSeconds,
  maxMemorySeconds,
  type AutoThresholdRule,
} from '../auto-threshold';
import autoPolicyWgsl from '../fields/field-auto-policy.wgsl?raw';
import gridPeakWgsl from '../fields/field-grid-peak.wgsl?raw';
import loopProbeWgsl from '../fields/field-loop-probe.wgsl?raw';
import samplingWgsl from '../fields/field-webgpu-queries.wgsl?raw';
import marchingSquaresWgsl from '../fields/marching-squares.wgsl?raw';
import type { FieldGeneration } from '../model/field-generation';
import {
  ambiguityRules,
  outputName,
  validateFieldRef,
  type AmbiguityRule,
  type FieldRef,
  type ScalarSelection,
} from '../model/field-output';
import type { Lattice } from '../model/lattice';
import type { LoopProbePlan } from '../model/loop-probe-plan';
import { kindOf } from '../model/quantity';
import {
  readFieldGpuSample,
  FIELD_GPU_SAMPLE_ABI,
  FIELD_GPU_SCALAR_FRAME_ABI,
  fieldProgramSampleWgsl,
  fieldScalarFrameWgsl,
  type FieldGpuRootSpan,
  type FieldGpuSample,
  type FieldGpuSampleKind,
} from './field-gpu-layout';
import {
  prepareFieldGpuSampling,
  fieldGpuSamplingWgsl,
  type FieldGpuSamplingPreparation,
} from './field-gpu-sampling';
import type { FieldSelectionShape } from './field-plan';
import { pruneWgsl } from './field-wgsl';
import { createPipelineCache, programCacheLimit } from './pipeline-cache';
import type { WebGpuContext } from './webgpu-context';

export const FIELD_GPU_QUERY_LIMITS = Object.freeze({
  points: 256,
  histogramSide: 64,
  histogramBins: 64,
});
export const FIELD_GPU_SCALAR_RECORDING_CAPACITY = 512;

const queryKernels = /* wgsl */ `
struct FgQueryPoint { position: vec2<f32>, _pad: vec2<f32>, }
struct FgCellConfig { x: u32, y: u32, ambiguity: u32, _pad0: u32, threshold: f32, _pad1: u32, _pad2: u32, _pad3: u32, }
struct FgCellOutput {
  header: vec4<u32>,
  center: f32,
  corners: vec4<f32>,
  firstStart: vec2<f32>,
  firstEnd: vec2<f32>,
  secondStart: vec2<f32>,
  secondEnd: vec2<f32>,
}
struct FgSummaryControl { count: u32, _pad0: u32, _pad1: u32, _pad2: u32, }
struct FgSummaryPartial { minimum: f32, maximum: f32, validCount: u32, unavailableCount: u32, }
struct FgSummaryBins { values: array<atomic<u32>, 64>, }

@group(0) @binding(0) var<storage, read> fp_samples: array<FieldProgramSample>;
@group(0) @binding(1) var<uniform> fg_sampling: FieldGpuSamplingConfig;
@group(0) @binding(2) var<storage, read> fg_points: array<FgQueryPoint>;
@group(0) @binding(3) var<storage, read_write> fg_pointResults: array<FieldProgramSample>;
@group(0) @binding(4) var<uniform> fg_cellConfig: FgCellConfig;
@group(0) @binding(5) var<storage, read_write> fg_cellResult: FgCellOutput;
@group(0) @binding(6) var<storage, read> fg_summaryInputs: array<FgSummaryPartial>;
@group(0) @binding(7) var<storage, read_write> fg_summaryOutputs: array<FgSummaryPartial>;
@group(0) @binding(8) var<storage, read_write> fg_summaryBins: FgSummaryBins;
@group(0) @binding(9) var<uniform> fg_summaryControl: FgSummaryControl;
@group(0) @binding(10) var<storage, read_write> fg_statisticsOut: FieldScalarStatistics;

var<workgroup> fg_minimums: array<f32, 64>;
var<workgroup> fg_maximums: array<f32, 64>;
var<workgroup> fg_validCounts: array<u32, 64>;
var<workgroup> fg_unavailableCounts: array<u32, 64>;

fn fg_reduceLocal(lane: u32) {
  workgroupBarrier();
  for (var stride = 32u; stride > 0u; stride = stride / 2u) {
    if (lane < stride) {
      fg_minimums[lane] = min(fg_minimums[lane], fg_minimums[lane + stride]);
      fg_maximums[lane] = max(fg_maximums[lane], fg_maximums[lane + stride]);
      fg_validCounts[lane] += fg_validCounts[lane + stride];
      fg_unavailableCounts[lane] += fg_unavailableCounts[lane + stride];
    }
    workgroupBarrier();
  }
}

@compute @workgroup_size(1)
fn fg_inspectCell() {
  let n = fg_sampling.nx;
  if (fg_cellConfig.x >= n - 1u || fg_cellConfig.y >= fg_sampling.ny - 1u || (fg_sampling.projection == FG_PROJECTION_NATIVE
      && fg_sampling.nativeKind != FG_KIND_SCALAR)) {
    fg_cellResult.header = vec4<u32>(0u, 0u, 0u, 0u);
    fg_cellResult.center = 0.0;
    fg_cellResult.corners = vec4<f32>(0.0);
    fg_cellResult.firstStart = vec2<f32>(0.0); fg_cellResult.firstEnd = vec2<f32>(0.0);
    fg_cellResult.secondStart = vec2<f32>(0.0); fg_cellResult.secondEnd = vec2<f32>(0.0);
    return;
  }
  let topLeft = fg_cellConfig.y * n + fg_cellConfig.x;
  let a = fg_lattice_projected(topLeft, fg_sampling);
  let b = fg_lattice_projected(topLeft + 1u, fg_sampling);
  let c = fg_lattice_projected(topLeft + n + 1u, fg_sampling);
  let d = fg_lattice_projected(topLeft + n, fg_sampling);
  let samples = array<FieldProgramSample, 4>(a, b, c, d);
  var available = true;
  for (var i = 0u; i < 4u; i++) {
    available = available && (samples[i].flags & FG_FLAG_NATIVE_VALID) != 0u;
  }
  if (!available) {
    fg_cellResult.header = vec4<u32>(0u, 0u, 0u, 0u);
    fg_cellResult.center = 0.0;
    fg_cellResult.corners = vec4<f32>(0.0);
    fg_cellResult.firstStart = vec2<f32>(0.0); fg_cellResult.firstEnd = vec2<f32>(0.0);
    fg_cellResult.secondStart = vec2<f32>(0.0); fg_cellResult.secondEnd = vec2<f32>(0.0);
    return;
  }
  let corners = vec4<f32>(a.components.x, b.components.x, c.components.x, d.components.x);
  let decision = ms_cell(corners, fg_cellConfig.threshold, fg_cellConfig.ambiguity);
  if (!fg_finite(decision.center) || !fg_finite2(decision.first_start) || !fg_finite2(decision.first_end)
      || !fg_finite2(decision.second_start) || !fg_finite2(decision.second_end)) {
    fg_cellResult.header = vec4<u32>(0u, 0u, 0u, 0u);
    fg_cellResult.center = 0.0;
    fg_cellResult.corners = vec4<f32>(0.0);
    fg_cellResult.firstStart = vec2<f32>(0.0); fg_cellResult.firstEnd = vec2<f32>(0.0);
    fg_cellResult.secondStart = vec2<f32>(0.0); fg_cellResult.secondEnd = vec2<f32>(0.0);
    return;
  }
  fg_cellResult.header = vec4<u32>(FG_FLAG_NATIVE_VALID, decision.code, decision.connect_high, decision.segment_count);
  fg_cellResult.center = decision.center;
  fg_cellResult.corners = corners;
  fg_cellResult.firstStart = decision.first_start; fg_cellResult.firstEnd = decision.first_end;
  fg_cellResult.secondStart = decision.second_start; fg_cellResult.secondEnd = decision.second_end;
}

@compute @workgroup_size(64)
fn fg_summaryFirst(@builtin(local_invocation_id) local: vec3<u32>, @builtin(workgroup_id) group: vec3<u32>) {
  let lane = local.x;
  let index = group.x * 64u + lane;
  var minimum = FG_MAX_FINITE_F32;
  var maximum = -FG_MAX_FINITE_F32;
  var validCount = 0u;
  var unavailableCount = 0u;
  if (index < fg_sampling.nx * fg_sampling.ny) {
    let sample = fg_lattice_projected(index, fg_sampling);
    if ((sample.flags & FG_FLAG_NATIVE_VALID) == 0u || !fg_finite(sample.components.x)) { unavailableCount = 1u; }
    else { minimum = sample.components.x; maximum = sample.components.x; validCount = 1u; }
  }
  fg_minimums[lane] = minimum; fg_maximums[lane] = maximum;
  fg_validCounts[lane] = validCount; fg_unavailableCounts[lane] = unavailableCount;
  fg_reduceLocal(lane);
  if (lane == 0u) {
    fg_summaryOutputs[group.x] = FgSummaryPartial(fg_minimums[0], fg_maximums[0], fg_validCounts[0], fg_unavailableCounts[0]);
  }
}

@compute @workgroup_size(64)
fn fg_summaryReduce(@builtin(local_invocation_id) local: vec3<u32>, @builtin(workgroup_id) group: vec3<u32>) {
  let lane = local.x;
  let index = group.x * 64u + lane;
  var minimum = FG_MAX_FINITE_F32;
  var maximum = -FG_MAX_FINITE_F32;
  var validCount = 0u;
  var unavailableCount = 0u;
  if (index < fg_summaryControl.count) {
    let partial = fg_summaryInputs[index];
    minimum = partial.minimum; maximum = partial.maximum;
    validCount = partial.validCount; unavailableCount = partial.unavailableCount;
  }
  fg_minimums[lane] = minimum; fg_maximums[lane] = maximum;
  fg_validCounts[lane] = validCount; fg_unavailableCounts[lane] = unavailableCount;
  fg_reduceLocal(lane);
  if (lane == 0u) {
    fg_summaryOutputs[group.x] = FgSummaryPartial(fg_minimums[0], fg_maximums[0], fg_validCounts[0], fg_unavailableCounts[0]);
  }
}

@compute @workgroup_size(64)
fn fg_summaryHistogram(@builtin(global_invocation_id) id: vec3<u32>) {
  let range = fg_summaryInputs[0];
  if (range.validCount == 0u) { return; }
  let side = min(fg_sampling.nx, 64u);
  let endpointCount = side * side;
  if (id.x >= endpointCount) { return; }
  let x = id.x % side;
  let y = id.x / side;
  var latticeX = 0u;
  var latticeY = 0u;
  if (side > 1u) {
    latticeX = u32(round(f32(x) * f32(fg_sampling.nx - 1u) / f32(side - 1u)));
    latticeY = u32(round(f32(y) * f32(fg_sampling.ny - 1u) / f32(side - 1u)));
  }
  let sample = fg_lattice_projected(latticeY * fg_sampling.nx + latticeX, fg_sampling);
  if ((sample.flags & FG_FLAG_NATIVE_VALID) == 0u) { return; }
  var bin = 0u;
  if (range.maximum > range.minimum) {
    let fraction = clamp((sample.components.x - range.minimum) / (range.maximum - range.minimum), 0.0, 0.99999994);
    bin = min(u32(floor(fraction * 64.0)), 63u);
  }
  atomicAdd(&fg_summaryBins.values[bin], 1u);
}
@compute @workgroup_size(64)
fn fg_packSummary(@builtin(local_invocation_id) id: vec3<u32>) {
  if (id.x == 0u) {
    let partial = fg_summaryInputs[0];
    fg_statisticsOut.minimum = select(0.0, partial.minimum, partial.validCount != 0u);
    fg_statisticsOut.maximum = select(0.0, partial.maximum, partial.validCount != 0u);
    fg_statisticsOut.validCount = partial.validCount;
    fg_statisticsOut.unavailableCount = partial.unavailableCount;
  }
  fg_statisticsOut.histogram[id.x] = atomicLoad(&fg_summaryBins.values[id.x]);
}
`;
/**
 * Point reads evaluate the output's display code, so any world point reads the true field, on or off the grid. A
 * masked point (inside a grid's walls) reads as no value.
 */
const directKernel = /* wgsl */ `
@group(0) @binding(0) var<storage, read> fp_samples: array<FieldProgramSample>;
@group(0) @binding(1) var<uniform> fg_sampling: FieldGpuSamplingConfig;
struct FgQueryPoint { position: vec2<f32>, _pad: vec2<f32>, }
@group(0) @binding(2) var<storage, read> fg_points: array<FgQueryPoint>;
@group(0) @binding(3) var<storage, read_write> fg_pointResults: array<FieldProgramSample>;
@group(0) @binding(4) var<storage, read> fieldParams: FpWords;
@group(0) @binding(5) var<storage, read> fieldInputs: FpWords;
@group(0) @binding(6) var<storage, read> gridOutputs: FpWords;

@compute @workgroup_size(64)
fn fg_gatherDirect(@builtin(global_invocation_id) id: vec3<u32>) {
  _ = arrayLength(&fieldParams.data);
  _ = arrayLength(&fieldInputs.data);
  _ = arrayLength(&gridOutputs.data);
  if (id.x >= arrayLength(&fg_points)) { return; }
  let v = fp_art(fg_points[id.x].position);
  fg_pointResults[id.x] = fg_project(
    FieldProgramSample(v.components, select(0u, FG_FLAG_NATIVE_VALID, v.valid != 0u && v.margin <= 0.0), fg_sampling.nativeKind),
    fg_sampling);
}`;
/** One point's root value, then each contribution term (scalar), from the contributions code after the display code. */
const contributionsKernel = /* wgsl */ `
@group(0) @binding(0) var<storage, read> fp_samples: array<FieldProgramSample>;
@group(0) @binding(1) var<uniform> fg_sampling: FieldGpuSamplingConfig;
struct FgQueryPoint { position: vec2<f32>, _pad: vec2<f32>, }
@group(0) @binding(2) var<storage, read> fg_points: array<FgQueryPoint>;
@group(0) @binding(3) var<storage, read_write> fg_pointResults: array<FieldProgramSample>;
@group(0) @binding(4) var<storage, read> fieldParams: FpWords;
@group(0) @binding(5) var<storage, read> fieldInputs: FpWords;
@group(0) @binding(6) var<storage, read> gridOutputs: FpWords;

@compute @workgroup_size(1)
fn fg_gatherContributions() {
  _ = arrayLength(&fieldParams.data);
  _ = arrayLength(&fieldInputs.data);
  _ = arrayLength(&gridOutputs.data);
  let r = fp_contributions(fg_points[0].position);
  fg_pointResults[0] = fg_project(
    FieldProgramSample(r.value.components, select(0u, FG_FLAG_NATIVE_VALID, r.value.valid != 0u && r.value.margin <= 0.0), fg_sampling.nativeKind),
    fg_sampling);
  for (var i = 0u; i < fp_contributionCount; i++) {
    let t = r.terms[i];
    fg_pointResults[1u + i] = fg_project(
      FieldProgramSample(t.components, select(0u, FG_FLAG_NATIVE_VALID, t.valid != 0u && t.margin <= 0.0), fg_sampling.nativeKind),
      fg_sampling);
  }
}`;

export const fieldGpuQueryWgsl = `${fieldGpuSamplingWgsl}\n${fieldScalarFrameWgsl}\n${marchingSquaresWgsl}\n${queryKernels}`;

const scalarFinalizerWgsl = `${autoPolicyWgsl}\n${fieldScalarFrameWgsl}
struct FgScalarConfig {
  rule:u32, autoRange:u32, autoLevel:u32, flags:u32,
  fraction:f32, sceneSeconds:f32, attackSeconds:f32, holdSeconds:f32,
  threshold:f32, minimum:f32, maximum:f32, memorySeconds:f32,
  breatheOffset:f32,
}
@group(0) @binding(0) var<storage,read> scalarStatistics:FieldScalarStatistics;
@group(0) @binding(1) var<storage,read_write> scalarState:AutoSceneState;
@group(0) @binding(2) var<storage,read_write> scalarEffective:FieldScalarEffective;
@group(0) @binding(3) var<uniform> scalarConfig:FgScalarConfig;
@compute @workgroup_size(1) fn fg_finalizeScalar() {
  var previous=scalarState;
  var effective=scalarEffective;
  let initialize=(scalarConfig.flags&1u)!=0u;
  let resetMath=(scalarConfig.flags&8u)!=0u;
  let manualBounds=(scalarConfig.flags&2u)!=0u;
  let manualThreshold=(scalarConfig.flags&4u)!=0u;
  if(initialize || resetMath) {
    previous=AutoSceneState();
  }
  if(initialize) {
    effective=FieldScalarEffective(scalarConfig.threshold,scalarConfig.minimum,scalarConfig.maximum,0.0,0.0,0.0,0.0);
  }
  if(manualBounds) { effective.minimum=scalarConfig.minimum; effective.maximum=scalarConfig.maximum; }
  if(manualThreshold) { effective.threshold=scalarConfig.threshold; }
  var bins:array<u32,64>;
  var count=0u;
  for(var i=0u;i<64u;i++) { bins[i]=scalarStatistics.histogram[i]; count+=bins[i]; }
  let usable=scalarStatistics.validCount!=0u && count!=0u;
  let next=auto_advance(previous,bins,scalarStatistics.minimum,scalarStatistics.maximum,usable,
                        scalarConfig.sceneSeconds,scalarConfig.rule,scalarConfig.fraction,
                        scalarConfig.attackSeconds,scalarConfig.holdSeconds,scalarConfig.memorySeconds);
  scalarState=next;
  if(usable) {
    effective.fieldMinimum=next.math.fieldMinimum; effective.fieldMaximum=next.math.fieldMaximum;
    if(scalarConfig.autoRange!=0u && !manualBounds) {
      effective.minimum=next.math.minimum; effective.maximum=next.math.maximum;
    }
    if(scalarConfig.autoLevel!=0u && !manualThreshold) { effective.threshold=next.math.level; }
  }
  effective.threshold=clamp(effective.threshold,effective.minimum,effective.maximum);
  effective.step=auto_step(effective.maximum-effective.minimum);
  // The sweep never feeds back: Auto and the stored threshold stay the centre.
  effective.level=clamp(effective.threshold+scalarConfig.breatheOffset*(effective.maximum-effective.minimum)*0.5,effective.minimum,effective.maximum);
  scalarEffective=effective;
}`;

/** Projection is requested per query; native root publications stay selection-free. */
export type FieldGpuQueryInput = Readonly<{
  root: FieldGpuRootSpan;
  selection: FieldSelectionShape;
  referencePhase?: number;
}>;
export type FieldGpuScalarFrameIdentity = Readonly<{
  /** The view's scalar channel (`scalarChannelKey`) the frame belongs to. */
  channel: string;
  generation: FieldGeneration;
  time: number;
  output: FieldRef<ScalarSelection>;
  latticeId: number;
  policyRevision: number;
}>;
/** Query-owned read-only loan of the frame's buffers, valid until the frame is released. */
export type FieldGpuScalarFrame = Readonly<{
  input: FieldGpuQueryInput;
  effective: GPUBuffer;
  statistics: GPUBuffer;
  revision: number;
  identity: FieldGpuScalarFrameIdentity;
}>;
declare const scalarPolicyBrand: unique symbol;
/** Query-owned dormant effective/EMA state, without a field input or statistics loan. */
export type FieldGpuScalarPolicyState = Readonly<{ [scalarPolicyBrand]: true }>;
export type FieldGpuScalarFrameConfig = Readonly<{
  rule: AutoThresholdRule;
  autoRange: boolean;
  autoLevel: boolean;
  fraction: number;
  /** Scene time this update covers; it stretches with Speed and is zero when paused. */
  sceneSeconds: number;
  /** Ease toward a new range or level. */
  attackSeconds: number;
  /** Keep a new extreme of the range this long before letting go. */
  holdSeconds: number;
  /** Let the range go, and the level's histogram age out, over this long; 0 follows each moment. */
  memorySeconds: number;
  /** Breathe's share of half the range to sweep the drawn level by, -1..1; 0 draws the threshold. */
  breatheOffset?: number;
  /** Admitted fallback settings; applied on initialization or explicit patch. */
  threshold: number;
  bounds: Readonly<{ min: number; max: number }>;
  /** Reset observation math, preserving existing effective channels unless explicitly patched. */
  reset?: boolean;
  applyManualBounds?: boolean;
  applyManualThreshold?: boolean;
}>;
declare const scalarCaptureBrand: unique symbol;
export type FieldGpuScalarFrameCapture = Readonly<{
  [scalarCaptureBrand]: true;
  identity: FieldGpuScalarFrameIdentity;
  revision: number;
  byteLength: 44 | 300;
}>;
declare const samplesCaptureBrand: unique symbol;
export type FieldGpuSamplesCapture = Readonly<{ [samplesCaptureBrand]: true }>;
declare const cellCaptureBrand: unique symbol;
export type FieldGpuCellCapture = Readonly<{ [cellCaptureBrand]: true }>;
declare const gridPeakCaptureBrand: unique symbol;
export type FieldGpuGridPeakCapture = Readonly<{ [gridPeakCaptureBrand]: true }>;
export type FieldGpuGridPeakRegion = Readonly<{
  buffer: GPUBuffer;
  wordOffset: number;
  nodes: readonly [number, number];
  /** Inclusive first column and row followed by width and height, clipped to native node bounds. */
  box: readonly [number, number, number, number];
  /** Affine native cell coordinates to the oriented search window's [0,1]². */
  u: readonly [number, number, number];
  v: readonly [number, number, number];
  separationCells: number;
}>;
export type FieldGpuGridPeak = Readonly<{
  minimum: number;
  maximum: number;
  index: number;
  count: number;
  separatedMaximum: number | null;
}>;
declare const scalarRecordingRingBrand: unique symbol;
export type FieldGpuScalarRecordingRing = Readonly<{ [scalarRecordingRingBrand]: true }>;
declare const scalarRecordingCaptureBrand: unique symbol;
export type FieldGpuScalarRecordingCapture = Readonly<{
  [scalarRecordingCaptureBrand]: true;
  count: number;
}>;
export type FieldGpuCellCapturePolicy =
  | Readonly<{ threshold: number; ambiguity: AmbiguityRule }>
  | Readonly<{ frame: FieldGpuScalarFrame; ambiguity: AmbiguityRule }>;
export type FieldGpuScalarFrameObservation = Readonly<{
  identity: FieldGpuScalarFrameIdentity;
  revision: number;
  effective: Readonly<{
    threshold: number;
    /** The threshold swept by Breathe: what views draw and classify against. Equals `threshold` with Breathe off. */
    level: number;
    bounds: Readonly<{ min: number; max: number }>;
    step: number;
    /** The range Fit field colors use: the remembered field range. Absent until Auto has a usable frame. */
    fieldRange?: Readonly<{ min: number; max: number }>;
  }>;
  statistics: Readonly<{
    available: boolean;
    min?: number;
    max?: number;
    validCount: number;
    unavailableCount: number;
    histogram?: Uint32Array<ArrayBuffer>;
  }>;
}>;
export type FieldGpuPoint = readonly [number, number];
/** The output's display code (defines `fp_art`) with the evaluator's parameter and input buffers it reads. */
export type FieldGpuDirectRead = Readonly<{
  code: string;
  parameters: GPUBuffer;
  inputs?: GPUBuffer;
  /** The session's published grid values, which `grid-sample` reads. */
  gridOutputs?: GPUBuffer;
}>;
/** A direct read plus the display's contributions code (`fp_contributions`) and its term count. */
export type FieldGpuLoopInput = Readonly<{ query: FieldGpuQueryInput; direct: FieldGpuDirectRead }>;
export type FieldGpuLoopRequest = Readonly<{
  plan: LoopProbePlan;
  lattice: Lattice;
  edge: FieldGpuLoopInput;
  derivatives?: readonly [curl: FieldGpuLoopInput, divergence: FieldGpuLoopInput];
}>;
export type FieldGpuLoopTotals = Readonly<{
  edge: readonly [number, number] | null;
  curl: number | null;
  divergence: number | null;
}>;
declare const loopCaptureBrand: unique symbol;
type FieldGpuLoopCapture = Readonly<{ [loopCaptureBrand]: true }>;
export type FieldGpuContributionsRead = FieldGpuDirectRead &
  Readonly<{ contributions: string; count: number }>;
export type FieldGpuQueryStats = Readonly<{
  queryUploadBytes: number;
  parameterUploadBytes: number;
  readbackBytes: number;
  liveBuffers: number;
  livePipelines: number;
}>;
export type FieldGpuCellObservation = Readonly<{
  available: boolean;
  /** The named cell lies outside the grid the view currently spans. */
  offScreen?: true;
  code?: number;
  center?: number;
  connectHigh?: boolean;
  segmentCount?: number;
  corners?: readonly [number, number, number, number];
  segments?: readonly (readonly [FieldGpuPoint, FieldGpuPoint])[];
}>;
export interface FieldWebGpuQueries {
  readonly stats: Readonly<FieldGpuQueryStats>;
  /** Whether a point read of a field with this display code starts without waiting on a compile. */
  readyDirect(code: string): boolean;
  /** Compiles the point read for this display code ahead of the first read; rejects if the driver refuses it. */
  compileDirect(code: string): Promise<void>;
  captureSamples(
    input: FieldGpuQueryInput,
    points: readonly FieldGpuPoint[],
    direct: FieldGpuDirectRead,
  ): Promise<FieldGpuSamplesCapture>;
  /** One point's root value, then each contribution term, from one dispatch; read with readSamplesCapture. */
  captureContributions(
    input: FieldGpuQueryInput,
    point: FieldGpuPoint,
    direct: FieldGpuContributionsRead,
  ): Promise<FieldGpuSamplesCapture>;
  readSamplesCapture(capture: FieldGpuSamplesCapture): Promise<readonly FieldGpuSample[]>;
  captureCell(
    input: FieldGpuQueryInput,
    cell: readonly [number, number],
    policy: FieldGpuCellCapturePolicy,
  ): Promise<FieldGpuCellCapture>;
  readCellCapture(
    capture: FieldGpuCellCapture,
  ): Promise<Readonly<{ observation: FieldGpuCellObservation; threshold: number }>>;
  captureGridPeak(region: FieldGpuGridPeakRegion): Promise<FieldGpuGridPeakCapture>;
  readGridPeak(capture: FieldGpuGridPeakCapture): Promise<FieldGpuGridPeak | null>;
  captureLoop(request: FieldGpuLoopRequest): Promise<FieldGpuLoopCapture>;
  readLoop(capture: FieldGpuLoopCapture): Promise<FieldGpuLoopTotals>;
  createScalarRecordingRing(): Promise<FieldGpuScalarRecordingRing>;
  /** Returns false without dispatching when all512 unread slots are occupied. */
  appendScalarRecordingPoint(
    ring: FieldGpuScalarRecordingRing,
    input: FieldGpuQueryInput,
    point: FieldGpuPoint,
    direct: FieldGpuDirectRead,
  ): Promise<boolean>;
  /** Copies all unread samples to independent staging and releases those ring slots. */
  captureScalarRecording(ring: FieldGpuScalarRecordingRing): Promise<FieldGpuScalarRecordingCapture>;
  readScalarRecordingCapture(capture: FieldGpuScalarRecordingCapture): Promise<readonly FieldGpuSample[]>;
  /** Drops unread samples without staging them; active captures must be read first. */
  discardScalarRecordingRing(ring: FieldGpuScalarRecordingRing): void;
  /** Requires all unread ring slots to have been captured; captured staging survives retirement. */
  retireScalarRecordingRing(ring: FieldGpuScalarRecordingRing): void;
  /**
   * Analyses the field and advances the policy in place. A prior frame or dormant state carries
   * effective channels and EMA forward and is consumed; without one the frame starts from the config.
   */
  prepareScalarFrame(
    input: FieldGpuQueryInput,
    config: FieldGpuScalarFrameConfig,
    identity: FieldGpuScalarFrameIdentity,
    prior?: FieldGpuScalarFrame | FieldGpuScalarPolicyState,
    recoverable?: boolean,
  ): Promise<Readonly<{ submit(): FieldGpuScalarFrame; release(): void }>>;
  updateScalarFrame(
    input: FieldGpuQueryInput,
    config: FieldGpuScalarFrameConfig,
    identity: FieldGpuScalarFrameIdentity,
    prior?: FieldGpuScalarFrame | FieldGpuScalarPolicyState,
  ): Promise<FieldGpuScalarFrame>;
  releaseScalarFrame(frame: FieldGpuScalarFrame): void;
  detachScalarPolicy(frame: FieldGpuScalarFrame): FieldGpuScalarPolicyState;
  releaseScalarPolicy(state: FieldGpuScalarPolicyState): void;
  captureScalarFrame(frame: FieldGpuScalarFrame, histogram?: boolean): Promise<FieldGpuScalarFrameCapture>;
  /** Mapping owns independent staging and never holds WebGpuContext.run. */
  readCapture(capture: FieldGpuScalarFrameCapture): Promise<FieldGpuScalarFrameObservation>;
  dispose(): void;
}

const ambiguityValue = (value: AmbiguityRule) => ambiguityRules.indexOf(value);
const f32Finite = (value: number) =>
  Number.isFinite(value) && Number.isFinite(Math.fround(value)) && (value === 0 || Math.fround(value) !== 0);
/** Field writes land in place, so callers check this before evaluating; a later refusal would show the refused field. */
export function validateScalarFrameConfig(config: FieldGpuScalarFrameConfig) {
  if (
    !['otsu', 'relative', 'zero'].includes(config.rule) ||
    typeof config.autoRange !== 'boolean' ||
    typeof config.autoLevel !== 'boolean' ||
    ![
      config.fraction,
      config.sceneSeconds,
      config.attackSeconds,
      config.holdSeconds,
      config.memorySeconds,
      config.threshold,
      config.breatheOffset ?? 0,
      config.bounds?.min,
      config.bounds?.max,
    ].every(f32Finite) ||
    config.fraction < 0 ||
    config.fraction > 1 ||
    Math.abs(config.breatheOffset ?? 0) > 1 ||
    config.sceneSeconds < 0 ||
    config.attackSeconds < 0 ||
    config.attackSeconds > maxAttackSeconds ||
    config.holdSeconds < 0 ||
    config.holdSeconds > maxHoldSeconds ||
    config.memorySeconds < 0 ||
    config.memorySeconds > maxMemorySeconds ||
    Math.fround(config.bounds.min) >= Math.fround(config.bounds.max) ||
    !Number.isFinite(Math.fround(Math.fround(config.bounds.max) - Math.fround(config.bounds.min))) ||
    [config.reset, config.applyManualBounds, config.applyManualThreshold].some(
      (value) => value !== undefined && typeof value !== 'boolean',
    )
  ) {
    throw Error('Invalid scalar frame policy controls');
  }
}
function decodeCellObservation(bytes: ArrayBuffer): FieldGpuCellObservation {
  if (bytes.byteLength !== 80) {
    throw Error('GPU field cell capture returned an invalid byte length');
  }
  const view = new DataView(bytes),
    flags = view.getUint32(0, true);
  if ((flags & FIELD_GPU_SAMPLE_ABI.nativeValid) === 0) {
    return Object.freeze({ available: false });
  }
  const vector = (offset: number): FieldGpuPoint => [
    view.getFloat32(offset, true),
    view.getFloat32(offset + 4, true),
  ];
  const segmentCount = view.getUint32(12, true),
    segments =
      segmentCount === 0
        ? []
        : segmentCount === 1
          ? [[vector(48), vector(56)] as const]
          : [[vector(48), vector(56)] as const, [vector(64), vector(72)] as const];
  return Object.freeze({
    available: true,
    code: view.getUint32(4, true),
    center: view.getFloat32(16, true),
    connectHigh: view.getUint32(8, true) !== 0,
    segmentCount,
    corners: [32, 36, 40, 44].map((offset) => view.getFloat32(offset, true)) as unknown as readonly [
      number,
      number,
      number,
      number,
    ],
    segments: Object.freeze(segments),
  });
}
type QueryBuffer = GPUBuffer | Buffer;
const rawBuffer = (buffer: QueryBuffer): GPUBuffer => (buffer instanceof Buffer ? buffer.gpu : buffer);
type ScalarBundle = { effective: Buffer; statistics: Buffer; state: Buffer; retired: boolean };
type DormantScalarPolicy = { effective: Buffer; state: Buffer; retired: boolean };
type QueryCapture = {
  buffer?: GPUBuffer;
  byteLength: number;
  kind: 'scalar-frame' | 'samples' | 'cell' | 'recording' | 'grid-peak' | 'loop';
  reading: boolean;
  sampleCount?: number;
  outputKind?: FieldGpuSampleKind;
};
type RecordingRingState = {
  samples: Buffer;
  scratch: Buffer;
  point: Buffer;
  sampling: Buffer;
  cursor: number;
  unread: number;
  capture?: object;
  retired: boolean;
};

const directSource = (code: string) => `${code}\n${fieldProgramSampleWgsl}\n${samplingWgsl}\n${directKernel}`;

export async function createFieldWebGpuQueries(context: WebGpuContext): Promise<FieldWebGpuQueries> {
  context.assertIdle();
  const gpu = context.device.gpu,
    device = context.device;
  const buffers = new Set<Buffer>(),
    pipelines = new Map<string, GPUComputePipeline>();
  let emptyInputs: Buffer | undefined;
  const scalarFrames = new WeakMap<FieldGpuScalarFrame, ScalarBundle>(),
    scalarPolicies = new WeakMap<FieldGpuScalarPolicyState, DormantScalarPolicy>(),
    captures = new Map<object, QueryCapture>(),
    recordingRings = new Map<FieldGpuScalarRecordingRing, RecordingRingState>();
  let scalarRevision = 0;
  const stats: {
    queryUploadBytes: number;
    parameterUploadBytes: number;
    readbackBytes: number;
    liveBuffers: number;
    livePipelines: number;
  } = { queryUploadBytes: 0, parameterUploadBytes: 0, readbackBytes: 0, liveBuffers: 0, livePipelines: 0 };
  let disposed = false,
    cleaned = false;
  const cleanup = () => {
    if (cleaned) {
      return;
    }
    cleaned = true;
    for (const buffer of buffers) {
      drop(buffer);
    }
    for (const capture of captures.keys()) {
      dropCapture(capture);
    }
    recordingRings.clear();
    pipelines.clear();
    directPipelines.clear();
    contributionPipelines.clear();
    loopPipelines.clear();
    drop(loopGeometry?.buffer);
    loopGeometry = undefined;
    emptyInputs?.destroy();
  };
  const removeDisposeHook = context.onDispose(cleanup);

  function alive() {
    if (disposed) {
      throw Error('Field GPU query adapter disposed');
    }
    context.assertAlive();
  }
  function makeBuffer(
    size: number,
    usage: readonly ('storage' | 'copy_src' | 'copy_dst' | 'uniform')[],
  ): Buffer {
    const buffer = device.createBuffer({ size, usage });
    buffers.add(buffer);
    stats.liveBuffers++;
    return buffer;
  }
  function drop(buffer: Buffer | undefined) {
    if (buffer && buffers.delete(buffer)) {
      buffer.destroy();
      stats.liveBuffers--;
    }
  }
  function validateSpan(input: FieldGpuQueryInput): FieldGpuSamplingPreparation {
    if (
      !input?.root?.buffer ||
      !Number.isSafeInteger(input.root.buffer.size) ||
      typeof input.root.buffer.destroy !== 'function'
    ) {
      throw Error('Invalid native field root span');
    }
    return prepareFieldGpuSampling(input);
  }
  function bindGroup(
    pipeline: GPUComputePipeline,
    entries: readonly { binding: number; buffer: QueryBuffer; offset?: number; size?: number }[],
  ) {
    return gpu.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: entries.map((entry) => ({
        binding: entry.binding,
        resource: {
          buffer: rawBuffer(entry.buffer),
          ...(entry.offset === undefined ? {} : { offset: entry.offset }),
          ...(entry.size === undefined ? {} : { size: entry.size }),
        },
      })),
    });
  }
  async function compile(entryPoint: string, code = fieldGpuQueryWgsl): Promise<GPUComputePipeline> {
    const module = device.createShader(code);
    const messages = (await module.gpu.getCompilationInfo()).messages.filter(
      (message) => message.type === 'error',
    );
    if (messages.length) {
      throw Error(
        `Field GPU query WGSL rejected: ${messages.map((message) => `${message.lineNum}:${message.linePos} ${message.message}`).join('; ')}`,
      );
    }
    const pipeline = await gpu.createComputePipelineAsync({
      layout: 'auto',
      compute: { module: module.gpu, entryPoint },
    });
    return pipeline;
  }
  /** Compiled once per display code, which changes only with the field's structure; the newest are kept. */
  const programPipelines = (entry: string) =>
    createPipelineCache((source) => compile(entry, pruneWgsl(source, [entry])), programCacheLimit);
  const directPipelines = programPipelines('fg_gatherDirect'),
    contributionPipelines = programPipelines('fg_gatherContributions'),
    loopPipelines = programPipelines('loop_accumulate');
  let loopGeometry: { plan: LoopProbePlan; buffer: Buffer } | undefined;
  const directPipeline = (code: string, contributions?: string) =>
    contributions === undefined
      ? directPipelines.get(directSource(code))
      : contributionPipelines.get(
          `${code}\n${contributions}\n${fieldProgramSampleWgsl}\n${samplingWgsl}\n${contributionsKernel}`,
        );
  function directEntries(direct: FieldGpuDirectRead): DispatchEntry[] {
    emptyInputs ??= device.createBuffer({ size: 16, usage: ['storage'] });
    return [
      { binding: 4, buffer: direct.parameters },
      { binding: 5, buffer: direct.inputs ?? emptyInputs },
      { binding: 6, buffer: direct.gridOutputs ?? emptyInputs },
    ];
  }
  try {
    await context.run(async () => {
      for (const [name, entry] of [
        ['cell', 'fg_inspectCell'],
        ['summary-first', 'fg_summaryFirst'],
        ['summary-reduce', 'fg_summaryReduce'],
        ['summary-histogram', 'fg_summaryHistogram'],
      ] as const) {
        pipelines.set(name, await compile(entry));
      }
    });
  } catch (error) {
    disposed = true;
    removeDisposeHook();
    cleanup();
    throw error;
  }

  function uniform(words: Uint32Array<ArrayBuffer>, copySource = false) {
    const buffer = makeBuffer(words.byteLength, [
      'uniform',
      'copy_dst',
      ...(copySource ? (['copy_src'] as const) : []),
    ]);
    try {
      buffer.write(words);
      stats.parameterUploadBytes += words.byteLength;
      return buffer;
    } catch (error) {
      drop(buffer);
      throw error;
    }
  }
  function trackUpload(
    size: number,
    usage: readonly ('storage' | 'copy_src' | 'copy_dst' | 'uniform')[],
    data: ArrayBufferView<ArrayBuffer>,
  ) {
    const buffer = makeBuffer(size, usage);
    try {
      buffer.write(data);
      stats.queryUploadBytes += data.byteLength;
      return buffer;
    } catch (error) {
      drop(buffer);
      throw error;
    }
  }
  type DispatchEntry = { binding: number; buffer: QueryBuffer; offset?: number; size?: number };
  function encodeDispatch(
    encoder: GPUCommandEncoder,
    pipeline: GPUComputePipeline,
    entries: readonly DispatchEntry[],
    workgroups: number,
    label = 'query.observation',
  ) {
    const pass = encoder.beginComputePass({
      timestampWrites: context.profiling.timestampWrites(encoder, label),
    });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bindGroup(pipeline, entries));
    if (workgroups > 0) {
      pass.dispatchWorkgroups(workgroups);
    }
    pass.end();
  }
  type SummaryDispatch = readonly [GPUComputePipeline, GPUBindGroup, number, string];
  function encodePrepared(encoder: GPUCommandEncoder, [pipeline, group, workgroups, label]: SummaryDispatch) {
    const pass = encoder.beginComputePass({
      timestampWrites: context.profiling.timestampWrites(encoder, label),
    });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(workgroups);
    pass.end();
  }
  const prepareDispatch = (
    pipeline: GPUComputePipeline,
    entries: readonly DispatchEntry[],
    groups: number,
    label: string,
  ): SummaryDispatch => [pipeline, bindGroup(pipeline, entries), groups, label];

  function reserveSummary(input: FieldGpuQueryInput, prepared: FieldGpuSamplingPreparation, output: Buffer) {
    const owned: Buffer[] = [];
    const writes: { buffer: Buffer; words: Uint32Array<ArrayBuffer> }[] = [];
    const plan = (...args: Parameters<typeof prepareDispatch>) => args;
    const own = (value: Buffer) => {
      owned.push(value);
      return value;
    };
    const release = () => owned.splice(0).forEach(drop);
    const temporary = (size: number) => own(makeBuffer(size, ['storage', 'copy_src', 'copy_dst']));
    const control = (words: Uint32Array<ArrayBuffer>) => {
      const buffer = own(makeBuffer(words.byteLength, ['uniform', 'copy_dst']));
      writes.push({ buffer, words });
      return buffer;
    };
    try {
      const config = control(prepared.uniformWords);
      let count = Math.ceil((input.root.lattice.nx * input.root.lattice.ny) / 64),
        partial = temporary(count * 20);
      const passes = [
        plan(
          pipelines.get('summary-first')!,
          [
            { binding: 0, buffer: input.root.buffer },
            { binding: 1, buffer: config },
            { binding: 7, buffer: partial },
          ],
          count,
          'query.reduce',
        ),
      ];
      while (count > 1) {
        const previous = partial;
        const configuration = control(Uint32Array.of(count, 0, 0, 0));
        count = Math.ceil(count / 64);
        partial = temporary(count * 20);
        passes.push(
          plan(
            pipelines.get('summary-reduce')!,
            [
              { binding: 6, buffer: previous },
              { binding: 7, buffer: partial },
              { binding: 9, buffer: configuration },
            ],
            count,
            'query.reduce',
          ),
        );
      }
      const bins = temporary(256);
      passes.push(
        plan(
          pipelines.get('summary-histogram')!,
          [
            { binding: 0, buffer: input.root.buffer },
            { binding: 1, buffer: config },
            { binding: 6, buffer: partial },
            { binding: 8, buffer: bins },
          ],
          Math.ceil(Math.min(input.root.lattice.nx, FIELD_GPU_QUERY_LIMITS.histogramSide) ** 2 / 64),
          'query.histogram',
        ),
        plan(
          pipelines.get('pack-summary')!,
          [
            { binding: 6, buffer: partial },
            { binding: 8, buffer: bins },
            { binding: 10, buffer: output },
          ],
          1,
          'query.reduce',
        ),
      );
      return {
        prepare() {
          for (const { buffer, words } of writes) {
            buffer.write(words);
            stats.parameterUploadBytes += words.byteLength;
          }
          const dispatches = passes.map((args) => prepareDispatch(...args));
          return (encoder: GPUCommandEncoder) => {
            encoder.clearBuffer(bins.gpu);
            dispatches.forEach((pass) => encodePrepared(encoder, pass));
          };
        },
        release,
      };
    } catch (error) {
      release();
      throw error;
    }
  }

  function frameBundle(frame: FieldGpuScalarFrame): ScalarBundle {
    alive();
    const bundle = scalarFrames.get(frame);
    if (!bundle || bundle.retired) {
      throw Error('Stale or wrong-owner scalar frame loan');
    }
    return bundle;
  }
  function retireScalar(bundle: ScalarBundle | DormantScalarPolicy) {
    bundle.retired = true;
    drop(bundle.effective);
    if ('statistics' in bundle) {
      drop(bundle.statistics);
    }
    drop(bundle.state);
  }
  function dormantPolicy(token: FieldGpuScalarPolicyState): DormantScalarPolicy {
    alive();
    const policy = scalarPolicies.get(token);
    if (!policy || policy.retired) {
      throw Error('Stale or wrong-owner scalar policy state');
    }
    return policy;
  }
  function dropCapture(token: object) {
    const capture = captures.get(token);
    if (capture) {
      captures.delete(token);
      capture.buffer?.destroy();
      if (capture.buffer) {
        stats.liveBuffers--;
      }
    }
  }
  async function mapCaptureBytes(token: object, kind: QueryCapture['kind']): Promise<ArrayBuffer> {
    alive();
    const capture = captures.get(token);
    if (!capture || capture.kind !== kind || capture.reading) {
      throw Error('Stale, reading or wrong-owner GPU capture');
    }
    capture.reading = true;
    try {
      if (!capture.buffer) {
        return new ArrayBuffer(0);
      }
      await capture.buffer.mapAsync(1);
      alive();
      const bytes = capture.buffer.getMappedRange().slice(0);
      capture.buffer.unmap();
      stats.readbackBytes += bytes.byteLength;
      return bytes;
    } finally {
      if (capture.buffer?.mapState === 'mapped') {
        capture.buffer.unmap();
      }
      dropCapture(token);
    }
  }
  function snapshotScalar(
    input: FieldGpuQueryInput,
    config: FieldGpuScalarFrameConfig,
    identity: FieldGpuScalarFrameIdentity,
  ) {
    const prepared = validateSpan(input);
    validateFieldRef(identity.output);
    if (
      !prepared.scalar ||
      kindOf(identity.output) !== 'scalar' ||
      outputName(identity.output) !== outputName(input.selection) ||
      identity.output.derive?.[0].op !==
        ('projection' in input.selection ? input.selection.projection : undefined) ||
      (identity.output.derive?.[0].op === 'signed-amplitude' &&
        identity.output.derive[0].referencePhase !== (input.referencePhase ?? 0))
    ) {
      throw Error('Scalar frame identity must match its selected scalar query');
    }
    if (
      ![
        identity.generation.session,
        identity.generation.document,
        identity.generation.update,
        identity.latticeId,
        identity.policyRevision,
      ].every((value) => Number.isSafeInteger(value) && value >= 0) ||
      !Number.isFinite(identity.time) ||
      identity.time < 0
    ) {
      throw Error('Invalid scalar frame identity');
    }
    validateScalarFrameConfig(config);
    const copiedIdentity: FieldGpuScalarFrameIdentity = Object.freeze({
      ...identity,
      generation: Object.freeze({ ...identity.generation }),
      output: Object.freeze({
        ...identity.output,
        ...(identity.output.derive ? { derive: Object.freeze([{ ...identity.output.derive[0] }]) } : {}),
      }) as FieldRef<ScalarSelection>,
    });
    return {
      prepared,
      input: Object.freeze({ ...input, selection: Object.freeze({ ...input.selection }) }),
      config: { ...config, bounds: { ...config.bounds } },
      identity: copiedIdentity,
    };
  }
  const scalarConfigWords = (config: FieldGpuScalarFrameConfig, initialize: boolean) => {
    const words = new Uint32Array(13),
      floats = new Float32Array(words.buffer);
    words.set([
      ['otsu', 'relative', 'zero'].indexOf(config.rule),
      Number(config.autoRange),
      Number(config.autoLevel),
      (initialize ? 1 : 0) |
        (config.reset ? 8 : 0) |
        (config.applyManualBounds ? 2 : 0) |
        (config.applyManualThreshold ? 4 : 0),
    ]);
    floats.set(
      [
        config.fraction,
        config.sceneSeconds,
        config.attackSeconds,
        config.holdSeconds,
        config.threshold,
        config.bounds.min,
        config.bounds.max,
        config.memorySeconds,
        config.breatheOffset ?? 0,
      ],
      4,
    );
    return words;
  };
  async function reserveScalarFrame(
    input: FieldGpuQueryInput,
    config: FieldGpuScalarFrameConfig,
    identity: FieldGpuScalarFrameIdentity,
    prior: FieldGpuScalarFrame | FieldGpuScalarPolicyState | undefined,
    recoverable: boolean,
  ) {
    alive();
    const snapshot = snapshotScalar(input, config, identity);
    if (!pipelines.has('scalar-finalize')) {
      pipelines.set('scalar-finalize', await compile('fg_finalizeScalar', scalarFinalizerWgsl));
    }
    if (!pipelines.has('pack-summary')) {
      pipelines.set('pack-summary', await compile('fg_packSummary'));
    }
    const dormant =
      prior && scalarPolicies.has(prior as FieldGpuScalarPolicyState)
        ? dormantPolicy(prior as FieldGpuScalarPolicyState)
        : undefined;
    const allocated: Buffer[] = [];
    const allocate = (size: number) => {
      const buffer = makeBuffer(size, ['storage', 'copy_src', 'copy_dst']);
      allocated.push(buffer);
      return buffer;
    };
    let control: Buffer | undefined, summary: ReturnType<typeof reserveSummary> | undefined;
    const release = () => {
      drop(control);
      summary?.release();
      allocated.splice(0).forEach(drop);
    };
    try {
      const reserve = () => {
        const abi = FIELD_GPU_SCALAR_FRAME_ABI;
        const bundle: ScalarBundle = dormant
          ? {
              effective: dormant.effective,
              state: dormant.state,
              statistics: allocate(abi.statisticsBytes),
              retired: false,
            }
          : prior
            ? frameBundle(prior as FieldGpuScalarFrame)
            : {
                effective: allocate(abi.effectiveBytes),
                statistics: allocate(abi.statisticsBytes),
                state: allocate(abi.stateBytes),
                retired: false,
              };
        summary = reserveSummary(snapshot.input, snapshot.prepared, bundle.statistics);
        const words = scalarConfigWords(snapshot.config, !prior);
        control = makeBuffer(words.byteLength, ['uniform', 'copy_dst']);
        return { bundle, words };
      };
      if (recoverable) {
        gpu.pushErrorScope('out-of-memory');
      }
      let planned: ReturnType<typeof reserve>;
      let failed: GPUError | null = null;
      try {
        planned = reserve();
      } finally {
        if (recoverable) {
          failed = await gpu.popErrorScope();
        }
      }
      if (failed) {
        throw Error(`Scalar analysis buffers could not be reserved: ${failed.message}`);
      }
      const { bundle, words } = planned;
      control!.write(words);
      stats.parameterUploadBytes += words.byteLength;
      const encodeSummary = summary!.prepare();
      const finalize = prepareDispatch(
        pipelines.get('scalar-finalize')!,
        [
          { binding: 0, buffer: bundle.statistics },
          { binding: 1, buffer: bundle.state },
          { binding: 2, buffer: bundle.effective },
          { binding: 3, buffer: control! },
        ],
        1,
        'query.auto',
      );
      return {
        submit() {
          alive();
          const encoder = gpu.createCommandEncoder();
          encodeSummary(encoder);
          encodePrepared(encoder, finalize);
          context.submit(encoder);
          if (dormant) {
            dormant.retired = true;
          }
          const loan = Object.freeze({
            input: snapshot.input,
            identity: snapshot.identity,
            effective: bundle.effective.gpu,
            statistics: bundle.statistics.gpu,
            revision: ++scalarRevision,
          });
          scalarFrames.set(loan, bundle);
          allocated.length = 0;
          return loan;
        },
        release,
      };
    } catch (error) {
      release();
      throw error;
    }
  }
  function sampleChunkCapacity(): number {
    const bytesPerSample = FIELD_GPU_SAMPLE_ABI.sampleStrideBytes,
      alignment = device.limits.minStorageBufferOffsetAlignment,
      divisor = (a: number, b: number): number => (b === 0 ? a : divisor(b, a % b)),
      alignmentSamples = alignment / divisor(alignment, bytesPerSample),
      bindingSamples = Math.floor(device.limits.maxStorageBufferBindingSize / bytesPerSample),
      capacity = Math.min(FIELD_GPU_QUERY_LIMITS.points, bindingSamples),
      alignedCapacity = Math.floor(capacity / alignmentSamples) * alignmentSamples;
    if (
      alignedCapacity < 1 ||
      Math.ceil(alignedCapacity / 64) > device.limits.maxComputeWorkgroupsPerDimension
    ) {
      throw Error('WebGPU device limits cannot bind a bounded field sample query chunk');
    }
    return alignedCapacity;
  }

  function validatePoints(points: readonly FieldGpuPoint[]) {
    if (
      !Array.isArray(points) ||
      Array.from(points).some(
        (point) => !Array.isArray(point) || point.length !== 2 || !Array.from(point).every(f32Finite),
      )
    ) {
      throw Error('Sample capture requires finite world points');
    }
  }
  /** Uploads the points, lets `encode` dispatch into an output of `sampleCount` samples and stages it for readSamplesCapture. */
  async function capturePointSamples(
    prepared: FieldGpuSamplingPreparation,
    points: readonly FieldGpuPoint[],
    sampleCount: number,
    pipelineFor: () => Promise<GPUComputePipeline>,
    encode: (
      encoder: GPUCommandEncoder,
      pipeline: GPUComputePipeline,
      buffers: Readonly<{ sampling: Buffer; points: Buffer; output: Buffer }>,
    ) => void,
  ): Promise<FieldGpuSamplesCapture> {
    const token = Object.freeze({}) as FieldGpuSamplesCapture,
      byteLength = sampleCount * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes,
      pointBytes = points.length * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes;
    if (!sampleCount) {
      captures.set(token, {
        byteLength: 0,
        kind: 'samples',
        reading: false,
        sampleCount,
        outputKind: prepared.outputKind,
      });
      return token;
    }
    if (byteLength > device.limits.maxBufferSize || pointBytes > device.limits.maxBufferSize) {
      throw Error('Sample capture exceeds the device maximum buffer size');
    }
    let sampling: Buffer | undefined, pointBuffer: Buffer | undefined, output: Buffer | undefined;
    try {
      const pipeline = await pipelineFor();
      sampling = uniform(prepared.uniformWords);
      const pointWords = new Float32Array(pointBytes / 4);
      points.forEach((point, index) => {
        pointWords[index * 4] = Math.fround(point[0]);
        pointWords[index * 4 + 1] = Math.fround(point[1]);
      });
      pointBuffer = trackUpload(pointBytes, ['storage', 'copy_dst'], pointWords);
      output = makeBuffer(byteLength, ['storage', 'copy_src']);
      await context.run(async () => {
        const staging = gpu.createBuffer({ size: byteLength, usage: 0x08 | 0x01 });
        captures.set(token, {
          buffer: staging,
          byteLength,
          kind: 'samples',
          reading: false,
          sampleCount,
          outputKind: prepared.outputKind,
        });
        stats.liveBuffers++;
        const encoder = gpu.createCommandEncoder();
        encode(encoder, pipeline, { sampling: sampling!, points: pointBuffer!, output: output! });
        encoder.copyBufferToBuffer(output!.gpu, 0, staging, 0, byteLength);
        context.submit(encoder);
      });
      alive();
      return token;
    } catch (error) {
      dropCapture(token);
      throw error;
    } finally {
      drop(output);
      drop(pointBuffer);
      drop(sampling);
    }
  }

  async function captureGridPeak(region: FieldGpuGridPeakRegion): Promise<FieldGpuGridPeakCapture> {
    alive();
    const {
      buffer,
      wordOffset,
      nodes: [nx, ny],
      box: [x, y, width, height],
      u,
      v,
      separationCells,
    } = region;
    const endWord = wordOffset + nx * ny;
    const separationSquared = Math.fround(separationCells ** 2);
    if (
      ![nx, ny, wordOffset, x, y, width, height, endWord].every(Number.isSafeInteger) ||
      nx < 1 ||
      ny < 1 ||
      wordOffset < 0 ||
      x < 0 ||
      y < 0 ||
      width < 1 ||
      height < 1 ||
      x + width > nx ||
      y + height > ny ||
      endWord > 0xffffffff ||
      endWord * 4 > buffer.size ||
      ![...u, ...v, separationSquared].every(f32Finite) ||
      separationCells <= 0
    ) {
      throw Error('Invalid native grid peak region');
    }
    const groups = Math.min(128, Math.ceil((width * height) / 64));
    const words = new Uint32Array(20),
      floats = new Float32Array(words.buffer);
    words.set([nx, ny, wordOffset, groups, x, y, width, height]);
    floats.set(u, 8);
    floats.set(v, 12);
    floats[16] = separationSquared;

    const token = Object.freeze({}) as FieldGpuGridPeakCapture;
    const owned: Buffer[] = [];
    try {
      await context.run(async () => {
        for (const entry of ['grid_peak_scan', 'grid_peak_collect'] as const) {
          if (!pipelines.has(entry)) {
            pipelines.set(entry, await compile(entry, gridPeakWgsl));
          }
        }
        const primary = uniform(words);
        owned.push(primary);
        floats[17] = 1;
        const alternate = uniform(words);
        owned.push(alternate);
        const partial = makeBuffer(groups * 16, ['storage']);
        owned.push(partial);
        const output = makeBuffer(32, ['storage', 'copy_src']);
        owned.push(output);

        const staging = gpu.createBuffer({ size: 32, usage: 0x08 | 0x01 });
        captures.set(token, { buffer: staging, byteLength: 32, kind: 'grid-peak', reading: false });
        stats.liveBuffers++;
        const encoder = gpu.createCommandEncoder();
        for (const config of [primary, alternate]) {
          const entries = [
            { binding: 1, buffer: config },
            { binding: 2, buffer: partial },
            { binding: 3, buffer: output },
          ];
          encodeDispatch(
            encoder,
            pipelines.get('grid_peak_scan')!,
            [{ binding: 0, buffer }, ...entries],
            groups,
            'query.reduce',
          );
          encodeDispatch(encoder, pipelines.get('grid_peak_collect')!, entries, 1, 'query.reduce');
        }
        encoder.copyBufferToBuffer(output.gpu, 0, staging, 0, 32);
        context.submit(encoder);
      });
      alive();
      return token;
    } catch (error) {
      dropCapture(token);
      throw error;
    } finally {
      owned.forEach(drop);
    }
  }

  async function readGridPeak(capture: FieldGpuGridPeakCapture): Promise<FieldGpuGridPeak | null> {
    const bytes = await mapCaptureBytes(capture, 'grid-peak');
    const floats = new Float32Array(bytes),
      words = new Uint32Array(bytes);
    return words[3] === 0
      ? null
      : {
          minimum: floats[0],
          maximum: floats[1],
          index: words[2],
          count: words[3],
          separatedMaximum: words[7] ? floats[5] : null,
        };
  }

  const loopCollectWgsl = /* wgsl */ `
@group(0) @binding(0) var<storage, read> partial: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read_write> output: array<vec4<f32>>;
@compute @workgroup_size(1)
fn loop_collect(@builtin(global_invocation_id) id: vec3<u32>) {
  let groups = arrayLength(&partial) / 3u;
  var sum = vec4<f32>(0.0);
  for (var group = 0u; group < groups; group++) {
    sum += partial[id.x * groups + group];
  }
  output[id.x] = sum;
}`;

  async function captureLoop({
    plan,
    lattice,
    edge,
    derivatives,
  }: FieldGpuLoopRequest): Promise<FieldGpuLoopCapture> {
    alive();
    const token = Object.freeze({}) as FieldGpuLoopCapture;
    const edgeWords = plan.edge?.length ?? 0,
      spanWords = plan.area?.spans.length ?? 0,
      partialWords = plan.area?.boundary.length ?? 0,
      edgeCount = edgeWords / (derivatives ? 4 : 2),
      spans = spanWords / 3,
      partials = partialWords / 3;
    const groups = Math.max(1, Math.min(64, Math.max(spans, Math.ceil((edgeCount + partials) / 64))));
    const jobs = [
      ...(edgeCount ? [{ field: edge, slot: 0, mode: derivatives ? 1 : 0 }] : []),
      ...(derivatives && plan.area ? derivatives.map((field, i) => ({ field, slot: i + 1, mode: 2 })) : []),
    ];
    const owned: Buffer[] = [];
    try {
      const prepared = await Promise.all(
        jobs.map(async (job) => ({
          ...job,
          pipeline: await loopPipelines.get(
            `${job.field.direct.code}
${fieldProgramSampleWgsl}
${samplingWgsl}
${loopProbeWgsl}`,
          ),
          sampling: validateSpan(job.field.query),
        })),
      );
      await context.run(async () => {
        if (loopGeometry?.plan !== plan) {
          const words = new Uint32Array(Math.max(1, edgeWords + spanWords + partialWords));
          if (plan.edge) {
            words.set(new Uint32Array(plan.edge.buffer, plan.edge.byteOffset, edgeWords));
          }
          if (plan.area) {
            words.set(plan.area.spans, edgeWords);
            const weights = new Float32Array(words.buffer);
            const boundary = plan.area.boundary;
            for (let index = 0; index < boundary.length; index += 3) {
              const at = edgeWords + spanWords + index;
              words[at] = boundary[index];
              words[at + 1] = boundary[index + 1];
              weights[at + 2] = boundary[index + 2];
            }
          }
          const buffer = trackUpload(words.byteLength, ['storage', 'copy_dst'], words);
          drop(loopGeometry?.buffer);
          loopGeometry = { plan, buffer };
        }
        let collect = pipelines.get('loop-collect');
        if (!collect) {
          collect = await compile('loop_collect', loopCollectWgsl);
          pipelines.set('loop-collect', collect);
        }
        const partial = makeBuffer(3 * groups * 16, ['storage', 'copy_dst']);
        const output = makeBuffer(48, ['storage', 'copy_src']);
        owned.push(partial, output);
        const staging = gpu.createBuffer({ size: 48, usage: 0x08 | 0x01 });
        captures.set(token, { buffer: staging, byteLength: 48, kind: 'loop', reading: false });
        stats.liveBuffers++;
        const encoder = gpu.createCommandEncoder();
        encoder.clearBuffer(partial.gpu);
        for (const job of prepared) {
          const words = new Uint32Array(12);
          words.set([
            job.mode,
            job.slot,
            groups,
            edgeCount,
            edgeWords,
            spans,
            edgeWords + spanWords,
            partials,
          ]);
          new Float32Array(words.buffer).set([lattice.i0, lattice.j0, lattice.h, plan.winding], 8);
          const sampling = uniform(job.sampling.uniformWords);
          const config = uniform(words);
          owned.push(sampling, config);
          encodeDispatch(
            encoder,
            job.pipeline,
            [
              { binding: 1, buffer: sampling },
              { binding: 2, buffer: loopGeometry.buffer },
              { binding: 3, buffer: partial },
              ...directEntries(job.field.direct),
              { binding: 7, buffer: config },
            ],
            groups,
            'query.loop',
          );
        }
        encodeDispatch(
          encoder,
          collect,
          [
            { binding: 0, buffer: partial },
            { binding: 1, buffer: output },
          ],
          3,
          'query.loop',
        );
        encoder.copyBufferToBuffer(output.gpu, 0, staging, 0, 48);
        context.submit(encoder);
      });
      alive();
      return token;
    } catch (error) {
      dropCapture(token);
      throw error;
    } finally {
      owned.forEach(drop);
    }
  }

  async function readLoop(capture: FieldGpuLoopCapture): Promise<FieldGpuLoopTotals> {
    const values = new Float32Array(await mapCaptureBytes(capture, 'loop'));
    const valid = (at: number) =>
      values[at + 2] === 0 && Number.isFinite(values[at]) && Number.isFinite(values[at + 1]);
    return {
      edge: valid(0) ? [values[0], values[1]] : null,
      curl: valid(4) ? values[4] : null,
      divergence: valid(8) ? values[8] : null,
    };
  }

  async function captureSamples(
    input: FieldGpuQueryInput,
    points: readonly FieldGpuPoint[],
    direct: FieldGpuDirectRead,
  ): Promise<FieldGpuSamplesCapture> {
    alive();
    const prepared = validateSpan(input);
    validatePoints(points);
    const chunkCapacity = points.length ? sampleChunkCapacity() : 0;
    return capturePointSamples(
      prepared,
      points,
      points.length,
      () => directPipeline(direct.code),
      (encoder, pipeline, buffers) => {
        for (let start = 0; start < points.length; start += chunkCapacity) {
          const count = Math.min(chunkCapacity, points.length - start),
            offset = start * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes,
            size = count * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes;
          encodeDispatch(
            encoder,
            pipeline,
            [
              { binding: 1, buffer: buffers.sampling },
              { binding: 2, buffer: buffers.points, offset, size },
              { binding: 3, buffer: buffers.output, offset, size },
              ...directEntries(direct),
            ],
            Math.ceil(count / 64),
          );
        }
      },
    );
  }

  async function captureContributions(
    input: FieldGpuQueryInput,
    point: FieldGpuPoint,
    direct: FieldGpuContributionsRead,
  ): Promise<FieldGpuSamplesCapture> {
    alive();
    const prepared = validateSpan(input);
    if (!prepared.scalar) {
      throw Error('Contributions require a scalar field projection');
    }
    validatePoints([point]);
    if (!Number.isSafeInteger(direct.count) || direct.count < 1 || !direct.contributions) {
      throw Error('Contributions read requires its contributions code and term count');
    }
    return capturePointSamples(
      prepared,
      [point],
      1 + direct.count,
      () => directPipeline(direct.code, direct.contributions),
      (encoder, pipeline, buffers) =>
        encodeDispatch(
          encoder,
          pipeline,
          [
            { binding: 1, buffer: buffers.sampling },
            { binding: 2, buffer: buffers.points },
            { binding: 3, buffer: buffers.output },
            ...directEntries(direct),
          ],
          1,
        ),
    );
  }

  async function readSamplesCapture(token: FieldGpuSamplesCapture): Promise<readonly FieldGpuSample[]> {
    const capture = captures.get(token);
    if (!capture || capture.kind !== 'samples' || capture.sampleCount === undefined || !capture.outputKind) {
      throw Error('Stale or wrong-owner field sample capture');
    }
    const bytes = await mapCaptureBytes(token, 'samples');
    if (bytes.byteLength !== capture.byteLength) {
      throw Error('Field sample capture returned an invalid byte length');
    }
    const samples = Array.from({ length: capture.sampleCount }, (_, index) =>
      readFieldGpuSample(bytes, index),
    );
    if (samples.some((sample) => sample.kind !== capture.outputKind)) {
      throw Error('GPU field sample capture returned a mismatched projection kind');
    }
    return Object.freeze(samples);
  }

  function recordingRing(token: FieldGpuScalarRecordingRing): RecordingRingState {
    alive();
    const ring = recordingRings.get(token);
    if (!ring || ring.retired) {
      throw Error('Stale or wrong-owner scalar recording ring');
    }
    return ring;
  }

  async function createScalarRecordingRing(): Promise<FieldGpuScalarRecordingRing> {
    alive();
    if (recordingRings.size !== 0) {
      throw Error('This query adapter already owns a scalar recording ring');
    }
    const token = Object.freeze({}) as FieldGpuScalarRecordingRing;
    let samples: Buffer | undefined,
      scratch: Buffer | undefined,
      point: Buffer | undefined,
      sampling: Buffer | undefined;
    try {
      await context.run(async () => {
        samples = makeBuffer(FIELD_GPU_SCALAR_RECORDING_CAPACITY * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes, [
          'storage',
          'copy_src',
          'copy_dst',
        ]);
        scratch = makeBuffer(FIELD_GPU_SAMPLE_ABI.sampleStrideBytes, ['storage', 'copy_src']);
        point = makeBuffer(16, ['storage', 'copy_dst']);
        sampling = makeBuffer(64, ['uniform', 'copy_dst']);
      });
      alive();
      recordingRings.set(token, {
        samples: samples!,
        scratch: scratch!,
        point: point!,
        sampling: sampling!,
        cursor: 0,
        unread: 0,
        retired: false,
      });
      return token;
    } catch (error) {
      drop(samples);
      drop(scratch);
      drop(point);
      drop(sampling);
      throw error;
    }
  }

  async function appendScalarRecordingPoint(
    token: FieldGpuScalarRecordingRing,
    input: FieldGpuQueryInput,
    point: FieldGpuPoint,
    direct: FieldGpuDirectRead,
  ): Promise<boolean> {
    const ring = recordingRing(token),
      prepared = validateSpan(input);
    if (!prepared.scalar) {
      throw Error('Scalar recording requires a scalar field projection');
    }
    if (!Array.isArray(point) || point.length !== 2 || !Array.from(point).every(f32Finite)) {
      throw Error('Scalar recording requires a finite world point');
    }
    if (ring.unread === FIELD_GPU_SCALAR_RECORDING_CAPACITY) {
      return false;
    }
    const pipeline = await directPipeline(direct.code);
    const words = new Float32Array([Math.fround(point[0]), Math.fround(point[1]), 0, 0]);
    await context.run(async () => {
      ring.point.write(words);
      ring.sampling.write(prepared.uniformWords);
      stats.queryUploadBytes += words.byteLength;
      stats.parameterUploadBytes += prepared.uniformWords.byteLength;
      const encoder = gpu.createCommandEncoder();
      encodeDispatch(
        encoder,
        pipeline,
        [
          { binding: 1, buffer: ring.sampling },
          { binding: 2, buffer: ring.point },
          { binding: 3, buffer: ring.scratch },
          ...directEntries(direct),
        ],
        1,
        'query.recording',
      );
      encoder.copyBufferToBuffer(
        ring.scratch.gpu,
        0,
        ring.samples.gpu,
        ring.cursor * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes,
        FIELD_GPU_SAMPLE_ABI.sampleStrideBytes,
      );
      context.submit(encoder);
    });
    alive();
    ring.cursor = (ring.cursor + 1) % FIELD_GPU_SCALAR_RECORDING_CAPACITY;
    ring.unread++;
    return true;
  }

  async function captureScalarRecording(
    token: FieldGpuScalarRecordingRing,
  ): Promise<FieldGpuScalarRecordingCapture> {
    const ring = recordingRing(token);
    if (ring.capture) {
      throw Error('A scalar recording capture is already awaiting readback');
    }
    const count = ring.unread,
      byteLength = count * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes,
      captureToken = Object.freeze({ count }) as FieldGpuScalarRecordingCapture;
    if (count === 0) {
      captures.set(captureToken, {
        byteLength: 0,
        kind: 'recording',
        reading: false,
        sampleCount: 0,
        outputKind: FIELD_GPU_SAMPLE_ABI.scalarKind,
      });
      return captureToken;
    }
    if (byteLength > device.limits.maxBufferSize) {
      throw Error('Scalar recording capture exceeds the device maximum buffer size');
    }
    try {
      await context.run(async () => {
        const staging = gpu.createBuffer({ size: byteLength, usage: 0x08 | 0x01 }),
          readStart =
            (ring.cursor - count + FIELD_GPU_SCALAR_RECORDING_CAPACITY) % FIELD_GPU_SCALAR_RECORDING_CAPACITY,
          firstCount = Math.min(count, FIELD_GPU_SCALAR_RECORDING_CAPACITY - readStart),
          firstBytes = firstCount * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes,
          encoder = gpu.createCommandEncoder();
        captures.set(captureToken, {
          buffer: staging,
          byteLength,
          kind: 'recording',
          reading: false,
          sampleCount: count,
          outputKind: FIELD_GPU_SAMPLE_ABI.scalarKind,
        });
        stats.liveBuffers++;
        ring.capture = captureToken;
        encoder.copyBufferToBuffer(
          ring.samples.gpu,
          readStart * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes,
          staging,
          0,
          firstBytes,
        );
        if (firstCount < count) {
          encoder.copyBufferToBuffer(ring.samples.gpu, 0, staging, firstBytes, byteLength - firstBytes);
        }
        context.submit(encoder);
      });
      alive();
      ring.unread = 0;
      return captureToken;
    } catch (error) {
      dropCapture(captureToken);
      ring.capture = undefined;
      throw error;
    }
  }

  async function readScalarRecordingCapture(
    token: FieldGpuScalarRecordingCapture,
  ): Promise<readonly FieldGpuSample[]> {
    const capture = captures.get(token);
    if (!capture || capture.kind !== 'recording' || capture.sampleCount !== token.count) {
      throw Error('Stale or wrong-owner scalar recording capture');
    }
    try {
      const bytes = await mapCaptureBytes(token, 'recording');
      if (bytes.byteLength !== token.count * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes) {
        throw Error('Scalar recording capture returned an invalid byte length');
      }
      return Object.freeze(
        Array.from({ length: token.count }, (_, index) => readFieldGpuSample(bytes, index)),
      );
    } finally {
      for (const ring of recordingRings.values()) {
        if (ring.capture === token) {
          ring.capture = undefined;
        }
      }
    }
  }

  function retireScalarRecordingRing(token: FieldGpuScalarRecordingRing) {
    const ring = recordingRing(token);
    if (ring.unread !== 0) {
      throw Error('Cannot retire a scalar recording ring with unread samples');
    }
    ring.retired = true;
    recordingRings.delete(token);
    drop(ring.samples);
    drop(ring.scratch);
    drop(ring.point);
    drop(ring.sampling);
  }

  function discardScalarRecordingRing(token: FieldGpuScalarRecordingRing) {
    const ring = recordingRing(token);
    if (ring.capture) {
      throw Error('Cannot discard a scalar recording ring with a capture in flight');
    }
    ring.unread = 0;
  }

  /** The frame measures the statistics grid and the cell reads the view's, so only the selected meaning must agree. */
  function sameSelection(a: FieldGpuQueryInput, b: FieldGpuQueryInput): boolean {
    return (
      JSON.stringify(a.selection) === JSON.stringify(b.selection) && a.referencePhase === b.referencePhase
    );
  }

  async function captureCell(
    input: FieldGpuQueryInput,
    cell: readonly [number, number],
    policy: FieldGpuCellCapturePolicy,
  ): Promise<FieldGpuCellCapture> {
    alive();
    const prepared = validateSpan(input);
    if (!prepared.scalar) {
      throw Error('Marching-squares cell capture requires a scalar projection');
    }
    if (
      !Array.isArray(cell) ||
      cell.length !== 2 ||
      !cell.every(
        (value, axis) =>
          Number.isInteger(value) &&
          value >= 0 &&
          value < (axis ? input.root.lattice.ny : input.root.lattice.nx) - 1,
      ) ||
      !policy ||
      typeof policy !== 'object' ||
      !ambiguityRules.includes(policy.ambiguity)
    ) {
      throw Error('Invalid GPU field cell capture');
    }
    const framePolicy = 'frame' in policy;
    let frame: FieldGpuScalarFrame | undefined, threshold: number | undefined;
    if (framePolicy) {
      frame = policy.frame;
      frameBundle(frame);
      if (!sameSelection(frame.input, input)) {
        throw Error('Scalar frame must match the cell selection');
      }
    } else {
      threshold = policy.threshold;
      if (!f32Finite(threshold)) {
        throw Error('Cell threshold must be finite Float32');
      }
    }
    const configWords = new Uint32Array(8),
      configView = new DataView(configWords.buffer);
    configWords.set([cell[0], cell[1], ambiguityValue(policy.ambiguity), 0], 0);
    if (threshold !== undefined) {
      configView.setFloat32(16, Math.fround(threshold), true);
    }
    const token = Object.freeze({}) as FieldGpuCellCapture;
    let sampling: Buffer | undefined, config: Buffer | undefined, result: Buffer | undefined;
    try {
      sampling = uniform(prepared.uniformWords);
      config = uniform(configWords, true);
      result = makeBuffer(80, ['storage', 'copy_src']);
      await context.run(async () => {
        const staging = gpu.createBuffer({ size: 84, usage: 0x08 | 0x01 });
        captures.set(token, { buffer: staging, byteLength: 84, kind: 'cell', reading: false });
        stats.liveBuffers++;
        const encoder = gpu.createCommandEncoder();
        if (frame) {
          const bundle = frameBundle(frame);
          encoder.copyBufferToBuffer(
            bundle.effective.gpu,
            FIELD_GPU_SCALAR_FRAME_ABI.effective.level,
            config!.gpu,
            16,
            4,
          );
        }
        encodeDispatch(
          encoder,
          pipelines.get('cell')!,
          [
            { binding: 0, buffer: input.root.buffer },
            { binding: 1, buffer: sampling! },
            { binding: 4, buffer: config! },
            { binding: 5, buffer: result! },
          ],
          1,
        );
        encoder.copyBufferToBuffer(result!.gpu, 0, staging, 0, 80);
        encoder.copyBufferToBuffer(config!.gpu, 16, staging, 80, 4);
        context.submit(encoder);
      });
      alive();
      return token;
    } catch (error) {
      dropCapture(token);
      throw error;
    } finally {
      drop(result);
      drop(config);
      drop(sampling);
    }
  }

  async function readCellCapture(
    token: FieldGpuCellCapture,
  ): Promise<Readonly<{ observation: FieldGpuCellObservation; threshold: number }>> {
    const capture = captures.get(token);
    if (!capture || capture.kind !== 'cell' || capture.byteLength !== 84) {
      throw Error('Stale or wrong-owner field cell capture');
    }
    const bytes = await mapCaptureBytes(token, 'cell'),
      threshold = new DataView(bytes).getFloat32(80, true);
    if (bytes.byteLength !== 84 || !Number.isFinite(threshold)) {
      throw Error('Field cell capture returned invalid data');
    }
    return Object.freeze({ observation: decodeCellObservation(bytes.slice(0, 80)), threshold });
  }

  return {
    readyDirect: (code) => !disposed && directPipelines.ready(directSource(code)),
    async compileDirect(code) {
      alive();
      await directPipelines.get(directSource(code));
    },
    get stats() {
      return Object.freeze({
        ...stats,
        livePipelines:
          pipelines.size + directPipelines.size + contributionPipelines.size + loopPipelines.size,
      });
    },
    captureSamples(input, points, direct) {
      return captureSamples(input, points, direct);
    },
    captureContributions(input, point, direct) {
      return captureContributions(input, point, direct);
    },
    readSamplesCapture(capture) {
      return readSamplesCapture(capture);
    },
    captureCell(input, cell, policy) {
      return captureCell(input, cell, policy);
    },
    readCellCapture(capture) {
      return readCellCapture(capture);
    },
    captureGridPeak,
    readGridPeak,
    captureLoop,
    readLoop,
    createScalarRecordingRing() {
      return createScalarRecordingRing();
    },
    appendScalarRecordingPoint(ring, input, point, direct) {
      return appendScalarRecordingPoint(ring, input, point, direct);
    },
    captureScalarRecording(ring) {
      return captureScalarRecording(ring);
    },
    readScalarRecordingCapture(capture) {
      return readScalarRecordingCapture(capture);
    },
    retireScalarRecordingRing(ring) {
      retireScalarRecordingRing(ring);
    },
    discardScalarRecordingRing(ring) {
      discardScalarRecordingRing(ring);
    },
    async prepareScalarFrame(input, config, identity, prior, recoverable = true) {
      context.assertIdle();
      return reserveScalarFrame(input, config, identity, prior, recoverable);
    },
    updateScalarFrame(input, config, identity, prior) {
      return context.run(async () => {
        const planned = await reserveScalarFrame(input, config, identity, prior, false);
        try {
          return planned.submit();
        } finally {
          planned.release();
        }
      });
    },
    releaseScalarFrame(frame) {
      context.assertIdle();
      retireScalar(frameBundle(frame));
    },
    detachScalarPolicy(frame) {
      context.assertIdle();
      const bundle = frameBundle(frame);
      const token = Object.freeze({}) as FieldGpuScalarPolicyState;
      scalarPolicies.set(token, { effective: bundle.effective, state: bundle.state, retired: false });
      bundle.retired = true;
      drop(bundle.statistics);
      return token;
    },
    releaseScalarPolicy(token) {
      context.assertIdle();
      retireScalar(dormantPolicy(token));
    },
    async captureScalarFrame(frame, histogram = false) {
      alive();
      if (typeof histogram !== 'boolean') {
        throw Error('Histogram capture flag must be boolean');
      }
      const bundle = frameBundle(frame);
      const byteLength = histogram
        ? FIELD_GPU_SCALAR_FRAME_ABI.controlsWithHistogramBytes
        : FIELD_GPU_SCALAR_FRAME_ABI.controlsBytes;
      const token = Object.freeze({
        identity: frame.identity,
        revision: frame.revision,
        byteLength,
      }) as FieldGpuScalarFrameCapture;
      try {
        await context.run(async () => {
          const staging = gpu.createBuffer({ size: byteLength, usage: 0x08 | 0x01 });
          captures.set(token, { buffer: staging, byteLength, kind: 'scalar-frame', reading: false });
          stats.liveBuffers++;
          const encoder = gpu.createCommandEncoder();
          encoder.copyBufferToBuffer(
            bundle.effective.gpu,
            0,
            staging,
            0,
            FIELD_GPU_SCALAR_FRAME_ABI.effectiveBytes,
          );
          encoder.copyBufferToBuffer(
            bundle.statistics.gpu,
            0,
            staging,
            FIELD_GPU_SCALAR_FRAME_ABI.effectiveBytes,
            histogram
              ? FIELD_GPU_SCALAR_FRAME_ABI.statisticsBytes
              : FIELD_GPU_SCALAR_FRAME_ABI.statisticsHeaderBytes,
          );
          context.submit(encoder);
        });
        alive();
        return token;
      } catch (error) {
        dropCapture(token);
        throw error;
      }
    },
    async readCapture(token) {
      const capture = captures.get(token);
      if (!capture || capture.kind !== 'scalar-frame' || capture.byteLength !== token.byteLength) {
        throw Error('Stale, reading or wrong-owner scalar capture');
      }
      const bytes = await mapCaptureBytes(token, 'scalar-frame'),
        view = new DataView(bytes),
        statisticsAt = FIELD_GPU_SCALAR_FRAME_ABI.effectiveBytes,
        validCount = view.getUint32(statisticsAt + 8, true),
        fieldMin = view.getFloat32(16, true),
        fieldMax = view.getFloat32(20, true);
      return Object.freeze({
        identity: token.identity,
        revision: token.revision,
        effective: Object.freeze({
          threshold: view.getFloat32(0, true),
          level: view.getFloat32(FIELD_GPU_SCALAR_FRAME_ABI.effective.level, true),
          bounds: Object.freeze({ min: view.getFloat32(4, true), max: view.getFloat32(8, true) }),
          step: view.getFloat32(12, true),
          ...(fieldMax > fieldMin ? { fieldRange: Object.freeze({ min: fieldMin, max: fieldMax }) } : {}),
        }),
        statistics: Object.freeze({
          available: validCount !== 0,
          ...(validCount
            ? { min: view.getFloat32(statisticsAt, true), max: view.getFloat32(statisticsAt + 4, true) }
            : {}),
          validCount,
          unavailableCount: view.getUint32(statisticsAt + 12, true),
          ...(token.byteLength === FIELD_GPU_SCALAR_FRAME_ABI.controlsWithHistogramBytes
            ? { histogram: new Uint32Array(bytes.slice(FIELD_GPU_SCALAR_FRAME_ABI.controlsBytes)) }
            : {}),
        }),
      });
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      removeDisposeHook();
      context.deferCleanup(cleanup);
    },
  };
}
