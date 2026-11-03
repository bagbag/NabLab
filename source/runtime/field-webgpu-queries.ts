import { Buffer } from 'vgpu/core';

import type { AutoThresholdRule } from '../auto-threshold';
import autoPolicyWgsl from '../fields/field-auto-policy.wgsl?raw';
import marchingSquaresWgsl from '../fields/marching-squares.wgsl?raw';
import type { FieldGeneration } from '../model/field-generation';
import { fieldRefKey, validateFieldRef, type FieldRef, type ScalarSelection } from '../model/field-output';
import {
  readFieldGpuSample,
  FIELD_GPU_SAMPLE_ABI,
  FIELD_GPU_SCALAR_FRAME_ABI,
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
import type { WebGpuContext } from './webgpu-context';

export const FIELD_GPU_QUERY_LIMITS = Object.freeze({
  points: 256,
  n: 1024,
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
struct FgSummaryPartial { minimum: f32, maximum: f32, validCount: u32, unavailableCount: u32, numericRejectCount: u32, }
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
var<workgroup> fg_rejectCounts: array<u32, 64>;

fn fg_reduceLocal(lane: u32) {
  workgroupBarrier();
  for (var stride = 32u; stride > 0u; stride = stride / 2u) {
    if (lane < stride) {
      fg_minimums[lane] = min(fg_minimums[lane], fg_minimums[lane + stride]);
      fg_maximums[lane] = max(fg_maximums[lane], fg_maximums[lane + stride]);
      fg_validCounts[lane] += fg_validCounts[lane + stride];
      fg_unavailableCounts[lane] += fg_unavailableCounts[lane + stride];
      fg_rejectCounts[lane] += fg_rejectCounts[lane + stride];
    }
    workgroupBarrier();
  }
}

@compute @workgroup_size(64)
fn fg_gatherPoints(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= arrayLength(&fg_points)) { return; }
  fg_pointResults[id.x] = fg_bilinear_projected(fg_points[id.x].position, fg_sampling);
}

@compute @workgroup_size(64)
fn fg_gatherNodes(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= arrayLength(&fg_points)) { return; }
  let node = vec2<u32>(fg_points[id.x].position);
  fg_pointResults[id.x] = fg_lattice_projected(node.y * fg_sampling.n + node.x, fg_sampling);
}

@compute @workgroup_size(1)
fn fg_inspectCell() {
  let n = fg_sampling.n;
  if (fg_cellConfig.x >= n - 1u || fg_cellConfig.y >= n - 1u || (fg_sampling.projection == FG_PROJECTION_NATIVE
      && fg_sampling.nativeKind != FG_KIND_SCALAR)) {
    fg_cellResult.header = vec4<u32>(FG_FLAG_NUMERIC_REJECT, 0u, 0u, 0u);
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
  var rejected = false;
  var available = true;
  for (var i = 0u; i < 4u; i++) {
    rejected = rejected || (samples[i].flags & FG_FLAG_NUMERIC_REJECT) != 0u;
    available = available && (samples[i].flags & FG_FLAG_NATIVE_VALID) != 0u;
  }
  if (rejected || !available) {
    fg_cellResult.header = vec4<u32>(select(0u, FG_FLAG_NUMERIC_REJECT, rejected), 0u, 0u, 0u);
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
    fg_cellResult.header = vec4<u32>(FG_FLAG_NUMERIC_REJECT, 0u, 0u, 0u);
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
  var rejectCount = 0u;
  if (index < fg_sampling.n * fg_sampling.n) {
    let sample = fg_lattice_projected(index, fg_sampling);
    if ((sample.flags & FG_FLAG_NUMERIC_REJECT) != 0u) { rejectCount = 1u; }
    else if ((sample.flags & FG_FLAG_NATIVE_VALID) == 0u) { unavailableCount = 1u; }
    else if (!fg_finite(sample.components.x)) { rejectCount = 1u; }
    else { minimum = sample.components.x; maximum = sample.components.x; validCount = 1u; }
  }
  fg_minimums[lane] = minimum; fg_maximums[lane] = maximum;
  fg_validCounts[lane] = validCount; fg_unavailableCounts[lane] = unavailableCount; fg_rejectCounts[lane] = rejectCount;
  fg_reduceLocal(lane);
  if (lane == 0u) {
    fg_summaryOutputs[group.x] = FgSummaryPartial(fg_minimums[0], fg_maximums[0], fg_validCounts[0], fg_unavailableCounts[0], fg_rejectCounts[0]);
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
  var rejectCount = 0u;
  if (index < fg_summaryControl.count) {
    let partial = fg_summaryInputs[index];
    minimum = partial.minimum; maximum = partial.maximum;
    validCount = partial.validCount; unavailableCount = partial.unavailableCount; rejectCount = partial.numericRejectCount;
  }
  fg_minimums[lane] = minimum; fg_maximums[lane] = maximum;
  fg_validCounts[lane] = validCount; fg_unavailableCounts[lane] = unavailableCount; fg_rejectCounts[lane] = rejectCount;
  fg_reduceLocal(lane);
  if (lane == 0u) {
    fg_summaryOutputs[group.x] = FgSummaryPartial(fg_minimums[0], fg_maximums[0], fg_validCounts[0], fg_unavailableCounts[0], fg_rejectCounts[0]);
  }
}

fn fg_histogram(id: vec3<u32>, continueInvalid: bool) {
  let range = fg_summaryInputs[0];
  if ((!continueInvalid && range.numericRejectCount != 0u) || range.validCount == 0u) { return; }
  let side = min(fg_sampling.n, 64u);
  let endpointCount = side * side;
  if (id.x >= endpointCount) { return; }
  let x = id.x % side;
  let y = id.x / side;
  var latticeX = 0u;
  var latticeY = 0u;
  if (side > 1u) {
    latticeX = u32(round(f32(x) * f32(fg_sampling.n - 1u) / f32(side - 1u)));
    latticeY = u32(round(f32(y) * f32(fg_sampling.n - 1u) / f32(side - 1u)));
  }
  let sample = fg_lattice_projected(latticeY * fg_sampling.n + latticeX, fg_sampling);
  if ((sample.flags & FG_FLAG_NATIVE_VALID) == 0u || (sample.flags & FG_FLAG_NUMERIC_REJECT) != 0u) { return; }
  var bin = 0u;
  if (range.maximum > range.minimum) {
    let fraction = clamp((sample.components.x - range.minimum) / (range.maximum - range.minimum), 0.0, 0.99999994);
    bin = min(u32(floor(fraction * 64.0)), 63u);
  }
  atomicAdd(&fg_summaryBins.values[bin], 1u);
}
@compute @workgroup_size(64)
fn fg_summaryHistogram(@builtin(global_invocation_id) id: vec3<u32>) { fg_histogram(id, false); }
@compute @workgroup_size(64)
fn fg_nativeHistogram(@builtin(global_invocation_id) id: vec3<u32>) { fg_histogram(id, true); }
@compute @workgroup_size(64)
fn fg_packSummary(@builtin(local_invocation_id) id: vec3<u32>) {
  if (id.x == 0u) {
    let partial = fg_summaryInputs[0];
    fg_statisticsOut.minimum = select(0.0, partial.minimum, partial.validCount != 0u);
    fg_statisticsOut.maximum = select(0.0, partial.maximum, partial.validCount != 0u);
    fg_statisticsOut.validCount = partial.validCount;
    fg_statisticsOut.unavailableCount = partial.unavailableCount;
    fg_statisticsOut.numericRejectCount = partial.numericRejectCount;
  }
  fg_statisticsOut.histogram[id.x] = atomicLoad(&fg_summaryBins.values[id.x]);
}
`;
export const fieldGpuQueryWgsl = `${fieldGpuSamplingWgsl}\n${fieldScalarFrameWgsl}\n${marchingSquaresWgsl}\n${queryKernels}`;

const scalarFinalizerWgsl = `${autoPolicyWgsl}\n${fieldScalarFrameWgsl}
struct FgScalarConfig {
  rule:u32, autoRange:u32, autoLevel:u32, flags:u32,
  fraction:f32, wallDeltaMs:f32, averagingSeconds:f32, reserved0:f32,
  threshold:f32, minimum:f32, maximum:f32, reserved1:f32,
}
@group(0) @binding(0) var<storage,read> scalarStatistics:FieldScalarStatistics;
@group(0) @binding(1) var<storage,read_write> scalarState:AutoDeltaState;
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
    previous=AutoDeltaState(AutoMathState(0,0,0,0,0,0,0),0.0,0u);
  }
  if(initialize) {
    effective=FieldScalarEffective(scalarConfig.threshold,scalarConfig.minimum,scalarConfig.maximum,0.0);
  }
  if(manualBounds) { effective.minimum=scalarConfig.minimum; effective.maximum=scalarConfig.maximum; }
  if(manualThreshold) { effective.threshold=scalarConfig.threshold; }
  var bins:array<u32,64>;
  var count=0u;
  for(var i=0u;i<64u;i++) { bins[i]=scalarStatistics.histogram[i]; count+=bins[i]; }
  let usable=scalarStatistics.validCount!=0u && count!=0u;
  var observed=AutoObservation(0,0,0,0u);
  if(usable) { observed=auto_analyze(bins,scalarStatistics.minimum,scalarStatistics.maximum); }
  let next=auto_advance(previous,observed,usable,scalarConfig.wallDeltaMs,
                        scalarConfig.rule,scalarConfig.fraction,scalarConfig.averagingSeconds);
  scalarState=next;
  if(usable) {
    if(scalarConfig.autoRange!=0u && !manualBounds) {
      effective.minimum=next.math.minimum; effective.maximum=next.math.maximum;
    }
    if(scalarConfig.autoLevel!=0u && !manualThreshold) { effective.threshold=next.math.level; }
  }
  effective.threshold=clamp(effective.threshold,effective.minimum,effective.maximum);
  effective.step=auto_step(effective.maximum-effective.minimum);
  scalarEffective=effective;
}`;

/** Projection is requested per query; native root publications stay selection-free. */
export type FieldGpuQueryInput = Readonly<{
  root: FieldGpuRootSpan;
  selection: FieldSelectionShape;
  referencePhase?: number;
}>;
export type FieldGpuScalarFrameIdentity = Readonly<{
  generation: FieldGeneration;
  time: number;
  output: FieldRef<ScalarSelection>;
  latticeId: number;
  policyRevision: number;
}>;
/** Query-owned read-only loan. Native update or successful replacement expires it. */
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
  wallDeltaMs: number;
  averagingSeconds: number;
  /** Admitted fallback settings; applied on initialization or explicit patch. */
  threshold: number;
  bounds: Readonly<{ min: number; max: number }>;
  /** Reset observation math, preserving existing effective channels unless explicitly patched. */
  reset?: boolean;
  applyManualBounds?: boolean;
  applyManualThreshold?: boolean;
}>;
declare const scalarCandidateBrand: unique symbol;
export type FieldGpuScalarFrameCandidate = Readonly<{ [scalarCandidateBrand]: true }>;
declare const scalarCaptureBrand: unique symbol;
export type FieldGpuScalarFrameCapture = Readonly<{
  [scalarCaptureBrand]: true;
  identity: FieldGpuScalarFrameIdentity;
  revision: number;
  byteLength: 36 | 292;
}>;
declare const samplesCaptureBrand: unique symbol;
export type FieldGpuSamplesCapture = Readonly<{ [samplesCaptureBrand]: true }>;
declare const cellCaptureBrand: unique symbol;
export type FieldGpuCellCapture = Readonly<{ [cellCaptureBrand]: true }>;
declare const scalarRecordingRingBrand: unique symbol;
export type FieldGpuScalarRecordingRing = Readonly<{ [scalarRecordingRingBrand]: true }>;
declare const scalarRecordingCaptureBrand: unique symbol;
export type FieldGpuScalarRecordingCapture = Readonly<{
  [scalarRecordingCaptureBrand]: true;
  count: number;
}>;
export type FieldGpuCellCapturePolicy =
  | Readonly<{ threshold: number; ambiguity: FieldGpuCellAmbiguity }>
  | Readonly<{ frame: FieldGpuScalarFrame; ambiguity: FieldGpuCellAmbiguity }>;
export type FieldGpuScalarFrameObservation = Readonly<{
  identity: FieldGpuScalarFrameIdentity;
  revision: number;
  effective: Readonly<{ threshold: number; bounds: Readonly<{ min: number; max: number }>; step: number }>;
  statistics: Readonly<{
    available: boolean;
    min?: number;
    max?: number;
    validCount: number;
    unavailableCount: number;
    numericRejectCount: number;
    histogram?: Uint32Array<ArrayBuffer>;
  }>;
}>;
export type FieldGpuPoint = readonly [number, number];
export type FieldGpuCellAmbiguity = 'center' | 'high' | 'low';
export type FieldGpuQueryStats = Readonly<{
  queryUploadBytes: number;
  parameterUploadBytes: number;
  readbackBytes: number;
  liveBuffers: number;
  livePipelines: number;
}>;
export type FieldGpuCellObservation = Readonly<{
  available: boolean;
  numericReject: boolean;
  code?: number;
  center?: number;
  connectHigh?: boolean;
  segmentCount?: number;
  corners?: readonly [number, number, number, number];
  segments?: readonly (readonly [FieldGpuPoint, FieldGpuPoint])[];
}>;
export type FieldGpuSummary = Readonly<{
  available: boolean;
  min?: number;
  max?: number;
  validCount: number;
  unavailableCount: number;
  histogram: Uint32Array<ArrayBuffer>;
  histogramSampleCount: number;
  histogramValidCount: number;
}>;
export interface FieldWebGpuQueries {
  readonly stats: Readonly<FieldGpuQueryStats>;
  gather(input: FieldGpuQueryInput, points: readonly FieldGpuPoint[]): Promise<readonly FieldGpuSample[]>;
  /** Exact [column, row] lattice addresses; no world reconstruction or interpolation. */
  gatherNodes(
    input: FieldGpuQueryInput,
    points: readonly FieldGpuPoint[],
  ): Promise<readonly FieldGpuSample[]>;
  captureSamples(
    input: FieldGpuQueryInput,
    points: readonly FieldGpuPoint[],
    coordinates?: 'world' | 'lattice',
  ): Promise<FieldGpuSamplesCapture>;
  readSamplesCapture(capture: FieldGpuSamplesCapture): Promise<readonly FieldGpuSample[]>;
  inspectCell(
    input: FieldGpuQueryInput,
    cell: readonly [number, number],
    threshold: number,
    ambiguity?: FieldGpuCellAmbiguity,
  ): Promise<FieldGpuCellObservation>;
  captureCell(
    input: FieldGpuQueryInput,
    cell: readonly [number, number],
    policy: FieldGpuCellCapturePolicy,
  ): Promise<FieldGpuCellCapture>;
  readCellCapture(
    capture: FieldGpuCellCapture,
  ): Promise<Readonly<{ observation: FieldGpuCellObservation; threshold: number }>>;
  createScalarRecordingRing(): Promise<FieldGpuScalarRecordingRing>;
  /** Returns false without dispatching when all512 unread slots are occupied. */
  appendScalarRecordingPoint(
    ring: FieldGpuScalarRecordingRing,
    input: FieldGpuQueryInput,
    point: FieldGpuPoint,
    coordinates?: 'world' | 'lattice',
  ): Promise<boolean>;
  /** Copies all unread samples to independent staging and releases those ring slots. */
  captureScalarRecording(ring: FieldGpuScalarRecordingRing): Promise<FieldGpuScalarRecordingCapture>;
  readScalarRecordingCapture(capture: FieldGpuScalarRecordingCapture): Promise<readonly FieldGpuSample[]>;
  /** Drops unread samples without staging them; active captures must be read first. */
  discardScalarRecordingRing(ring: FieldGpuScalarRecordingRing): void;
  /** Requires all unread ring slots to have been captured; captured staging survives retirement. */
  retireScalarRecordingRing(ring: FieldGpuScalarRecordingRing): void;
  summarize(input: FieldGpuQueryInput): Promise<FieldGpuSummary>;
  stageScalarFrame(
    input: FieldGpuQueryInput,
    config: FieldGpuScalarFrameConfig,
    identity: FieldGpuScalarFrameIdentity,
    prior?: FieldGpuScalarFrame | FieldGpuScalarPolicyState,
  ): Promise<FieldGpuScalarFrameCandidate>;
  candidateScalarFrame(token: FieldGpuScalarFrameCandidate): FieldGpuScalarFrame;
  acceptScalarFrame(token: FieldGpuScalarFrameCandidate): FieldGpuScalarFrame;
  abortScalarFrame(token: FieldGpuScalarFrameCandidate): void;
  releaseScalarFrame(frame: FieldGpuScalarFrame): void;
  detachScalarPolicy(frame: FieldGpuScalarFrame): FieldGpuScalarPolicyState;
  releaseScalarPolicy(state: FieldGpuScalarPolicyState): void;
  updateNativeScalarFrame(
    accepted: FieldGpuScalarFrame,
    input: FieldGpuQueryInput,
    config: FieldGpuScalarFrameConfig,
    identity: FieldGpuScalarFrameIdentity,
  ): Promise<FieldGpuScalarFrame>;
  captureScalarFrame(frame: FieldGpuScalarFrame, histogram?: boolean): Promise<FieldGpuScalarFrameCapture>;
  /** Mapping owns independent staging and never holds WebGpuContext.run. */
  readCapture(capture: FieldGpuScalarFrameCapture): Promise<FieldGpuScalarFrameObservation>;
  dispose(): void;
}

const ambiguityValue = (value: FieldGpuCellAmbiguity) => ({ center: 0, high: 1, low: 2 } as const)[value];
const f32Finite = (value: number) =>
  Number.isFinite(value) && Number.isFinite(Math.fround(value)) && (value === 0 || Math.fround(value) !== 0);
function decodeCellObservation(bytes: ArrayBuffer): FieldGpuCellObservation {
  if (bytes.byteLength !== 80) {
    throw Error('GPU field cell capture returned an invalid byte length');
  }
  const view = new DataView(bytes),
    flags = view.getUint32(0, true);
  if ((flags & FIELD_GPU_SAMPLE_ABI.numericReject) !== 0) {
    return Object.freeze({ available: false, numericReject: true });
  }
  if ((flags & FIELD_GPU_SAMPLE_ABI.nativeValid) === 0) {
    return Object.freeze({ available: false, numericReject: false });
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
    numericReject: false,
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
type ScalarBundle = {
  effective: Buffer;
  statistics: Buffer;
  state: Buffer;
  loan: FieldGpuScalarFrame;
  kind: 'candidate' | 'accepted' | 'retired';
  prior?: ScalarBundle | DormantScalarPolicy;
  locked: boolean;
};
type DormantScalarPolicy = {
  effective: Buffer;
  state: Buffer;
  identity: FieldGpuScalarFrameIdentity;
  kind: 'dormant' | 'retired';
  locked: boolean;
};
type QueryCapture = {
  buffer?: GPUBuffer;
  byteLength: number;
  kind: 'scalar-frame' | 'samples' | 'cell' | 'recording';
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

export async function createFieldWebGpuQueries(context: WebGpuContext): Promise<FieldWebGpuQueries> {
  context.assertIdle();
  const gpu = context.device.gpu,
    device = context.device;
  const buffers = new Set<Buffer>(),
    pipelines = new Map<string, GPUComputePipeline>();
  const scalarFrames = new WeakMap<FieldGpuScalarFrame, ScalarBundle>(),
    scalarPolicies = new WeakMap<FieldGpuScalarPolicyState, DormantScalarPolicy>(),
    scalarCandidates = new Map<FieldGpuScalarFrameCandidate, ScalarBundle>(),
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
    scalarCandidates.clear();
    recordingRings.clear();
    pipelines.clear();
    stats.livePipelines = 0;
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
  async function read(buffer: Buffer, byteLength: number): Promise<ArrayBuffer> {
    stats.liveBuffers++;
    try {
      const value = await buffer.read(byteLength, 0);
      stats.readbackBytes += byteLength;
      return value;
    } finally {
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
  async function compile(
    name: string,
    entryPoint: string,
    code = fieldGpuQueryWgsl,
  ): Promise<GPUComputePipeline> {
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
    pipelines.set(name, pipeline);
    stats.livePipelines++;
    return pipeline;
  }
  try {
    await context.run((scope) =>
      scope(async () => {
        for (const [name, entry] of [
          ['gather', 'fg_gatherPoints'],
          ['gather-nodes', 'fg_gatherNodes'],
          ['cell', 'fg_inspectCell'],
          ['summary-first', 'fg_summaryFirst'],
          ['summary-reduce', 'fg_summaryReduce'],
          ['summary-histogram', 'fg_summaryHistogram'],
        ] as const) {
          await compile(name, entry);
        }
      }),
    );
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
  async function dispatch(
    pipeline: GPUComputePipeline,
    entries: readonly DispatchEntry[],
    workgroups: number,
    label = 'query.reduce',
  ) {
    const encoder = gpu.createCommandEncoder();
    encodeDispatch(encoder, pipeline, entries, workgroups, label);
    context.submit(encoder);
  }

  async function enqueueSummary(
    input: FieldGpuQueryInput,
    prepared: FieldGpuSamplingPreparation,
    output: Buffer,
    native: boolean,
  ) {
    const owned: Buffer[] = [];
    const temporary = (size: number) => {
      const value = makeBuffer(size, ['storage', 'copy_src', 'copy_dst']);
      owned.push(value);
      return value;
    };
    const config = uniform(prepared.uniformWords);
    try {
      let count = Math.ceil(input.root.n ** 2 / 64),
        partial = temporary(count * 20);
      await dispatch(
        pipelines.get('summary-first')!,
        [
          { binding: 0, buffer: input.root.buffer },
          { binding: 1, buffer: config },
          { binding: 7, buffer: partial },
        ],
        count,
        'query.reduce',
      );
      while (count > 1) {
        const previous = partial;
        const control = uniform(Uint32Array.of(count, 0, 0, 0));
        owned.push(control);
        count = Math.ceil(count / 64);
        partial = temporary(count * 20);
        await dispatch(
          pipelines.get('summary-reduce')!,
          [
            { binding: 6, buffer: previous },
            { binding: 7, buffer: partial },
            { binding: 9, buffer: control },
          ],
          count,
          'query.reduce',
        );
      }
      const bins = temporary(256);
      const encoder = gpu.createCommandEncoder();
      encoder.clearBuffer(bins.gpu);
      context.submit(encoder);
      const histogramName = native ? 'native-histogram' : 'summary-histogram';
      if (!pipelines.has(histogramName)) {
        await compile(histogramName, 'fg_nativeHistogram');
      }
      await dispatch(
        pipelines.get(histogramName)!,
        [
          { binding: 0, buffer: input.root.buffer },
          { binding: 1, buffer: config },
          { binding: 6, buffer: partial },
          { binding: 8, buffer: bins },
        ],
        Math.ceil(Math.min(input.root.n, FIELD_GPU_QUERY_LIMITS.histogramSide) ** 2 / 64),
        'query.histogram',
      );
      if (!pipelines.has('pack-summary')) {
        await compile('pack-summary', 'fg_packSummary');
      }
      await dispatch(
        pipelines.get('pack-summary')!,
        [
          { binding: 6, buffer: partial },
          { binding: 8, buffer: bins },
          { binding: 10, buffer: output },
        ],
        1,
        'query.reduce',
      );
    } finally {
      drop(config);
      for (const buffer of owned) {
        drop(buffer);
      }
    }
  }

  function frameBundle(frame: FieldGpuScalarFrame, accepted = false): ScalarBundle {
    alive();
    const bundle = scalarFrames.get(frame);
    if (
      !bundle ||
      bundle.loan !== frame ||
      bundle.kind === 'retired' ||
      (accepted && bundle.kind !== 'accepted')
    ) {
      throw Error('Stale or wrong-owner scalar frame loan');
    }
    return bundle;
  }
  function candidateBundle(token: FieldGpuScalarFrameCandidate): ScalarBundle {
    alive();
    const value = scalarCandidates.get(token);
    if (!value) {
      throw Error('Stale or wrong-owner scalar frame candidate');
    }
    return value;
  }
  function retireScalar(bundle: ScalarBundle | DormantScalarPolicy) {
    bundle.kind = 'retired';
    drop(bundle.effective);
    if ('statistics' in bundle) {
      drop(bundle.statistics);
    }
    drop(bundle.state);
  }
  function dormantPolicy(token: FieldGpuScalarPolicyState): DormantScalarPolicy {
    alive();
    const policy = scalarPolicies.get(token);
    if (!policy || policy.kind !== 'dormant') {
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
      identity.output.kind !== 'scalar' ||
      identity.output.output !== input.selection.output ||
      ('projection' in identity.output ? identity.output.projection.kind : undefined) !==
        ('projection' in input.selection ? input.selection.projection : undefined) ||
      ('projection' in identity.output &&
        identity.output.projection.kind === 'signed-amplitude' &&
        identity.output.projection.referencePhase !== (input.referencePhase ?? 0))
    ) {
      throw Error('Scalar frame identity must match its selected scalar query');
    }
    if (
      ![
        identity.generation.session,
        identity.generation.document,
        identity.generation.tick,
        identity.latticeId,
        identity.policyRevision,
      ].every((value) => Number.isSafeInteger(value) && value >= 0) ||
      !Number.isFinite(identity.time) ||
      identity.time < 0
    ) {
      throw Error('Invalid scalar frame identity');
    }
    if (
      !['otsu', 'relative', 'zero'].includes(config.rule) ||
      typeof config.autoRange !== 'boolean' ||
      typeof config.autoLevel !== 'boolean' ||
      ![
        config.fraction,
        config.wallDeltaMs,
        config.averagingSeconds,
        config.threshold,
        config.bounds?.min,
        config.bounds?.max,
      ].every(f32Finite) ||
      config.fraction < 0 ||
      config.fraction > 1 ||
      config.wallDeltaMs < 0 ||
      config.averagingSeconds < 0 ||
      config.averagingSeconds > 3 ||
      Math.fround(config.bounds.min) >= Math.fround(config.bounds.max) ||
      !Number.isFinite(Math.fround(Math.fround(config.bounds.max) - Math.fround(config.bounds.min))) ||
      [config.reset, config.applyManualBounds, config.applyManualThreshold].some(
        (value) => value !== undefined && typeof value !== 'boolean',
      )
    ) {
      throw Error('Invalid scalar frame policy controls');
    }
    const copiedIdentity: FieldGpuScalarFrameIdentity = Object.freeze({
      ...identity,
      generation: Object.freeze({ ...identity.generation }),
      output: Object.freeze({
        ...identity.output,
        ...('projection' in identity.output
          ? { projection: Object.freeze({ ...identity.output.projection }) }
          : {}),
      }) as FieldRef<ScalarSelection>,
    });
    return {
      prepared,
      input: Object.freeze({ ...input, selection: Object.freeze({ ...input.selection }) }),
      config: { ...config, bounds: { ...config.bounds } },
      identity: copiedIdentity,
    };
  }
  function checkPrior(
    prior: ScalarBundle | DormantScalarPolicy,
    input: FieldGpuQueryInput,
    identity: FieldGpuScalarFrameIdentity,
    reset = false,
  ) {
    if (prior.locked) {
      throw Error('Scalar frame already has an outstanding candidate');
    }
    const before = 'loan' in prior ? prior.loan.identity : prior.identity;
    // The supplied prior carries policy continuity across authored edits; replacement stages fresh state.
    if (
      fieldRefKey(before.output) !== fieldRefKey(identity.output) ||
      before.generation.session !== identity.generation.session ||
      before.generation.document > identity.generation.document
    ) {
      throw Error('Scalar policy output/session/document context changed');
    }
    if (
      !reset &&
      'loan' in prior &&
      (before.latticeId !== identity.latticeId ||
        prior.loan.input.root.n !== input.root.n ||
        prior.loan.input.root.kind !== input.root.kind ||
        (['x', 'y', 'size', 'rotation'] as const).some(
          (key) => prior.loan.input.root.frame[key] !== input.root.frame[key],
        ))
    ) {
      throw Error('Scalar frame context changed: reset it or omit the prior loan');
    }
  }
  function scalarLoan(
    bundle: ScalarBundle,
    input: FieldGpuQueryInput,
    identity: FieldGpuScalarFrameIdentity,
    revision: number,
  ): FieldGpuScalarFrame {
    const loan = Object.freeze({
      input,
      identity,
      effective: bundle.effective.gpu,
      statistics: bundle.statistics.gpu,
      revision,
    });
    bundle.loan = loan;
    scalarFrames.set(loan, bundle);
    return loan;
  }
  async function enqueueScalar(
    bundle: ScalarBundle,
    input: FieldGpuQueryInput,
    config: FieldGpuScalarFrameConfig,
    prepared: FieldGpuSamplingPreparation,
    native: boolean,
    initialize: boolean,
  ) {
    await enqueueSummary(input, prepared, bundle.statistics, native);
    if (!pipelines.has('scalar-finalize')) {
      await compile('scalar-finalize', 'fg_finalizeScalar', scalarFinalizerWgsl);
    }
    const words = new Uint32Array(12),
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
        config.wallDeltaMs,
        config.averagingSeconds,
        0,
        config.threshold,
        config.bounds.min,
        config.bounds.max,
        0,
      ],
      4,
    );
    const control = uniform(words);
    try {
      await dispatch(
        pipelines.get('scalar-finalize')!,
        [
          { binding: 0, buffer: bundle.statistics },
          { binding: 1, buffer: bundle.state },
          { binding: 2, buffer: bundle.effective },
          { binding: 3, buffer: control },
        ],
        1,
        'query.auto',
      );
    } finally {
      drop(control);
    }
  }
  function assertNoNumericReject(samples: readonly FieldGpuSample[]) {
    if (samples.some((sample) => sample.numericReject)) {
      throw Error('GPU field query rejected a numeric contribution');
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

  async function captureSamples(
    input: FieldGpuQueryInput,
    points: readonly FieldGpuPoint[],
    coordinates: 'world' | 'lattice' = 'world',
  ): Promise<FieldGpuSamplesCapture> {
    alive();
    const prepared = validateSpan(input),
      maximumPoints = Math.max(input.root.n * input.root.n, FIELD_GPU_QUERY_LIMITS.points);
    if (
      !Array.isArray(points) ||
      points.length > maximumPoints ||
      (coordinates !== 'world' && coordinates !== 'lattice') ||
      Array.from(points).some(
        (point) =>
          !Array.isArray(point) ||
          point.length !== 2 ||
          !(coordinates === 'world'
            ? point.every(f32Finite)
            : [point[0], point[1]].every(
                (value) => Number.isInteger(value) && value >= 0 && value < input.root.n,
              )),
      )
    ) {
      throw Error(
        `Sample capture requires at most ${maximumPoints} finite ${coordinates === 'world' ? 'world' : 'integer in-range lattice'} points`,
      );
    }
    const token = Object.freeze({}) as FieldGpuSamplesCapture,
      sampleCount = points.length,
      byteLength = sampleCount * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes;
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
    if (byteLength > device.limits.maxBufferSize) {
      throw Error('Sample capture exceeds the device maximum buffer size');
    }
    const chunkCapacity = sampleChunkCapacity();
    let sampling: Buffer | undefined, pointBuffer: Buffer | undefined, output: Buffer | undefined;
    try {
      sampling = uniform(prepared.uniformWords);
      const pointWords = new Float32Array(byteLength / 4);
      points.forEach((point, index) => {
        pointWords[index * 4] = Math.fround(point[0]);
        pointWords[index * 4 + 1] = Math.fround(point[1]);
      });
      pointBuffer = trackUpload(byteLength, ['storage', 'copy_dst'], pointWords);
      output = makeBuffer(byteLength, ['storage', 'copy_src']);
      await context.run((scope) =>
        scope(async () => {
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
          const encoder = gpu.createCommandEncoder(),
            pipeline = pipelines.get(coordinates === 'world' ? 'gather' : 'gather-nodes')!;
          for (let start = 0; start < sampleCount; start += chunkCapacity) {
            const count = Math.min(chunkCapacity, sampleCount - start),
              offset = start * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes,
              size = count * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes;
            encodeDispatch(
              encoder,
              pipeline,
              [
                { binding: 0, buffer: input.root.buffer },
                { binding: 1, buffer: sampling! },
                { binding: 2, buffer: pointBuffer!, offset, size },
                { binding: 3, buffer: output!, offset, size },
              ],
              Math.ceil(count / 64),
            );
          }
          encoder.copyBufferToBuffer(output!.gpu, 0, staging, 0, byteLength);
          context.submit(encoder);
        }),
      );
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
      await context.run((scope) =>
        scope(async () => {
          samples = makeBuffer(FIELD_GPU_SCALAR_RECORDING_CAPACITY * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes, [
            'storage',
            'copy_src',
            'copy_dst',
          ]);
          scratch = makeBuffer(FIELD_GPU_SAMPLE_ABI.sampleStrideBytes, ['storage', 'copy_src']);
          point = makeBuffer(16, ['storage', 'copy_dst']);
          sampling = makeBuffer(64, ['uniform', 'copy_dst']);
        }),
      );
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
    coordinates: 'world' | 'lattice' = 'world',
  ): Promise<boolean> {
    const ring = recordingRing(token),
      prepared = validateSpan(input);
    if (!prepared.scalar) {
      throw Error('Scalar recording requires a scalar field projection');
    }
    if (
      !Array.isArray(point) ||
      point.length !== 2 ||
      (coordinates !== 'world' && coordinates !== 'lattice') ||
      !(coordinates === 'world'
        ? point.every(f32Finite)
        : point.every((value) => Number.isInteger(value) && value >= 0 && value < input.root.n))
    ) {
      throw Error('Scalar recording requires a finite world or in-range lattice point');
    }
    if (ring.unread === FIELD_GPU_SCALAR_RECORDING_CAPACITY) {
      return false;
    }
    const words = new Float32Array([Math.fround(point[0]), Math.fround(point[1]), 0, 0]);
    await context.run((scope) =>
      scope(async () => {
        ring.point.write(words);
        ring.sampling.write(prepared.uniformWords);
        stats.queryUploadBytes += words.byteLength;
        stats.parameterUploadBytes += prepared.uniformWords.byteLength;
        const encoder = gpu.createCommandEncoder();
        encodeDispatch(
          encoder,
          pipelines.get(coordinates === 'world' ? 'gather' : 'gather-nodes')!,
          [
            { binding: 0, buffer: input.root.buffer },
            { binding: 1, buffer: ring.sampling },
            { binding: 2, buffer: ring.point },
            { binding: 3, buffer: ring.scratch },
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
      }),
    );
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
      await context.run((scope) =>
        scope(async () => {
          const staging = gpu.createBuffer({ size: byteLength, usage: 0x08 | 0x01 }),
            readStart =
              (ring.cursor - count + FIELD_GPU_SCALAR_RECORDING_CAPACITY) %
              FIELD_GPU_SCALAR_RECORDING_CAPACITY,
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
        }),
      );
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

  function sameSamplingInput(a: FieldGpuQueryInput, b: FieldGpuQueryInput): boolean {
    if (a.root.buffer !== b.root.buffer) {
      return false;
    }
    const left = validateSpan(a).uniformWords,
      right = validateSpan(b).uniformWords;
    return left.length === right.length && left.every((word, index) => word === right[index]);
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
      !cell.every((value) => Number.isInteger(value) && value >= 0 && value < input.root.n - 1) ||
      !policy ||
      typeof policy !== 'object' ||
      !['center', 'high', 'low'].includes(policy.ambiguity)
    ) {
      throw Error('Invalid GPU field cell capture');
    }
    const framePolicy = 'frame' in policy;
    let frame: FieldGpuScalarFrame | undefined, threshold: number | undefined;
    if (framePolicy) {
      frame = policy.frame;
      const bundle = frameBundle(frame, true);
      if (!bundle.loan || !sameSamplingInput(bundle.loan.input, input)) {
        throw Error('Scalar frame must match the cell sampling input');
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
      await context.run((scope) =>
        scope(async () => {
          const staging = gpu.createBuffer({ size: 84, usage: 0x08 | 0x01 });
          captures.set(token, { buffer: staging, byteLength: 84, kind: 'cell', reading: false });
          stats.liveBuffers++;
          const encoder = gpu.createCommandEncoder();
          if (frame) {
            const bundle = frameBundle(frame, true);
            encoder.copyBufferToBuffer(bundle.effective.gpu, 0, config!.gpu, 16, 4);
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
        }),
      );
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

  async function gather(
    input: FieldGpuQueryInput,
    points: readonly FieldGpuPoint[],
    coordinates: 'world' | 'lattice',
  ): Promise<readonly FieldGpuSample[]> {
    alive();
    if (
      !Array.isArray(points) ||
      points.length > FIELD_GPU_QUERY_LIMITS.points ||
      (coordinates === 'lattice' ? Array.from(points) : points).some(
        (point) =>
          !Array.isArray(point) ||
          point.length !== 2 ||
          !(coordinates === 'world'
            ? point.every(f32Finite)
            : [point[0], point[1]].every(
                (value) => Number.isInteger(value) && value >= 0 && value < input.root.n,
              )),
      )
    ) {
      throw Error(
        coordinates === 'world'
          ? 'Gather requires at most 256 finite world points'
          : 'Gather requires at most 256 finite integer in-range lattice points',
      );
    }
    if (!points.length) {
      return Object.freeze([]);
    }
    const prepared = validateSpan(input);
    let sampling: Buffer | undefined, pointsBuffer: Buffer | undefined, output: Buffer | undefined;
    try {
      sampling = uniform(prepared.uniformWords);
      const pointWords = new Float32Array(points.length * 4);
      points.forEach((point, index) => {
        pointWords[index * 4] = Math.fround(point[0]);
        pointWords[index * 4 + 1] = Math.fround(point[1]);
      });
      pointsBuffer = trackUpload(pointWords.byteLength, ['storage', 'copy_dst'], pointWords);
      output = makeBuffer(points.length * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes, ['storage', 'copy_src']);
      return await context.run(async (scope) =>
        scope(async () => {
          await dispatch(
            pipelines.get(coordinates === 'world' ? 'gather' : 'gather-nodes')!,
            [
              { binding: 0, buffer: input.root.buffer },
              { binding: 1, buffer: sampling! },
              { binding: 2, buffer: pointsBuffer! },
              { binding: 3, buffer: output! },
            ],
            Math.ceil(points.length / 64),
            'query.observation',
          );
          const bytes = await read(output!, points.length * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes);
          const samples = points.map((_, index) => readFieldGpuSample(bytes, index));
          assertNoNumericReject(samples);
          if (samples.some((sample) => sample.kind !== prepared.outputKind)) {
            throw Error('GPU field query returned a mismatched projection kind');
          }
          return Object.freeze(samples);
        }),
      );
    } finally {
      drop(output);
      drop(pointsBuffer);
      drop(sampling);
    }
  }

  return {
    get stats() {
      return Object.freeze({ ...stats });
    },
    gather(input, points) {
      return gather(input, points, 'world');
    },
    gatherNodes(input, points) {
      return gather(input, points, 'lattice');
    },
    captureSamples(input, points, coordinates = 'world') {
      return captureSamples(input, points, coordinates);
    },
    readSamplesCapture(capture) {
      return readSamplesCapture(capture);
    },
    async inspectCell(input, cell, threshold, ambiguity = 'center') {
      alive();
      const prepared = validateSpan(input);
      if (!prepared.scalar) {
        throw Error('Marching-squares cell inspection requires a scalar projection');
      }
      if (
        !Array.isArray(cell) ||
        cell.length !== 2 ||
        !cell.every((value) => Number.isInteger(value) && value >= 0 && value < input.root.n - 1) ||
        !f32Finite(threshold) ||
        !['center', 'high', 'low'].includes(ambiguity)
      ) {
        throw Error('Invalid GPU field cell query');
      }
      const configBytes = new ArrayBuffer(32),
        configWords = new Uint32Array(configBytes),
        configView = new DataView(configBytes);
      configWords.set([cell[0], cell[1], ambiguityValue(ambiguity), 0], 0);
      configView.setFloat32(16, Math.fround(threshold), true);
      let sampling: Buffer | undefined, config: Buffer | undefined, result: Buffer | undefined;
      try {
        sampling = uniform(prepared.uniformWords);
        config = uniform(configWords);
        result = makeBuffer(80, ['storage', 'copy_src']);
        return await context.run(async (scope) =>
          scope(async () => {
            await dispatch(
              pipelines.get('cell')!,
              [
                { binding: 0, buffer: input.root.buffer },
                { binding: 1, buffer: sampling! },
                { binding: 4, buffer: config! },
                { binding: 5, buffer: result! },
              ],
              1,
              'query.observation',
            );
            const observation = decodeCellObservation(await read(result!, 80));
            if (observation.numericReject) {
              throw Error('GPU field cell query rejected a numeric contribution');
            }
            return observation;
          }),
        );
      } finally {
        drop(result);
        drop(config);
        drop(sampling);
      }
    },
    captureCell(input, cell, policy) {
      return captureCell(input, cell, policy);
    },
    readCellCapture(capture) {
      return readCellCapture(capture);
    },
    createScalarRecordingRing() {
      return createScalarRecordingRing();
    },
    appendScalarRecordingPoint(ring, input, point, coordinates) {
      return appendScalarRecordingPoint(ring, input, point, coordinates);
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
    async summarize(input) {
      alive();
      const prepared = validateSpan(input);
      if (!prepared.scalar) {
        throw Error('GPU field summary requires a scalar projection');
      }
      const output = makeBuffer(FIELD_GPU_SCALAR_FRAME_ABI.statisticsBytes, [
        'storage',
        'copy_src',
        'copy_dst',
      ]);
      try {
        return await context.run((scope) =>
          scope(async () => {
            await enqueueSummary(input, prepared, output, false);
            const bytes = await read(output, FIELD_GPU_SCALAR_FRAME_ABI.statisticsBytes),
              view = new DataView(bytes);
            const validCount = view.getUint32(8, true),
              unavailableCount = view.getUint32(12, true),
              rejects = view.getUint32(16, true);
            if (rejects !== 0) {
              throw Error(`GPU field summary rejected ${rejects} numeric contribution(s)`);
            }
            const histogram = new Uint32Array(bytes.slice(20));
            return Object.freeze({
              available: validCount !== 0,
              ...(validCount ? { min: view.getFloat32(0, true), max: view.getFloat32(4, true) } : {}),
              validCount,
              unavailableCount,
              histogram,
              histogramSampleCount: validCount
                ? Math.min(input.root.n, FIELD_GPU_QUERY_LIMITS.histogramSide) ** 2
                : 0,
              histogramValidCount: histogram.reduce((sum, value) => sum + value, 0),
            });
          }),
        );
      } finally {
        drop(output);
      }
    },
    async stageScalarFrame(input, config, identity, prior) {
      alive();
      context.assertIdle();
      const snapshot = snapshotScalar(input, config, identity);
      const previous = prior
        ? scalarPolicies.has(prior as FieldGpuScalarPolicyState)
          ? dormantPolicy(prior as FieldGpuScalarPolicyState)
          : frameBundle(prior as FieldGpuScalarFrame, true)
        : undefined;
      if (previous) {
        checkPrior(previous, input, identity, config.reset);
        previous.locked = true;
      }
      const owned: Buffer[] = [];
      const allocate = (size: number) => {
        const value = makeBuffer(size, ['storage', 'copy_src', 'copy_dst']);
        owned.push(value);
        return value;
      };
      try {
        const bundle = await context.run((scope) =>
          scope(async () => {
            const value: ScalarBundle = {
              effective: allocate(FIELD_GPU_SCALAR_FRAME_ABI.effectiveBytes),
              statistics: allocate(FIELD_GPU_SCALAR_FRAME_ABI.statisticsBytes),
              state: allocate(36),
              loan: undefined as unknown as FieldGpuScalarFrame,
              kind: 'candidate',
              prior: previous,
              locked: false,
            };
            if (previous) {
              const encoder = gpu.createCommandEncoder();
              encoder.copyBufferToBuffer(
                previous.effective.gpu,
                0,
                value.effective.gpu,
                0,
                FIELD_GPU_SCALAR_FRAME_ABI.effectiveBytes,
              );
              if ('statistics' in previous) {
                encoder.copyBufferToBuffer(
                  previous.statistics.gpu,
                  0,
                  value.statistics.gpu,
                  0,
                  FIELD_GPU_SCALAR_FRAME_ABI.statisticsBytes,
                );
              }
              encoder.copyBufferToBuffer(previous.state.gpu, 0, value.state.gpu, 0, 36);
              context.submit(encoder);
            }
            await enqueueScalar(value, snapshot.input, snapshot.config, snapshot.prepared, true, !previous);
            return value;
          }),
        );
        alive();
        scalarLoan(bundle, snapshot.input, snapshot.identity, ++scalarRevision);
        const token = Object.freeze({}) as FieldGpuScalarFrameCandidate;
        scalarCandidates.set(token, bundle);
        return token;
      } catch (error) {
        for (const buffer of owned) {
          drop(buffer);
        }
        if (previous) {
          previous.locked = false;
        }
        throw error;
      }
    },
    candidateScalarFrame(token) {
      return candidateBundle(token).loan;
    },
    acceptScalarFrame(token) {
      context.assertIdle();
      const bundle = candidateBundle(token);
      scalarCandidates.delete(token);
      if (bundle.prior) {
        bundle.prior.locked = false;
        retireScalar(bundle.prior);
        bundle.prior = undefined;
      }
      bundle.kind = 'accepted';
      return scalarLoan(bundle, bundle.loan.input, bundle.loan.identity, bundle.loan.revision);
    },
    abortScalarFrame(token) {
      context.assertIdle();
      const bundle = candidateBundle(token);
      scalarCandidates.delete(token);
      if (bundle.prior) {
        bundle.prior.locked = false;
      }
      retireScalar(bundle);
    },
    releaseScalarFrame(frame) {
      context.assertIdle();
      const bundle = frameBundle(frame, true);
      if (bundle.locked) {
        throw Error('Scalar frame has an outstanding candidate');
      }
      retireScalar(bundle);
    },
    detachScalarPolicy(frame) {
      context.assertIdle();
      const bundle = frameBundle(frame, true);
      if (bundle.locked) {
        throw Error('Scalar frame has an outstanding candidate');
      }
      const token = Object.freeze({}) as FieldGpuScalarPolicyState;
      scalarPolicies.set(token, {
        effective: bundle.effective,
        state: bundle.state,
        identity: bundle.loan.identity,
        kind: 'dormant',
        locked: false,
      });
      bundle.kind = 'retired';
      drop(bundle.statistics);
      return token;
    },
    releaseScalarPolicy(token) {
      context.assertIdle();
      const policy = dormantPolicy(token);
      if (policy.locked) {
        throw Error('Scalar policy has an outstanding candidate');
      }
      retireScalar(policy);
    },
    async updateNativeScalarFrame(accepted, input, config, identity) {
      alive();
      context.assertIdle();
      const snapshot = snapshotScalar(input, config, identity),
        bundle = frameBundle(accepted, true);
      checkPrior(bundle, input, identity, config.reset);
      try {
        await context.run((scope) =>
          scope(() => enqueueScalar(bundle, snapshot.input, snapshot.config, snapshot.prepared, true, false)),
        );
        alive();
        return scalarLoan(bundle, snapshot.input, snapshot.identity, ++scalarRevision);
      } catch (error) {
        // Native updates are in-place: a genuine GPU failure cannot promise old bytes.
        retireScalar(bundle);
        throw error;
      }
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
        await context.run((scope) =>
          scope(async () => {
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
          }),
        );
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
        validCount = view.getUint32(24, true);
      return Object.freeze({
        identity: token.identity,
        revision: token.revision,
        effective: Object.freeze({
          threshold: view.getFloat32(0, true),
          bounds: Object.freeze({ min: view.getFloat32(4, true), max: view.getFloat32(8, true) }),
          step: view.getFloat32(12, true),
        }),
        statistics: Object.freeze({
          available: validCount !== 0,
          ...(validCount ? { min: view.getFloat32(16, true), max: view.getFloat32(20, true) } : {}),
          validCount,
          unavailableCount: view.getUint32(28, true),
          numericRejectCount: view.getUint32(32, true),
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
