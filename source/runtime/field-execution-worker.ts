import {
  compositionTransformPoint,
  compositionTransformVector,
  composeCompositionFrames,
  identityCompositionFrame,
  inverseCompositionFrame,
  resolveCompositionMotion,
  snapCompositionMotionRoundoff,
  transformCompositionOrbit,
  transformCompositionWander,
  type CompositionFrame,
} from '../composition';
import { defaultMotionSettings, orbitalPosition, validateWanderRegion, type MotionActor } from '../field';
import {
  fieldOutputUnits,
  type FieldDocument,
  type FieldObjectDefinition,
  type VectorFieldObject,
} from '../model/field-document';
import { applyFieldEdits, fieldEditCustomCodeTargets, fieldEditTargets } from '../model/field-edits';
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
import type { SpatialObjectBase } from '../model/spatial-document';
import type { ViewRaster } from '../model/view-transform';
import type {
  CustomInputDefinition,
  CustomInputReply,
  CustomInputResult,
  RawCustomInput,
} from './custom-input';
import { FIELD_GPU_SAMPLE_ABI, type FieldGpuSample } from './field-gpu-layout';
import {
  createOrderedFieldProgram,
  prepareFieldScalarDiagnostics,
  prepareFieldWavePhaseDiagnostics,
  prepareFieldProgram,
  type OrderedFieldProgram,
  type RequestedFieldRef,
} from './field-plan';
import type {
  FieldCustomCodeGrant,
  FieldSessionCommand,
  FieldSessionCapturedObservation,
  FieldSessionObservationStamp,
  FieldSessionCommit,
  FieldSessionPublication,
  FieldScalarPolicyUpdate,
  FieldSessionFailure,
  FieldSessionOutput,
  FieldSessionReply,
  FieldSessionRequest,
  FieldSessionRecordingContext,
  FieldSessionRecordingObservation,
  FieldSessionWorkspaceResult,
  FieldSurfaceId,
  FieldSubmittedView,
  FieldSessionWorkerTimings,
} from './field-session-protocol';
import { createFieldWebGpu, type FieldWebGpu, type FieldWebGpuCandidate } from './field-webgpu';
import {
  createFieldWebGpuInputs,
  describeFieldInputs,
  type FieldInputCandidate,
  type FieldRawCustomInput,
} from './field-webgpu-inputs';
import {
  createFieldWebGpuQueries,
  FIELD_GPU_SCALAR_RECORDING_CAPACITY,
  type FieldGpuQueryInput,
  type FieldGpuScalarFrame,
  type FieldGpuScalarFrameCandidate,
  type FieldGpuScalarFrameCapture,
  type FieldGpuScalarFrameConfig,
  type FieldGpuScalarFrameIdentity,
  type FieldGpuScalarPolicyState,
  type FieldGpuScalarRecordingRing,
  type FieldWebGpuQueries,
} from './field-webgpu-queries';
import {
  createFieldWebGpuView,
  type FieldAnalyticDisplay,
  type FieldViewCandidate,
  type FieldViewRequest,
  type FieldWebGpuView,
} from './field-webgpu-view';
import { prepareFieldDisplayWgsl, prepareFieldWgsl } from './field-wgsl';
import { createFlowWebGpu, type FlowWebGpu, type FlowWebGpuCandidate } from './flow-webgpu';
import {
  advanceSpatialState,
  createSpatialState,
  reconcileSpatialEdits,
  reconcileSpatialTopology,
  spatialWorldFrames,
  type SpatialDefinitionChange,
  type SpatialRuntimeState,
  type MotionGroup,
} from './spatial-state';
import { createWebGpuContext, WebGpuUnavailableError, type WebGpuContext } from './webgpu-context';

type WorkerOwner = {
  onmessage: ((event: MessageEvent<FieldSessionRequest>) => void) | null;
  postMessage(reply: FieldSessionReply): void;
  close(): void;
};
const owner = self as unknown as WorkerOwner;
type Surface = {
  canvas: OffscreenCanvas;
  presentation: GPUCanvasContext;
  renderer: FieldWebGpuView;
  raster: ViewRaster;
  revision: number;
  visible: boolean;
};
type PublishedOutput = { value: FieldSessionOutput; query: FieldGpuQueryInput };
type NativeAnalyticDisplayPreparation = Pick<FieldAnalyticDisplay, 'preparation' | 'sources'>;
type FieldBufferLoans = Pick<FieldAnalyticDisplay, 'parameters' | 'inputs'>;
type DormantPolicy = {
  state: FieldGpuScalarPolicyState;
  descriptor: FieldOutputDescriptor;
  wallAt: number;
  update?: FieldScalarPolicyUpdate;
};
type AcceptedScene = {
  document: FieldDocument;
  index: ReadonlyMap<string, FieldObjectDefinition>;
  workspace: MainWorkspace;
  state: SpatialRuntimeState;
  program: OrderedFieldProgram;
  nativeRoots: ReadonlyMap<string, number>;
  analyticDisplays: ReadonlyMap<number, NativeAnalyticDisplayPreparation>;
  requestedSignature: string;
  outputs: ReadonlyMap<string, PublishedOutput>;
  customPermissions: ReadonlyMap<string, string>;
  scalarFrames: ReadonlyMap<string, FieldGpuScalarFrame>;
  dormantPolicies: ReadonlyMap<string, DormantPolicy>;
  policyRevisions: ReadonlyMap<string, number>;
  fieldWallAt: number;
  nativeFrame: boolean;
  computeTopology: string;
  packedParameterBytes: number;
  packedInputBytes: number;
};
let session = -1,
  disposed = false,
  initializing = false,
  profilingEnabled = false,
  busy = false,
  executingCommand = false,
  needsDraw = false,
  lastId = 0,
  latticeSequence = 0;
type ObservationRequest = Extract<FieldSessionRequest, { kind: 'observe' }>;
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
type DeferredRequest = Extract<
  FieldSessionRequest,
  { kind: 'command' | 'attach-view' | 'detach-view' | 'observe' }
>;
const deferredRequests: DeferredRequest[] = [];
let observationPending = false;
let context: WebGpuContext | undefined,
  evaluator: FieldWebGpu | undefined,
  queries: FieldWebGpuQueries | undefined;
let inputs: ReturnType<typeof createFieldWebGpuInputs> | undefined, scene: AcceptedScene | undefined;
let generation: FieldGeneration = { session: 0, document: 0, tick: 0 };
const surfaces = new Map<FieldSurfaceId, Surface>(),
  flows = new Map<string, FlowWebGpu>();
const submittedViews = new Map<FieldSurfaceId, FieldSubmittedView>();
const controlsInFlight = new Map<string, FieldGpuScalarFrameCapture>();
let activeRecording: RecordingStream | undefined,
  recordingStreamId = 0,
  recordingFaulted = false,
  recordingCleanupPending: RecordingStream | undefined;
type ScalarCandidate = { key: string; token: FieldGpuScalarFrameCandidate };
type ControlsFailure = { identity: FieldGpuScalarFrameIdentity; revision: number; error: unknown };
let customPort: MessagePort | undefined,
  connection = 0,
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

class ExecutionError extends Error {
  constructor(
    readonly code: FieldSessionFailure['code'],
    message: string,
  ) {
    super(message);
  }
}
function post(reply: FieldSessionReply): void {
  if (!disposed) {
    if (
      reply.kind === 'result' &&
      (reply.result.kind === 'commit' ||
        reply.result.kind === 'frame-submitted' ||
        reply.result.kind === 'workspace')
    ) {
      const views = [...submittedViews.values()];
      submittedViews.clear();
      reply = { ...reply, result: { ...reply.result, submittedViews: views } };
    }
    owner.postMessage(reply);
  }
}
function failure(error: unknown, code: FieldSessionFailure['code'] = 'execution'): FieldSessionFailure {
  return {
    code: error instanceof ExecutionError ? error.code : code,
    message: error instanceof Error ? error.message : String(error),
  };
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
    throw new ExecutionError('disposed', 'Field execution disposed');
  }
  if (!context || !evaluator || !queries || !inputs) {
    throw new ExecutionError('capability', 'Field execution is not initialized');
  }
  context.assertAlive();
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
  values: unknown,
  index: ReadonlyMap<string, FieldObjectDefinition>,
  purpose: 'history' | 'replacement',
  targets?: ReadonlySet<string>,
): readonly FieldCustomCodeGrant[] {
  const label = purpose === 'history' ? 'Custom-code history grant' : 'Custom-code replacement grant';
  if (!Array.isArray(values)) {
    throw new ExecutionError('capability', `${label}s must be an array`);
  }
  const grants: FieldCustomCodeGrant[] = [],
    seen = new Set<string>();
  for (const value of values as readonly unknown[]) {
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      Object.keys(value).length !== 2 ||
      !Object.hasOwn(value, 'id') ||
      !Object.hasOwn(value, 'code')
    ) {
      throw new ExecutionError('capability', `${label} is malformed`);
    }
    const grant = value as FieldCustomCodeGrant;
    if (typeof grant.id !== 'string' || !grant.id || typeof grant.code !== 'string') {
      throw new ExecutionError('capability', `${label} is malformed`);
    }
    if (seen.has(grant.id)) {
      throw new ExecutionError('capability', `Duplicate ${label.toLowerCase()} for '${grant.id}'`);
    }
    seen.add(grant.id);
    const node = index.get(grant.id);
    if (
      (targets !== undefined && !targets.has(grant.id)) ||
      node?.kind !== 'field' ||
      node.producer.kind !== 'influence' ||
      node.producer.formula !== 'custom' ||
      node.producer.code !== grant.code
    ) {
      const subject = purpose === 'history' ? 'edited' : 'candidate';
      throw new ExecutionError('capability', `${label} does not match ${subject} '${grant.id}'`);
    }
    grants.push({ id: grant.id, code: grant.code });
  }
  return grants;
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
    branch = index.get(workspace.experiments[active]);
  if (!branch) {
    throw Error(`Active '${active}' experiment is missing`);
  }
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
  const candidate = copyMainWorkspace(workspace);
  const cleanMode = <T extends MainWorkspace['modes']['living']>(mode: T): T => ({
    ...mode,
    inspectedCell:
      mode.inspectedCell && removed.has(mode.inspectedCell.output.object) ? null : mode.inspectedCell,
  });
  return {
    ...candidate,
    selection: candidate.selection.filter((id) => !removed.has(id)),
    modes: {
      painted: cleanMode(candidate.modes.painted),
      living: cleanMode(candidate.modes.living),
    },
    scalarPolicies: candidate.scalarPolicies.filter((policy) => !removed.has(policy.output.object)),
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
function dropCustom(message: string) {
  const pending = customPending;
  customPending = undefined;
  customPort?.close();
  customPort = undefined;
  recycled = [];
  if (pending) {
    clearTimeout(pending.timer);
    pending.reject(Error(message));
  }
  post({ kind: 'drop-custom', session, connection });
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
      timer: setTimeout(() => dropCustom('Custom evaluator connection timed out; candidate rejected'), 12000),
    };
    if (customPort) {
      sendCustom();
    } else {
      connection++;
      post({ kind: 'need-custom', session, connection });
    }
  });
}
function requestsFor(workspace: MainWorkspace): RequestedFieldRef[] {
  const mode = workspace.modes[workspace.experiments.active],
    n = requestedAnalysisSamples(workspace);
  const refs = new Map<string, FieldRef>();
  const add = (ref: FieldRef) => {
    refs.set(fieldRefKey(ref), ref);
  };
  const view = (binding: ViewBinding) => {
    add(binding.output);
    if (binding.kind === 'phase-density') {
      add({
        object: binding.output.object,
        kind: 'scalar',
        output: 'amplitude',
        projection: { kind: 'density' },
      });
    }
  };
  view(mode.primary);
  if (mode.comparison) {
    view(mode.comparison);
  }
  if (mode.inspectedCell) {
    add(mode.inspectedCell.output);
  }
  if (workspace.probes.point) {
    add(workspace.probes.point.output);
  }
  if (workspace.probes.line) {
    add(workspace.probes.line.output);
  }
  return [...refs.values()].map((ref) => ({ ref, samples: n, frame: identityCompositionFrame }));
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
  current: AcceptedScene,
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
        root.samples !== next.samples ||
        JSON.stringify(root.nativeSelection) !== JSON.stringify(next.nativeSelection) ||
        JSON.stringify(root.frame) !== JSON.stringify(next.frame)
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
        input.job === next.job &&
        input.wordOffset === next.wordOffset &&
        input.samples === next.samples &&
        input.dimensions[0] === next.dimensions[0] &&
        input.dimensions[1] === next.dimensions[1]
      );
    })
  );
}
function requestSignature(workspace: MainWorkspace, requested: readonly RequestedFieldRef[]) {
  return JSON.stringify([
    workspace.experiments.active,
    requested.map((item) => [fieldRefKey(item.ref), item.samples, item.frame]),
  ]);
}
function descriptor(
  ref: FieldRef,
  program: OrderedFieldProgram,
  requestIndex: number,
  previous?: AcceptedScene,
): FieldOutputDescriptor {
  const request = program.requests[requestIndex],
    root = program.roots[request.nativeRoot];
  const prior = previous?.outputs.get(fieldRefKey(ref))?.value.descriptor;
  const sameLattice =
    prior?.lattice.samples === root.samples &&
    JSON.stringify(prior.lattice.frame) === JSON.stringify(root.frame);
  const instruction = program.instructions[root.instruction];
  const derived = ref.kind === 'scalar' && (ref.output === 'amplitude' || ref.output === 'velocity');
  return {
    ref,
    units: request.outputUnits,
    evaluation: instruction.kind === 'resident-input' ? 'sampled' : 'analytic',
    lattice: {
      id: sameLattice ? prior.lattice.id : ++latticeSequence,
      samples: root.samples,
      frame: { ...root.frame },
    },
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
    a.averagingSeconds === b.averagingSeconds
  );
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
  wallDeltaMs: number,
  reset: boolean,
  update?: FieldScalarPolicyUpdate,
): FieldGpuScalarFrameConfig {
  return {
    rule: policy.autoRule,
    fraction: policy.autoFraction,
    averagingSeconds: policy.averagingSeconds,
    autoRange: policy.rangeMode === 'auto',
    autoLevel: policy.autoThreshold,
    wallDeltaMs,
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
  previous?: AcceptedScene,
) {
  const keys = new Set([
    ...workspace.scalarPolicies.map((policy) => fieldRefKey(policy.output)),
    ...requestsFor(workspace)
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
    previous.lattice.samples !== next.lattice.samples ||
    JSON.stringify(previous.lattice.frame) !== JSON.stringify(next.lattice.frame) ||
    JSON.stringify(previous.reconstruction) !== JSON.stringify(next.reconstruction)
  );
}
function acceptScalarCandidates(candidates: ScalarCandidate[], frames: Map<string, FieldGpuScalarFrame>) {
  for (const { key, token } of candidates) {
    frames.set(key, queries!.acceptScalarFrame(token));
  }
  candidates.length = 0;
}
function settleScalarPolicies(
  previous: AcceptedScene | undefined,
  next: AcceptedScene,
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
        wallAt: previous!.fieldWallAt,
        update: updates.get(key),
      });
    } else {
      queries!.releaseScalarFrame(frame);
    }
  }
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
async function copyAcceptedControls(
  current: AcceptedScene,
  captures: FieldGpuScalarFrameCapture[],
  failures: ControlsFailure[],
  keys?: ReadonlySet<string>,
): Promise<boolean> {
  let attempted = false;
  for (const [key, frame] of current.scalarFrames) {
    if ((keys && !keys.has(key)) || controlsInFlight.has(key)) {
      continue;
    }
    attempted = true;
    try {
      const capture = await queries!.captureScalarFrame(frame);
      controlsInFlight.set(key, capture);
      captures.push(capture);
    } catch (error) {
      failures.push({ identity: frame.identity, revision: frame.revision, error });
    }
  }
  return attempted;
}
function recordingContextFor(
  current: AcceptedScene,
  streamId: number,
): FieldSessionRecordingContext | undefined {
  const point = current.workspace.probes.point;
  if (!current.workspace.probes.recording || !point) {
    return undefined;
  }
  if (point.output.kind !== 'scalar') {
    throw new ExecutionError('capability', 'Point recording requires a scalar output');
  }
  const output = current.outputs.get(fieldRefKey(point.output));
  if (
    !output ||
    fieldRefKey(output.value.descriptor.ref) !== fieldRefKey(point.output) ||
    !Number.isSafeInteger(output.value.descriptor.lattice.id) ||
    output.value.descriptor.lattice.id < 0
  ) {
    throw new ExecutionError('stale-basis', 'Point recording output is not part of the accepted field');
  }
  const outputDescriptor = structuredClone(output.value.descriptor);
  if (outputDescriptor.ref.kind !== 'scalar' || outputDescriptor.lattice.id < 0) {
    throw new ExecutionError('capability', 'Point recording requires an accepted scalar lattice');
  }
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
function reportRecordingFailure(stream: RecordingStream, error: unknown) {
  if (stream.failed || stream.closed) {
    return;
  }
  stream.failed = true;
  if (activeRecording === stream) {
    activeRecording = undefined;
  }
  recordingFaulted = true;
  post({
    kind: 'recording-error',
    session,
    stream: stream.context,
    throughSequence: stream.sequence,
    failure: failure(error, 'observation'),
  });
  recordingCleanupPending = stream;
}
function failRecordingStart(stream: FieldSessionRecordingContext, error: unknown) {
  recordingFaulted = true;
  post({
    kind: 'recording-error',
    session,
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
            sample.nativeValid && !sample.numericReject && Number.isFinite(sample.components[0])
              ? sample.components[0]
              : null;
          return Object.freeze({
            sequence: entry.sequence,
            generation: Object.freeze({ ...entry.generation }),
            time: entry.time,
            value,
          });
        });
        post({
          kind: 'recording-batch',
          session,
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
        if (stream.failed && !busy) {
          runNext();
        }
      }
    })();
    stream.inFlight = read;
  } catch (error) {
    reportRecordingFailure(stream, error);
  }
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
  current: AcceptedScene,
  acceptedGeneration: FieldGeneration,
  commandId?: number,
): Promise<void> {
  const stream = activeRecording;
  if (!stream || stream.failed || stream.closed) {
    return;
  }
  const point = current.workspace.probes.point,
    output = point && current.outputs.get(fieldRefKey(point.output));
  if (!point || !output || point.output.kind !== 'scalar') {
    reportRecordingFailure(stream, Error('Accepted recording point no longer resolves to its scalar output'));
    return;
  }
  const metadata: RecordingRecordMetadata = Object.freeze({
    sequence: ++stream.sequence,
    generation: Object.freeze({ ...acceptedGeneration }),
    time: current.state.time,
  });
  try {
    setGpuTimingStamp(acceptedGeneration, current.state.time, commandId);
    let appended = await queries!.appendScalarRecordingPoint(
      stream.ring,
      output.query,
      point.position,
      'world',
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
        'world',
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
    post({
      kind: 'recording-batch',
      session,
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
async function reconcileRecording(current: AcceptedScene, replacement: boolean): Promise<void> {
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
function recordingContextForError(
  current: AcceptedScene,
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
    post({ kind: 'context-lost', session, generation, failure: failure(error, 'context-lost') });
  } else {
    post({
      kind: 'scalar-controls-error',
      session,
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
        post({
          kind: 'scalar-controls',
          session,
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
      });
  }
}
type WorkerTimingPhase = Exclude<keyof FieldSessionWorkerTimings, 'basis' | 'mode'>;
type MutableWorkerTimings = {
  basis: 'worker-wall';
  mode: 'strict' | 'native';
} & { -readonly [K in WorkerTimingPhase]?: number };
function addWorkerTiming(timings: MutableWorkerTimings, phase: WorkerTimingPhase, started: number) {
  timings[phase] = (timings[phase] ?? 0) + performance.now() - started;
}
function diagnostics(started: number, drawMs?: number, timings?: MutableWorkerTimings) {
  const field = evaluator!.stats,
    input = inputs!.stats,
    query = queries!.stats;
  const particleStats = [...flows.values()].map((flow) => flow.stats);
  return {
    updateMs: performance.now() - started,
    ...(drawMs === undefined ? {} : { drawMs }),
    ...(timings ? { timings: { ...timings } } : {}),
    parameterUploadBytes:
      field.parameterUploadBytes +
      query.parameterUploadBytes +
      particleStats.reduce((sum, flow) => sum + flow.parameterUploadBytes, 0),
    inputUploadBytes: input.inputUploadBytes,
    readbackBytes:
      field.readbackBytes +
      query.readbackBytes +
      particleStats.reduce((sum, flow) => sum + flow.readbackBytes, 0),
    liveBuffers:
      field.liveBuffers +
      input.liveBuffers +
      query.liveBuffers +
      particleStats.reduce((sum, flow) => sum + flow.liveBuffers, 0),
  };
}
function planView(
  current: AcceptedScene,
  id: FieldSurfaceId,
  surface: Surface,
  candidateParticles?: ReadonlyMap<string, ReturnType<FlowWebGpu['candidateOutput']>>,
  fieldLoans?: FieldBufferLoans,
) {
  const workspace = current.workspace,
    mode = workspace.modes[workspace.experiments.active],
    binding = id === 'primary' ? mode.primary : mode.comparison;
  if (!binding || !surface.visible) {
    return undefined;
  }
  const output = current.outputs.get(fieldRefKey(binding.output));
  if (!output) {
    throw Error('View output is not resident');
  }
  const raster = viewRaster(surface);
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
  const summary = scalar ? current.outputs.get(fieldRefKey(scalar))?.value.summary : output.value.summary;
  const numericBounds = summary?.available ? { min: summary.min!, max: summary.max! } : undefined;
  const colorBounds =
    mode.look.colorRange === 'threshold' && policy
      ? policy.bounds
      : numericBounds && numericBounds.min < numericBounds.max
        ? numericBounds
        : (policy?.bounds ?? { min: 0, max: 1 });
  const particles =
    binding.kind === 'velocity'
      ? candidateParticles?.has(binding.output.object)
        ? candidateParticles.get(binding.output.object)
        : flows.get(binding.output.object)?.committedOutput()
      : undefined;
  const look = {
    ...mode.look,
    ...(binding.kind === 'scalar' && binding.shadingOverride ? { shading: binding.shadingOverride } : {}),
    ...(binding.kind === 'velocity' ? { shading: 'direction' as const } : {}),
    ...(binding.kind === 'phase-density' && mode.look.shading !== 'shadingNone'
      ? { shading: 'heatmap' as const }
      : {}),
  };
  let analyticDisplay: FieldAnalyticDisplay | undefined;
  const rootIndex = current.nativeRoots.get(fieldRefKey(binding.output)),
    display = rootIndex === undefined ? undefined : current.analyticDisplays.get(rootIndex);
  if (display) {
    const loans = fieldLoans ?? {
      parameters: evaluator!.committedParameters(),
      inputs: inputs!.committedBuffer(),
    };
    analyticDisplay = {
      root: output.query.root,
      preparation: display.preparation,
      parameters: loans.parameters,
      ...(loans.inputs ? { inputs: loans.inputs } : {}),
      sources: display.sources,
      ...(display.preparation.wavePhaseDiagnostics
        ? { wavePhaseDiagnostics: display.preparation.wavePhaseDiagnostics }
        : {}),
    };
  }
  const request: FieldViewRequest = {
    surface: id,
    output: binding.output,
    ...(analyticDisplay ? { analyticDisplay } : {}),
    ...(binding.kind === 'scalar' && binding.contourMode ? { contourMode: binding.contourMode } : {}),
    ...(scalarFrame ? { scalarFrame } : {}),
    look,
    ...(policy ? { scalarPolicy: policy } : {}),
    colorBounds,
    dither: true,
    simulationTime: current.state.time,
    ...(numericBounds ? { numericBounds } : {}),
    ...(binding.kind === 'phase-density' ? { phaseDensityBounds: binding.densityBounds } : {}),
    ...(binding.kind === 'velocity'
      ? { flow: { appearance: binding.appearance, ...(particles ? { particles } : {}) } }
      : {}),
    camera: workspace.camera,
    raster,
  };
  return { root: output.query.root, request, revision: surface.revision };
}
function viewRaster(surface: Surface): ViewRaster {
  return surface.raster;
}
function presentationTarget(surface: Surface, raster: ViewRaster) {
  if (surface.canvas.width !== raster.width) {
    surface.canvas.width = raster.width;
  }
  if (surface.canvas.height !== raster.height) {
    surface.canvas.height = raster.height;
  }
  return surface.presentation.getCurrentTexture();
}
type StagedView = {
  id: FieldSurfaceId;
  surface: Surface;
  token: FieldViewCandidate;
  raster: ViewRaster;
  revision: number;
  camera: FieldViewRequest['camera'];
  output: FieldRef;
};
async function stageWorkspaceViews(
  current: AcceptedScene,
  flowCandidates: readonly { id: string; adapter: FlowWebGpu; token: FlowWebGpuCandidate }[] = [],
  fieldLoans?: FieldBufferLoans,
): Promise<StagedView[]> {
  const staged: StagedView[] = [];
  const candidateParticles = flowCandidates.length
    ? new Map(flowCandidates.map(({ id, adapter, token }) => [id, adapter.candidateOutput(token)] as const))
    : undefined;
  try {
    for (const [id, surface] of surfaces) {
      const plan = planView(current, id, surface, candidateParticles, fieldLoans);
      if (plan) {
        const token = await surface.renderer.stage(plan.root, plan.request);
        staged.push({
          id,
          surface,
          token,
          raster: plan.request.raster,
          revision: plan.revision,
          camera: plan.request.camera,
          output: plan.request.output,
        });
      }
    }
    return staged;
  } catch (error) {
    for (const { surface, token } of staged) {
      surface.renderer.abort(token);
    }
    throw new ExecutionError('view', error instanceof Error ? error.message : String(error));
  }
}
async function presentWorkspaceViews(staged: StagedView[]): Promise<FieldSessionCommit['drawErrors']> {
  const errors: { surface: FieldSurfaceId; message: string }[] = [];
  for (const { id, surface, token, raster, revision, camera, output } of staged) {
    try {
      await surface.renderer.present(token, () => presentationTarget(surface, raster));
      submittedViews.set(id, {
        surface: id,
        revision,
        raster,
        camera,
        output,
        generation: { ...generation },
      });
    } catch (error) {
      surface.renderer.abort(token);
      errors.push({ surface: id, message: error instanceof Error ? error.message : String(error) });
    }
  }
  return errors;
}
async function draw(
  native = scene?.nativeFrame ?? false,
  commandId?: number,
): Promise<FieldSessionCommit['drawErrors']> {
  if (!scene || disposed) {
    return [];
  }
  setGpuTimingStamp(generation, scene.state.time, commandId);
  const errors: { surface: FieldSurfaceId; message: string }[] = [];
  for (const [id, surface] of surfaces) {
    try {
      const plan = planView(scene, id, surface);
      if (plan) {
        const render = native ? surface.renderer.renderNative : surface.renderer.render;
        await render.call(surface.renderer, plan.root, plan.request, () =>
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
/** What one command has staged and not yet accepted. Accepting removes an entry, so rollback aborts the rest. */
type StagedCandidates = {
  field?: FieldWebGpuCandidate;
  input?: FieldInputCandidate;
  scalars: ScalarCandidate[];
  flows: { id: string; adapter: FlowWebGpu; token: FlowWebGpuCandidate; fresh: boolean }[];
};
function acceptStagedField(staged: StagedCandidates, scalarFrames: Map<string, FieldGpuScalarFrame>) {
  evaluator!.accept(staged.field!);
  staged.field = undefined;
  inputs!.accept(staged.input!);
  staged.input = undefined;
  acceptScalarCandidates(staged.scalars, scalarFrames);
}
/** Returns the adapters no accepted flow uses; the caller disposes them once recording has reconciled. */
function acceptStagedFlows(staged: StagedCandidates, native: boolean): readonly FlowWebGpu[] {
  const retired = native
    ? []
    : [...flows]
        .filter(
          ([flowId, adapter]) =>
            !staged.flows.some((candidate) => candidate.id === flowId && candidate.adapter === adapter),
        )
        .map(([, adapter]) => adapter);
  if (!native) {
    flows.clear();
  }
  for (const candidate of staged.flows) {
    candidate.adapter.accept(candidate.token);
    flows.set(candidate.id, candidate.adapter);
  }
  staged.flows.length = 0;
  return retired;
}
function abortStagedCandidates(staged: StagedCandidates) {
  if (context?.status === 'alive') {
    for (const candidate of staged.scalars) {
      queries!.abortScalarFrame(candidate.token);
    }
    if (staged.field) {
      evaluator!.abort(staged.field);
    }
  }
  if (staged.input) {
    inputs!.abort(staged.input);
  }
  for (const candidate of staged.flows) {
    candidate.adapter.abort(candidate.token);
    if (candidate.fresh) {
      candidate.adapter.dispose();
    }
  }
}
// Must stay well under the session's silence limit.
const busyIntervalMs = 5000;
async function execute(id: number, command: FieldSessionCommand): Promise<void> {
  const busyTimer = setInterval(() => post({ kind: 'busy', session, id }), busyIntervalMs);
  const started = performance.now();
  const timings: MutableWorkerTimings = { basis: 'worker-wall', mode: 'strict' };
  const staged: StagedCandidates = { scalars: [], flows: [] };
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
      post({
        kind: 'result',
        session,
        id,
        result: { kind: 'recording-reset', generation, retiredThroughStreamId },
      });
      return;
    }
    setGpuTimingStamp(generation, scene?.state.time ?? 0, id);
    if (command.kind === 'gather' || command.kind === 'inspect-cell') {
      const output = scene?.outputs.get(fieldRefKey(command.output));
      if (!output || output.value.descriptor.lattice.id !== command.latticeId) {
        throw new ExecutionError('stale-basis', 'Requested output/lattice is no longer committed');
      }
      if (command.kind === 'gather') {
        if (
          command.coordinates !== undefined &&
          command.coordinates !== 'world' &&
          command.coordinates !== 'lattice'
        ) {
          throw Error('Unknown field query coordinates');
        }
        post({
          kind: 'result',
          session,
          id,
          result: {
            kind: 'gather',
            generation,
            output: command.output,
            latticeId: command.latticeId,
            samples:
              command.coordinates === 'lattice'
                ? await queries!.gatherNodes(output.query, command.points)
                : await queries!.gather(output.query, command.points),
          },
        });
      } else {
        post({
          kind: 'result',
          session,
          id,
          result: {
            kind: 'cell',
            generation,
            output: command.output,
            latticeId: command.latticeId,
            cell: command.cell,
            threshold: command.threshold,
            ambiguity: command.ambiguity,
            observation: await queries!.inspectCell(
              output.query,
              command.cell,
              command.threshold,
              command.ambiguity,
            ),
          },
        });
      }
      return;
    }
    if (activeRecording) {
      await waitForRecordingRoom(activeRecording);
    }
    const planningStarted = performance.now();
    let document: FieldDocument, workspace: MainWorkspace, state: SpatialRuntimeState;
    let index: ReadonlyMap<string, FieldObjectDefinition>, changed: readonly string[] | undefined;
    let spatialChanges: readonly SpatialDefinitionChange[] = [];
    if (command.kind === 'replace') {
      document = command.document;
      workspace = copyMainWorkspace(command.workspace);
      index = validateMainWorkspaceBindings(document, workspace);
      state = createSpatialState(document.root);
      changed = [workspace.experiments[workspace.experiments.active]];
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
        changed = edited.changedIds;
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
        if (workspace.experiments.active !== scene.workspace.experiments.active) {
          changed = [...(changed ?? []), workspace.experiments[workspace.experiments.active]];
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
          changed = (changed ?? []).filter((id) => id !== document.root.id);
        }
        validateAdmittedWorkspaceBindings(document, workspace, index);
      } else if (
        command.kind === 'advance' &&
        (!Number.isInteger(command.ticks) || command.ticks < 1 || command.ticks > 6)
      ) {
        throw Error('Advance requires 1–6 fixed ticks');
      }
    }
    if (command.kind === 'edit' && (topology.addedIds.length || topology.removedIds.length)) {
      assertSpatialTargetsInActiveBranch(index, workspace, topology.addedIds);
      state = reconcileSpatialTopology(document.root, state, topology);
      const addedChanges = topology.addedIds.map((id) => {
        const node = index.get(id);
        if (!node) {
          throw Error(`Added spatial object '${id}' is missing from the admitted document`);
        }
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
    const requested = requestsFor(workspace),
      signature = requestSignature(workspace, requested);
    const updates = policyUpdates(command),
      policyRevisions = policyRevisionMap(workspace, updates, command.kind === 'replace' ? undefined : scene);
    if (command.kind === 'workspace' && signature === scene!.requestedSignature) {
      addWorkerTiming(timings, 'planningMs', planningStarted);
      timings.mode = scene!.nativeFrame ? 'native' : 'strict';
      const scalarFrames = new Map(scene!.scalarFrames),
        changedPolicies = new Set<string>();
      const analysisStarted = performance.now();
      for (const [key, output] of scene!.outputs) {
        const ref = output.value.descriptor.ref;
        if (ref.kind !== 'scalar') {
          continue;
        }
        const policy = scalarPolicy(workspace, ref);
        if (!updates.has(key) && sameAutoSettings(policy, scalarPolicy(scene!.workspace, ref))) {
          continue;
        }
        const token = await queries!.stageScalarFrame(
          output.query,
          scalarConfig(policy, 0, false, updates.get(key)),
          scalarIdentity(
            ref,
            output.value.descriptor,
            generation,
            scene!.state.time,
            policyRevisions.get(key) ?? 0,
          ),
          scalarFrames.get(key),
        );
        staged.scalars.push({ key, token });
        scalarFrames.set(key, queries!.candidateScalarFrame(token));
        changedPolicies.add(key);
      }
      addWorkerTiming(timings, 'analysisMs', analysisStarted);
      const dormantPolicies = new Map(
        [...scene!.dormantPolicies].map(
          ([key, policy]) =>
            [key, { ...policy, update: mergePolicyUpdate(policy.update, updates.get(key)) }] as const,
        ),
      );
      const candidate = { ...scene!, workspace, scalarFrames, dormantPolicies, policyRevisions };
      const drawStarted = performance.now();
      const viewStageStarted = performance.now();
      const views = await stageWorkspaceViews(candidate);
      if (views.length) {
        addWorkerTiming(timings, 'drawMs', viewStageStarted);
      }
      alive();
      acceptScalarCandidates(staged.scalars, scalarFrames);
      scene = candidate;
      await reconcileRecording(scene, false);
      const observationCopyStarted = performance.now();
      const copiedControls = await copyAcceptedControls(
        scene,
        controlCaptures,
        controlsErrors,
        changedPolicies,
      );
      if (copiedControls) {
        addWorkerTiming(timings, 'observationCopyMs', observationCopyStarted);
      }
      const viewPresentStarted = performance.now();
      const drawErrors = await presentWorkspaceViews(views);
      if (views.length) {
        addWorkerTiming(timings, 'drawMs', viewPresentStarted);
      }
      post({
        kind: 'result',
        session,
        id,
        result: {
          kind: 'workspace',
          generation,
          outputs: [...scene.outputs.values()].map((output) => output.value),
          diagnostics: diagnostics(started, performance.now() - drawStarted, timings),
          drawErrors,
        },
      });
      return;
    }
    const ticks = new Map<string, { frame: CompositionFrame; time: number }[]>();
    if (command.kind === 'advance') {
      if (workspace.experiments.active === 'painted') {
        throw new ExecutionError('capability', 'Painted does not advance the simulation clock');
      }
      for (let tick = 0; tick < command.ticks; tick++) {
        const frames = spatialWorldFrames(document.root, state);
        for (const node of index.values()) {
          if (node.kind === 'vector-field') {
            const list = ticks.get(node.id) ?? [];
            list.push({ frame: frames.get(node.id)!, time: state.time });
            ticks.set(node.id, list);
          }
        }
        state = advanceSpatialState(document.root, state, command.cursor, workspace.experiments.living);
      }
    }
    const target: FieldGeneration = {
      session,
      document: generation.document + (command.kind === 'edit' || command.kind === 'replace' ? 1 : 0),
      tick: state.tick,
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
      for (const grant of validateCustomCodeGrants(command.customCodeGrants, index, 'replacement')) {
        permissions.set(grant.id, grant.code);
      }
    }
    if (command.kind === 'edit' && command.customCodeGrants !== undefined) {
      const targets = new Set(fieldEditCustomCodeTargets(command.operations));
      for (const grant of validateCustomCodeGrants(command.customCodeGrants, index, 'history', targets)) {
        permissions.set(grant.id, grant.code);
      }
    }
    const program = createOrderedFieldProgram(
      document,
      index,
      workspace.experiments,
      workspace.experiments.active,
      requested,
      { samples: requestedAnalysisSamples(workspace), frame: identityCompositionFrame },
      changed,
    );
    const layout = describeFieldInputs(program, index),
      frames = spatialWorldFrames(document.root, state);
    const activeFlows = enabledFlows(document, workspace);
    const native =
      command.kind === 'advance' &&
      !layout.regions.some((region) => region.kind === 'custom') &&
      ![...activeFlows.values()].some((flow) => flow.enabled);
    addWorkerTiming(timings, 'planningMs', planningStarted);
    timings.mode = native ? 'native' : 'strict';
    const hasCustom = layout.regions.some((region) => region.kind === 'custom'),
      customStarted = performance.now();
    for (let jobIndex = 0; jobIndex < program.jobs.length; jobIndex++) {
      const job = program.jobs[jobIndex],
        definitions: CustomInputDefinition[] = [];
      for (const region of layout.regions) {
        if (region.kind === 'custom' && region.job === jobIndex) {
          const node = index.get(region.id)!;
          if (node.kind !== 'field' || node.producer.kind !== 'influence') {
            throw Error('Custom input family changed');
          }
          if (permissions.get(node.id) !== node.producer.code) {
            throw new ExecutionError(
              'capability',
              'Custom JavaScript requires explicit activation before execution',
            );
          }
          permissions.set(node.id, node.producer.code);
          const transform = composeCompositionFrames(
            inverseCompositionFrame(frames.get(node.id)!),
            job.frame,
          );
          const p = compositionTransformPoint(transform, 0, 0),
            x = compositionTransformVector(transform, 1, 0),
            y = compositionTransformVector(transform, 0, 1);
          definitions.push({
            id: node.id,
            code: node.producer.code,
            softness: node.producer.softness,
            worldToLocal: [x.x, y.x, p.x - 0.5, x.y, y.y, p.y - 0.5],
          });
        }
      }
      const chunkSize = Math.min(32, Math.floor((64 * 1024 ** 2) / (job.samples ** 2 * 4)));
      for (let offset = 0; offset < definitions.length; offset += chunkSize) {
        const chunk = definitions.slice(offset, offset + chunkSize),
          result = await evaluateCustom(target, job.samples, state.time, chunk);
        if (
          !Array.isArray(result.inputs) ||
          result.inputs.length !== chunk.length ||
          result.inputs.some(
            (input, i) =>
              input.id !== chunk[i].id ||
              !(input.values instanceof Float32Array) ||
              input.values.length !== job.samples ** 2,
          )
        ) {
          dropCustom('Custom evaluator returned invalid input bindings');
          throw Error('Custom evaluator returned invalid input bindings');
        }
        returnedCustom.push(...result.inputs.map((input) => ({ ...input, job: jobIndex })));
      }
    }
    if (hasCustom) {
      addWorkerTiming(timings, 'customMs', customStarted);
    }
    if (!layout.regions.some((region) => region.kind === 'custom') && customPort) {
      dropCustom('Custom input no longer enabled');
    }
    const inputStarted = performance.now();
    const inputCandidate = (staged.input = await inputs!.stage(layout, returnedCustom));
    addWorkerTiming(timings, 'inputMs', inputStarted);
    const fieldPlanningStarted = performance.now();
    const preparedProgram = prepareFieldProgram(program, document, state, layout.bindings),
      prepared = prepareFieldWgsl(preparedProgram),
      analyticDisplays =
        native && canReuseAnalyticDisplays(scene!, preparedProgram, prepared)
          ? scene!.analyticDisplays
          : prepareNativeAnalyticDisplays(document, index, program, preparedProgram);
    addWorkerTiming(timings, 'planningMs', fieldPlanningStarted);
    const fieldStarted = performance.now();
    const fieldCandidate = (staged.field = native
      ? await evaluator!.stageNativeFrame(prepared, inputs!.candidateBuffer(inputCandidate))
      : await evaluator!.stage(prepared, inputs!.candidateBuffer(inputCandidate)));
    addWorkerTiming(timings, 'fieldMs', fieldStarted);
    const outputs = new Map<string, PublishedOutput>(),
      nativeRoots = new Map<string, number>(),
      scalarFrames = new Map<string, FieldGpuScalarFrame>();
    const usedFrames = new Set<string>(),
      usedDormant = new Set<string>();
    const fieldWallAt = performance.now();
    const analysisStarted = performance.now();
    for (let i = 0; i < requested.length; i++) {
      const ref = requested[i].ref,
        request = program.requests[i];
      nativeRoots.set(fieldRefKey(ref), request.nativeRoot);
      const query: FieldGpuQueryInput = {
        root: evaluator!.candidateOutputSpan(fieldCandidate, request.nativeRoot),
        selection: request.selection,
        ...(request.referencePhase === undefined ? {} : { referencePhase: request.referencePhase }),
      };
      const summary = ref.kind === 'scalar' && !native ? await queries!.summarize(query) : undefined;
      const outputDescriptor = descriptor(ref, program, i, command.kind === 'replace' ? undefined : scene),
        analyticDisplay = analyticDisplays.get(request.nativeRoot);
      outputs.set(fieldRefKey(ref), {
        query,
        value: {
          descriptor: outputDescriptor,
          ...(summary ? { summary } : {}),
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
        const reset = scalarReset(
          oldDescriptor ?? retained?.descriptor,
          outputDescriptor,
          command.kind === 'replace',
        );
        const config = scalarConfig(
          scalarPolicy(workspace, ref),
          reset ? 0 : Math.max(0, fieldWallAt - (retained?.wallAt ?? scene!.fieldWallAt)),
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
        if (native) {
          if (!active) {
            throw Error('Native scalar output has no accepted policy state');
          }
          scalarFrames.set(key, await queries!.updateNativeScalarFrame(active, query, config, identity));
        } else {
          const token = await queries!.stageScalarFrame(query, config, identity, prior);
          staged.scalars.push({ key, token });
          scalarFrames.set(key, queries!.candidateScalarFrame(token));
        }
        if (active) {
          usedFrames.add(key);
        } else if (retained) {
          usedDormant.add(key);
        }
      }
    }
    addWorkerTiming(timings, 'analysisMs', analysisStarted);
    const flowStarted = performance.now();
    for (const [flowId, { node, enabled }] of native ? [] : activeFlows) {
      const previous = command.kind === 'replace' ? undefined : flows.get(flowId),
        adapter = previous ?? createFlowWebGpu(context!);
      const setup = {
        definition: node,
        frame: frames.get(flowId)!,
        samples: requestedAnalysisSamples(workspace),
        enabled,
        time: state.time,
      };
      let token: FlowWebGpuCandidate;
      try {
        token = !previous
          ? await adapter.stageReset(setup)
          : command.kind === 'advance'
            ? await adapter.stageAdvance({ ticks: ticks.get(flowId)!, time: state.time })
            : flowResetRequired(previous.committedMetadata().definition, node)
              ? await adapter.stageReset(setup)
              : await adapter.stageEdit(setup);
      } catch (error) {
        if (!previous) {
          adapter.dispose();
        }
        throw error;
      }
      staged.flows.push({ id: flowId, adapter, token, fresh: !previous });
    }
    if (activeFlows.size && !native) {
      addWorkerTiming(timings, 'flowMs', flowStarted);
    }
    const candidateScene: AcceptedScene = {
      document,
      index,
      workspace,
      state,
      program,
      nativeRoots,
      analyticDisplays,
      requestedSignature: signature,
      outputs,
      customPermissions: permissions,
      scalarFrames,
      dormantPolicies: new Map(),
      policyRevisions,
      fieldWallAt,
      nativeFrame: native,
      computeTopology: prepared.topologyKey,
      packedParameterBytes: prepared.params.byteLength,
      packedInputBytes: prepared.inputBufferByteLength,
    };
    let stagedViews: StagedView[] | undefined;
    if (command.kind === 'workspace') {
      const viewStageStarted = performance.now();
      stagedViews = await stageWorkspaceViews(candidateScene, staged.flows, {
        parameters: evaluator!.candidateParameters(fieldCandidate),
        inputs: inputs!.candidateBuffer(inputCandidate),
      });
      if (stagedViews.length) {
        addWorkerTiming(timings, 'drawMs', viewStageStarted);
      }
    }
    alive();
    context!.assertIdle();
    // Standalone workspace materialization joins field preparation before publication.
    // Later presentation failures remain draw errors on the accepted field.
    acceptStagedField(staged, scalarFrames);
    settleScalarPolicies(scene, candidateScene, usedFrames, usedDormant, command.kind === 'replace', updates);
    const retired = acceptStagedFlows(staged, native);
    scene = candidateScene;
    generation = target;
    await reconcileRecording(scene, command.kind === 'replace');
    await appendRecordingSample(scene, generation, id);
    for (const adapter of retired) {
      adapter.dispose();
    }
    const observationCopyStarted = performance.now();
    const copiedControls = await copyAcceptedControls(scene, controlCaptures, controlsErrors);
    if (copiedControls) {
      addWorkerTiming(timings, 'observationCopyMs', observationCopyStarted);
    }
    const drawStarted = performance.now(),
      drawErrors = stagedViews ? await presentWorkspaceViews(stagedViews) : await draw(undefined, id);
    if (stagedViews ? stagedViews.length > 0 : surfaces.size > 0) {
      addWorkerTiming(timings, 'drawMs', drawStarted);
    }
    const result: FieldSessionPublication | FieldSessionWorkspaceResult =
      command.kind === 'workspace'
        ? {
            kind: 'workspace',
            generation,
            outputs: [...outputs.values()].map((output) => output.value),
            diagnostics: diagnostics(started, performance.now() - drawStarted, timings),
            drawErrors,
          }
        : {
            kind: native ? 'frame-submitted' : 'commit',
            generation,
            time: state.time,
            poses: state.poses,
            outputs: [...outputs.values()].map((output) => output.value),
            diagnostics: diagnostics(started, performance.now() - drawStarted, timings),
            drawErrors,
          };
    post({ kind: 'result', session, id, result });
  } catch (error) {
    abortStagedCandidates(staged);
    post({
      kind: 'rejected',
      session,
      id,
      generation,
      failure: failure(error, context?.status === 'failed' ? 'context-lost' : 'execution'),
    });
  } finally {
    clearInterval(busyTimer);
    recycled = returnedCustom.map(({ id, values }) => ({ id, values }));
    executingCommand = false;
    busy = false;
    startControlReads(controlCaptures, controlsErrors);
    runNext();
  }
}
async function attach(id: FieldSurfaceId, canvas: OffscreenCanvas) {
  alive();
  if (surfaces.has(id)) {
    throw Error(`View '${id}' is already attached`);
  }
  const presentation = canvas.getContext('webgpu') as GPUCanvasContext | null;
  if (!presentation) {
    throw Error('Offscreen WebGPU presentation is unavailable');
  }
  presentation.configure({
    device: context!.device.gpu,
    format: context!.capabilities.canvasFormat,
    alphaMode: 'opaque',
    usage: 0x10 | 0x02,
  });
  const renderer = await createFieldWebGpuView(context!);
  if (disposed) {
    renderer.dispose();
    presentation.unconfigure();
    throw Error('Field session disposed during attachment');
  }
  surfaces.set(id, {
    canvas,
    presentation,
    renderer,
    raster: {
      cssWidth: Math.max(1, canvas.width),
      cssHeight: Math.max(1, canvas.height),
      width: Math.max(1, canvas.width),
      height: Math.max(1, canvas.height),
    },
    revision: 0,
    visible: true,
  });
}
async function redraw() {
  needsDraw = true;
  if (busy || initializing || disposed || !scene) {
    return;
  }
  busy = true;
  needsDraw = false;
  try {
    for (const error of await draw()) {
      post({
        kind: 'view-error',
        session,
        surface: error.surface,
        failure: { code: 'view', message: error.message },
      });
    }
  } finally {
    for (const view of submittedViews.values()) {
      post({ kind: 'view-submitted', session, view });
    }
    submittedViews.clear();
    runNext();
  }
}
function runNext() {
  busy = false;
  if (disposed) {
    return;
  }
  const next = deferredRequests[0];
  if (next?.kind === 'command' && next.command.kind === 'reset-recording') {
    deferredRequests.shift();
    dispatchRequest(next);
    return;
  }
  if (recordingCleanupPending) {
    const stream = recordingCleanupPending;
    busy = true;
    void retireFailedRecording(stream).finally(() => {
      busy = false;
      runNext();
    });
    return;
  }
  const request = deferredRequests.shift();
  if (request) {
    dispatchRequest(request);
  } else if (needsDraw) {
    void redraw();
  }
}
function dispatchCommand(request: Extract<FieldSessionRequest, { kind: 'command' }>) {
  if (!sameFieldGeneration(request.basis, generation)) {
    post({
      kind: 'rejected',
      session,
      id: request.id,
      generation,
      failure: { code: 'stale-basis', message: 'Field command basis is no longer committed' },
    });
    runNext();
    return;
  }
  busy = true;
  executingCommand = true;
  void execute(request.id, request.command);
}
function dispatchRequest(request: DeferredRequest) {
  if (request.kind === 'observe') {
    busy = true;
    void captureObservation(request);
    return;
  }
  if (request.kind === 'command') {
    dispatchCommand(request);
    return;
  }
  busy = true;
  void (async () => {
    try {
      if (request.kind === 'attach-view') {
        await attach(request.surface, request.canvas);
      } else {
        const surface = surfaces.get(request.surface);
        if (surface) {
          surface.renderer.dispose();
          surface.presentation.unconfigure();
          surfaces.delete(request.surface);
        }
      }
      post({ kind: 'view-ready', session, id: request.id, surface: request.surface });
      needsDraw = true;
    } catch (error) {
      post({ kind: 'rejected', session, id: request.id, generation, failure: failure(error, 'view') });
    } finally {
      runNext();
    }
  })();
}
function observationFailure(id: number, error: unknown) {
  if (context?.status === 'failed') {
    post({ kind: 'context-lost', session, generation, failure: failure(error, 'context-lost') });
  } else {
    post({ kind: 'observation-error', session, id, failure: failure(error, 'observation') });
  }
}
async function captureObservation(request: ObservationRequest) {
  let read: (() => Promise<FieldSessionCapturedObservation>) | undefined;
  try {
    alive();
    const current = scene,
      spec = request.spec;
    if (!current || request.basisDocument !== generation.document) {
      throw new ExecutionError('stale-basis', 'Observation document is no longer committed');
    }
    validateFieldRef(spec.output);
    const key = fieldRefKey(spec.output),
      output = current.outputs.get(key),
      policyRevision = current.policyRevisions.get(key) ?? 0;
    if (
      !output ||
      output.value.descriptor.lattice.id !== spec.latticeId ||
      policyRevision !== spec.policyRevision
    ) {
      throw new ExecutionError('stale-basis', 'Observation output, lattice or policy is no longer committed');
    }
    if (!Number.isSafeInteger(spec.geometryRevision) || spec.geometryRevision < 0) {
      throw new ExecutionError('observation', 'Invalid observation geometry revision');
    }
    const stamp: FieldSessionObservationStamp = structuredClone({
      captureId: request.id,
      generation,
      time: current.state.time,
      output: output.value.descriptor.ref,
      descriptor: output.value.descriptor,
      latticeId: output.value.descriptor.lattice.id,
      policyRevision,
      geometryRevision: spec.geometryRevision,
    });
    setGpuTimingStamp(stamp.generation, stamp.time, request.id);
    const query = queries!;
    if (spec.kind === 'samples') {
      const capture = await query.captureSamples(output.query, spec.points, spec.coordinates);
      read = async () => {
        const readbackStarted = performance.now();
        const samples = await query.readSamplesCapture(capture);
        return {
          ...stamp,
          kind: 'samples',
          readbackMs: performance.now() - readbackStarted,
          samples,
        };
      };
    } else if (spec.kind === 'cell') {
      const cell = [...spec.cell] as [number, number],
        ambiguity = spec.ambiguity;
      let policy;
      if (spec.thresholdPolicy.kind === 'effective') {
        const frame = current.scalarFrames.get(key);
        if (!frame) {
          throw new ExecutionError('capability', 'Effective cell capture requires a scalar policy frame');
        }
        policy = { frame, ambiguity };
      } else if (spec.thresholdPolicy.kind === 'explicit') {
        policy = { threshold: spec.thresholdPolicy.threshold, ambiguity };
      } else {
        throw new ExecutionError('observation', 'Unknown cell threshold policy');
      }
      const capture = await query.captureCell(output.query, cell, policy);
      read = async () => {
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
    } else {
      throw new ExecutionError('observation', 'Unknown observation kind');
    }
  } catch (error) {
    observationPending = false;
    observationFailure(request.id, error);
  } finally {
    // Staging owns the copied data now; maps must not hold mutation or context queues.
    runNext();
  }
  if (read) {
    void read()
      .then((observation) => {
        post({ kind: 'observation-result', session, id: request.id, observation });
      })
      .catch((error) => observationFailure(request.id, error))
      .finally(() => {
        observationPending = false;
      });
  }
}
function dispose() {
  if (disposed) {
    return;
  }
  dropCustom('Field session disposed');
  deferredRequests.length = 0;
  for (const surface of surfaces.values()) {
    surface.renderer.dispose();
    surface.presentation.unconfigure();
  }
  surfaces.clear();
  for (const flow of flows.values()) {
    flow.dispose();
  }
  flows.clear();
  controlsInFlight.clear();
  activeRecording = undefined;
  recordingCleanupPending = undefined;
  inputs?.dispose();
  queries?.dispose();
  evaluator?.dispose();
  context?.dispose();
  post({ kind: 'disposed', session });
  disposed = true;
  owner.close();
}
owner.onmessage = (event: MessageEvent<FieldSessionRequest>) => {
  const request = event.data;
  if (disposed || !request) {
    return;
  }
  if (request.kind === 'init') {
    if (session !== -1 || !Number.isSafeInteger(request.session) || request.session < 1) {
      return;
    }
    session = request.session;
    generation = { session, document: 0, tick: 0 };
    initializing = true;
    void (async () => {
      try {
        context = await createWebGpuContext();
        context.profiling.onSample((sample) => post({ kind: 'gpu-timing', session, sample }));
        context.profiling.setEnabled(profilingEnabled);
        evaluator = createFieldWebGpu(context);
        inputs = createFieldWebGpuInputs(context);
        queries = await createFieldWebGpuQueries(context);
        await attach('primary', request.canvas);
        void context.device.gpu.lost.then((info) => {
          if (!disposed) {
            dropCustom('GPU device lost');
            if (activeRecording) {
              reportRecordingFailure(activeRecording, Error(`GPU device lost: ${info.message}`));
            }
            post({
              kind: 'context-lost',
              session,
              generation,
              failure: {
                code: 'context-lost',
                message: `GPU device lost: ${info.message}; reset the recipe explicitly. Exact evolved-state recovery is unavailable.`,
              },
            });
          }
        });
        const limit = Math.min(
          context.capabilities.limits.maxBufferSize,
          context.capabilities.limits.maxStorageBufferBindingSize,
        );
        post({
          kind: 'ready',
          session,
          capabilities: {
            backend: 'webgpu',
            gpuTimingSupported: context.profiling.status !== 'unsupported',
            maxAnalysisSamples: 1024,
            maxOutputBytes: limit,
            maxInputBytes: limit,
          },
        });
      } catch (error) {
        context?.dispose();
        const initFailure =
          error instanceof WebGpuUnavailableError
            ? { code: 'webgpu-unavailable' as const, message: error.message }
            : failure(error, 'capability');
        post({ kind: 'init-error', session, failure: initFailure });
      } finally {
        initializing = false;
      }
    })();
    return;
  }
  if (request.session !== session) {
    if (request.kind === 'custom-port') {
      request.port.close();
    }
    return;
  }
  if (request.kind === 'dispose') {
    dispose();
    return;
  }
  if (request.kind === 'custom-port') {
    if (request.connection !== connection || customPort || !customPending) {
      request.port.close();
      return;
    }
    const port = (customPort = request.port);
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
    return;
  }
  if (request.kind === 'custom-failure') {
    if (request.connection === connection) {
      dropCustom(request.message);
    }
    return;
  }
  if (request.kind === 'request-profiling') {
    if (typeof request.enabled === 'boolean') {
      profilingEnabled = request.enabled;
      context?.profiling.setEnabled(profilingEnabled);
    }
    return;
  }
  if (request.kind === 'set-view-visible') {
    const surface = surfaces.get(request.surface);
    if (surface && surface.visible !== request.visible) {
      surface.visible = request.visible;
      if (request.visible) {
        // Draws at once, paused or not, at the camera and field accepted meanwhile.
        void redraw();
      }
    }
    return;
  }
  if (request.kind === 'resize-view') {
    const surface = surfaces.get(request.surface);
    if (
      !surface ||
      !Number.isSafeInteger(request.revision) ||
      request.revision <= surface.revision ||
      ![request.raster?.cssWidth, request.raster?.cssHeight].every(
        (value) => Number.isFinite(value) && value > 0,
      ) ||
      ![request.raster?.width, request.raster?.height].every(
        (value) => Number.isSafeInteger(value) && value > 0,
      )
    ) {
      return;
    }
    surface.raster = Object.freeze({ ...request.raster });
    surface.revision = request.revision;
    void redraw();
    return;
  }
  if (!Number.isSafeInteger(request.id) || request.id <= lastId) {
    return;
  }
  lastId = request.id;
  if (request.kind === 'observe') {
    if (observationPending) {
      observationFailure(request.id, new ExecutionError('busy', 'An observation capture is already pending'));
    } else {
      observationPending = true;
      if (busy || initializing) {
        deferredRequests.push(request);
      } else {
        dispatchRequest(request);
      }
    }
    return;
  }
  if (busy || initializing) {
    const canDefer =
      !initializing &&
      (request.kind === 'command'
        ? !executingCommand && !deferredRequests.some((pending) => pending.kind === 'command')
        : request.kind === 'attach-view' || request.kind === 'detach-view'
          ? !deferredRequests.some(
              (pending) =>
                (pending.kind === 'attach-view' || pending.kind === 'detach-view') &&
                pending.surface === request.surface,
            )
          : false);
    if (canDefer) {
      // FieldSession permits one field command and one view action per surface.
      // Keep that bounded arrival order across execution, attachment and redraw.
      deferredRequests.push(request);
      return;
    }
    post({
      kind: 'rejected',
      session,
      id: request.id,
      generation,
      failure: { code: 'busy', message: 'Field execution is busy' },
    });
    return;
  }
  dispatchRequest(request);
};
