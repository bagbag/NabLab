import {
  compositionTransformPoint,
  compositionTransformVector,
  identityCompositionFrame,
  inverseCompositionFrame,
  resolveCompositionMotion,
  snapCompositionMotionRoundoff,
  transformCompositionOrbit,
  transformCompositionWander,
  type CompositionFrame,
} from '../composition';
import { displayDefaults, type DisplaySettings } from '../display';
import { defaultMotionSettings, orbitalPosition, validateWanderRegion, type MotionActor } from '../field';
import { xrayLook } from '../looks';
import { analysisLattice } from '../model/analysis-lattice';
import {
  fieldOutputUnits,
  type FieldDocument,
  type FieldObjectDefinition,
  type VectorFieldObject,
} from '../model/field-document';
import {
  applyFieldEdits,
  fieldEditCustomCodeTargets,
  fieldEditTargets,
  type FieldEditOperation,
} from '../model/field-edits';
import { sameFieldGeneration, type FieldGeneration } from '../model/field-generation';
import {
  fieldRefKey,
  validateFieldRef,
  type FieldOutputDescriptor,
  type FieldRef,
  type ScalarSelection,
} from '../model/field-output';
import {
  copyMainWorkspace,
  defaultScalarOutputPolicy,
  requestedAnalysisSamples,
  validateAdmittedWorkspaceBindings,
  validateMainWorkspaceBindings,
  type MainWorkspace,
  type ScalarOutputPolicy,
  type ViewBinding,
} from '../model/field-workspace';
import { flowResetRequired } from '../model/flow-field';
import { squareLattice, type Lattice } from '../model/lattice';
import type { SpatialObjectBase } from '../model/spatial-document';
import type { ViewCamera, ViewRaster } from '../model/view-transform';
import type {
  CustomInputDefinition,
  CustomInputReply,
  CustomInputResult,
  RawCustomInput,
} from './custom-input';
import { CustomInputSupervisor } from './custom-supervisor';
import { FIELD_GPU_SAMPLE_ABI, type FieldGpuSample } from './field-gpu-layout';
import {
  createOrderedFieldProgram,
  prepareFieldScalarDiagnostics,
  prepareFieldWavePhaseDiagnostics,
  prepareFieldProgram,
  type OrderedFieldProgram,
  type RequestedFieldRef,
} from './field-plan';
import { createFieldWebGpu, type FieldWebGpu } from './field-webgpu';
import {
  createFieldWebGpuInputs,
  describeFieldInputs,
  type FieldRawCustomInput,
} from './field-webgpu-inputs';
import {
  createFieldWebGpuQueries,
  FIELD_GPU_SCALAR_RECORDING_CAPACITY,
  validateScalarFrameConfig,
  type FieldGpuCellObservation,
  type FieldGpuDirectRead,
  type FieldGpuPoint,
  type FieldGpuQueryInput,
  type FieldGpuScalarFrame,
  type FieldGpuScalarFrameCapture,
  type FieldGpuScalarFrameConfig,
  type FieldGpuScalarFrameIdentity,
  type FieldGpuScalarFrameObservation,
  type FieldGpuScalarPolicyState,
  type FieldGpuScalarRecordingRing,
  type FieldWebGpuQueries,
} from './field-webgpu-queries';
import {
  createFieldWebGpuView,
  type FieldAnalyticDisplay,
  type FieldViewRequest,
  type FieldWebGpuView,
} from './field-webgpu-view';
import { prepareFieldDisplayWgsl, prepareFieldWgsl } from './field-wgsl';
import { fixedStepsPerSecond, takeFixedSteps } from './fixed-steps';
import { createFlowWebGpu, type FlowWebGpu } from './flow-webgpu';
import {
  advanceSpatialState,
  createSpatialState,
  reconcileSpatialEdits,
  reconcileSpatialTopology,
  spatialWorldFrames,
  type SpatialDefinitionChange,
  type SpatialRuntimeState,
  type MotionGroup,
  type WorldCursor,
} from './spatial-state';
import {
  configureOutput,
  createWebGpuContext,
  readDisplay,
  watchDisplay,
  resolveOutput,
  WebGpuUnavailableError,
  type OutputReport,
  type WebGpuContext,
} from './webgpu-context';
import type { WebGpuProfilerSample } from './webgpu-profiler';

/** Exact code-version capability used only to replay an accepted history entry. */
export type FieldCustomCodeGrant = Readonly<{ id: string; code: string }>;

export type FieldSurfaceId = 'primary' | 'comparison';
export type FieldSessionGpuTimingSample = WebGpuProfilerSample;
export type FieldSessionFailure = Readonly<{
  code:
    | 'busy'
    | 'disposed'
    | 'stale-basis'
    | 'capability'
    | 'webgpu-unavailable'
    | 'execution'
    | 'observation'
    | 'view'
    | 'context-lost';
  message: string;
}>;
export type FieldSessionCapabilities = Readonly<{
  backend: 'webgpu';
  gpuTimingSupported: boolean;
  /** The context withholds timestamps the adapter has (Firefox); see WebGpuContextCapabilities. */
  gpuTimingWithheld: boolean;
  maxAnalysisSamples: number;
  maxOutputBytes: number;
  maxInputBytes: number;
}>;
export type FieldSessionUpdateTimings = Readonly<{
  /** These are elapsed intervals of the update, not GPU execution durations. */
  basis: 'update-wall';
  planningMs?: number;
  customMs?: number;
  inputMs?: number;
  fieldMs?: number;
  analysisMs?: number;
  flowMs?: number;
  observationCopyMs?: number;
}>;
export type FieldSessionDiagnostics = Readonly<{
  /** Elapsed update time includes custom waits and readback; GPU execution is reported only when measured. */
  updateMs: number;
  gpuMs?: number;
  timings?: FieldSessionUpdateTimings;
  parameterUploadBytes: number;
  inputUploadBytes: number;
  readbackBytes: number;
  liveBuffers: number;
}>;
export type FieldSessionOutput = Readonly<{
  descriptor: FieldOutputDescriptor;
  appearanceAvailability: Readonly<{
    /** null means supported; otherwise this is the view's unavailable reason. */
    sourceColors: string | null;
    wavePhase: string | null;
  }>;
}>;
export type FieldSessionCommit = Readonly<{
  kind: 'commit';
  generation: FieldGeneration;
  time: number;
  poses: SpatialRuntimeState['poses'];
  outputs: readonly FieldSessionOutput[];
  diagnostics: FieldSessionDiagnostics;
}>;
/** A surface whose draw failed; the frame still presents the others. */
export type FieldDrawError = Readonly<{ surface: FieldSurfaceId; message: string }>;
/** What one display frame drew: the views it submitted, their errors, and the draw's own wall time. */
export type FieldFrame = Readonly<{
  views: readonly FieldSubmittedView[];
  drawErrors: readonly FieldDrawError[];
  drawMs: number;
}>;
/** Explicit numeric intent remains distinct from freezing the GPU's effective Auto channel. */
export type FieldScalarPolicyUpdate = Readonly<{
  output: FieldRef<ScalarSelection>;
  revision: number;
  threshold?: number;
  bounds?: ScalarOutputPolicy['bounds'];
}>;
export type FieldSessionObservation = Readonly<{
  kind: 'gather';
  generation: FieldGeneration;
  output: FieldRef;
  latticeId: number;
  samples: readonly FieldGpuSample[];
}>;
export type FieldSessionCell = Readonly<{
  kind: 'cell';
  generation: FieldGeneration;
  output: FieldRef;
  latticeId: number;
  cell: readonly [number, number];
  threshold: number;
  ambiguity: 'center' | 'high' | 'low';
  observation: FieldGpuCellObservation;
}>;
export type FieldSessionObserveSpec = Readonly<{
  output: FieldRef;
  latticeId: number;
  policyRevision: number;
  geometryRevision: number;
}> &
  (
    | Readonly<{
        kind: 'samples';
        points: readonly FieldGpuPoint[];
      }>
    | Readonly<{
        kind: 'cell';
        cell: readonly [number, number];
        ambiguity: 'center' | 'high' | 'low';
        thresholdPolicy: Readonly<{ kind: 'effective' }> | Readonly<{ kind: 'explicit'; threshold: number }>;
      }>
  );
export type FieldSessionObservationStamp = Readonly<{
  captureId: number;
  readbackMs?: number;
  generation: FieldGeneration;
  time: number;
  output: FieldRef;
  latticeId: number;
  policyRevision: number;
  geometryRevision: number;
  descriptor: FieldOutputDescriptor;
}>;
export type FieldSessionRecordingContext = Readonly<{
  streamId: number;
  output: FieldRef;
  descriptor: FieldOutputDescriptor;
  latticeId: number;
  point: readonly [number, number];
}>;
export type FieldSessionRecordingObservation = Readonly<{
  sequence: number;
  generation: FieldGeneration;
  time: number;
  /** A fixed step adds a point; any other sample replaces the latest one. */
  fixedStep: boolean;
  value: number | null;
}>;
export type FieldSessionRecordingBatchEvent = Readonly<{
  kind: 'recording-batch';
  readbackMs?: number;
  stream: FieldSessionRecordingContext;
  observations: readonly FieldSessionRecordingObservation[];
  closed: boolean;
}>;
export type FieldSessionRecordingErrorEvent = Readonly<{
  kind: 'recording-error';
  stream: FieldSessionRecordingContext;
  throughSequence: number;
  failure: FieldSessionFailure;
}>;
export type FieldSessionRecordingEvent = FieldSessionRecordingBatchEvent | FieldSessionRecordingErrorEvent;
export type FieldSessionCapturedObservation =
  | (FieldSessionObservationStamp & Readonly<{ kind: 'samples'; samples: readonly FieldGpuSample[] }>)
  | (FieldSessionObservationStamp &
      Readonly<{
        kind: 'cell';
        cell: readonly [number, number];
        ambiguity: 'center' | 'high' | 'low';
        threshold: number;
        observation: FieldGpuCellObservation;
      }>);
export type FieldSessionWorkspaceResult = Readonly<{
  kind: 'workspace';
  generation: FieldGeneration;
  outputs: readonly FieldSessionOutput[];
  diagnostics: FieldSessionDiagnostics;
}>;
export type FieldSessionRecordingResetResult = Readonly<{
  kind: 'recording-reset';
  generation: FieldGeneration;
  retiredThroughStreamId: number;
}>;
/** Successfully submitted image, not a GPU-completion or monitor-scanout notification. */
export type FieldSubmittedView = Readonly<{
  surface: FieldSurfaceId;
  /** Revision of the measured per-surface raster request. */
  revision: number;
  raster: ViewRaster;
  camera: ViewCamera;
  generation: FieldGeneration;
  output: FieldRef;
}>;

/** Outputs whose Auto state is re-fitted to the field as it is now: all of them, or the named ones. */
export type AutoSnap = 'all' | readonly FieldRef<ScalarSelection>[];
const autoSnapped = (snap: AutoSnap | undefined, key: string) =>
  snap === 'all' || (snap?.some((ref) => fieldRefKey(ref) === key) ?? false);

/** One command, as the instance executes it. */
type FieldSessionCommand =
  | Readonly<{
      kind: 'replace';
      document: FieldDocument;
      workspace: MainWorkspace;
      activateCustomCode: boolean;
      customCodeGrants?: readonly FieldCustomCodeGrant[];
    }>
  | Readonly<{
      kind: 'edit';
      operations: readonly FieldEditOperation[];
      activateCustomCode: boolean;
      customCodeGrants?: readonly FieldCustomCodeGrant[];
      workspace?: MainWorkspace;
      spatialReplay?: 'restart-affected';
      policyUpdates?: readonly FieldScalarPolicyUpdate[];
      /** Undo or Redo: the Auto policy snaps to the restored field so the picture matches the earlier one. */
      history?: true;
    }>
  | Readonly<{ kind: 'advance'; seconds: number; cursor?: WorldCursor }>
  | Readonly<{
      kind: 'workspace';
      workspace: MainWorkspace;
      policyUpdates?: readonly FieldScalarPolicyUpdate[];
      snap?: AutoSnap;
    }>
  | Readonly<{ kind: 'reset-recording' }>;
type CommandResult = FieldSessionCommit | FieldSessionWorkspaceResult | FieldSessionRecordingResetResult;

export type FieldSessionEvent =
  /** The canvas configuration the views draw into. Configured HDR does not prove the display shows HDR. */
  | Readonly<{ kind: 'output'; output: OutputReport }>
  | Readonly<{ kind: 'gpu-timing'; sample: FieldSessionGpuTimingSample }>
  | FieldSessionRecordingEvent
  | Readonly<{
      kind: 'scalar-controls';
      observation: FieldGpuScalarFrameObservation;
      readbackMs?: number;
    }>
  | Readonly<{
      kind: 'scalar-controls-error';
      identity: FieldGpuScalarFrameIdentity;
      revision: number;
      failure: FieldSessionFailure;
    }>
  | Readonly<{ kind: 'error' | 'context-lost'; failure: FieldSessionFailure; generation: FieldGeneration }>;
export type FieldSessionOptions = Readonly<{
  onEvent?: (event: FieldSessionEvent) => void;
}>;

export class FieldSessionError extends Error {
  constructor(
    readonly code: FieldSessionFailure['code'],
    message: string,
  ) {
    super(message);
    this.name = 'FieldSessionError';
  }
}

type Surface = {
  canvas: HTMLCanvasElement;
  presentation: GPUCanvasContext;
  output: OutputReport;
  renderer: FieldWebGpuView;
  raster: ViewRaster;
  revision: number;
  visible: boolean;
};
/** `query` reads the published lattice; `statsQuery` reads the fixed statistics grid that Auto and the histogram use. */
type PublishedOutput = {
  value: FieldSessionOutput;
  query: FieldGpuQueryInput;
  statsQuery: FieldGpuQueryInput;
};
type NativeAnalyticDisplayPreparation = Pick<FieldAnalyticDisplay, 'preparation' | 'sources'>;
type DormantPolicy = {
  state: FieldGpuScalarPolicyState;
  descriptor: FieldOutputDescriptor;
  /** Scene time its Auto state last advanced to. */
  sceneAt: number;
  update?: FieldScalarPolicyUpdate;
};
type Scene = {
  document: FieldDocument;
  index: ReadonlyMap<string, FieldObjectDefinition>;
  workspace: MainWorkspace;
  state: SpatialRuntimeState;
  /** Fixed steps of simulated time owed to Flow and recording; the whole ones were taken. */
  owedSteps: number;
  program: OrderedFieldProgram;
  nativeRoots: ReadonlyMap<string, number>;
  analyticDisplays: ReadonlyMap<number, NativeAnalyticDisplayPreparation>;
  requestedSignature: string;
  outputs: ReadonlyMap<string, PublishedOutput>;
  customPermissions: ReadonlyMap<string, string>;
  scalarFrames: ReadonlyMap<string, FieldGpuScalarFrame>;
  dormantPolicies: ReadonlyMap<string, DormantPolicy>;
  policyRevisions: ReadonlyMap<string, number>;
  /** The range the view roots span; the descriptor does not publish it. */
  viewLattice: Lattice;
  computeTopology: string;
  packedParameterBytes: number;
  packedInputBytes: number;
};
function failure(error: unknown, code: FieldSessionFailure['code'] = 'execution'): FieldSessionFailure {
  return {
    code: error instanceof FieldSessionError ? error.code : code,
    message: error instanceof Error ? error.message : String(error),
  };
}
function indexTree(document: FieldDocument): ReadonlyMap<string, FieldObjectDefinition> {
  const index = new Map<string, FieldObjectDefinition>();
  const visit = (node: FieldObjectDefinition) => {
    index.set(node.id, node);
    if (node.kind === 'group') {
      node.children.forEach(visit);
    }
  };
  visit(document.root);
  return index;
}
function validateCustomCodeGrants(
  grants: readonly FieldCustomCodeGrant[],
  index: ReadonlyMap<string, FieldObjectDefinition>,
  purpose: 'history' | 'replacement',
  targets?: ReadonlySet<string>,
): void {
  const label = purpose === 'history' ? 'Custom-code history grant' : 'Custom-code replacement grant';
  for (const grant of grants) {
    const node = index.get(grant.id);
    if (
      (targets !== undefined && !targets.has(grant.id)) ||
      node?.kind !== 'field' ||
      node.producer.kind !== 'influence' ||
      node.producer.formula !== 'custom' ||
      node.producer.code !== grant.code
    ) {
      const subject = purpose === 'history' ? 'edited' : 'replacement';
      throw new FieldSessionError('capability', `${label} does not match ${subject} '${grant.id}'`);
    }
  }
}
function containsObject(branch: FieldObjectDefinition, id: string): boolean {
  return (
    branch.id === id ||
    (branch.kind === 'group' && branch.children.some((child) => containsObject(child, id)))
  );
}
function assertSpatialTargetsInActiveBranch(
  index: ReadonlyMap<string, FieldObjectDefinition>,
  workspace: MainWorkspace,
  targets: readonly string[],
): void {
  const active = workspace.experiments.active,
    branch = index.get(workspace.experiments[active])!;
  for (const id of targets) {
    if (!containsObject(branch, id)) {
      throw Error(`Spatial target '${id}' is outside active '${active}' branch`);
    }
  }
}

function assertRemovedOutputsUnused(workspace: MainWorkspace, removedIds: readonly string[]): void {
  const removed = new Set(removedIds);
  if (!removed.size) {
    return;
  }
  for (const id of removed) {
    if (workspace.experiments.painted === id) {
      throw Error(`Cannot remove '${id}': the Painted experiment wrapper is still referenced`);
    }
    if (workspace.experiments.living === id) {
      throw Error(`Cannot remove '${id}': the Living experiment wrapper is still referenced`);
    }
    if (workspace.experiments.scalarAggregate === id) {
      throw Error(`Cannot remove '${id}': the designated scalar aggregate is still referenced`);
    }
    for (const mode of ['painted', 'living'] as const) {
      const views = workspace.modes[mode];
      if (views.primary.output.object === id) {
        throw Error(`Cannot remove '${id}': the ${mode} primary view consumes its output`);
      }
      if (views.comparison?.output.object === id) {
        throw Error(`Cannot remove '${id}': the ${mode} comparison view consumes its output`);
      }
    }
    if (workspace.probes.point?.output.object === id) {
      throw Error(`Cannot remove '${id}': the point probe consumes its output`);
    }
    if (workspace.probes.line?.output.object === id) {
      throw Error(`Cannot remove '${id}': the line probe consumes its output`);
    }
  }
}

function cleanRemovedWorkspaceReferences(
  workspace: MainWorkspace,
  removedIds: readonly string[],
): MainWorkspace {
  const removed = new Set(removedIds);
  if (!removed.size) {
    return workspace;
  }
  const copy = copyMainWorkspace(workspace);
  const cleanMode = <T extends MainWorkspace['modes']['living']>(mode: T): T => ({
    ...mode,
    inspectedCell:
      mode.inspectedCell && removed.has(mode.inspectedCell.output.object) ? null : mode.inspectedCell,
  });
  return {
    ...copy,
    selection: copy.selection.filter((id) => !removed.has(id)),
    modes: {
      painted: cleanMode(copy.modes.painted),
      living: cleanMode(copy.modes.living),
    },
    scalarPolicies: copy.scalarPolicies.filter((policy) => !removed.has(policy.output.object)),
  };
}

function assertMotionGeometry(
  node: SpatialObjectBase,
  frame: CompositionFrame,
  velocity: Readonly<{ x: number; y: number }>,
  orbit: FieldObjectDefinition['orbit'],
  wander: FieldObjectDefinition['wander'],
  mode: ReturnType<typeof resolveCompositionMotion>,
  label: string,
): void {
  const domain = node.domain ?? identityCompositionFrame,
    inverse = inverseCompositionFrame(domain),
    point = compositionTransformPoint(inverse, frame.x, frame.y),
    localVelocity = compositionTransformVector(inverse, velocity.x, velocity.y),
    actor: MotionActor = {
      id: node.id,
      name: node.name,
      x: point.x,
      y: point.y,
      vx: localVelocity.x,
      vy: localVelocity.y,
      radius: frame.size / domain.size,
      ...(orbit ? { orbit: transformCompositionOrbit(orbit, inverse) } : {}),
      ...(wander ? { wander: transformCompositionWander(wander, inverse) } : {}),
    };
  snapCompositionMotionRoundoff(actor);
  if (
    ![actor.x, actor.y, actor.vx, actor.vy].every(Number.isFinite) ||
    actor.x < 0 ||
    actor.x > 1 ||
    actor.y < 0 ||
    actor.y > 1
  ) {
    throw Error(`Spatial target '${node.id}' ${label} center is outside its motion domain`);
  }
  if (mode.mode === 'attract' && (!Number.isFinite(actor.radius) || actor.radius <= 0)) {
    throw Error(`Spatial target '${node.id}' ${label} has an invalid motion radius`);
  }
  if (mode.mode === 'orbit' && actor.orbit) {
    orbitalPosition(actor.orbit);
  }
  if (mode.mode === 'wander' && actor.wander) {
    validateWanderRegion(actor.wander);
  }
}

function assertSpatialTargetMotionGeometry(
  root: MotionGroup,
  state: SpatialRuntimeState,
  changes: readonly SpatialDefinitionChange[],
): void {
  const wanted = new Set(changes.map(({ after }) => after.id)),
    activeMotions = new Map<string, ReturnType<typeof resolveCompositionMotion>>();
  const visit = (group: MotionGroup, inherited: ReturnType<typeof resolveCompositionMotion>): void => {
    if (!group.enabled) {
      return;
    }
    const members = resolveCompositionMotion(group.memberMotion, inherited);
    for (const child of group.children) {
      if (!child.enabled) {
        continue;
      }
      const motion = resolveCompositionMotion(child.motion, members);
      if (wanted.has(child.id)) {
        activeMotions.set(child.id, motion);
      }
      if (child.children) {
        visit(child as MotionGroup, members);
      }
    }
  };
  visit(root, { mode: 'still', settings: defaultMotionSettings });

  for (const { after } of changes) {
    const motion = activeMotions.get(after.id);
    if (!motion || motion.mode === 'still') {
      continue;
    }
    const pose = state.poses[after.id];
    if (!pose) {
      throw Error(`Missing runtime pose '${after.id}'`);
    }
    assertMotionGeometry(
      after,
      after.frame,
      after.initialVelocity,
      after.orbit,
      after.wander,
      motion,
      'authored',
    );
    assertMotionGeometry(after, pose.frame, pose.velocity, pose.orbit, pose.wander, motion, 'runtime');
  }
}
/** Auto and the histogram measure the scene square on this grid whatever the density or view. */
const statisticsLattice = squareLattice(64);
type RootRequest = RequestedFieldRef & Readonly<{ statistics?: true }>;
/** Each scalar ref gets a statistics root first; viewed, inspected and non-scalar refs also get a root on the view. */
function requestsFor(workspace: MainWorkspace, lattice: Lattice): RootRequest[] {
  const mode = workspace.modes[workspace.experiments.active];
  const viewed = new Map<string, FieldRef>(),
    probed = new Map<string, FieldRef>();
  const view = (binding: ViewBinding) => {
    viewed.set(fieldRefKey(binding.output), binding.output);
    if (binding.kind === 'phase-density') {
      const density: FieldRef = {
        object: binding.output.object,
        kind: 'scalar',
        output: 'amplitude',
        projection: { kind: 'density' },
      };
      viewed.set(fieldRefKey(density), density);
    }
  };
  view(mode.primary);
  if (mode.comparison) {
    view(mode.comparison);
  }
  if (mode.inspectedCell) {
    viewed.set(fieldRefKey(mode.inspectedCell.output), mode.inspectedCell.output);
  }
  for (const probe of [workspace.probes.point, workspace.probes.line]) {
    if (probe) {
      probed.set(fieldRefKey(probe.output), probe.output);
    }
  }
  const all = new Map([...viewed, ...probed]);
  return [
    ...[...all.values()]
      .filter((ref) => ref.kind === 'scalar')
      .map((ref) => ({ ref, lattice: statisticsLattice, statistics: true as const })),
    ...[...all]
      .filter(([key, ref]) => viewed.has(key) || ref.kind !== 'scalar')
      .map(([, ref]) => ({ ref, lattice })),
  ];
}
function sameLattice(a: Lattice, b: Lattice): boolean {
  return a.i0 === b.i0 && a.j0 === b.j0 && a.nx === b.nx && a.ny === b.ny && a.h === b.h;
}
/** Request indexes by ref: the root on the view and the statistics root. */
function rootsByRef(requested: readonly RootRequest[]) {
  const rootsOf = new Map<string, { view?: number; statistics?: number }>();
  requested.forEach((item, i) => {
    const key = fieldRefKey(item.ref),
      roots = rootsOf.get(key) ?? {};
    roots[item.statistics ? 'statistics' : 'view'] = i;
    rootsOf.set(key, roots);
  });
  return rootsOf;
}
function prepareNativeAnalyticDisplays(
  document: FieldDocument,
  index: ReadonlyMap<string, FieldObjectDefinition>,
  program: OrderedFieldProgram,
  prepared: ReturnType<typeof prepareFieldProgram>,
): ReadonlyMap<number, NativeAnalyticDisplayPreparation> {
  const displays = new Map<number, NativeAnalyticDisplayPreparation>();
  program.roots.forEach((root, rootIndex) => {
    const membership = prepareFieldScalarDiagnostics(document, index, program, rootIndex),
      wavePhaseMembership =
        root.nativeOutput.nativeKind === 'scalar'
          ? prepareFieldWavePhaseDiagnostics(document, index, program, rootIndex)
          : undefined,
      preparation = prepareFieldDisplayWgsl(prepared, rootIndex, membership, wavePhaseMembership),
      sources = membership.eligible
        ? membership.members.map(({ object }) => {
            const source = index.get(object);
            if (source?.kind !== 'field' || source.producer.kind !== 'influence') {
              throw Error(`Scalar diagnostic source '${object}' is not an admitted influence`);
            }
            return { id: source.id, ...(source.color === undefined ? {} : { color: source.color }) };
          })
        : [];
    displays.set(rootIndex, { preparation, sources });
  });
  return displays;
}
function canReuseAnalyticDisplays(
  current: Scene,
  prepared: ReturnType<typeof prepareFieldProgram>,
  packed: ReturnType<typeof prepareFieldWgsl>,
) {
  const program = prepared.program,
    previous = current.program;
  if (
    current.computeTopology !== packed.topologyKey ||
    current.packedParameterBytes !== packed.params.byteLength ||
    current.packedInputBytes !== packed.inputBufferByteLength ||
    previous.instructions.length !== program.instructions.length ||
    previous.roots.length !== program.roots.length ||
    previous.instructions.some(
      (instruction, index) =>
        instruction.id !== program.instructions[index].id ||
        instruction.kind !== program.instructions[index].kind,
    ) ||
    previous.roots.some((root, index) => {
      const next = program.roots[index];
      return (
        root.object !== next.object ||
        root.instruction !== next.instruction ||
        root.sampleOffset !== next.sampleOffset ||
        JSON.stringify(root.lattice) !== JSON.stringify(next.lattice) ||
        JSON.stringify(root.nativeSelection) !== JSON.stringify(next.nativeSelection)
      );
    })
  ) {
    return false;
  }
  const cached = current.analyticDisplays.values().next().value?.preparation.residentInputs;
  if (!cached) {
    return prepared.residentInputs.length === 0;
  }
  // Numeric input frames live in the new parameter loan; compare layout/identity here.
  return (
    cached.length === prepared.residentInputs.length &&
    cached.every((input, index) => {
      const next = prepared.residentInputs[index];
      return (
        input.id === next.id &&
        input.kind === next.kind &&
        input.instruction === next.instruction &&
        input.wordOffset === next.wordOffset &&
        input.samples === next.samples &&
        input.dimensions[0] === next.dimensions[0] &&
        input.dimensions[1] === next.dimensions[1]
      );
    })
  );
}
function requestSignature(workspace: MainWorkspace, requested: readonly RootRequest[]) {
  return JSON.stringify([
    workspace.experiments.active,
    requestedAnalysisSamples(workspace),
    requested.map((item) => [fieldRefKey(item.ref), item.statistics === true]),
  ]);
}
function appearanceAvailability(
  ref: FieldRef,
  output: FieldOutputDescriptor,
  display: NativeAnalyticDisplayPreparation | undefined,
): NonNullable<FieldSessionOutput['appearanceAvailability']> {
  const nativeScalar =
      ref.kind === 'scalar' && output.reconstruction.kind !== 'after-reconstruction' && display !== undefined,
    scalarDiagnostics = display?.preparation.scalarDiagnostics,
    waveDiagnostics = display?.preparation.wavePhaseDiagnostics;
  return {
    sourceColors: !nativeScalar
      ? 'Source colors require an eligible native scalar influence root.'
      : scalarDiagnostics === undefined
        ? 'Source colors require authored diagnostic membership.'
        : scalarDiagnostics.eligible
          ? null
          : scalarDiagnostics.reason,
    wavePhase: !nativeScalar
      ? 'Wave phase shading requires a native scalar influence field.'
      : waveDiagnostics && waveDiagnostics.members.length > 0
        ? null
        : 'Wave phase shading needs an enabled wave source in this scalar field.',
  };
}
function enabledFlows(
  document: FieldDocument,
  workspace: MainWorkspace,
): Map<string, { node: VectorFieldObject; enabled: boolean }> {
  const result = new Map<string, { node: VectorFieldObject; enabled: boolean }>();
  const visit = (node: FieldObjectDefinition, enabled: boolean) => {
    enabled = enabled && node.enabled;
    if (node.kind === 'vector-field') {
      result.set(node.id, { node, enabled });
    } else if (node.kind === 'group') {
      node.children.forEach((child) => visit(child, enabled));
    }
  };
  const living = document.root.children.find((child) => child.id === workspace.experiments.living)!;
  visit(living, document.root.enabled && workspace.experiments.active === 'living');
  return result;
}
function scalarPolicy(workspace: MainWorkspace, output: FieldRef<ScalarSelection>): ScalarOutputPolicy {
  return (
    workspace.scalarPolicies.find((policy) => fieldRefKey(policy.output) === fieldRefKey(output)) ??
    defaultScalarOutputPolicy(output)
  );
}
function sameAutoSettings(a: ScalarOutputPolicy, b: ScalarOutputPolicy) {
  return (
    a.autoThreshold === b.autoThreshold &&
    a.rangeMode === b.rangeMode &&
    a.autoRule === b.autoRule &&
    a.autoFraction === b.autoFraction &&
    a.attackSeconds === b.attackSeconds &&
    a.holdSeconds === b.holdSeconds &&
    a.memorySeconds === b.memorySeconds
  );
}
/** A rule change or ticking Auto level re-fits at once, since the memory would otherwise belong to the old rule. */
function autoRefit(before: ScalarOutputPolicy, after: ScalarOutputPolicy) {
  return before.autoRule !== after.autoRule || (!before.autoThreshold && after.autoThreshold);
}
function policyUpdates(command: FieldSessionCommand): ReadonlyMap<string, FieldScalarPolicyUpdate> {
  const result = new Map<string, FieldScalarPolicyUpdate>();
  if (command.kind !== 'workspace' && command.kind !== 'edit') {
    return result;
  }
  for (const update of command.policyUpdates ?? []) {
    validateFieldRef(update.output);
    const key = fieldRefKey(update.output);
    if (
      update.output.kind !== 'scalar' ||
      result.has(key) ||
      !Number.isSafeInteger(update.revision) ||
      update.revision < 0 ||
      (update.threshold !== undefined && !Number.isFinite(update.threshold)) ||
      (update.bounds !== undefined &&
        (!Number.isFinite(update.bounds.min) ||
          !Number.isFinite(update.bounds.max) ||
          update.bounds.min >= update.bounds.max))
    ) {
      throw Error('Invalid or duplicate scalar policy update');
    }
    result.set(key, update);
  }
  return result;
}
function scalarConfig(
  policy: ScalarOutputPolicy,
  sceneSeconds: number,
  reset: boolean,
  update?: FieldScalarPolicyUpdate,
): FieldGpuScalarFrameConfig {
  return {
    rule: policy.autoRule,
    fraction: policy.autoFraction,
    attackSeconds: policy.attackSeconds,
    holdSeconds: policy.holdSeconds,
    memorySeconds: policy.memorySeconds,
    autoRange: policy.rangeMode === 'auto',
    autoLevel: policy.autoThreshold,
    sceneSeconds,
    reset,
    threshold: update?.threshold ?? policy.threshold,
    bounds: update?.bounds ?? policy.bounds,
    applyManualThreshold: update?.threshold !== undefined,
    applyManualBounds: update?.bounds !== undefined,
  };
}
function policyRevisionMap(
  workspace: MainWorkspace,
  updates: ReadonlyMap<string, FieldScalarPolicyUpdate>,
  previous?: Scene,
) {
  const keys = new Set([
    ...workspace.scalarPolicies.map((policy) => fieldRefKey(policy.output)),
    ...requestsFor(workspace, statisticsLattice)
      .filter((request) => request.ref.kind === 'scalar')
      .map((request) => fieldRefKey(request.ref)),
  ]);
  const result = new Map([...(previous?.policyRevisions ?? [])].filter(([key]) => keys.has(key)));
  for (const [key, update] of updates) {
    if (!keys.has(key) || update.revision < (result.get(key) ?? 0)) {
      throw Error('Scalar policy update targets a missing output or stale revision');
    }
    result.set(key, update.revision);
  }
  return result;
}
function scalarIdentity(
  output: FieldRef<ScalarSelection>,
  descriptor: FieldOutputDescriptor,
  target: FieldGeneration,
  time: number,
  revision: number,
) {
  return { generation: target, time, output, latticeId: descriptor.lattice.id, policyRevision: revision };
}
function scalarReset(
  previous: FieldOutputDescriptor | undefined,
  next: FieldOutputDescriptor,
  replacement: boolean,
) {
  return (
    replacement ||
    !previous ||
    previous.units !== next.units ||
    JSON.stringify(previous.reconstruction) !== JSON.stringify(next.reconstruction)
  );
}
function mergePolicyUpdate(
  prior: FieldScalarPolicyUpdate | undefined,
  next: FieldScalarPolicyUpdate | undefined,
) {
  if (!next) {
    return prior;
  }
  const threshold = next.threshold ?? prior?.threshold,
    bounds = next.bounds ?? prior?.bounds;
  return {
    output: next.output,
    revision: next.revision,
    ...(threshold === undefined ? {} : { threshold }),
    ...(bounds === undefined ? {} : { bounds }),
  };
}
function recordingContextFor(current: Scene, streamId: number): FieldSessionRecordingContext | undefined {
  const point = current.workspace.probes.point;
  if (!current.workspace.probes.recording || !point) {
    return undefined;
  }
  if (point.output.kind !== 'scalar') {
    throw new FieldSessionError('capability', 'Point recording requires a scalar output');
  }
  const output = current.outputs.get(fieldRefKey(point.output));
  if (!output) {
    throw new FieldSessionError('stale-basis', 'Point recording output is not part of the field');
  }
  const outputDescriptor = structuredClone(output.value.descriptor);
  return Object.freeze({
    streamId,
    output: Object.freeze(structuredClone(point.output)),
    descriptor: outputDescriptor,
    latticeId: outputDescriptor.lattice.id,
    point: Object.freeze([...point.position]) as readonly [number, number],
  });
}
function recordingContextKey(stream: FieldSessionRecordingContext): string {
  return JSON.stringify([fieldRefKey(stream.output), stream.point, stream.descriptor]);
}
function recordingContextForError(
  current: Scene,
  streamId: number,
): FieldSessionRecordingContext | undefined {
  const point = current.workspace.probes.point;
  if (!current.workspace.probes.recording || !point) {
    return undefined;
  }
  const output = current.outputs.get(fieldRefKey(point.output));
  if (!output) {
    return undefined;
  }
  return Object.freeze({
    streamId,
    output: Object.freeze(structuredClone(point.output)),
    descriptor: structuredClone(output.value.descriptor),
    latticeId: output.value.descriptor.lattice.id,
    point: Object.freeze([...point.position]) as readonly [number, number],
  });
}
type UpdateTimingPhase = Exclude<keyof FieldSessionUpdateTimings, 'basis'>;
type MutableUpdateTimings = {
  basis: 'update-wall';
} & { -readonly [K in UpdateTimingPhase]?: number };
function addUpdateTiming(timings: MutableUpdateTimings, phase: UpdateTimingPhase, started: number) {
  timings[phase] = (timings[phase] ?? 0) + performance.now() - started;
}
const outputKey = (output: OutputReport) => `${output.format}/${output.colorSpace}/${output.toneMapping}`;
function presentationTarget(surface: Surface, raster: ViewRaster) {
  if (surface.canvas.width !== raster.width) {
    surface.canvas.width = raster.width;
  }
  if (surface.canvas.height !== raster.height) {
    surface.canvas.height = raster.height;
  }
  return surface.presentation.getCurrentTexture();
}

type RecordingRecordMetadata = Omit<FieldSessionRecordingObservation, 'value'>;
type RecordingStream = {
  context: FieldSessionRecordingContext;
  ring: FieldGpuScalarRecordingRing;
  sequence: number;
  pending: RecordingRecordMetadata[];
  inFlight?: Promise<void>;
  failed: boolean;
  closed: boolean;
};
/** Everything on this instance is serialised, so a failing GPU promise would stall the queue; one deadline per operation. */
const operationLimitMs = 120000;
// Below the 12 s custom connection limit.
const customTimeoutMs = 2000;
const operationTimeoutFailure = {
  code: 'execution',
  message: 'Field execution stopped responding; reload the surface and explicitly reset the recipe',
} as const;
let nextSession = 0;

export type FieldSessionApi = {
  readonly ready: Promise<FieldSessionCapabilities>;
  replace(
    document: FieldDocument,
    workspace: MainWorkspace,
    activateCustomCode: boolean,
    customCodeGrants?: readonly FieldCustomCodeGrant[],
  ): Promise<FieldSessionCommit>;
  edit(
    operations: readonly FieldEditOperation[],
    activateCustomCode?: boolean,
    workspace?: MainWorkspace,
    customCodeGrants?: readonly FieldCustomCodeGrant[],
    spatialReplay?: 'restart-affected',
    policyUpdates?: readonly FieldScalarPolicyUpdate[],
    history?: true,
  ): Promise<FieldSessionCommit>;
  /** `snap` re-fits Auto to the field as it is now: after a finished edit, and for Fit colors now. */
  setWorkspace(
    workspace: MainWorkspace,
    policyUpdates?: readonly FieldScalarPolicyUpdate[],
    snap?: AutoSnap,
  ): Promise<FieldSessionWorkspaceResult>;
  advance(seconds: number, cursor?: WorldCursor): Promise<FieldSessionCommit>;
  resetRecording(): Promise<FieldSessionRecordingResetResult>;
  /** Draws every visible surface if anything changed since the last draw; undefined when nothing did. */
  draw(): Promise<FieldFrame | undefined>;
  /** The capture is serialised with every other operation; the read after it is not. */
  observe(spec: FieldSessionObserveSpec, basisDocument: number): Promise<FieldSessionCapturedObservation>;
  attachView(surface: FieldSurfaceId, canvas: HTMLCanvasElement): Promise<void>;
  detachView(surface: FieldSurfaceId): Promise<void>;
  resizeView(surface: FieldSurfaceId, raster: ViewRaster): void;
  /** A hidden surface keeps its attachment and raster but is not planned, so it costs no GPU time. */
  setViewVisible(surface: FieldSurfaceId, visible: boolean): void;
  setProfiling(enabled: boolean): void;
  /** The app's display setting. HDR output follows it; SDR output ignores the headroom. */
  setDisplay(display: DisplaySettings): void;
  dispose(): void;
};
/**
 * The execution instance. GPU context, evaluator, queries, scene, flows, surfaces and recording streams live
 * here, on the thread that presents; `generation.session` is one instance's lifetime.
 */
export class FieldSession implements FieldSessionApi {
  readonly ready: Promise<FieldSessionCapabilities>;
  private readonly instance: FieldSessionApi;
  constructor(canvas: HTMLCanvasElement, options: FieldSessionOptions = {}) {
    this.instance = createFieldSession(canvas, options);
    this.ready = this.instance.ready;
  }
  replace(...args: Parameters<FieldSessionApi['replace']>) {
    return this.instance.replace(...args);
  }
  edit(...args: Parameters<FieldSessionApi['edit']>) {
    return this.instance.edit(...args);
  }
  setWorkspace(...args: Parameters<FieldSessionApi['setWorkspace']>) {
    return this.instance.setWorkspace(...args);
  }
  advance(...args: Parameters<FieldSessionApi['advance']>) {
    return this.instance.advance(...args);
  }
  resetRecording() {
    return this.instance.resetRecording();
  }
  draw() {
    return this.instance.draw();
  }
  observe(...args: Parameters<FieldSessionApi['observe']>) {
    return this.instance.observe(...args);
  }
  attachView(...args: Parameters<FieldSessionApi['attachView']>) {
    return this.instance.attachView(...args);
  }
  detachView(...args: Parameters<FieldSessionApi['detachView']>) {
    return this.instance.detachView(...args);
  }
  resizeView(...args: Parameters<FieldSessionApi['resizeView']>) {
    this.instance.resizeView(...args);
  }
  setViewVisible(...args: Parameters<FieldSessionApi['setViewVisible']>) {
    this.instance.setViewVisible(...args);
  }
  setProfiling(...args: Parameters<FieldSessionApi['setProfiling']>) {
    this.instance.setProfiling(...args);
  }
  setDisplay(...args: Parameters<FieldSessionApi['setDisplay']>) {
    this.instance.setDisplay(...args);
  }
  dispose() {
    this.instance.dispose();
  }
}

function createFieldSession(canvas: HTMLCanvasElement, options: FieldSessionOptions): FieldSessionApi {
  const session = ++nextSession;
  let disposed = false,
    shutdownError: Error | undefined,
    profilingEnabled = false,
    appDisplay: DisplaySettings = displayDefaults,
    announced: OutputReport | undefined,
    needsDraw = false,
    sequence = 0,
    latticeSequence = 0,
    observationPending = false;
  let context: WebGpuContext | undefined,
    evaluator: FieldWebGpu | undefined,
    queries: FieldWebGpuQueries | undefined;
  let inputs: ReturnType<typeof createFieldWebGpuInputs> | undefined, scene: Scene | undefined;
  let generation: FieldGeneration = { session, document: 0, update: 0 };
  const surfaces = new Map<FieldSurfaceId, Surface>(),
    flows = new Map<string, FlowWebGpu>();
  /** Configured canvases whose attach is still awaiting its view; teardown unconfigures them while attached to the document. */
  const attaching = new Set<GPUCanvasContext>();
  /** Raster, revision and visibility asked for a surface, kept so an ask made before it attaches still applies. */
  const viewIntents = new Map<FieldSurfaceId, { raster?: ViewRaster; revision: number; visible?: boolean }>();
  const submittedViews = new Map<FieldSurfaceId, FieldSubmittedView>();
  const controlsInFlight = new Map<string, FieldGpuScalarFrameCapture>();
  // Keys whose latest frame was skipped because a read was in flight; re-captured when idle, so a
  // paused scene ends with the statistics of its last frame.
  const controlsStale = new Set<string>();
  let activeRecording: RecordingStream | undefined,
    recordingStreamId = 0,
    recordingFaulted = false,
    recordingCleanupPending: RecordingStream | undefined;
  type ControlsFailure = { identity: FieldGpuScalarFrameIdentity; revision: number; error: unknown };
  let customPort: MessagePort | undefined,
    customSequence = 0;
  let recycled: RawCustomInput[] = [];
  let customPending:
    | {
        request: {
          id: number;
          generation: FieldGeneration;
          samples: number;
          time: number;
          inputs: readonly CustomInputDefinition[];
        };
        resolve: (result: CustomInputResult) => void;
        reject: (error: Error) => void;
        timer: ReturnType<typeof setTimeout>;
      }
    | undefined;
  let supervisor = createSupervisor();
  let readyResolve!: (value: FieldSessionCapabilities) => void, readyReject!: (reason: Error) => void;
  const ready = new Promise<FieldSessionCapabilities>((resolve, reject) => {
    readyResolve = resolve;
    readyReject = reject;
  });
  void ready.catch(() => undefined);

  function emit(event: FieldSessionEvent): void {
    try {
      options.onEvent?.(event);
    } catch (error) {
      console.error('Field session observer failed', error);
    }
  }
  function createSupervisor(): CustomInputSupervisor {
    const created: CustomInputSupervisor = new CustomInputSupervisor((failed) => {
      if (supervisor === created && !disposed) {
        dropCustom(failed.message);
      }
    }, customTimeoutMs);
    return created;
  }

  // One FIFO chain serialises every operation that touches the GPU or the scene: WebGpuContext.run refuses a
  // concurrent call, and an observation capture must not interleave with a step.
  let tail: Promise<void> = Promise.resolve(),
    queued = 0,
    idleQueued = false;
  function link<T>(operation: () => Promise<T>): Promise<T> {
    if (disposed) {
      return Promise.reject(shutdownError);
    }
    queued++;
    const result = tail.then(() => {
      queued--;
      if (disposed) {
        throw shutdownError;
      }
      return withDeadline(operation);
    });
    const next = () => {
      if (queued === 0) {
        scheduleIdle();
      }
    };
    tail = result.then(next, next);
    return result;
  }
  /** The timer starts when the operation does, so a queue behind a compile does not spend it. */
  const running = new Set<(error: Error) => void>();
  function withDeadline<T>(operation: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => fail(operationTimeoutFailure), operationLimitMs);
      running.add(reject);
      operation()
        .then(resolve, reject)
        .finally(() => {
          clearTimeout(timer);
          running.delete(reject);
        });
    });
  }
  /** Work nobody asked for: retire a failed recording, read recorded samples, read stale controls. */
  function idleNeeded() {
    return !!recordingCleanupPending || recordingUnread() || idleControlKeys().length > 0;
  }
  function scheduleIdle() {
    if (disposed || idleQueued || !idleNeeded()) {
      return;
    }
    idleQueued = true;
    link(async () => {
      idleQueued = false;
      if (recordingCleanupPending) {
        await retireFailedRecording(recordingCleanupPending);
      } else if (recordingUnread()) {
        await flushRecording(activeRecording!);
      } else if (idleControlKeys().length) {
        await refreshControls();
      }
    }).catch(() => undefined);
  }
  function fail(failed: FieldSessionFailure): void {
    if (disposed) {
      return;
    }
    emit({ kind: 'error', failure: failed, generation });
    shutdown(new FieldSessionError(failed.code, failed.message));
  }
  function contextLost(lost: FieldSessionFailure): void {
    if (!disposed) {
      emit({ kind: 'context-lost', failure: lost, generation });
      fail(lost);
    }
  }
  function toError(error: unknown, code: FieldSessionFailure['code']): FieldSessionError {
    if (error instanceof FieldSessionError) {
      return error;
    }
    const failed = failure(error, context?.status === 'failed' ? 'context-lost' : code);
    return new FieldSessionError(failed.code, failed.message);
  }
  function setGpuTimingStamp(generation: FieldGeneration, time: number, commandId?: number): void {
    context?.profiling.setStamp({
      generation: { ...generation },
      time,
      ...(commandId === undefined ? {} : { commandId }),
    });
  }
  function alive() {
    if (disposed) {
      throw new FieldSessionError('disposed', 'Field execution disposed');
    }
    if (!context || !evaluator || !queries || !inputs) {
      throw new FieldSessionError('capability', 'Field execution is not initialized');
    }
    context.assertAlive();
  }
  /** Retiring the supervisor terminates its worker, which is how a runaway custom evaluator stops. */
  function dropCustom(message: string, replacement = true) {
    const pending = customPending;
    customPending = undefined;
    customPort?.close();
    customPort = undefined;
    recycled = [];
    if (pending) {
      clearTimeout(pending.timer);
      pending.reject(Error(message));
    }
    const retired = supervisor;
    supervisor = replacement ? createSupervisor() : retired;
    retired.dispose();
  }
  function connectCustom() {
    try {
      const port = (customPort = supervisor.connect());
      port.onmessage = (event) => {
        if (customPort === port) {
          receiveCustom(event.data);
        }
      };
      port.onmessageerror = () => {
        if (customPort === port) {
          dropCustom('Custom reply could not be read');
        }
      };
      port.start();
      sendCustom();
    } catch (error) {
      dropCustom(String(error));
    }
  }
  function sendCustom() {
    if (!customPort || !customPending) {
      return;
    }
    const request = customPending.request;
    try {
      customPort.postMessage(
        request,
        request.inputs.flatMap((input) => (input.buffer ? [input.buffer] : [])),
      );
    } catch (error) {
      dropCustom(String(error));
    }
  }
  function receiveCustom(reply: CustomInputReply) {
    const pending = customPending;
    if (
      !pending ||
      !reply ||
      reply.id !== pending.request.id ||
      !sameFieldGeneration(reply.generation, pending.request.generation)
    ) {
      return;
    }
    customPending = undefined;
    clearTimeout(pending.timer);
    if (reply.kind === 'error') {
      pending.reject(Error(reply.message));
    } else if (reply.kind === 'result') {
      pending.resolve(reply);
    } else {
      pending.reject(Error('Malformed custom input reply'));
    }
  }
  function evaluateCustom(
    target: FieldGeneration,
    samples: number,
    time: number,
    definitions: readonly CustomInputDefinition[],
  ): Promise<CustomInputResult> {
    const definitionsWithBuffers = definitions.map((input) => {
      const index = recycled.findIndex(
        (previous) => previous.id === input.id && previous.values.byteLength === samples ** 2 * 4,
      );
      const buffer = index < 0 ? undefined : recycled.splice(index, 1)[0].values.buffer;
      return buffer ? { ...input, buffer } : input;
    });
    return new Promise((resolve, reject) => {
      customPending = {
        request: { id: ++customSequence, generation: target, samples, time, inputs: definitionsWithBuffers },
        resolve,
        reject,
        timer: setTimeout(() => dropCustom('Custom evaluator connection timed out'), 12000),
      };
      if (customPort) {
        sendCustom();
      } else {
        connectCustom();
      }
    });
  }
  /** The range the view roots should span now: the visible surfaces, or the scene square when none is drawn. */
  function wantedLattice(workspace: MainWorkspace): Lattice {
    const samples = requestedAnalysisSamples(workspace),
      rasters = [...surfaces.values()].filter((surface) => surface.visible).map((surface) => surface.raster);
    return rasters.length
      ? analysisLattice(samples, workspace.fixedGrid === true, workspace.camera, rasters)
      : squareLattice(samples + 1);
  }
  function queryAt(program: OrderedFieldProgram, i: number): FieldGpuQueryInput {
    const request = program.requests[i];
    return {
      root: evaluator!.output(request.nativeRoot),
      selection: request.selection,
      ...(request.referencePhase === undefined ? {} : { referencePhase: request.referencePhase }),
    };
  }
  function descriptor(
    ref: FieldRef,
    program: OrderedFieldProgram,
    requestIndex: number,
    h: number,
    previous?: Scene,
  ): FieldOutputDescriptor {
    const request = program.requests[requestIndex],
      root = program.roots[request.nativeRoot];
    const prior = previous?.outputs.get(fieldRefKey(ref))?.value.descriptor;
    const instruction = program.instructions[root.instruction];
    const derived = ref.kind === 'scalar' && (ref.output === 'amplitude' || ref.output === 'velocity');
    return {
      ref,
      units: request.outputUnits,
      evaluation: instruction.kind === 'resident-input' ? 'sampled' : 'analytic',
      lattice: { id: prior?.lattice.h === h ? prior.lattice.id : ++latticeSequence, h },
      reconstruction: derived
        ? ref.output === 'amplitude'
          ? {
              kind: 'after-reconstruction',
              source: { object: ref.object, kind: 'complex', output: 'amplitude' },
              projection: { ...ref.projection },
            }
          : {
              kind: 'after-reconstruction',
              source: { object: ref.object, kind: 'vector', output: 'velocity', meaning: 'velocity' },
              projection: { kind: 'magnitude' },
            }
        : { kind: 'component-bilinear', components: root.nativeOutput.nativeKind === 'scalar' ? 1 : 2 },
      validity:
        ref.kind === 'scalar' && ref.output === 'amplitude' && ref.projection.kind === 'phase'
          ? 'phase-nonzero'
          : 'operand-validity',
      outside: 'unavailable',
    };
  }
  function settleScalarPolicies(
    previous: Scene | undefined,
    next: Scene,
    usedFrames: ReadonlySet<string>,
    usedDormant: ReadonlySet<string>,
    replacement: boolean,
    updates: ReadonlyMap<string, FieldScalarPolicyUpdate>,
  ) {
    const dormant = next.dormantPolicies as Map<string, DormantPolicy>;
    const policyKeys = new Set(next.workspace.scalarPolicies.map((policy) => fieldRefKey(policy.output)));
    const retained = (descriptor: FieldOutputDescriptor) => {
      if (replacement || !policyKeys.has(fieldRefKey(descriptor.ref))) {
        return false;
      }
      try {
        return fieldOutputUnits(next.index, descriptor.ref) === descriptor.units;
      } catch {
        return false;
      }
    };
    for (const [key, policy] of previous?.dormantPolicies ?? []) {
      if (usedDormant.has(key)) {
        continue;
      }
      if (!next.scalarFrames.has(key) && retained(policy.descriptor)) {
        dormant.set(key, { ...policy, update: mergePolicyUpdate(policy.update, updates.get(key)) });
      } else {
        queries!.releaseScalarPolicy(policy.state);
      }
    }
    for (const [key, frame] of previous?.scalarFrames ?? []) {
      if (usedFrames.has(key)) {
        continue;
      }
      const descriptor = previous!.outputs.get(key)!.value.descriptor;
      if (!next.scalarFrames.has(key) && retained(descriptor)) {
        dormant.set(key, {
          state: queries!.detachScalarPolicy(frame),
          descriptor,
          sceneAt: previous!.state.time,
          update: updates.get(key),
        });
      } else {
        queries!.releaseScalarFrame(frame);
      }
    }
  }
  async function copyControls(
    current: Scene,
    captures: FieldGpuScalarFrameCapture[],
    failures: ControlsFailure[],
    keys?: ReadonlySet<string>,
  ): Promise<boolean> {
    let attempted = false;
    for (const [key, frame] of current.scalarFrames) {
      if (keys && !keys.has(key)) {
        continue;
      }
      if (controlsInFlight.has(key)) {
        controlsStale.add(key);
        continue;
      }
      attempted = true;
      try {
        // With the histogram: X-ray's Field analytics shows it, and it adds 256 bytes to the copy.
        const capture = await queries!.captureScalarFrame(frame, true);
        controlsInFlight.set(key, capture);
        captures.push(capture);
      } catch (error) {
        failures.push({ identity: frame.identity, revision: frame.revision, error });
      }
    }
    return attempted;
  }
  function reportRecordingFailure(stream: RecordingStream, error: unknown) {
    if (stream.failed || stream.closed) {
      return;
    }
    stream.failed = true;
    if (activeRecording === stream) {
      activeRecording = undefined;
    }
    recordingFaulted = true;
    emit({
      kind: 'recording-error',
      stream: stream.context,
      throughSequence: stream.sequence,
      failure: failure(error, 'observation'),
    });
    recordingCleanupPending = stream;
  }
  function failRecordingStart(stream: FieldSessionRecordingContext, error: unknown) {
    recordingFaulted = true;
    emit({
      kind: 'recording-error',
      stream,
      throughSequence: 0,
      failure: failure(error, 'observation'),
    });
  }
  async function flushRecording(stream: RecordingStream): Promise<void> {
    if (stream.failed || !stream.pending.length) {
      return;
    }
    const metadata = stream.pending.slice();
    try {
      const capture = await queries!.captureScalarRecording(stream.ring);
      if (capture.count !== metadata.length) {
        throw Error('Recording ring metadata count does not match its captured samples');
      }
      stream.pending.splice(0, metadata.length);
      let read!: Promise<void>;
      read = (async () => {
        try {
          const readbackStarted = performance.now();
          const samples = await queries!.readScalarRecordingCapture(capture);
          const readbackMs = performance.now() - readbackStarted;
          if (samples.length !== metadata.length) {
            throw Error('Recording capture returned an incomplete sample batch');
          }
          if (stream.failed || stream.closed) {
            return;
          }
          const observations = metadata.map((entry, index) => {
            const sample: FieldGpuSample = samples[index];
            if (sample.kind !== FIELD_GPU_SAMPLE_ABI.scalarKind) {
              throw Error('Recording capture returned a non-scalar sample');
            }
            const value =
              sample.nativeValid && Number.isFinite(sample.components[0]) ? sample.components[0] : null;
            return Object.freeze({
              sequence: entry.sequence,
              generation: Object.freeze({ ...entry.generation }),
              time: entry.time,
              fixedStep: entry.fixedStep,
              value,
            });
          });
          emit({
            kind: 'recording-batch',
            readbackMs,
            stream: stream.context,
            observations: Object.freeze(observations),
            closed: false,
          });
        } catch (error) {
          reportRecordingFailure(stream, error);
        } finally {
          if (stream.inFlight === read) {
            stream.inFlight = undefined;
          }
          // Picks up samples appended during this read, which no later command may come to read when paused.
          scheduleIdle();
        }
      })();
      stream.inFlight = read;
    } catch (error) {
      reportRecordingFailure(stream, error);
    }
  }
  /**
   * Appended samples that no read is picking up. Reading them as soon as the previous read lands keeps the plot
   * following the recording (fx-bnm); one read in flight sets the cadence.
   */
  function recordingUnread(): boolean {
    const stream = activeRecording;
    return !!stream && !stream.failed && !stream.closed && !stream.inFlight && stream.pending.length > 0;
  }
  async function waitForRecordingRoom(stream: RecordingStream, forceDrain = false): Promise<void> {
    if (stream.failed || (!forceDrain && stream.pending.length < FIELD_GPU_SCALAR_RECORDING_CAPACITY)) {
      return;
    }
    if (stream.inFlight) {
      await stream.inFlight;
    }
    if (!stream.failed) {
      await flushRecording(stream);
    }
  }
  async function appendRecordingSample(
    current: Scene,
    sampleGeneration: FieldGeneration,
    commandId: number | undefined,
    fixedStep: boolean,
  ): Promise<void> {
    const stream = activeRecording;
    if (!stream || stream.failed || stream.closed) {
      return;
    }
    const point = current.workspace.probes.point,
      output = point && current.outputs.get(fieldRefKey(point.output));
    if (!point || !output || point.output.kind !== 'scalar') {
      reportRecordingFailure(
        stream,
        Error('Accepted recording point no longer resolves to its scalar output'),
      );
      return;
    }
    const metadata: RecordingRecordMetadata = Object.freeze({
      sequence: ++stream.sequence,
      generation: Object.freeze({ ...sampleGeneration }),
      time: current.state.time,
      fixedStep,
    });
    try {
      setGpuTimingStamp(sampleGeneration, current.state.time, commandId);
      let appended = await queries!.appendScalarRecordingPoint(
        stream.ring,
        output.query,
        point.position,
        directRead(current, point.output),
      );
      if (!appended) {
        await waitForRecordingRoom(stream, true);
        if (stream.failed) {
          return;
        }
        appended = await queries!.appendScalarRecordingPoint(
          stream.ring,
          output.query,
          point.position,
          directRead(current, point.output),
        );
      }
      if (!appended) {
        throw Error('Recording ring remained full after draining its unread batch');
      }
      stream.pending.push(metadata);
    } catch (error) {
      reportRecordingFailure(stream, error);
    }
  }
  async function closeRecording(stream: RecordingStream): Promise<void> {
    if (stream.failed || stream.closed) {
      return;
    }
    while (!stream.failed) {
      if (stream.inFlight) {
        await stream.inFlight;
      }
      if (stream.failed || !stream.pending.length) {
        break;
      }
      await flushRecording(stream);
    }
    if (stream.failed) {
      return;
    }
    try {
      queries!.retireScalarRecordingRing(stream.ring);
      stream.closed = true;
      if (activeRecording === stream) {
        activeRecording = undefined;
      }
      emit({
        kind: 'recording-batch',
        stream: stream.context,
        observations: Object.freeze([]),
        closed: true,
      });
    } catch (error) {
      reportRecordingFailure(stream, error);
    }
  }
  async function resetRecordingStream(): Promise<number> {
    const retiredThroughStreamId = recordingStreamId;
    const stream = activeRecording ?? recordingCleanupPending;
    if (stream) {
      activeRecording = undefined;
      if (recordingCleanupPending === stream) {
        recordingCleanupPending = undefined;
      }
      stream.closed = true;
      stream.pending.length = 0;
      if (stream.inFlight) {
        await stream.inFlight;
      }
      queries!.discardScalarRecordingRing(stream.ring);
      queries!.retireScalarRecordingRing(stream.ring);
    }
    recordingFaulted = false;
    if (scene) {
      await reconcileRecording(scene, false);
    }
    return retiredThroughStreamId;
  }
  async function reconcileRecording(current: Scene, replacement: boolean): Promise<void> {
    let desired: FieldSessionRecordingContext | undefined;
    try {
      desired = recordingContextFor(current, recordingStreamId + 1);
    } catch (error) {
      const active = activeRecording,
        invalidContext = recordingContextForError(current, recordingStreamId + 1);
      if (active) {
        await closeRecording(active);
      }
      if (!active?.failed && invalidContext) {
        failRecordingStart(invalidContext, error);
      } else if (!active?.failed && active) {
        failRecordingStart(active.context, error);
      }
      return;
    }
    const active = activeRecording;
    if (
      active &&
      (replacement || !desired || recordingContextKey(active.context) !== recordingContextKey(desired))
    ) {
      await closeRecording(active);
    }
    if (!desired) {
      recordingFaulted = false;
      return;
    }
    if (replacement && !active?.failed) {
      recordingFaulted = false;
    }
    if (recordingFaulted || activeRecording) {
      return;
    }
    const recordingContext = Object.freeze({ ...desired, streamId: ++recordingStreamId });
    try {
      const ring = await queries!.createScalarRecordingRing();
      activeRecording = {
        context: recordingContext,
        ring,
        sequence: 0,
        pending: [],
        failed: false,
        closed: false,
      };
    } catch (error) {
      failRecordingStart(recordingContext, error);
    }
  }
  async function retireFailedRecording(stream: RecordingStream): Promise<void> {
    try {
      if (stream.inFlight) {
        await stream.inFlight;
      }
      if (stream.pending.length) {
        const capture = await queries!.captureScalarRecording(stream.ring);
        stream.pending.length = 0;
        await queries!.readScalarRecordingCapture(capture).catch(() => undefined);
      }
      queries!.retireScalarRecordingRing(stream.ring);
    } catch {
      // Context loss or a second map failure leaves disposal as the final owner cleanup.
    }
    if (recordingCleanupPending === stream) {
      recordingCleanupPending = undefined;
    }
  }
  function controlsFailure(identity: FieldGpuScalarFrameIdentity, revision: number, error: unknown) {
    if (disposed) {
      return;
    }
    if (context?.status === 'failed') {
      contextLost(failure(error, 'context-lost'));
    } else {
      emit({
        kind: 'scalar-controls-error',
        identity,
        revision,
        failure: failure(error, 'observation'),
      });
    }
  }
  function startControlReads(captures: FieldGpuScalarFrameCapture[], failures: ControlsFailure[]) {
    if (disposed) {
      return;
    }
    for (const failed of failures) {
      controlsFailure(failed.identity, failed.revision, failed.error);
    }
    for (const capture of captures) {
      const key = fieldRefKey(capture.identity.output),
        query = queries!;
      const readbackStarted = performance.now();
      void query
        .readCapture(capture)
        .then((observation) => {
          emit({
            kind: 'scalar-controls',
            observation,
            readbackMs: performance.now() - readbackStarted,
          });
        })
        .catch((error) => {
          controlsFailure(capture.identity, capture.revision, error);
        })
        .finally(() => {
          if (controlsInFlight.get(key) === capture) {
            controlsInFlight.delete(key);
          }
          if (controlsStale.has(key)) {
            scheduleIdle();
          }
        });
    }
  }
  function diagnostics(started: number, timings?: MutableUpdateTimings) {
    const field = evaluator!.stats,
      input = inputs!.stats,
      query = queries!.stats;
    const tracerStats = [...flows.values()].map((flow) => flow.stats);
    return {
      updateMs: performance.now() - started,
      ...(timings ? { timings: { ...timings } } : {}),
      parameterUploadBytes:
        field.parameterUploadBytes +
        query.parameterUploadBytes +
        tracerStats.reduce((sum, flow) => sum + flow.parameterUploadBytes, 0),
      inputUploadBytes: input.inputUploadBytes,
      readbackBytes: query.readbackBytes,
      liveBuffers:
        field.liveBuffers +
        input.liveBuffers +
        query.liveBuffers +
        tracerStats.reduce((sum, flow) => sum + flow.liveBuffers, 0),
    };
  }
  /** The output's display code with the evaluator buffers it reads, for point reads anywhere in the world. */
  function directRead(current: Scene, ref: FieldRef): FieldGpuDirectRead {
    const display = current.analyticDisplays.get(current.nativeRoots.get(fieldRefKey(ref))!)!;
    const residentInputs = inputs!.buffer();
    return {
      code: display.preparation.code,
      parameters: evaluator!.parameters(),
      ...(residentInputs ? { inputs: residentInputs } : {}),
    };
  }
  function planView(current: Scene, id: FieldSurfaceId, surface: Surface) {
    const workspace = current.workspace,
      mode = workspace.modes[workspace.experiments.active],
      binding = id === 'primary' ? mode.primary : mode.comparison;
    if (!binding || !surface.visible) {
      return undefined;
    }
    const output = current.outputs.get(fieldRefKey(binding.output))!;
    const raster = surface.raster;
    if (Math.max(raster.width, raster.height) > context!.capabilities.limits.maxTextureDimension2D) {
      throw Error('View exceeds actual device texture limits');
    }
    const scalar: FieldRef<ScalarSelection> | undefined =
      binding.kind === 'scalar'
        ? binding.output
        : binding.kind === 'phase-density'
          ? {
              object: binding.output.object,
              kind: 'scalar',
              output: 'amplitude',
              projection: { kind: 'density' },
            }
          : undefined;
    const policy = scalar ? scalarPolicy(workspace, scalar) : undefined;
    const scalarFrame = scalar ? current.scalarFrames.get(fieldRefKey(scalar)) : undefined;
    // Scalar outputs take the colour range from the scalar frame on the GPU; this is the fallback.
    const colorBounds = policy?.bounds ?? { min: 0, max: 1 };
    const tracers = binding.kind === 'velocity' ? flows.get(binding.output.object)?.output() : undefined;
    const xray = workspace.xray === true && binding.kind === 'scalar';
    const look = {
      ...(xray ? xrayLook(mode.look) : mode.look),
      ...(binding.kind === 'scalar' && binding.shadingOverride ? { shading: binding.shadingOverride } : {}),
      ...(binding.kind === 'velocity'
        ? {
            shading: 'direction' as const,
            levels: false,
            gradient: false,
            overlays: { ...mode.look.overlays, contour: false, points: false },
          }
        : {}),
      ...(binding.kind === 'phase-density' && mode.look.shading !== 'shadingNone'
        ? { shading: 'heatmap' as const }
        : {}),
      ...(binding.kind === 'phase-density' ? { gradient: false } : {}),
    };
    const display = current.analyticDisplays.get(current.nativeRoots.get(fieldRefKey(binding.output))!)!;
    const residentInputs = inputs!.buffer();
    const analyticDisplay: FieldAnalyticDisplay = {
      root: output.query.root,
      preparation: display.preparation,
      parameters: evaluator!.parameters(),
      ...(residentInputs ? { inputs: residentInputs } : {}),
      sources: display.sources,
      ...(display.preparation.wavePhaseDiagnostics
        ? { wavePhaseDiagnostics: display.preparation.wavePhaseDiagnostics }
        : {}),
    };
    const request: FieldViewRequest = {
      surface: id,
      output: binding.output,
      analyticDisplay,
      ...(binding.kind === 'scalar' && binding.contourMode ? { contourMode: binding.contourMode } : {}),
      ...(xray ? { xray: true as const } : {}),
      ...(scalarFrame ? { scalarFrame } : {}),
      look,
      ...(policy ? { scalarPolicy: policy } : {}),
      colorBounds,
      dither: true,
      headroom: appDisplay.headroom,
      simulationTime: current.state.time,
      ...(binding.kind === 'phase-density' ? { phaseDensityBounds: binding.densityBounds } : {}),
      ...(binding.kind === 'velocity'
        ? { flow: { appearance: binding.appearance, ...(tracers ? { tracers } : {}) } }
        : {}),
      camera: workspace.camera,
      raster,
    };
    return { root: output.query.root, request, revision: surface.revision };
  }
  /**
   * Pan, zoom and resize move the range the view roots span, never the document or the state. This re-plans the same
   * ones onto the new range and evaluates it, leaving custom JS, Flow, recording and Auto untouched.
   */
  async function syncLattice(): Promise<void> {
    const current = scene!,
      want = wantedLattice(current.workspace);
    if (sameLattice(want, current.viewLattice)) {
      return;
    }
    const workspace = current.workspace,
      requested = requestsFor(workspace, want);
    const program = createOrderedFieldProgram(
      current.document,
      current.index,
      workspace.experiments,
      workspace.experiments.active,
      requested,
    );
    const layout = describeFieldInputs(program, current.index, requestedAnalysisSamples(workspace)),
      preparedProgram = prepareFieldProgram(program, current.document, current.state, layout.bindings),
      prepared = prepareFieldWgsl(preparedProgram),
      analyticDisplays = prepareNativeAnalyticDisplays(
        current.document,
        current.index,
        program,
        preparedProgram,
      );
    await evaluator!.evaluate(prepared, inputs!.buffer());
    const outputs = new Map<string, PublishedOutput>(),
      nativeRoots = new Map<string, number>();
    for (const [key, roots] of rootsByRef(requested)) {
      const i = roots.view ?? roots.statistics!,
        query = queryAt(program, i);
      nativeRoots.set(key, program.requests[i].nativeRoot);
      outputs.set(key, {
        ...current.outputs.get(key)!,
        query,
        statsQuery: roots.statistics === undefined ? query : queryAt(program, roots.statistics),
      });
    }
    scene = {
      ...current,
      program,
      nativeRoots,
      analyticDisplays,
      outputs,
      viewLattice: want,
      computeTopology: prepared.topologyKey,
      packedParameterBytes: prepared.params.byteLength,
      packedInputBytes: prepared.inputBufferByteLength,
    };
  }
  /** What the canvases should be, from the app's display setting, this browser and what the display reports now. */
  function wantedOutput(): OutputReport {
    return resolveOutput(
      appDisplay.hdr,
      context!.capabilities.canvasFormat,
      context!.capabilities.float16Canvas,
      readDisplay(),
    );
  }
  /** Says what the canvases are, once per change, so a paused scene shows it too. */
  function announce(output: OutputReport) {
    if (JSON.stringify(output) !== JSON.stringify(announced)) {
      announced = output;
      emit({ kind: 'output', output });
    }
  }
  /** Reconfigures the canvas and swaps the view's pipelines when the wanted output changed (switch or display). */
  async function followOutput(surface: Surface) {
    const wanted = wantedOutput();
    announce(wanted);
    if (outputKey(wanted) !== outputKey(surface.output)) {
      const renderer = await createFieldWebGpuView(context!, wanted);
      if (disposed) {
        renderer.dispose();
        return;
      }
      configureOutput(surface.presentation, context!.device.gpu, wanted);
      surface.renderer.dispose();
      surface.renderer = renderer;
    }
    surface.output = wanted;
  }
  async function renderViews(): Promise<FieldDrawError[]> {
    if (!scene || disposed) {
      return [];
    }
    setGpuTimingStamp(generation, scene.state.time);
    const errors: FieldDrawError[] = [];
    try {
      await syncLattice();
    } catch (error) {
      errors.push({
        surface: surfaces.keys().next().value ?? 'primary',
        message: error instanceof Error ? error.message : String(error),
      });
    }
    for (const [id, surface] of surfaces) {
      try {
        await followOutput(surface);
        const plan = planView(scene, id, surface);
        if (plan) {
          await surface.renderer.render(plan.root, plan.request, () =>
            presentationTarget(surface, plan.request.raster),
          );
          submittedViews.set(id, {
            surface: id,
            revision: plan.revision,
            raster: plan.request.raster,
            camera: plan.request.camera,
            output: plan.request.output,
            generation: { ...generation },
          });
        }
      } catch (error) {
        errors.push({ surface: id, message: error instanceof Error ? error.message : String(error) });
      }
    }
    return errors;
  }
  async function execute(command: FieldSessionCommand): Promise<CommandResult> {
    const id = ++sequence;
    const started = performance.now();
    const timings: MutableUpdateTimings = { basis: 'update-wall' };
    const returnedCustom: FieldRawCustomInput[] = [];
    const controlCaptures: FieldGpuScalarFrameCapture[] = [],
      controlsErrors: ControlsFailure[] = [];
    let topology: Readonly<{ addedIds: readonly string[]; removedIds: readonly string[] }> = {
      addedIds: [],
      removedIds: [],
    };
    let structuralEdit = false;
    try {
      alive();
      if (command.kind === 'reset-recording') {
        const retiredThroughStreamId = await resetRecordingStream();
        return { kind: 'recording-reset', generation, retiredThroughStreamId };
      }
      setGpuTimingStamp(generation, scene?.state.time ?? 0, id);
      if (activeRecording) {
        await waitForRecordingRoom(activeRecording);
      }
      const planningStarted = performance.now();
      let document: FieldDocument, workspace: MainWorkspace, state: SpatialRuntimeState;
      let index: ReadonlyMap<string, FieldObjectDefinition>;
      let spatialChanges: readonly SpatialDefinitionChange[] = [];
      if (command.kind === 'replace') {
        document = command.document;
        workspace = copyMainWorkspace(command.workspace);
        index = validateMainWorkspaceBindings(document, workspace);
        state = createSpatialState(document.root);
      } else {
        if (!scene) {
          throw Error('Load a recipe before editing, stepping or setting its workspace');
        }
        document = scene.document;
        index = scene.index;
        state = scene.state;
        workspace = scene.workspace;
        if (command.kind === 'edit') {
          const edited = applyFieldEdits(document, command.operations);
          document = edited.document;
          topology = { addedIds: edited.addedIds, removedIds: edited.removedIds };
          structuralEdit = command.operations.some(
            (operation) => operation.kind === 'insert-object' || operation.kind === 'remove-object',
          );
          index = indexTree(document);
          spatialChanges = edited.spatialTargets.map((target) => {
            const before = scene!.index.get(target),
              after = index.get(target);
            if (!after) {
              throw Error(`Spatial edit target '${target}' is missing from the admitted document`);
            }
            return { before: before ?? after, after };
          });
        }
        const workspaceIntent =
          command.kind === 'workspace' || command.kind === 'edit' ? command.workspace : undefined;
        if (workspaceIntent) {
          workspace = copyMainWorkspace(workspaceIntent);
          if (
            workspace.experiments.painted !== scene.workspace.experiments.painted ||
            workspace.experiments.living !== scene.workspace.experiments.living ||
            workspace.experiments.scalarAggregate !== scene.workspace.experiments.scalarAggregate
          ) {
            throw Error('Workspace intents cannot replace experiment ownership');
          }
        }
        if (command.kind === 'edit') {
          if (structuralEdit) {
            if (workspace.experiments.active !== 'living') {
              throw Error('Structural edits require the active Living branch');
            }
            assertRemovedOutputsUnused(workspace, topology.removedIds);
            workspace = cleanRemovedWorkspaceReferences(workspace, topology.removedIds);
            if (fieldEditTargets(command.operations).includes(document.root.id)) {
              throw Error(`Structural edits cannot target document root '${document.root.id}'`);
            }
          }
          validateAdmittedWorkspaceBindings(document, workspace, index);
        }
      }
      if (command.kind === 'edit' && (topology.addedIds.length || topology.removedIds.length)) {
        assertSpatialTargetsInActiveBranch(index, workspace, topology.addedIds);
        state = reconcileSpatialTopology(document.root, state, topology);
        const addedChanges = topology.addedIds.map((id) => {
          const node = index.get(id)!;
          return { before: node, after: node };
        });
        assertSpatialTargetMotionGeometry(document.root, state, addedChanges);
      }
      if (command.kind === 'edit' && spatialChanges.length) {
        assertSpatialTargetsInActiveBranch(
          index,
          workspace,
          spatialChanges.map(({ after }) => after.id),
        );
        state = reconcileSpatialEdits(document.root, state, spatialChanges, command.spatialReplay);
        assertSpatialTargetMotionGeometry(document.root, state, spatialChanges);
      }
      const lattice = wantedLattice(workspace),
        requested = requestsFor(workspace, lattice),
        signature = requestSignature(workspace, requested);
      const updates = policyUpdates(command),
        policyRevisions = policyRevisionMap(
          workspace,
          updates,
          command.kind === 'replace' ? undefined : scene,
        );
      for (const { ref } of requested) {
        if (ref.kind === 'scalar') {
          const key = fieldRefKey(ref),
            dormant = command.kind === 'replace' ? undefined : scene?.dormantPolicies.get(key);
          validateScalarFrameConfig(
            scalarConfig(
              scalarPolicy(workspace, ref),
              0,
              false,
              mergePolicyUpdate(dormant?.update, updates.get(key)),
            ),
          );
        }
      }
      if (command.kind === 'workspace' && signature === scene!.requestedSignature) {
        addUpdateTiming(timings, 'planningMs', planningStarted);
        const scalarFrames = new Map(scene!.scalarFrames),
          changedPolicies = new Set<string>();
        const analysisStarted = performance.now();
        for (const [key, output] of scene!.outputs) {
          const ref = output.value.descriptor.ref;
          if (ref.kind !== 'scalar') {
            continue;
          }
          const policy = scalarPolicy(workspace, ref),
            before = scalarPolicy(scene!.workspace, ref),
            snapping =
              autoSnapped(command.kind === 'workspace' ? command.snap : undefined, key) ||
              autoRefit(before, policy);
          if (!updates.has(key) && sameAutoSettings(policy, before) && !snapping) {
            continue;
          }
          scalarFrames.set(
            key,
            await queries!.updateScalarFrame(
              output.statsQuery,
              scalarConfig(policy, 0, snapping, updates.get(key)),
              scalarIdentity(
                ref,
                output.value.descriptor,
                generation,
                scene!.state.time,
                policyRevisions.get(key) ?? 0,
              ),
              scalarFrames.get(key),
            ),
          );
          changedPolicies.add(key);
        }
        addUpdateTiming(timings, 'analysisMs', analysisStarted);
        const dormantPolicies = new Map(
          [...scene!.dormantPolicies].map(
            ([key, policy]) =>
              [key, { ...policy, update: mergePolicyUpdate(policy.update, updates.get(key)) }] as const,
          ),
        );
        scene = { ...scene!, workspace, scalarFrames, dormantPolicies, policyRevisions };
        await reconcileRecording(scene, false);
        const observationCopyStarted = performance.now();
        const copiedControls = await copyControls(scene, controlCaptures, controlsErrors, changedPolicies);
        if (copiedControls) {
          addUpdateTiming(timings, 'observationCopyMs', observationCopyStarted);
        }
        needsDraw = true;
        return {
          kind: 'workspace',
          generation,
          outputs: [...scene.outputs.values()].map((output) => output.value),
          diagnostics: diagnostics(started, timings),
        };
      }
      // One scene step covers the elapsed time. Flow and recording step in fixed slices of it, so an advance
      // owes zero, one or several of them, each Flow step holding the pre-update frame (the only pose there is).
      const flowSteps = new Map<string, { frame: CompositionFrame }[]>();
      let owedSteps = command.kind === 'replace' ? 0 : scene!.owedSteps,
        stepsTaken = 0;
      if (command.kind === 'advance') {
        if (workspace.experiments.active === 'painted') {
          throw new FieldSessionError('capability', 'Painted does not advance the simulation clock');
        }
        const owed = owedSteps + command.seconds * fixedStepsPerSecond;
        stepsTaken = takeFixedSteps(owed);
        owedSteps = owed - stepsTaken;
        const frames = spatialWorldFrames(document.root, state);
        for (const node of index.values()) {
          if (node.kind === 'vector-field') {
            flowSteps.set(
              node.id,
              Array.from({ length: stepsTaken }, () => ({ frame: frames.get(node.id)! })),
            );
          }
        }
        state = advanceSpatialState(
          document.root,
          state,
          command.seconds,
          command.cursor,
          workspace.experiments.living,
        );
      }
      const target: FieldGeneration = {
        session,
        document: generation.document + (command.kind === 'edit' || command.kind === 'replace' ? 1 : 0),
        update: state.update,
      };
      setGpuTimingStamp(target, state.time, id);
      const permissions = new Map(command.kind === 'replace' ? [] : scene!.customPermissions);
      for (const [id, code] of permissions) {
        const node = index.get(id);
        if (
          node?.kind !== 'field' ||
          node.producer.kind !== 'influence' ||
          node.producer.formula !== 'custom' ||
          node.producer.code !== code
        ) {
          permissions.delete(id);
        }
      }
      const activatedTargets = new Set(
        command.kind === 'edit' && command.activateCustomCode
          ? fieldEditCustomCodeTargets(command.operations)
          : [],
      );
      if ((command.kind === 'replace' || command.kind === 'edit') && command.activateCustomCode) {
        for (const node of index.values()) {
          if (
            (command.kind === 'replace' || activatedTargets.has(node.id)) &&
            node.kind === 'field' &&
            node.producer.kind === 'influence' &&
            node.producer.formula === 'custom'
          ) {
            permissions.set(node.id, node.producer.code);
          }
        }
      }
      if (command.kind === 'replace' && command.customCodeGrants !== undefined) {
        validateCustomCodeGrants(command.customCodeGrants, index, 'replacement');
        for (const grant of command.customCodeGrants) {
          permissions.set(grant.id, grant.code);
        }
      }
      if (command.kind === 'edit' && command.customCodeGrants !== undefined) {
        const targets = new Set(fieldEditCustomCodeTargets(command.operations));
        validateCustomCodeGrants(command.customCodeGrants, index, 'history', targets);
        for (const grant of command.customCodeGrants) {
          permissions.set(grant.id, grant.code);
        }
      }
      const program = createOrderedFieldProgram(
        document,
        index,
        workspace.experiments,
        workspace.experiments.active,
        requested,
      );
      const layout = describeFieldInputs(program, index, requestedAnalysisSamples(workspace)),
        frames = spatialWorldFrames(document.root, state);
      const activeFlows = enabledFlows(document, workspace);
      addUpdateTiming(timings, 'planningMs', planningStarted);
      const hasCustom = layout.regions.some((region) => region.kind === 'custom'),
        customStarted = performance.now();
      const definitions: CustomInputDefinition[] = [];
      let customSamples = 0;
      for (const region of layout.regions) {
        if (region.kind === 'custom') {
          const node = index.get(region.id) as FieldObjectDefinition & {
            kind: 'field';
            producer: { kind: 'influence' };
          };
          if (permissions.get(node.id) !== node.producer.code) {
            throw new FieldSessionError(
              'capability',
              'Custom JavaScript requires explicit activation before execution',
            );
          }
          permissions.set(node.id, node.producer.code);
          const transform = inverseCompositionFrame(frames.get(node.id)!);
          const p = compositionTransformPoint(transform, 0, 0),
            x = compositionTransformVector(transform, 1, 0),
            y = compositionTransformVector(transform, 0, 1);
          customSamples = region.samples;
          definitions.push({
            id: node.id,
            code: node.producer.code,
            softness: node.producer.softness,
            worldToLocal: [x.x, y.x, p.x - 0.5, x.y, y.y, p.y - 0.5],
          });
        }
      }
      const chunkSize = Math.min(32, Math.floor((64 * 1024 ** 2) / customSamples ** 2 / 4));
      for (let offset = 0; offset < definitions.length; offset += chunkSize) {
        const chunk = definitions.slice(offset, offset + chunkSize),
          result = await evaluateCustom(target, customSamples, state.time, chunk);
        if (
          !Array.isArray(result.inputs) ||
          result.inputs.length !== chunk.length ||
          result.inputs.some(
            (input, i) =>
              input.id !== chunk[i].id ||
              !(input.values instanceof Float32Array) ||
              input.values.length !== customSamples ** 2,
          )
        ) {
          dropCustom('Custom evaluator returned invalid input bindings');
          throw Error('Custom evaluator returned invalid input bindings');
        }
        returnedCustom.push(...result.inputs);
      }
      if (hasCustom) {
        addUpdateTiming(timings, 'customMs', customStarted);
      }
      if (!layout.regions.some((region) => region.kind === 'custom') && customPort) {
        dropCustom('Custom input no longer enabled');
      }
      const fieldPlanningStarted = performance.now();
      const preparedProgram = prepareFieldProgram(program, document, state, layout.bindings),
        prepared = prepareFieldWgsl(preparedProgram),
        analyticDisplays =
          command.kind === 'advance' && canReuseAnalyticDisplays(scene!, preparedProgram, prepared)
            ? scene!.analyticDisplays
            : prepareNativeAnalyticDisplays(document, index, program, preparedProgram);
      addUpdateTiming(timings, 'planningMs', fieldPlanningStarted);
      // Everything above only plans, so a refusal so far leaves the running scene untouched. From here
      // on the GPU is written in place, and Flow goes first because its plan owner can still refuse.
      const flowStarted = performance.now(),
        nextFlows = new Map<string, FlowWebGpu>();
      try {
        for (const [flowId, { node, enabled }] of activeFlows) {
          const previous = command.kind === 'replace' ? undefined : flows.get(flowId),
            adapter = previous ?? createFlowWebGpu(context!);
          nextFlows.set(flowId, adapter);
          const setup = {
            definition: node,
            frame: frames.get(flowId)!,
            samples: requestedAnalysisSamples(workspace),
            enabled,
          };
          if (!previous) {
            await adapter.reset(setup);
          } else if (command.kind === 'advance') {
            // A disabled Flow holds no moving state; its frame is resupplied by the next edit.
            if (enabled && stepsTaken > 0) {
              await adapter.advance({ ticks: flowSteps.get(flowId)! });
            }
          } else if (flowResetRequired(previous.metadata().definition, node)) {
            await adapter.reset(setup);
          } else {
            await adapter.edit(setup);
          }
        }
      } catch (error) {
        for (const adapter of nextFlows.values()) {
          if (![...flows.values()].includes(adapter)) {
            adapter.dispose();
          }
        }
        throw error;
      }
      if (activeFlows.size) {
        addUpdateTiming(timings, 'flowMs', flowStarted);
      }
      const inputStarted = performance.now();
      inputs!.upload(layout, returnedCustom);
      addUpdateTiming(timings, 'inputMs', inputStarted);
      const fieldStarted = performance.now();
      await evaluator!.evaluate(prepared, inputs!.buffer());
      addUpdateTiming(timings, 'fieldMs', fieldStarted);
      const outputs = new Map<string, PublishedOutput>(),
        nativeRoots = new Map<string, number>(),
        scalarFrames = new Map<string, FieldGpuScalarFrame>();
      const usedFrames = new Set<string>(),
        usedDormant = new Set<string>();
      const analysisStarted = performance.now();
      const rootsOf = rootsByRef(requested);
      const queryOf = (i: number) => queryAt(program, i);
      for (const [refKey, roots] of rootsOf) {
        // A probe-only scalar has just the statistics root, which then also stands in for the view.
        const i = roots.view ?? roots.statistics!,
          ref = requested[i].ref,
          request = program.requests[i];
        nativeRoots.set(refKey, request.nativeRoot);
        const query = queryOf(i),
          statsQuery = roots.statistics === undefined ? query : queryOf(roots.statistics);
        const outputDescriptor = descriptor(
            ref,
            program,
            i,
            1 / requestedAnalysisSamples(workspace),
            command.kind === 'replace' ? undefined : scene,
          ),
          analyticDisplay = analyticDisplays.get(request.nativeRoot);
        outputs.set(refKey, {
          query,
          statsQuery,
          value: {
            descriptor: outputDescriptor,
            appearanceAvailability: appearanceAvailability(ref, outputDescriptor, analyticDisplay),
          },
        });
        if (ref.kind === 'scalar') {
          const key = fieldRefKey(ref),
            oldDescriptor = scene?.outputs.get(key)?.value.descriptor,
            dormant = command.kind === 'replace' ? undefined : scene?.dormantPolicies.get(key),
            active =
              command.kind !== 'replace' && oldDescriptor?.units === outputDescriptor.units
                ? scene?.scalarFrames.get(key)
                : undefined,
            retained = dormant?.descriptor.units === outputDescriptor.units ? dormant : undefined,
            prior = active ?? retained?.state;
          const policy = scalarPolicy(workspace, ref),
            sceneAt = retained?.sceneAt ?? scene?.state.time ?? 0;
          const reset =
            scalarReset(
              oldDescriptor ?? retained?.descriptor,
              outputDescriptor,
              // A load or reset, and Undo and Redo, re-fit Auto to the restored field so the picture matches the
              // earlier one instead of leaving the remembered range behind (fx-3ol).
              command.kind === 'replace' || (command.kind === 'edit' && command.history === true),
            ) ||
            // A scene time that runs backwards (a replayed motion) is a new run.
            state.time < sceneAt ||
            (command.kind === 'workspace' && autoSnapped(command.snap, key)) ||
            (command.kind !== 'replace' && autoRefit(scalarPolicy(scene!.workspace, ref), policy));
          const config = scalarConfig(
            policy,
            reset ? 0 : state.time - sceneAt,
            reset,
            mergePolicyUpdate(retained?.update, updates.get(key)),
          );
          const identity = scalarIdentity(
            ref,
            outputDescriptor,
            target,
            state.time,
            policyRevisions.get(key) ?? 0,
          );
          scalarFrames.set(key, await queries!.updateScalarFrame(statsQuery, config, identity, prior));
          if (active) {
            usedFrames.add(key);
          } else if (retained) {
            usedDormant.add(key);
          }
        }
      }
      addUpdateTiming(timings, 'analysisMs', analysisStarted);
      const nextScene: Scene = {
        document,
        index,
        workspace,
        state,
        owedSteps,
        program,
        nativeRoots,
        analyticDisplays,
        requestedSignature: signature,
        outputs,
        customPermissions: permissions,
        scalarFrames,
        dormantPolicies: new Map(),
        policyRevisions,
        viewLattice: lattice,
        computeTopology: prepared.topologyKey,
        packedParameterBytes: prepared.params.byteLength,
        packedInputBytes: prepared.inputBufferByteLength,
      };
      alive();
      settleScalarPolicies(scene, nextScene, usedFrames, usedDormant, command.kind === 'replace', updates);
      const retiredFlows = [...flows.values()].filter(
        (adapter) => ![...nextFlows.values()].includes(adapter),
      );
      flows.clear();
      for (const [flowId, adapter] of nextFlows) {
        flows.set(flowId, adapter);
      }
      scene = nextScene;
      generation = target;
      await reconcileRecording(scene, command.kind === 'replace');
      // Only a fixed step adds a point. An advance without one records nothing; any other command records the field it
      // changed, flagged so the main side replaces the latest point with it.
      if (command.kind !== 'advance' || stepsTaken > 0) {
        await appendRecordingSample(scene, generation, id, stepsTaken > 0);
      }
      if (recordingUnread()) {
        await flushRecording(activeRecording!);
      }
      for (const adapter of retiredFlows) {
        adapter.dispose();
      }
      const observationCopyStarted = performance.now();
      const copiedControls = await copyControls(scene, controlCaptures, controlsErrors);
      if (copiedControls) {
        addUpdateTiming(timings, 'observationCopyMs', observationCopyStarted);
      }
      needsDraw = true;
      return command.kind === 'workspace'
        ? {
            kind: 'workspace',
            generation,
            outputs: [...outputs.values()].map((output) => output.value),
            diagnostics: diagnostics(started, timings),
          }
        : {
            kind: 'commit',
            generation,
            time: state.time,
            poses: state.poses,
            outputs: [...outputs.values()].map((output) => output.value),
            diagnostics: diagnostics(started, timings),
          };
    } catch (error) {
      throw toError(error, 'execution');
    } finally {
      recycled = returnedCustom.map(({ id: inputId, values }) => ({ id: inputId, values }));
      startControlReads(controlCaptures, controlsErrors);
    }
  }
  async function attach(id: FieldSurfaceId, target: HTMLCanvasElement) {
    alive();
    if (surfaces.has(id)) {
      throw Error(`View '${id}' is already attached`);
    }
    const presentation = target.getContext('webgpu') as GPUCanvasContext | null;
    if (!presentation) {
      throw Error('WebGPU presentation is unavailable');
    }
    const output = wantedOutput();
    announce(output);
    configureOutput(presentation, context!.device.gpu, output);
    attaching.add(presentation);
    let renderer: Awaited<ReturnType<typeof createFieldWebGpuView>>;
    try {
      renderer = await createFieldWebGpuView(context!, output);
    } catch (error) {
      if (attaching.delete(presentation)) {
        presentation.unconfigure();
      }
      throw error;
    }
    if (!attaching.delete(presentation)) {
      // Teardown already unconfigured the canvas.
      renderer.dispose();
      throw Error('Field session disposed during attachment');
    }
    const intent = viewIntents.get(id);
    surfaces.set(id, {
      canvas: target,
      presentation,
      output,
      renderer,
      raster: intent?.raster ?? {
        cssWidth: Math.max(1, target.width),
        cssHeight: Math.max(1, target.height),
        width: Math.max(1, target.width),
        height: Math.max(1, target.height),
      },
      revision: intent?.revision ?? 0,
      visible: intent?.visible ?? true,
    });
  }
  function takeSubmittedViews(): FieldSubmittedView[] {
    const views = [...submittedViews.values()];
    submittedViews.clear();
    return views;
  }
  /** The display frame's draw: nothing unless a command, resize or attach changed the picture since the last one. */
  async function drawFrame(): Promise<FieldFrame | undefined> {
    if (!needsDraw || !scene) {
      return undefined;
    }
    needsDraw = false;
    const started = performance.now(),
      drawErrors = await renderViews();
    return { views: takeSubmittedViews(), drawErrors, drawMs: performance.now() - started };
  }
  function idleControlKeys() {
    for (const key of controlsStale) {
      if (!scene?.scalarFrames.has(key)) {
        controlsStale.delete(key);
      }
    }
    return [...controlsStale].filter((key) => !controlsInFlight.has(key));
  }
  async function refreshControls() {
    const keys = new Set(idleControlKeys()),
      captures: FieldGpuScalarFrameCapture[] = [],
      failures: ControlsFailure[] = [];
    for (const key of keys) {
      controlsStale.delete(key);
    }
    await copyControls(scene!, captures, failures, keys);
    startControlReads(captures, failures);
  }
  /** Copies the sampled plan into staging on the chain and returns the read, which does not hold the chain. */
  async function captureObservation(
    spec: FieldSessionObserveSpec,
    basisDocument: number,
  ): Promise<() => Promise<FieldSessionCapturedObservation>> {
    alive();
    const captureId = ++sequence,
      current = scene;
    if (!current || basisDocument !== generation.document) {
      throw new FieldSessionError('stale-basis', 'Observation document is no longer committed');
    }
    const key = fieldRefKey(spec.output),
      output = current.outputs.get(key),
      policyRevision = current.policyRevisions.get(key) ?? 0;
    if (
      !output ||
      output.value.descriptor.lattice.id !== spec.latticeId ||
      policyRevision !== spec.policyRevision
    ) {
      throw new FieldSessionError(
        'stale-basis',
        'Observation output, lattice or policy is no longer committed',
      );
    }
    const stamp: FieldSessionObservationStamp = structuredClone({
      captureId,
      generation,
      time: current.state.time,
      output: output.value.descriptor.ref,
      descriptor: output.value.descriptor,
      latticeId: output.value.descriptor.lattice.id,
      policyRevision,
      geometryRevision: spec.geometryRevision,
    });
    setGpuTimingStamp(stamp.generation, stamp.time, captureId);
    const query = queries!;
    if (spec.kind === 'samples') {
      const capture = await query.captureSamples(output.query, spec.points, directRead(current, spec.output));
      return async () => {
        const readbackStarted = performance.now();
        const samples = await query.readSamplesCapture(capture);
        return {
          ...stamp,
          kind: 'samples',
          readbackMs: performance.now() - readbackStarted,
          samples,
        };
      };
    }
    const cell = [...spec.cell] as [number, number],
      ambiguity = spec.ambiguity;
    let policy;
    if (spec.thresholdPolicy.kind === 'effective') {
      const frame = current.scalarFrames.get(key);
      if (!frame) {
        throw new FieldSessionError('capability', 'Effective cell capture requires a scalar policy frame');
      }
      policy = { frame, ambiguity };
    } else {
      policy = { threshold: spec.thresholdPolicy.threshold, ambiguity };
    }
    // The cell is named in the density's own step; the grid may have doubled it and starts where the view does.
    const { i0, j0, nx, ny, h } = output.query.root.lattice,
      k = Math.round(h / output.value.descriptor.lattice.h),
      column = Math.floor(cell[0] / k) - i0,
      row = Math.floor(cell[1] / k) - j0;
    if (column < 0 || row < 0 || column > nx - 2 || row > ny - 2) {
      return async () => ({
        ...stamp,
        kind: 'cell',
        cell,
        ambiguity,
        readbackMs: 0,
        observation: { available: false, offScreen: true },
        threshold: 'threshold' in policy ? Math.fround(policy.threshold) : 0,
      });
    }
    const capture = await query.captureCell(output.query, [column, row], policy);
    return async () => {
      const readbackStarted = performance.now();
      const result = await query.readCellCapture(capture);
      return {
        ...stamp,
        kind: 'cell',
        cell,
        ambiguity,
        readbackMs: performance.now() - readbackStarted,
        ...result,
      };
    };
  }
  async function observe(
    spec: FieldSessionObserveSpec,
    basisDocument: number,
  ): Promise<FieldSessionCapturedObservation> {
    // One full capture map at a time: staging holds the whole plan until its read finishes.
    if (observationPending) {
      throw new FieldSessionError('busy', 'An observation capture is already pending');
    }
    observationPending = true;
    try {
      const read = await link(() => captureObservation(spec, basisDocument));
      return await read();
    } catch (error) {
      const failed = toError(error, 'observation');
      if (failed.code === 'context-lost') {
        contextLost({ code: failed.code, message: failed.message });
      }
      throw failed;
    } finally {
      observationPending = false;
    }
  }
  function submit<T extends CommandResult>(value: FieldSessionCommand): Promise<T> {
    return link(() => execute(value)) as Promise<T>;
  }
  function checkedRaster(raster: ViewRaster): ViewRaster {
    if (
      ![raster.cssWidth, raster.cssHeight].every((value) => Number.isFinite(value) && value > 0) ||
      ![raster.width, raster.height].every((value) => Number.isSafeInteger(value) && value > 0)
    ) {
      throw new FieldSessionError(
        'view',
        'View raster requires positive CSS and integer physical dimensions',
      );
    }
    return Object.freeze({ ...raster });
  }
  function viewIntent(id: FieldSurfaceId) {
    let intent = viewIntents.get(id);
    if (!intent) {
      intent = { revision: 0 };
      viewIntents.set(id, intent);
    }
    return intent;
  }
  /** Everything a closed instance holds: the owner of each resource releases it here. */
  function teardown() {
    stopWatchingDisplay();
    dropCustom('Field session disposed', false);
    for (const surface of surfaces.values()) {
      surface.renderer.dispose();
      surface.presentation.unconfigure();
    }
    surfaces.clear();
    for (const presentation of attaching) {
      presentation.unconfigure();
    }
    attaching.clear();
    for (const flow of flows.values()) {
      flow.dispose();
    }
    flows.clear();
    controlsInFlight.clear();
    controlsStale.clear();
    activeRecording = undefined;
    recordingCleanupPending = undefined;
    inputs?.dispose();
    queries?.dispose();
    evaluator?.dispose();
    context?.dispose();
  }
  function shutdown(error: Error) {
    if (disposed) {
      return;
    }
    disposed = true;
    shutdownError = error;
    readyReject(error);
    for (const reject of running) {
      reject(error);
    }
    teardown();
  }
  async function initialize() {
    try {
      context = await createWebGpuContext();
      if (disposed) {
        // Teardown ran before the device existed; past this point it disposes the context itself.
        context.dispose();
        throw shutdownError;
      }
      context.profiling.onSample((sample) => {
        const sampleSession = sample.stamp?.generation.session;
        if (!disposed && (sampleSession === undefined || sampleSession === session)) {
          emit({ kind: 'gpu-timing', sample });
        }
      });
      context.profiling.setEnabled(profilingEnabled);
      evaluator = createFieldWebGpu(context);
      inputs = createFieldWebGpuInputs(context);
      queries = await createFieldWebGpuQueries(context);
      await attach('primary', canvas);
      context.onUncapturedError((error) => contextLost(failure(error, 'context-lost')));
      void context.device.gpu.lost.then((info) => {
        if (!disposed) {
          dropCustom('GPU device lost');
          if (activeRecording) {
            reportRecordingFailure(activeRecording, Error(`GPU device lost: ${info.message}`));
          }
          contextLost({
            code: 'context-lost',
            message: `GPU device lost: ${info.message}; reset the recipe explicitly. Exact evolved-state recovery is unavailable.`,
          });
        }
      });
      const limit = Math.min(
        context.capabilities.limits.maxBufferSize,
        context.capabilities.limits.maxStorageBufferBindingSize,
      );
      readyResolve({
        backend: 'webgpu',
        gpuTimingSupported: context.profiling.status !== 'unsupported',
        gpuTimingWithheld: context.capabilities.timestampsWithheld,
        maxAnalysisSamples: 1024,
        maxOutputBytes: limit,
        maxInputBytes: limit,
      });
    } catch (error) {
      const initFailure =
        error instanceof WebGpuUnavailableError
          ? { code: 'webgpu-unavailable' as const, message: error.message }
          : failure(error, 'capability');
      fail(initFailure);
      throw new FieldSessionError(initFailure.code, initFailure.message);
    }
  }
  // A screen move changes what the display reports; a paused scene draws once to follow it.
  const stopWatchingDisplay = watchDisplay(() => {
    needsDraw = true;
  });
  // Initialisation is the first link, so every other operation waits for it.
  void link(initialize).catch(() => undefined);

  return {
    ready,
    replace: (document, workspace, activateCustomCode, customCodeGrants) =>
      submit({
        kind: 'replace',
        document,
        workspace,
        activateCustomCode,
        ...(customCodeGrants ? { customCodeGrants } : {}),
      }),
    edit: (
      operations,
      activateCustomCode = false,
      workspace,
      customCodeGrants,
      spatialReplay,
      policyUpdates,
      history,
    ) =>
      submit({
        kind: 'edit',
        operations,
        activateCustomCode,
        ...(customCodeGrants ? { customCodeGrants } : {}),
        ...(workspace ? { workspace } : {}),
        ...(spatialReplay ? { spatialReplay } : {}),
        ...(policyUpdates?.length ? { policyUpdates } : {}),
        ...(history ? { history } : {}),
      }),
    setWorkspace: (workspace, policyUpdates, snap) =>
      submit({
        kind: 'workspace',
        workspace,
        ...(policyUpdates?.length ? { policyUpdates } : {}),
        ...(snap ? { snap } : {}),
      }),
    advance: (seconds, cursor) => submit({ kind: 'advance', seconds, ...(cursor ? { cursor } : {}) }),
    resetRecording: () => submit({ kind: 'reset-recording' }),
    draw: () => link(drawFrame),
    observe,
    attachView: (surface, target) =>
      link(async () => {
        try {
          await attach(surface, target);
        } catch (error) {
          throw toError(error, 'view');
        }
        needsDraw = true;
      }),
    detachView: (surface) =>
      link(async () => {
        const attached = surfaces.get(surface);
        if (attached) {
          attached.renderer.dispose();
          attached.presentation.unconfigure();
          surfaces.delete(surface);
        }
        viewIntents.delete(surface);
        needsDraw = true;
      }),
    resizeView(surface, raster) {
      const checked = checkedRaster(raster);
      if (disposed) {
        return;
      }
      const intent = viewIntent(surface),
        attached = surfaces.get(surface);
      intent.raster = checked;
      intent.revision++;
      if (attached) {
        attached.raster = checked;
        attached.revision = intent.revision;
      }
      needsDraw = true;
    },
    setViewVisible(surface, visible) {
      if (disposed) {
        return;
      }
      viewIntent(surface).visible = visible;
      const attached = surfaces.get(surface);
      if (attached && attached.visible !== visible) {
        attached.visible = visible;
        if (visible) {
          // Draws at once, paused or not, at the camera and field reached meanwhile.
          needsDraw = true;
        }
      }
    },
    setProfiling(enabled) {
      profilingEnabled = enabled;
      context?.profiling.setEnabled(enabled);
    },
    setDisplay(next) {
      appDisplay = next;
      if (context) {
        announce(wantedOutput());
      }
      needsDraw = true;
    },
    dispose: () => shutdown(new FieldSessionError('disposed', 'Field session is disposed')),
  };
}
