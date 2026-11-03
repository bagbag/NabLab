import { batch, signal } from '@preact/signals';

import { compositionTransformPoint, inverseCompositionFrame, type CompositionFrame } from '../composition';
import { createLook, type LookSettings } from '../looks';
import type { FieldDocument, FieldGroupDefinition, FieldObjectDefinition } from '../model/field-document';
import { applyFieldEdits, fieldEditCustomCodeTargets, type FieldEditOperation } from '../model/field-edits';
import { sameFieldGeneration } from '../model/field-generation';
import { allocateFieldIds, remapFieldRef, remapFieldSubtree } from '../model/field-ids';
import { fieldRefKey, type FieldRef, type ScalarSelection } from '../model/field-output';
import { hasRemixableFieldScalars, remixFieldDocument } from '../model/field-remix';
import { createFieldScene, fieldScenePresets, sceneLookReference } from '../model/field-scenes';
import {
  defaultMainWorkspace,
  copyMainWorkspace,
  copyModeWorkspace,
  copyViewBinding,
  defaultScalarOutputPolicy,
  requestedAnalysisSamples,
  withPreferredAnalysisSamples,
  type MainWorkspace,
  type ProbeWorkspace,
  type ScalarOutputPolicy,
  type ViewBinding,
} from '../model/field-workspace';
import { createPaintedPattern, resamplePaintedProducer } from '../model/painted-patterns';
import { scalarObjectDefaults } from '../model/scalar-document';
import { appendScalarObservation, type ScalarObservation } from '../model/scalar-probes';
import { convertSceneDefinition } from '../model/scene-document';
import {
  createViewTransform,
  measuredViewRaster,
  type ViewTransform,
  type ViewRaster,
} from '../model/view-transform';
import { FieldSession } from '../runtime/field-session';
import type {
  FieldCustomCodeGrant,
  FieldSessionCell,
  FieldSessionCommit,
  FieldSessionPublication,
  FieldSessionObservationStamp,
  FieldSubmittedView,
  FieldSurfaceId,
  FieldSessionOutput,
  FieldSessionRecordingEvent,
  FieldSessionWorkspaceResult,
  FieldScalarPolicyUpdate,
} from '../runtime/field-session-protocol';
import type {
  FieldGpuScalarFrameIdentity,
  FieldGpuScalarFrameObservation,
} from '../runtime/field-webgpu-queries';
import { spatialWorldFrames } from '../runtime/spatial-state';
import type { WebGpuProfilerSample, WebGpuProfilerStamp } from '../runtime/webgpu-profiler';
import { createScene } from '../scenes';
import { canCollectFieldEdit, FieldEditGesture } from './field-edit-gesture';
import { FieldHistory } from './field-history';
import { planFieldProbes, type FieldProbePlan, type FieldProbeRequest } from './field-probe-plan';
import type { MainControlIntent } from './main-controls';
import { PaintController, type PaintedProducer } from './paint-controller';
import type { PaintPoint } from './paint-stroke';
import type { SampleValueLabel } from './sample-value-overlay';
import { planSampleValues, type SampleValuePlan } from './sample-value-plan';

export function initialMainRecipe(
  sceneId = 'droplets',
  seed = 17,
): { document: FieldDocument; workspace: MainWorkspace } {
  const fieldPreset = fieldScenePresets.find((preset) => preset.id === sceneId);
  if (fieldPreset) {
    return createFieldScene(fieldPreset.id, seed);
  }
  const scene = createScene(sceneId, seed),
    converted = convertSceneDefinition(scene);
  const group = (id: string, children: readonly FieldObjectDefinition[]): FieldGroupDefinition => ({
    ...scalarObjectDefaults(id),
    kind: 'group',
    motion: { mode: 'still' },
    memberMotion: { mode: 'still' },
    aggregate: null,
    children,
  });
  const document: FieldDocument = {
    format: 'field-explorer',
    version: 2,
    root: group('$document', [
      {
        ...scalarObjectDefaults('$painted'),
        kind: 'field',
        motion: { mode: 'still' },
        gain: 1,
        offset: 0,
        producer: { kind: 'painted', samples: 2, values: [1, 0, 0, 1] },
      },
      group('$living', [converted.root]),
    ]),
  };
  const look = createLook('color-field', scene);
  const base = defaultMainWorkspace(
    { painted: '$painted', living: '$living', scalarAggregate: converted.root.id },
    { painted: look, living: look },
  );
  return {
    document,
    workspace: {
      ...base,
      playback: { playing: scene.running, speed: scene.speed },
      scalarPolicies: base.scalarPolicies.map((policy) =>
        policy.output.object === converted.root.id
          ? {
              ...policy,
              threshold: scene.threshold,
              autoThreshold: scene.autoThreshold,
              autoRule: scene.autoRule,
              autoFraction: scene.autoFraction,
              bounds: { ...scene.bounds },
              ambiguity: scene.ambiguity,
            }
          : policy,
      ),
      ...(sceneId === 'contour-lab'
        ? {
            analysisPresetOverride: { preset: 'contour-lab' as const, samples: 17 as const },
            tool: 'inspect' as const,
          }
        : {}),
      modes: {
        painted: { ...base.modes.painted, preset: 'saddle', lookId: 'color-field' },
        living: {
          ...base.modes.living,
          lookId: 'color-field',
          provenance: { kind: 'preset', id: sceneId, seed },
        },
      },
    },
  };
}
function findCustomCode(document: FieldDocument, id: string): string | undefined {
  const visit = (node: FieldObjectDefinition): string | undefined => {
    if (node.id === id) {
      return node.kind === 'field' && node.producer.kind === 'influence' && node.producer.formula === 'custom'
        ? node.producer.code
        : undefined;
    }
    if (node.kind === 'group') {
      for (const child of node.children) {
        const code = visit(child);
        if (code !== undefined) {
          return code;
        }
      }
    }
    return undefined;
  };
  return visit(document.root);
}
function findFieldObject(node: FieldObjectDefinition, id: string): FieldObjectDefinition | undefined {
  if (node.id === id) {
    return node;
  }
  if (node.kind === 'group') {
    for (const child of node.children) {
      const found = findFieldObject(child, id);
      if (found) {
        return found;
      }
    }
  }
  return undefined;
}
type Replacement = {
  document: FieldDocument;
  workspace: MainWorkspace;
  activate: boolean;
  customCodeGrants?: readonly FieldCustomCodeGrant[];
  revision: number;
  scope: 'all' | 'living';
};
type AuthoredLivingBaseline = {
  branch: FieldGroupDefinition;
  mode: MainWorkspace['modes']['living'];
  scalarAggregate: string | null;
  scalarPolicies: readonly ScalarOutputPolicy[];
  customCodeGrants: readonly FieldCustomCodeGrant[];
};
type PropertyGesture = { label: string; scope: 'painted' | 'living' };
type AcceptedPropertyGesture = {
  gesture: PropertyGesture;
  collector: FieldEditGesture;
  before: FieldDocument;
  beforePermissions: ReadonlyMap<string, string>;
  after: FieldDocument;
  afterPermissions: ReadonlyMap<string, string>;
};
type PendingHistory = {
  kind: 'history';
  scope: 'painted' | 'living';
  direction: 'undo' | 'redo';
  workspace: MainWorkspace;
  revision: number;
  settled: Promise<void>;
  settle: () => void;
};
type PendingRecordingReset = { kind: 'recording-reset' };
type PendingEdit = {
  kind: 'edit';
  operations: readonly FieldEditOperation[];
  activate: boolean;
  scope: 'painted' | 'living';
  history: 'record' | 'preserve' | 'baseline' | 'structural';
  historyLabel?: string;
  gesture?: PropertyGesture;
  workspace: MainWorkspace;
  revision: number;
  key?: string;
  waiters: {
    resolve: () => void;
    reject: (error: unknown) => void;
    acceptResult?: (result: FieldSessionCommit) => void;
  }[];
};

export type EffectiveScalarControls = Readonly<{
  identity: FieldGpuScalarFrameIdentity;
  queryRevision: number;
  threshold: number;
  bounds: Readonly<{ min: number; max: number }>;
  step: number;
  statistics: FieldGpuScalarFrameObservation['statistics'];
}>;
type PendingScalarPolicy = {
  revision: number;
  threshold?: { revision: number; value: number };
  bounds?: { revision: number; value: Readonly<{ min: number; max: number }> };
};
type SentScalarPolicy = {
  revision: number;
  thresholdRevision?: number;
  boundsRevision?: number;
};
type RecipeSnapshot = Readonly<{ document: FieldDocument; workspace: MainWorkspace }>;
type PendingRecipeSnapshot = {
  document: FieldDocument;
  workspace: MainWorkspace;
  workspaceRevision: number;
  intentRevision: number;
  resolve: (snapshot: RecipeSnapshot) => void;
  reject: (error: Error) => void;
};
type ExecutedScalarOutput = Readonly<{
  session: number;
  document: number;
  latticeId: number;
  policyRevision: number;
}>;
export type PresentedFieldScene = Readonly<{
  document: FieldDocument;
  workspace: MainWorkspace;
  commit: FieldSessionPublication;
  view: ViewTransform;
  submitted: FieldSubmittedView;
}>;
type RecordingConsumerStream = {
  streamId: number;
  contextKey: string;
  lastSequence: number;
  closed: boolean;
};

/** One bounded intent pump, separate from the worker's sole simulation clock/publication. */
export class MainController {
  readonly document;
  readonly workspace;
  readonly committed = signal<FieldSessionPublication | null>(null);
  readonly effectiveControls = signal<ReadonlyMap<string, EffectiveScalarControls>>(new Map());
  readonly cell = signal<(FieldSessionCell & FieldSessionObservationStamp) | null>(null);
  readonly error = signal('');
  readonly status = signal('Starting GPU…');
  readonly available = signal(false);
  readonly busy = signal(false);
  readonly fps = signal<number | null>(null);
  readonly lastReadback = signal<Readonly<{ kind: string; milliseconds: number; time: number }> | null>(null);
  readonly gpuTimingSupported = signal<boolean | null>(null);
  readonly gpuProfiling = signal(false);
  readonly gpuTimingStatus = signal<WebGpuProfilerSample | null>(null);
  readonly gpuPassTimings = signal<
    ReadonlyMap<
      string,
      Readonly<{
        milliseconds: number;
        sequence: number;
        stamp: WebGpuProfilerStamp;
      }>
    >
  >(new Map());
  readonly activatedCustomCode = signal<ReadonlyMap<string, string>>(new Map());
  readonly painting = signal(false);
  readonly replacementPending = signal(false);
  readonly remixStatus = signal('');
  private readonly pendingRemix = signal<{ seed: number } | null>(null);
  readonly pointReading = signal<ScalarObservation | null>(null);
  readonly lineReading = signal<FieldProbePlan['lineReading']>(null);
  readonly pointHistory = signal<readonly ScalarObservation[]>([]);
  private recordingConsumerStream: RecordingConsumerStream | undefined;
  private retiredRecordingStreamId = 0;
  private pendingRecordingResets = 0;
  private recordingResetFailed = false;
  private recordingResetFailureRevision = 0;
  private pendingRecordingResetError:
    | Extract<FieldSessionRecordingEvent, { kind: 'recording-error' }>
    | undefined;
  private recordingHistoryContextKey: string | undefined;
  private probeKeys: { point: string | undefined; line: string | undefined } = {
    point: undefined,
    line: undefined,
  };
  private probeRevision = { point: 0, line: 0 };
  private probeFrame: string | undefined;
  private probeRead: object | undefined;
  private preferProbeCapture = false;
  private cellGeometryKey: string | undefined;
  private cellGeometryRevision = 0;
  private cellFrame: string | undefined;
  private pendingProbes = { point: false, line: false };
  private probeCapture:
    | {
        probes: ProbeWorkspace;
        requests: FieldProbeRequest[];
        revision: { point: number; line: number };
      }
    | undefined;
  readonly valueLabels = signal<readonly SampleValueLabel[]>([]);
  readonly valueLabelCapture = signal<FieldSessionObservationStamp | null>(null);
  readonly raster = signal({ cssWidth: 0, cssHeight: 0, width: 0, height: 0, dpr: 1 });
  readonly presentedScenes = signal<ReadonlyMap<FieldSurfaceId, PresentedFieldScene>>(new Map());
  private valueMeasure: ((text: string) => number) | undefined;
  private valueKey: string | undefined;
  private valueGeometryRevision = 0;
  private valueFrameKey: string | undefined;
  private valueCapture: object | undefined;
  private valueRefresh:
    | {
        plan: SampleValuePlan;
        key: string;
        geometryRevision: number;
        policyRevision: number;
        output: FieldRef;
        latticeId: number;
      }
    | undefined;
  private readonly history = new FieldHistory();
  private readonly historyRevision = signal(0);
  private propertyGesture: PropertyGesture | undefined;
  private acceptedPropertyGesture: AcceptedPropertyGesture | undefined;
  private inFlightHistory: PendingHistory | undefined;
  private paint:
    | {
        controller?: PaintController;
        frame: CompositionFrame;
        workspace: MainWorkspace;
        revision: number;
        started: Promise<void>;
        latest: { point: PaintPoint; brush: number };
        finishing: boolean;
      }
    | undefined;
  private pendingPaintedBase: { ready: Promise<void>; producer: PaintedProducer } | undefined;
  readonly ready: Promise<void>;
  private readonly session: FieldSession;
  private acceptedWorkspace: MainWorkspace;
  private authoredLivingBaseline: AuthoredLivingBaseline | undefined;
  private workspaceRevision = 0;
  private acceptedWorkspaceRevision = 0;
  private nextStructuralId = { source: 1, group: 1 };
  private pendingReplace: Replacement | undefined;
  private inFlightReplacement: Replacement | undefined;
  private pendingCommands: (PendingEdit | PendingHistory | PendingRecordingReset)[] = [];
  private pendingCell: readonly [number, number] | undefined;
  private pendingTicks = 0;
  private draining = false;
  private disposed = false;
  private terminalError: Error | undefined;
  private lastPulse: number | undefined;
  private accumulatedSeconds = 0;
  private readonly frameTimes: number[] = [];
  private readonly scalarPolicyRevisions = new Map<string, number>();
  private readonly pendingScalarPolicies = new Map<string, PendingScalarPolicy>();
  private readonly sentScalarPolicies = new Map<string, SentScalarPolicy[]>();
  private readonly pendingRecipeSnapshots = new Set<PendingRecipeSnapshot>();
  private readonly scalarControlOutcomes = new Map<
    string,
    {
      revision: number;
      failure?: { identity: FieldGpuScalarFrameIdentity; message: string };
    }
  >();
  private readonly executedScalarOutputs = new Map<string, ExecutedScalarOutput>();
  private intentRevision = 0;

  constructor(canvas: HTMLCanvasElement, initial = initialMainRecipe()) {
    this.document = signal(initial.document);
    this.workspace = signal(initial.workspace);
    this.acceptedWorkspace = initial.workspace;
    const session = (this.session = new FieldSession(canvas, {
      onEvent: (event) => {
        if (event.kind === 'gpu-timing') {
          this.acceptGpuTiming(event.sample);
        } else if (event.kind === 'view-submitted') {
          this.acceptSubmittedViews([event.view]);
        } else if (event.kind === 'recording-batch' || event.kind === 'recording-error') {
          if (event.kind === 'recording-batch' && event.observations.length) {
            this.recordReadback(
              'recording',
              event.readbackMs,
              event.observations[event.observations.length - 1].time,
            );
          }
          this.acceptRecordingEvent(event);
        } else if (event.kind === 'scalar-controls') {
          this.recordReadback('controls', event.readbackMs, event.observation.identity.time);
          this.acceptScalarControls(event.observation);
        } else if (event.kind === 'scalar-controls-error') {
          this.acceptScalarControlsError(event.identity, event.revision, event.failure.message);
        } else if (event.kind === 'context-lost') {
          this.retireGateway(new Error(event.failure.message));
          this.status.value = 'GPU unavailable';
        } else if (event.kind === 'error') {
          if (event.failure.code === 'view') {
            this.error.value = event.failure.message;
            this.status.value = 'Field accepted; view needs attention';
          } else {
            this.retireGateway(new Error(event.failure.message));
          }
        }
      },
    }));
    const initialRevision = this.workspaceRevision;
    this.ready = (async () => {
      try {
        const capabilities = await session.ready;
        this.gpuTimingSupported.value = capabilities.gpuTimingSupported === true;
        const result = await session.replace(initial.document, initial.workspace, false);
        if (this.disposed) {
          return;
        }
        this.accept(result, initial.document, initial.workspace, initialRevision);
        this.captureAuthoredLivingBaseline(initial.document, initial.workspace);
        this.available.value = true;
        void this.drain();
      } catch (error) {
        this.retireGateway(error);
        throw error;
      }
    })();
    void this.ready.catch(() => undefined);
  }
  private reportError(error: unknown) {
    this.error.value = error instanceof Error ? error.message : String(error);
    this.status.value = 'Paused after rejected intent';
    this.workspace.value = {
      ...this.workspace.value,
      playback: { ...this.workspace.value.playback, playing: false },
    };
    this.workspaceRevision++;
    this.pendingTicks = 0;
    this.accumulatedSeconds = 0;
    this.reconcileValueLabels();
  }
  private recordReadback(kind: string, milliseconds: number | undefined, time: number) {
    if (milliseconds !== undefined) {
      this.lastReadback.value = { kind, milliseconds, time };
    }
  }
  setGpuProfiling(enabled: boolean): void {
    if (this.disposed || this.terminalError || this.gpuTimingSupported.value !== true) {
      return;
    }
    this.session.setProfiling(enabled);
    batch(() => {
      this.gpuProfiling.value = enabled;
      this.gpuPassTimings.value = new Map();
      this.gpuTimingStatus.value = null;
    });
  }
  private acceptGpuTiming(sample: WebGpuProfilerSample): void {
    if (this.disposed || !this.gpuProfiling.value) {
      return;
    }
    const passes = new Map(this.gpuPassTimings.peek());
    const captured = new Map<string, number>();
    for (const span of sample.spans) {
      captured.set(span.label, (captured.get(span.label) ?? 0) + span.milliseconds);
    }
    if (sample.stamp) {
      for (const [label, milliseconds] of captured) {
        if ((passes.get(label)?.sequence ?? -1) < sample.sequence) {
          passes.set(label, { milliseconds, sequence: sample.sequence, stamp: sample.stamp });
        }
      }
    }
    batch(() => {
      this.gpuPassTimings.value = passes;
      if ((this.gpuTimingStatus.peek()?.sequence ?? -1) < sample.sequence) {
        this.gpuTimingStatus.value = sample;
      }
    });
  }
  private retireGateway(error: unknown) {
    if (this.terminalError) {
      return;
    }
    this.terminalError = error instanceof Error ? error : new Error(String(error));
    this.gpuTimingSupported.value = false;
    this.gpuProfiling.value = false;
    this.available.value = false;
    this.rejectPendingEdits(this.terminalError);
    this.reportError(this.terminalError);
    this.status.value = 'Execution unavailable';
  }
  private updateWorkspace(
    next: MainWorkspace,
    explicitPolicyChannels: ReadonlyMap<string, readonly ('threshold' | 'bounds')[]> = new Map(),
  ) {
    const previous = this.workspace.value;
    if (
      this.pointProbeKey(previous.probes.point) !== this.pointProbeKey(next.probes.point) &&
      next.probes.recording
    ) {
      this.queueRecordingReset();
    }
    this.intentRevision++;
    this.captureScalarPolicyChanges(this.workspace.value, next, explicitPolicyChannels);
    if (this.propertyGesture && this.propertyGesture.scope !== next.experiments.active) {
      this.endPropertyGesture();
    }
    if (this.inspectionSettings(this.workspace.value) !== this.inspectionSettings(next)) {
      this.cell.value = null;
      this.pendingCell = next.modes[next.experiments.active].inspectedCell?.cell;
    }
    this.workspace.value = next;
    this.workspaceRevision++;
    this.reevaluateRecipeSnapshots();
    this.reconcileValueLabels();
    this.reconcileProbes();
    void this.drain();
  }
  setWorkspace(next: MainWorkspace) {
    this.updateWorkspace(next);
  }
  setScalarThreshold(output: FieldRef<ScalarSelection>, threshold: number) {
    const key = fieldRefKey(output),
      workspace = this.workspace.value;
    if (!workspace.scalarPolicies.some((candidate) => fieldRefKey(candidate.output) === key)) {
      return;
    }
    const next = {
      ...workspace,
      scalarPolicies: workspace.scalarPolicies.map((candidate) =>
        fieldRefKey(candidate.output) === key ? { ...candidate, threshold, autoThreshold: false } : candidate,
      ),
    };
    this.updateWorkspace(next, new Map([[key, ['threshold']]]));
  }
  setScalarBounds(output: FieldRef<ScalarSelection>, bounds: Readonly<{ min: number; max: number }>) {
    const key = fieldRefKey(output),
      workspace = this.workspace.value;
    if (!workspace.scalarPolicies.some((candidate) => fieldRefKey(candidate.output) === key)) {
      return;
    }
    const current = workspace.scalarPolicies.find((candidate) => fieldRefKey(candidate.output) === key)!;
    const threshold = Math.max(bounds.min, Math.min(bounds.max, current.threshold));
    const next = {
      ...workspace,
      scalarPolicies: workspace.scalarPolicies.map((candidate) =>
        fieldRefKey(candidate.output) === key
          ? {
              ...candidate,
              bounds: { ...bounds },
              threshold,
              rangeMode: 'manual' as const,
              autoThreshold: false,
            }
          : candidate,
      ),
    };
    this.updateWorkspace(next, new Map([[key, ['bounds', 'threshold']]]));
  }
  async snapshotForRecipe(): Promise<RecipeSnapshot> {
    await this.ready;
    if (this.disposed || this.terminalError) {
      throw this.terminalError ?? new Error('Controller is disposed');
    }
    return new Promise((resolve, reject) => {
      const pending: PendingRecipeSnapshot = {
        document: this.document.value,
        workspace: this.workspace.value,
        workspaceRevision: this.workspaceRevision,
        intentRevision: this.intentRevision,
        resolve,
        reject,
      };
      this.pendingRecipeSnapshots.add(pending);
      this.reevaluateRecipeSnapshot(pending);
    });
  }
  private reevaluateRecipeSnapshots() {
    for (const pending of this.pendingRecipeSnapshots) {
      this.reevaluateRecipeSnapshot(pending);
    }
  }
  private reevaluateRecipeSnapshot(pending: PendingRecipeSnapshot) {
    if (!this.pendingRecipeSnapshots.has(pending)) {
      return;
    }
    if (
      this.document.value !== pending.document ||
      this.workspace.value !== pending.workspace ||
      this.workspaceRevision !== pending.workspaceRevision ||
      this.intentRevision !== pending.intentRevision
    ) {
      this.pendingRecipeSnapshots.delete(pending);
      pending.reject(new Error('Recipe changed while waiting for captured scalar controls; try again.'));
      return;
    }
    if (this.acceptedWorkspaceRevision !== pending.workspaceRevision) {
      return;
    }
    const publication = this.committed.value;
    if (!publication) {
      return;
    }
    for (const policy of pending.workspace.scalarPolicies) {
      if (
        (policy.autoThreshold && policy.rangeMode === 'auto') ||
        this.getRetainedEffectiveControls(policy.output)
      ) {
        continue;
      }
      const key = fieldRefKey(policy.output),
        failed = this.scalarControlOutcomes.get(key)?.failure;
      const executed = this.executedScalarOutputs.get(key);
      if (
        failed &&
        executed &&
        failed.identity.generation.session === publication.generation.session &&
        failed.identity.generation.document === publication.generation.document &&
        failed.identity.latticeId === executed.latticeId &&
        failed.identity.policyRevision === (this.scalarPolicyRevisions.get(key) ?? 0)
      ) {
        this.pendingRecipeSnapshots.delete(pending);
        pending.reject(
          new Error(`Could not capture frozen controls for '${policy.output.object}': ${failed.message}`),
        );
        return;
      }
    }
    const scalarPolicies = pending.workspace.scalarPolicies.map((policy) => {
      const frozenThreshold = !policy.autoThreshold;
      const frozenBounds = policy.rangeMode !== 'auto';
      if (!frozenThreshold && !frozenBounds) {
        return policy;
      }
      const key = fieldRefKey(policy.output);
      const output = publication.outputs.find(({ descriptor }) => fieldRefKey(descriptor.ref) === key);
      if (!output) {
        const execution = this.executedScalarOutputs.get(key);
        if (
          !execution ||
          execution.session !== publication.generation.session ||
          execution.document !== publication.generation.document ||
          execution.policyRevision !== (this.scalarPolicyRevisions.get(key) ?? 0)
        ) {
          // An inactive policy that has never run at this revision is still authored input.
          return policy;
        }
        const effective = this.getRetainedEffectiveControls(policy.output);
        if (!effective) {
          return policy;
        }
        return {
          ...policy,
          ...(frozenThreshold ? { threshold: effective.threshold } : {}),
          ...(frozenBounds ? { bounds: effective.bounds } : {}),
        };
      }
      const effective = this.getEffectiveControls(policy.output);
      if (!effective) {
        return policy;
      }
      return {
        ...policy,
        ...(frozenThreshold ? { threshold: effective.threshold } : {}),
        ...(frozenBounds ? { bounds: effective.bounds } : {}),
      };
    });
    if (!this.pendingRecipeSnapshots.has(pending)) {
      return;
    }
    const ready = pending.workspace.scalarPolicies.every((policy) => {
      if (policy.autoThreshold && policy.rangeMode === 'auto') {
        return true;
      }
      const key = fieldRefKey(policy.output);
      const output = publication.outputs.find(({ descriptor }) => fieldRefKey(descriptor.ref) === key);
      if (output) {
        return !!this.getEffectiveControls(policy.output);
      }
      const execution = this.executedScalarOutputs.get(key);
      return (
        !execution ||
        execution.session !== publication.generation.session ||
        execution.document !== publication.generation.document ||
        execution.policyRevision !== (this.scalarPolicyRevisions.get(key) ?? 0) ||
        !!this.getRetainedEffectiveControls(policy.output)
      );
    });
    if (!ready) {
      return;
    }
    this.pendingRecipeSnapshots.delete(pending);
    pending.resolve({
      document: pending.document,
      workspace: { ...pending.workspace, scalarPolicies },
    });
  }
  private rejectRecipeSnapshots(error: Error) {
    for (const pending of this.pendingRecipeSnapshots) {
      this.pendingRecipeSnapshots.delete(pending);
      pending.reject(error);
    }
  }
  get displayWorkspace(): MainWorkspace {
    const workspace = this.workspace.value;
    if (!this.committed.value) {
      return workspace;
    }
    const policies = workspace.scalarPolicies.map((policy) => {
      const effective = this.getEffectiveControls(policy.output);
      if (!effective) {
        return policy;
      }
      return { ...policy, threshold: effective.threshold, bounds: effective.bounds };
    });
    return policies.every((policy, index) => policy === workspace.scalarPolicies[index])
      ? workspace
      : { ...workspace, scalarPolicies: policies };
  }
  getEffectiveControls(output: FieldRef<ScalarSelection>): EffectiveScalarControls | undefined {
    const key = fieldRefKey(output),
      publication = this.committed.value;
    if (!publication?.outputs.some(({ descriptor }) => fieldRefKey(descriptor.ref) === key)) {
      return undefined;
    }
    return this.getRetainedEffectiveControls(output);
  }
  private getRetainedEffectiveControls(
    output: FieldRef<ScalarSelection>,
  ): EffectiveScalarControls | undefined {
    const key = fieldRefKey(output),
      publication = this.committed.value;
    const effective = this.effectiveControls.value.get(key);
    const descriptor = publication?.outputs.find(
        ({ descriptor }) => fieldRefKey(descriptor.ref) === key,
      )?.descriptor,
      executed = this.executedScalarOutputs.get(key),
      latticeId = descriptor?.lattice.id ?? executed?.latticeId;
    if (
      !publication ||
      !effective ||
      latticeId === undefined ||
      !executed ||
      executed.session !== publication.generation.session ||
      executed.document !== publication.generation.document ||
      fieldRefKey(effective.identity.output) !== key ||
      effective.identity.generation.session !== publication.generation.session ||
      effective.identity.generation.document !== publication.generation.document ||
      effective.identity.generation.tick > publication.generation.tick ||
      effective.identity.latticeId !== latticeId ||
      effective.identity.policyRevision !== (this.scalarPolicyRevisions.get(key) ?? 0)
    ) {
      return undefined;
    }
    return effective;
  }
  private captureScalarPolicyChanges(
    previous: MainWorkspace,
    next: MainWorkspace,
    explicitChannels: ReadonlyMap<string, readonly ('threshold' | 'bounds')[]>,
  ) {
    const prior = new Map(previous.scalarPolicies.map((policy) => [fieldRefKey(policy.output), policy]));
    const retained = new Set(next.scalarPolicies.map((policy) => fieldRefKey(policy.output)));
    for (const key of this.pendingScalarPolicies.keys()) {
      if (!retained.has(key)) {
        this.pendingScalarPolicies.delete(key);
        this.sentScalarPolicies.delete(key);
      }
    }
    for (const policy of next.scalarPolicies) {
      const key = fieldRefKey(policy.output),
        before = prior.get(key);
      const explicit = explicitChannels.get(key) ?? [];
      if (before && JSON.stringify(before) === JSON.stringify(policy) && !explicit.length) {
        continue;
      }
      const revision = (this.scalarPolicyRevisions.get(key) ?? 0) + 1;
      this.scalarPolicyRevisions.set(key, revision);
      const pending = this.pendingScalarPolicies.get(key) ?? { revision };
      pending.revision = revision;
      if (before && (policy.threshold !== before.threshold || explicit.includes('threshold'))) {
        pending.threshold = { revision, value: policy.threshold };
      }
      if (
        (before && (policy.bounds.min !== before.bounds.min || policy.bounds.max !== before.bounds.max)) ||
        explicit.includes('bounds')
      ) {
        pending.bounds = { revision, value: { ...policy.bounds } };
      }
      this.pendingScalarPolicies.set(key, pending);
    }
  }
  private scalarPolicyUpdatesForDispatch(): readonly FieldScalarPolicyUpdate[] {
    const updates: FieldScalarPolicyUpdate[] = [];
    for (const [key, pending] of this.pendingScalarPolicies) {
      const policy = this.workspace.value.scalarPolicies.find(
        (candidate) => fieldRefKey(candidate.output) === key,
      );
      if (!policy) {
        continue;
      }
      const update: FieldScalarPolicyUpdate = {
        output: policy.output,
        revision: pending.revision,
        ...(pending.threshold ? { threshold: pending.threshold.value } : {}),
        ...(pending.bounds ? { bounds: pending.bounds.value } : {}),
      };
      updates.push(update);
      const sent = this.sentScalarPolicies.get(key) ?? [];
      sent.push({
        revision: pending.revision,
        ...(pending.threshold ? { thresholdRevision: pending.threshold.revision } : {}),
        ...(pending.bounds ? { boundsRevision: pending.bounds.revision } : {}),
      });
      this.sentScalarPolicies.set(key, sent);
    }
    return updates;
  }
  private acceptScalarControls(observation: FieldGpuScalarFrameObservation) {
    const identity = observation.identity;
    const key = fieldRefKey(identity.output),
      publication = this.committed.value;
    const output = publication?.outputs.find(({ descriptor }) => fieldRefKey(descriptor.ref) === key),
      executed = this.executedScalarOutputs.get(key),
      latticeId = output?.descriptor.lattice.id ?? executed?.latticeId;
    if (
      !publication ||
      !executed ||
      latticeId === undefined ||
      executed.session !== publication.generation.session ||
      executed.document !== publication.generation.document ||
      identity.generation.session !== publication.generation.session ||
      identity.generation.document !== publication.generation.document ||
      identity.generation.tick > publication.generation.tick ||
      latticeId !== identity.latticeId ||
      identity.policyRevision !== (this.scalarPolicyRevisions.get(key) ?? 0) ||
      observation.revision <= (this.scalarControlOutcomes.get(key)?.revision ?? 0)
    ) {
      return;
    }
    this.scalarControlOutcomes.set(key, { revision: observation.revision });
    const effective: EffectiveScalarControls = {
      identity,
      queryRevision: observation.revision,
      threshold: observation.effective.threshold,
      bounds: { ...observation.effective.bounds },
      step: observation.effective.step,
      statistics: {
        ...observation.statistics,
        ...(observation.statistics.histogram ? { histogram: observation.statistics.histogram.slice() } : {}),
      },
    };
    this.effectiveControls.value = new Map(this.effectiveControls.value).set(key, effective);
    const pending = this.pendingScalarPolicies.get(key);
    const sent =
      this.sentScalarPolicies.get(key)?.filter((entry) => entry.revision === identity.policyRevision) ?? [];
    const ack = sent.find((entry) => entry.revision === identity.policyRevision);
    if (pending && ack) {
      if (pending.threshold?.revision === ack.thresholdRevision) {
        delete pending.threshold;
      }
      if (pending.bounds?.revision === ack.boundsRevision) {
        delete pending.bounds;
      }
      if (pending.revision === identity.policyRevision && !pending.threshold && !pending.bounds) {
        this.pendingScalarPolicies.delete(key);
      }
      this.sentScalarPolicies.delete(key);
    }
    this.reevaluateRecipeSnapshots();
    this.reconcileValueLabels();
    void this.captureValueLabels();
  }
  private acceptScalarControlsError(
    identity: FieldGpuScalarFrameIdentity,
    revision: number,
    message: string,
  ) {
    const key = fieldRefKey(identity.output),
      publication = this.committed.value;
    const output = publication?.outputs.find(({ descriptor }) => fieldRefKey(descriptor.ref) === key),
      executed = this.executedScalarOutputs.get(key),
      latticeId = output?.descriptor.lattice.id ?? executed?.latticeId;
    if (
      !publication ||
      !executed ||
      latticeId === undefined ||
      executed.session !== publication.generation.session ||
      executed.document !== publication.generation.document ||
      identity.generation.session !== publication.generation.session ||
      identity.generation.document !== publication.generation.document ||
      identity.generation.tick > publication.generation.tick ||
      latticeId !== identity.latticeId ||
      identity.policyRevision !== (this.scalarPolicyRevisions.get(key) ?? 0) ||
      revision <= (this.scalarControlOutcomes.get(key)?.revision ?? 0)
    ) {
      return;
    }
    this.scalarControlOutcomes.set(key, { revision, failure: { identity, message } });
    this.error.value = message;
    this.status.value = 'Field accepted; scalar controls unavailable';
    for (const pending of this.pendingRecipeSnapshots) {
      const policy = pending.workspace.scalarPolicies.find(
        (candidate) => fieldRefKey(candidate.output) === key,
      );
      if (policy && (!policy.autoThreshold || policy.rangeMode !== 'auto')) {
        this.pendingRecipeSnapshots.delete(pending);
        pending.reject(
          new Error(`Could not capture frozen controls for '${policy.output.object}': ${message}`),
        );
      }
    }
  }
  setProbes(probes: ProbeWorkspace) {
    const previous = this.workspace.value.probes;
    if (!previous.recording && probes.recording && probes.point?.output.kind === 'scalar') {
      this.pendingProbes.point = true;
    }
    this.updateWorkspace({ ...this.workspace.value, probes });
  }
  get canCaptureProbes(): boolean {
    const workspace = this.workspace.value;
    return (
      this.available.value &&
      !this.replacementPending.value &&
      this.acceptedWorkspace.experiments.active === workspace.experiments.active &&
      [workspace.probes.point, workspace.probes.line].some(
        (probe) =>
          probe?.output.kind === 'scalar' &&
          this.committed.value?.outputs.some(
            ({ descriptor }) => fieldRefKey(descriptor.ref) === fieldRefKey(probe.output),
          ),
      )
    );
  }
  captureProbes() {
    if (!this.canCaptureProbes) {
      return;
    }
    const { probes } = this.workspace.value;
    this.pendingProbes.point ||= probes.point?.output.kind === 'scalar';
    this.pendingProbes.line ||= probes.line?.output.kind === 'scalar';
    void this.drain();
  }
  clearProbes() {
    this.probeRevision.point++;
    this.probeRevision.line++;
    this.probeCapture = undefined;
    this.pendingProbes = { point: false, line: false };
    this.pointReading.value = null;
    this.lineReading.value = null;
    this.pointHistory.value = [];
    this.recordingConsumerStream = undefined;
    this.queueRecordingReset();
  }
  private pointProbeKey(point: ProbeWorkspace['point']): string | undefined {
    return point ? JSON.stringify([fieldRefKey(point.output), point.position]) : undefined;
  }
  private queueRecordingReset() {
    if (this.pendingCommands.length >= 128) {
      this.recordingResetFailed = true;
      this.recordingResetFailureRevision++;
      this.recordingFailure(
        'Too many pending edits; wait for the current edit to finish before clearing point history',
      );
      return;
    }
    this.pendingRecordingResets++;
    this.recordingConsumerStream = undefined;
    this.pendingCommands.push({ kind: 'recording-reset' });
    void this.drain();
  }
  private recordingContextKey(stream: FieldSessionRecordingEvent['stream']): string {
    return JSON.stringify([fieldRefKey(stream.output), stream.point, stream.descriptor]);
  }
  private currentRecordingContextKey(): string | undefined {
    const point = this.workspace.value.probes.point;
    if (!point) {
      return undefined;
    }
    const descriptor = this.committed.value?.outputs.find(
      ({ descriptor }) => fieldRefKey(descriptor.ref) === fieldRefKey(point.output),
    )?.descriptor;
    return JSON.stringify([fieldRefKey(point.output), point.position, descriptor ?? null]);
  }
  private recordingSelectionMatches(stream: FieldSessionRecordingEvent['stream']): boolean {
    const point = this.workspace.value.probes.point;
    if (
      !point ||
      fieldRefKey(point.output) !== fieldRefKey(stream.output) ||
      point.position[0] !== stream.point[0] ||
      point.position[1] !== stream.point[1]
    ) {
      return false;
    }
    const descriptor = this.committed.value?.outputs.find(
      ({ descriptor }) => fieldRefKey(descriptor.ref) === fieldRefKey(point.output),
    )?.descriptor;
    return (
      !descriptor || this.recordingContextKey({ ...stream, descriptor }) === this.recordingContextKey(stream)
    );
  }
  private recordingFailure(message: string) {
    this.error.value = message;
    this.status.value = 'Point recording unavailable';
  }
  private acceptRecordingEvent(event: FieldSessionRecordingEvent) {
    if (this.pendingRecordingResets > 0) {
      if (
        event.kind === 'recording-error' &&
        (!this.pendingRecordingResetError ||
          event.stream.streamId > this.pendingRecordingResetError.stream.streamId)
      ) {
        this.pendingRecordingResetError = event;
      }
      return;
    }
    if (this.recordingResetFailed || event.stream.streamId <= this.retiredRecordingStreamId) {
      return;
    }
    const { stream } = event,
      contextKey = this.recordingContextKey(stream);
    if (this.recordingConsumerStream?.closed && this.recordingConsumerStream.streamId === stream.streamId) {
      return;
    }
    if (this.recordingConsumerStream?.streamId === stream.streamId) {
      if (this.recordingConsumerStream.contextKey !== contextKey) {
        this.recordingConsumerStream.closed = true;
        this.recordingFailure('Recording stream context changed without a new stream identity');
        return;
      }
    } else {
      this.recordingConsumerStream = {
        streamId: stream.streamId,
        contextKey,
        lastSequence: 0,
        closed: false,
      };
      if (this.recordingSelectionMatches(stream)) {
        if (this.recordingHistoryContextKey !== contextKey) {
          this.pointHistory.value = [];
        }
        this.recordingHistoryContextKey = contextKey;
      }
    }
    const state = this.recordingConsumerStream!;
    if (event.kind === 'recording-error') {
      if (!Number.isSafeInteger(event.throughSequence) || event.throughSequence < state.lastSequence) {
        this.recordingFailure('Recording error has an invalid sequence boundary');
      } else {
        state.lastSequence = event.throughSequence;
        this.recordingFailure(event.failure.message);
      }
      state.closed = true;
      return;
    }
    if (
      stream.output.kind !== 'scalar' ||
      fieldRefKey(stream.descriptor.ref) !== fieldRefKey(stream.output) ||
      stream.latticeId !== stream.descriptor.lattice.id
    ) {
      state.closed = true;
      this.recordingFailure('Recording batch does not identify a scalar output and lattice');
      return;
    }
    const selectionMatches = this.recordingSelectionMatches(stream);
    for (const observation of event.observations) {
      if (!Number.isSafeInteger(observation.sequence) || observation.sequence !== state.lastSequence + 1) {
        state.closed = true;
        this.recordingFailure('Recording batch skipped or repeated an observation sequence');
        return;
      }
      if (
        !Number.isFinite(observation.time) ||
        (observation.value !== null && !Number.isFinite(observation.value))
      ) {
        state.closed = true;
        this.recordingFailure('Recording batch contains an invalid observation');
        return;
      }
      state.lastSequence = observation.sequence;
      if (!selectionMatches) {
        continue;
      }
      if (this.recordingHistoryContextKey !== contextKey) {
        this.pointHistory.value = [];
        this.recordingHistoryContextKey = contextKey;
      }
      const captured: ScalarObservation = {
        generation: observation.generation,
        time: observation.time,
        value: observation.value,
      };
      this.pointHistory.value = appendScalarObservation(this.pointHistory.value, captured);
      const current = this.pointReading.value;
      if (
        selectionMatches &&
        (!current ||
          observation.generation.session > current.generation.session ||
          (observation.generation.session === current.generation.session &&
            (observation.generation.document > current.generation.document ||
              (observation.generation.document === current.generation.document &&
                observation.generation.tick >= current.generation.tick))))
      ) {
        this.pointReading.value = captured;
      }
    }
    if (event.closed) {
      state.closed = true;
    }
  }
  private resetProbeContext() {
    this.clearProbes();
    this.probeKeys = { point: undefined, line: undefined };
    this.probeFrame = undefined;
    this.recordingConsumerStream = undefined;
    this.recordingHistoryContextKey = undefined;
  }
  private reconcileProbes() {
    const workspace = this.workspace.value,
      commit = this.committed.value;
    const historyContextKey = this.currentRecordingContextKey();
    if (historyContextKey !== this.recordingHistoryContextKey) {
      this.pointHistory.value = [];
      this.recordingHistoryContextKey = historyContextKey;
    }
    for (const role of ['point', 'line'] as const) {
      const probe = workspace.probes[role];
      const descriptor =
        probe &&
        commit?.outputs.find(({ descriptor }) => fieldRefKey(descriptor.ref) === fieldRefKey(probe.output))
          ?.descriptor;
      const key = probe
        ? JSON.stringify([
            workspace.experiments.active,
            commit && [commit.generation.session, commit.generation.document],
            fieldRefKey(probe.output),
            'position' in probe ? probe.position : [probe.start, probe.end],
            descriptor && [
              descriptor.units,
              descriptor.lattice,
              descriptor.reconstruction,
              descriptor.outside,
            ],
          ])
        : undefined;
      if (key !== this.probeKeys[role]) {
        this.probeKeys[role] = key ?? undefined;
        this.probeRevision[role]++;
        this.pendingProbes[role] = probe?.output.kind === 'scalar';
        if (role === 'point') {
          this.pointReading.value = null;
        } else {
          this.lineReading.value = null;
        }
      }
    }
    const frame = commit ? JSON.stringify(commit.generation) : undefined;
    if (frame !== this.probeFrame) {
      this.probeFrame = frame;
    }
  }
  private prepareProbeCapture() {
    if (
      this.probeCapture ||
      !this.committed.value ||
      this.replacementPending.value ||
      (!this.pendingProbes.point && !this.pendingProbes.line)
    ) {
      return;
    }
    const { probes } = this.acceptedWorkspace;
    const selected: ProbeWorkspace = {
      point: this.pendingProbes.point ? probes.point : null,
      line: this.pendingProbes.line ? probes.line : null,
      recording: false,
    };
    const commit = this.committed.value;
    const plan = planFieldProbes({
      probes: selected,
      outputs: commit.outputs,
      generation: commit.generation,
      time: commit.time,
    });
    this.pendingProbes = { point: false, line: false };
    if (plan.requests.length) {
      this.probeCapture = {
        probes: selected,
        requests: [...plan.requests],
        revision: { ...this.probeRevision },
      };
    }
  }
  get acceptedView() {
    return { document: this.document.value, workspace: this.acceptedWorkspace, commit: this.committed.value };
  }
  presentedScene(surface: FieldSurfaceId): PresentedFieldScene | undefined {
    return this.presentedScenes.value.get(surface);
  }
  acceptSubmittedViews(views: readonly FieldSubmittedView[] = []) {
    const commit = this.committed.value;
    if (this.disposed || !commit) {
      return;
    }
    batch(() => {
      const next = new Map(this.presentedScenes.value);
      for (const submitted of views) {
        if (
          !sameFieldGeneration(submitted.generation, commit.generation) ||
          submitted.revision < (next.get(submitted.surface)?.submitted.revision ?? 0) ||
          !commit.outputs.some(
            ({ descriptor }) => fieldRefKey(descriptor.ref) === fieldRefKey(submitted.output),
          )
        ) {
          continue;
        }
        const view = createViewTransform(submitted.camera, submitted.raster);
        next.set(submitted.surface, {
          document: this.document.value,
          workspace: this.acceptedWorkspace,
          commit,
          view,
          submitted,
        });
        if (submitted.surface === 'primary') {
          this.raster.value = {
            ...submitted.raster,
            dpr: submitted.raster.width / submitted.raster.cssWidth,
          };
        }
      }
      this.presentedScenes.value = next;
      this.reconcileValueLabels();
    });
    void this.captureValueLabels();
  }
  selectObject(id: string, options: { extend?: boolean; selected?: boolean } = {}): boolean {
    const workspace = this.workspace.value;
    const branch = this.document.value.root.children.find(
      (node) => node.id === workspace.experiments[workspace.experiments.active],
    );
    const nodes = new Map<string, FieldObjectDefinition>(),
      parents = new Map<string, string>();
    const visit = (node: FieldObjectDefinition, parent?: string) => {
      nodes.set(node.id, node);
      if (parent) {
        parents.set(node.id, parent);
      }
      if (node.kind === 'group') {
        node.children.forEach((child) => visit(child, node.id));
      }
    };
    if (!branch) {
      return false;
    }
    visit(branch);
    const node = nodes.get(id);
    if (!node) {
      return false;
    }
    const excluded = new Set<string>();
    const descendants = (node: FieldObjectDefinition) => {
      excluded.add(node.id);
      if (node.kind === 'group') {
        node.children.forEach(descendants);
      }
    };
    descendants(node);
    for (let ancestor = parents.get(id); ancestor; ancestor = parents.get(ancestor)) {
      excluded.add(ancestor);
    }
    const selected = options.selected ?? (!options.extend || !workspace.selection.includes(id));
    const selection = options.extend ? workspace.selection.filter((other) => !excluded.has(other)) : [];
    if (selected) {
      selection.push(id);
    }
    if (
      selection.length !== workspace.selection.length ||
      selection.some((other, index) => other !== workspace.selection[index])
    ) {
      this.updateWorkspace({ ...workspace, selection });
    }
    return true;
  }
  edit(
    operations: readonly FieldEditOperation[],
    activate = false,
    key?: string,
    scope = this.workspace.value.experiments.active,
    history: PendingEdit['history'] = 'record',
  ): Promise<void> {
    let resolve!: () => void;
    let reject!: (error: unknown) => void;
    const completion = new Promise<void>((accepted, failed) => {
      resolve = accepted;
      reject = failed;
    });
    void completion.catch(() => undefined);
    if (this.disposed || this.terminalError) {
      reject(this.terminalError ?? new Error('Controller is disposed'));
      return completion;
    }
    this.intentRevision++;
    this.reevaluateRecipeSnapshots();
    const entry: PendingEdit = {
      kind: 'edit',
      operations,
      activate,
      scope,
      history,
      ...(history === 'record' && this.propertyGesture?.scope === scope
        ? { gesture: this.propertyGesture }
        : {}),
      workspace: scope === 'painted' && this.paint ? this.paint.workspace : this.workspace.value,
      revision: scope === 'painted' && this.paint ? this.paint.revision : this.workspaceRevision,
      ...(key ? { key } : {}),
      waiters: [{ resolve, reject }],
    };
    let segmentStart = this.pendingCommands.length;
    while (segmentStart > 0) {
      const previous = this.pendingCommands[segmentStart - 1];
      if (
        previous.kind !== 'edit' ||
        previous.activate !== activate ||
        previous.scope !== scope ||
        previous.history !== history ||
        previous.gesture !== entry.gesture
      ) {
        break;
      }
      segmentStart--;
    }
    const previous =
      key && (history !== 'record' || entry.gesture)
        ? this.pendingCommands.findIndex(
            (edit, index) => edit.kind === 'edit' && index >= segmentStart && edit.key === key,
          )
        : -1;
    if (previous >= 0) {
      const replaced = this.pendingCommands[previous];
      if (replaced.kind !== 'edit') {
        throw Error('Only pending edits can be coalesced');
      }
      entry.waiters.unshift(...replaced.waiters);
      this.pendingCommands[previous] = entry;
    } else if (this.pendingCommands.length < 128) {
      this.pendingCommands.push(entry);
    } else {
      this.error.value = 'Too many pending edits; wait for the current edit to finish';
      reject(new Error(this.error.value));
      return completion;
    }
    void this.drain();
    return completion;
  }
  async addSource(): Promise<FieldSessionCommit> {
    const id = this.allocateStructuralId('source'),
      object: FieldObjectDefinition = {
        ...scalarObjectDefaults(id),
        kind: 'field',
        name: 'Source',
        frame: { x: 0.5, y: 0.5, size: 0.18, rotation: 0 },
        gain: 1,
        offset: 0,
        producer: { kind: 'influence', formula: 'blob', code: '', softness: 0.12 },
      },
      parent = this.structuralParent();
    return this.queueStructuralEdit([{ kind: 'insert-object', parent, object }], 'Add source');
  }
  async addGroup(): Promise<FieldSessionCommit> {
    const id = this.allocateStructuralId('group'),
      object: FieldGroupDefinition = {
        ...scalarObjectDefaults(id),
        kind: 'group',
        name: 'Group',
        memberMotion: { mode: 'still' },
        aggregate: { kind: 'scalar', method: 'sum', units: 'legacy-value', gain: 1, offset: 0 },
        children: [],
      },
      parent = this.structuralParent();
    return this.queueStructuralEdit([{ kind: 'insert-object', parent, object }], 'Add group');
  }
  removeSelection(): Promise<FieldSessionCommit> {
    this.endPropertyGesture();
    const workspace = this.workspace.value;
    if (workspace.experiments.active !== 'living') {
      return Promise.reject(Error('Structural edits require the Living experiment'));
    }
    if (!workspace.selection.length) {
      return Promise.reject(Error('Select an object to remove'));
    }
    const operations = workspace.selection.map((target) => ({ kind: 'remove-object' as const, target }));
    return this.queueStructuralEdit(operations, 'Remove objects', workspace);
  }
  private structuralParent(): string {
    const workspace = this.workspace.value;
    if (workspace.experiments.active !== 'living') {
      throw Error('Structural edits require the Living experiment');
    }
    const index = new Map<string, FieldObjectDefinition>();
    const visit = (node: FieldObjectDefinition): void => {
      index.set(node.id, node);
      if (node.kind === 'group') {
        node.children.forEach(visit);
      }
    };
    const living = this.document.value.root.children.find((node) => node.id === workspace.experiments.living);
    if (living?.kind !== 'group') {
      throw Error('The Living branch is unavailable');
    }
    visit(living);
    const designated = workspace.experiments.scalarAggregate;
    const designatedRoot = designated ? index.get(designated) : undefined;
    if (designatedRoot?.kind !== 'group') {
      throw Error('No designated scalar aggregate is available for structural additions');
    }
    const designatedMembers = new Set<string>();
    const collectDesignated = (node: FieldObjectDefinition): void => {
      designatedMembers.add(node.id);
      if (node.kind === 'group') {
        node.children.forEach(collectDesignated);
      }
    };
    collectDesignated(designatedRoot);
    const compatible = (node: FieldObjectDefinition | undefined): node is FieldGroupDefinition =>
      node?.kind === 'group' &&
      node.aggregate?.kind === 'scalar' &&
      node.aggregate.units === 'legacy-value' &&
      designatedMembers.has(node.id);
    for (const selected of workspace.selection) {
      const node = index.get(selected);
      if (compatible(node)) {
        return node.id;
      }
    }
    if (compatible(designatedRoot)) {
      return designatedRoot.id;
    }
    throw Error('No compatible legacy-value group is available for structural additions');
  }
  private allocateStructuralId(base: 'source' | 'group'): string {
    const reserved = new Set<string>();
    const collect = (node: FieldObjectDefinition): void => {
      reserved.add(node.id);
      if (node.kind === 'group') {
        node.children.forEach(collect);
      }
    };
    collect(this.document.value.root);
    for (const command of this.pendingCommands) {
      if (command.kind === 'edit') {
        for (const operation of command.operations) {
          if (operation.kind === 'insert-object') {
            collect(operation.object);
          }
        }
      } else if (command.kind === 'history') {
        const token =
          command.direction === 'undo'
            ? this.history.peekUndo(command.scope)
            : this.history.peekRedo(command.scope);
        for (const operation of token?.entry[command.direction === 'undo' ? 'inverse' : 'forward'] ?? []) {
          if (operation.kind === 'insert-object') {
            collect(operation.object);
          }
        }
      }
    }
    while (true) {
      const candidate = `${base}-${this.nextStructuralId[base]++}`;
      if (!reserved.has(candidate)) {
        return candidate;
      }
    }
  }
  private queueStructuralEdit(
    operations: readonly FieldEditOperation[],
    label: string,
    requestedWorkspace = this.workspace.value,
  ): Promise<FieldSessionCommit> {
    this.endPropertyGesture();
    if (!this.available.value || this.pendingCommands.length >= 128) {
      return Promise.reject(Error('The field session cannot accept a structural edit right now'));
    }
    const workspace = requestedWorkspace,
      scope = workspace.experiments.active;
    if (scope !== 'living') {
      return Promise.reject(Error('Structural edits require the Living experiment'));
    }
    return new Promise<FieldSessionCommit>((resolve, reject) => {
      const entry: PendingEdit = {
        kind: 'edit',
        operations,
        activate: false,
        scope,
        history: 'structural',
        historyLabel: label,
        workspace,
        revision: this.workspaceRevision,
        waiters: [{ resolve: () => {}, reject, acceptResult: resolve }],
      };
      this.pendingCommands.push(entry);
      void this.drain();
    });
  }
  editSpatialTransform(operations: readonly FieldEditOperation[]): Promise<void> {
    if (operations.some((operation) => operation.kind !== 'patch-spatial-transform')) {
      return Promise.reject(new Error('Canvas spatial gestures require spatial transform operations'));
    }
    return this.edit(operations, false, 'canvas-spatial-transform', 'living');
  }
  beginPropertyGesture(label: string) {
    const scope = this.workspace.value.experiments.active;
    if (this.propertyGesture?.label === label && this.propertyGesture.scope === scope) {
      return;
    }
    this.endPropertyGesture();
    this.propertyGesture = { label, scope };
    this.historyRevision.value++;
  }
  endPropertyGesture() {
    this.propertyGesture = undefined;
    if (!this.draining) {
      this.finishPropertyGesture();
    }
    this.historyRevision.value++;
    void this.drain();
  }
  private codeGrants(
    operations: readonly FieldEditOperation[],
    document: FieldDocument,
    permissions: ReadonlyMap<string, string>,
  ): readonly FieldCustomCodeGrant[] {
    const targets = new Set(fieldEditCustomCodeTargets(operations));
    const grants: FieldCustomCodeGrant[] = [];
    const visit = (node: FieldObjectDefinition): void => {
      if (
        targets.has(node.id) &&
        node.kind === 'field' &&
        node.producer.kind === 'influence' &&
        node.producer.formula === 'custom' &&
        permissions.get(node.id) === node.producer.code
      ) {
        grants.push({ id: node.id, code: node.producer.code });
      }
      if (node.kind === 'group') {
        node.children.forEach(visit);
      }
    };
    if (targets.size) {
      visit(document.root);
    }
    return grants;
  }
  private reconcileCustomPermissions(document: FieldDocument, grants: readonly FieldCustomCodeGrant[] = []) {
    const active = new Map(this.activatedCustomCode.value),
      approved = new Map(grants.map(({ id, code }) => [id, code]));
    for (const [id, code] of active) {
      if (findCustomCode(document, id) !== code) {
        active.delete(id);
      }
    }
    for (const [id, code] of approved) {
      if (findCustomCode(document, id) === code) {
        active.set(id, code);
      }
    }
    this.activatedCustomCode.value = active;
  }
  private cleanRemovedWorkspaceReferences(
    workspace: MainWorkspace,
    removedIds: readonly string[],
  ): MainWorkspace {
    const removed = new Set(removedIds);
    return {
      ...workspace,
      selection: workspace.selection.filter((id) => !removed.has(id)),
      modes: Object.fromEntries(
        Object.entries(workspace.modes).map(([name, mode]) => [
          name,
          {
            ...mode,
            inspectedCell:
              mode.inspectedCell && removed.has(mode.inspectedCell.output.object) ? null : mode.inspectedCell,
          },
        ]),
      ) as MainWorkspace['modes'],
      scalarPolicies: workspace.scalarPolicies.filter((policy) => !removed.has(policy.output.object)),
    };
  }
  private finishPropertyGesture() {
    const accepted = this.acceptedPropertyGesture;
    if (!accepted) {
      return;
    }
    this.acceptedPropertyGesture = undefined;
    const entry = accepted.collector.finish();
    if (entry) {
      this.history.record({
        ...entry,
        codeGrants: {
          forward: this.codeGrants(entry.forward, accepted.after, accepted.afterPermissions),
          inverse: this.codeGrants(entry.inverse, accepted.before, accepted.beforePermissions),
        },
      });
      this.historyRevision.value++;
    }
  }
  private recordPropertyEdit(
    edit: PendingEdit,
    before: FieldDocument,
    after: FieldDocument,
    inverse: readonly FieldEditOperation[],
    beforePermissions: ReadonlyMap<string, string>,
  ) {
    if (!inverse.length) {
      if (edit.gesture && this.acceptedPropertyGesture?.gesture === edit.gesture) {
        this.acceptedPropertyGesture.after = after;
        this.acceptedPropertyGesture.afterPermissions = this.activatedCustomCode.value;
      }
      return;
    }
    const gesture = edit.gesture ?? { label: 'Edit source', scope: edit.scope };
    let accepted = this.acceptedPropertyGesture;
    if (
      accepted?.gesture !== gesture ||
      !accepted.collector.accept(before, after, edit.operations, inverse)
    ) {
      this.finishPropertyGesture();
      accepted = {
        gesture,
        collector: new FieldEditGesture(gesture.label, gesture.scope),
        before,
        beforePermissions,
        after,
        afterPermissions: this.activatedCustomCode.value,
      };
      if (!accepted.collector.accept(before, after, edit.operations, inverse)) {
        throw Error('This edit requires its own history owner');
      }
      this.acceptedPropertyGesture = accepted;
    }
    accepted.after = after;
    accepted.afterPermissions = this.activatedCustomCode.value;
    if (!edit.gesture) {
      this.finishPropertyGesture();
    }
  }
  private rejectPendingEdits(error: unknown) {
    for (const command of this.pendingCommands.splice(0)) {
      if (command.kind === 'history') {
        this.settleHistory(command);
      } else if (command.kind === 'edit') {
        for (const waiter of command.waiters) {
          waiter.reject(error);
        }
      } else {
        this.pendingRecordingResets--;
        this.recordingResetFailed = true;
        this.recordingResetFailureRevision++;
      }
    }
  }
  private recordCustomActivation(
    document: FieldDocument,
    replacing: boolean,
    activate: boolean,
    changed: readonly string[] = [],
    customCodeGrants: readonly FieldCustomCodeGrant[] = [],
  ) {
    if (!replacing && !activate) {
      return;
    }
    const active = replacing ? new Map<string, string>() : new Map(this.activatedCustomCode.value);
    const targets = new Set(changed);
    const grants = new Map(customCodeGrants.map(({ id, code }) => [id, code]));
    const visit = (node: FieldObjectDefinition): void => {
      if (node.kind === 'field' && node.producer.kind === 'influence' && node.producer.formula === 'custom') {
        if (activate && (replacing || targets.has(node.id))) {
          active.set(node.id, node.producer.code);
        }
        if (grants.get(node.id) === node.producer.code) {
          active.set(node.id, node.producer.code);
        }
      }
      if (node.kind === 'group') {
        node.children.forEach(visit);
      }
    };
    if (activate || grants.size) {
      visit(document.root);
    }
    this.activatedCustomCode.value = active;
  }
  private captureAuthoredLivingBaseline(document: FieldDocument, workspace: MainWorkspace) {
    const branch = document.root.children.find((node) => node.id === workspace.experiments.living);
    if (branch?.kind !== 'group') {
      throw Error('Accepted load has no Living baseline branch');
    }
    const ids = new Set<string>();
    const collect = (node: FieldObjectDefinition): void => {
      ids.add(node.id);
      if (node.kind === 'group') {
        node.children.forEach(collect);
      }
    };
    collect(branch);
    const policies = copyMainWorkspace(workspace).scalarPolicies.filter((policy) =>
      ids.has(policy.output.object),
    );
    this.authoredLivingBaseline = {
      branch: structuredClone(branch),
      mode: copyModeWorkspace(workspace.modes.living),
      scalarAggregate: workspace.experiments.scalarAggregate,
      scalarPolicies: policies,
      customCodeGrants: [...this.activatedCustomCode.value].flatMap(([id, code]) =>
        ids.has(id) && findCustomCode(document, id) === code ? [{ id, code }] : [],
      ),
    };
  }
  private resetAuthoredLiving() {
    const baseline = this.authoredLivingBaseline,
      workspace = this.workspace.value,
      currentDocument = this.document.value;
    if (!baseline) {
      this.error.value = 'No accepted Living baseline is available';
      return;
    }
    if (baseline.branch.id !== workspace.experiments.living) {
      this.error.value = 'Accepted Living baseline no longer matches the active document';
      return;
    }
    const painted = currentDocument.root.children.find((node) => node.id === workspace.experiments.painted);
    if (!painted) {
      this.error.value = 'Current document has no Painted branch';
      return;
    }
    const paintedIds = new Set<string>();
    const collectPainted = (node: FieldObjectDefinition): void => {
      paintedIds.add(node.id);
      if (node.kind === 'group') {
        node.children.forEach(collectPainted);
      }
    };
    collectPainted(painted);
    const document: FieldDocument = {
      ...currentDocument,
      root: {
        ...currentDocument.root,
        children: currentDocument.root.children.map((node) =>
          node.id === baseline.branch.id ? structuredClone(baseline.branch) : node,
        ),
      },
    };
    const restoredWorkspace: MainWorkspace = {
      ...workspace,
      experiments: { ...workspace.experiments, active: 'living', scalarAggregate: baseline.scalarAggregate },
      modes: { ...workspace.modes, living: copyModeWorkspace(baseline.mode) },
      scalarPolicies: [
        ...workspace.scalarPolicies.filter((policy) => paintedIds.has(policy.output.object)),
        ...baseline.scalarPolicies,
      ],
      playback: { ...workspace.playback, playing: false },
    };
    const grants = baseline.customCodeGrants.filter(({ id, code }) => findCustomCode(document, id) === code);
    this.queueReplacement(document, restoredWorkspace, false, 'living', grants);
  }
  replace(
    document: FieldDocument,
    workspace: MainWorkspace,
    activate = false,
    scope: 'all' | 'living' = 'all',
  ) {
    this.queueReplacement(document, workspace, activate, scope);
  }
  private queueReplacement(
    document: FieldDocument,
    workspace: MainWorkspace,
    activate: boolean,
    scope: 'all' | 'living',
    customCodeGrants?: readonly FieldCustomCodeGrant[],
  ) {
    this.pendingRemix.value = null;
    this.remixStatus.value = '';
    this.endPropertyGesture();
    this.replacementPending.value = true;
    this.pendingReplace = {
      document,
      workspace,
      activate,
      ...(customCodeGrants ? { customCodeGrants } : {}),
      revision: this.workspaceRevision + 1,
      scope,
    };
    this.rejectPendingEdits(new Error('Edit superseded by scene replacement'));
    this.pendingTicks = 0;
    this.pendingCell = undefined;
    this.updateWorkspace(workspace);
  }
  get canRemix(): boolean {
    void this.historyRevision.value;
    return (
      this.available.value &&
      !this.replacementPending.value &&
      !this.pendingRemix.value &&
      !this.painting.value &&
      !this.propertyGesture &&
      this.workspace.value.experiments.active === this.acceptedWorkspace.experiments.active &&
      hasRemixableFieldScalars(this.document.value, this.acceptedWorkspace)
    );
  }
  private remix() {
    if (!this.canRemix) {
      return;
    }
    try {
      const seed = crypto.getRandomValues(new Uint32Array(1))[0];
      const before = this.document.value;
      const workspace = this.acceptedWorkspace;
      const after = remixFieldDocument(before, workspace, seed);
      if (after === before) {
        return;
      }
      const operations: FieldEditOperation[] = [];
      const visit = (previous: FieldObjectDefinition, next: FieldObjectDefinition): void => {
        if (previous === next) {
          return;
        }
        if (previous.kind === 'group' && next.kind === 'group') {
          previous.children.forEach((child, index) => visit(child, next.children[index]));
        } else if (previous.kind === 'field' && next.kind === 'field') {
          if (previous.gain !== next.gain) {
            operations.push({
              kind: 'patch-scalar-values',
              targets: [previous.id],
              patch: { gain: next.gain },
            });
          }
          if (
            previous.producer.kind === 'influence' &&
            next.producer.kind === 'influence' &&
            previous.producer.softness !== next.producer.softness
          ) {
            operations.push({
              kind: 'patch-scalar-influence',
              targets: [previous.id],
              patch: { softness: next.producer.softness },
            });
          }
        }
      };
      visit(before.root, after.root);
      const pending = { seed };
      this.pendingRemix.value = pending;
      this.remixStatus.value = `Applying Remix · Seed ${seed}`;
      void this.edit(operations, false, undefined, workspace.experiments.active).then(
        () => {
          if (this.pendingRemix.value === pending) {
            this.pendingRemix.value = null;
            this.remixStatus.value = `Applied Remix · Seed ${seed}`;
          }
        },
        () => {
          if (this.pendingRemix.value === pending) {
            this.pendingRemix.value = null;
            this.remixStatus.value = `Remix rejected · Seed ${seed}`;
          }
        },
      );
    } catch (error) {
      this.error.value = error instanceof Error ? error.message : String(error);
    }
  }
  get canUndo(): boolean {
    void this.historyRevision.value;
    return (
      this.available.value &&
      !this.painting.value &&
      !this.propertyGesture &&
      !!this.history.peekUndo(this.workspace.value.experiments.active)
    );
  }
  get canRedo(): boolean {
    void this.historyRevision.value;
    return (
      this.available.value &&
      !this.painting.value &&
      !this.propertyGesture &&
      !!this.history.peekRedo(this.workspace.value.experiments.active)
    );
  }
  undo() {
    if (this.canUndo) {
      this.requestHistory('undo');
    }
  }
  redo() {
    if (this.canRedo) {
      this.requestHistory('redo');
    }
  }
  private requestHistory(direction: PendingHistory['direction']) {
    if (this.pendingCommands.length >= 128) {
      this.error.value = 'Too many pending edits; wait for the current edit to finish';
      return;
    }
    this.intentRevision++;
    this.reevaluateRecipeSnapshots();
    let settle!: () => void;
    const settled = new Promise<void>((resolve) => {
      settle = resolve;
    });
    const request: PendingHistory = {
      kind: 'history',
      scope: this.workspace.value.experiments.active,
      direction,
      workspace: this.workspace.value,
      revision: this.workspaceRevision,
      settled,
      settle,
    };
    this.pendingCommands.push(request);
    void this.drain();
  }
  private settleHistory(request: PendingHistory) {
    request.settle();
    if (this.inFlightHistory === request) {
      this.inFlightHistory = undefined;
    }
  }
  private paintedProducer(): PaintedProducer {
    const target = this.document.value.root.children.find(
      (node) => node.id === this.workspace.value.experiments.painted,
    );
    if (target?.kind !== 'field' || target.producer.kind !== 'painted') {
      throw Error('The Painted experiment has no authored sample grid');
    }
    return target.producer;
  }
  private replacePaintedProducer(producer: PaintedProducer, preset?: string, key?: string) {
    if (this.paint) {
      this.error.value = 'Finish the current stroke before changing the Painted grid';
      return;
    }
    const target = this.workspace.value.experiments.painted,
      edit = this.edit(
        [{ kind: 'replace-scalar-producer', target, producer }],
        false,
        key,
        'painted',
        'baseline',
      );
    const pending = (this.pendingPaintedBase = { ready: edit, producer });
    const clearPending = () => {
      if (this.pendingPaintedBase === pending) {
        this.pendingPaintedBase = undefined;
      }
    };
    void edit.then(clearPending, clearPending);
    if (preset === undefined) {
      void edit.catch(() => undefined);
      return;
    }
    void edit.then(
      () => {
        const current = this.workspace.value;
        this.updateWorkspace({
          ...current,
          modes: {
            ...current.modes,
            painted: { ...current.modes.painted, preset },
          },
        });
      },
      () => undefined,
    );
  }
  beginPaint(point: PaintPoint): boolean {
    if (
      !this.available.value ||
      this.paint ||
      this.workspace.value.experiments.active !== 'painted' ||
      this.workspace.value.tool !== 'edit'
    ) {
      return false;
    }
    const target = this.workspace.value.experiments.painted;
    const committed = this.committed.value!;
    const frames = spatialWorldFrames(this.document.value.root, {
      poses: committed.poses,
      tick: committed.generation.tick,
      time: committed.time,
    });
    const frame = inverseCompositionFrame(frames.get(target)!);
    const paint: NonNullable<MainController['paint']> = {
      frame,
      workspace: this.workspace.value,
      revision: this.workspaceRevision,
      started: Promise.resolve(),
      latest: { point, brush: this.workspace.value.modes.painted.brushValue },
      finishing: false,
    };
    const waits = [
      this.pendingPaintedBase?.ready,
      this.inFlightHistory?.scope === 'painted' ? this.inFlightHistory.settled : undefined,
      ...this.pendingCommands.flatMap((command) =>
        command.kind === 'history' && command.scope === 'painted' ? [command.settled] : [],
      ),
    ].filter((ready): ready is Promise<void> => !!ready);
    const baseline = waits.length ? Promise.all(waits) : undefined;
    this.paint = paint;
    this.painting.value = true;
    const brush = paint.latest.brush;
    paint.started = (async () => {
      if (baseline) {
        await baseline;
      }
      if (this.paint !== paint || this.disposed) {
        return;
      }
      const controller = (paint.controller = new PaintController(
        { target, producer: this.paintedProducer() },
        async (edit) => {
          await this.edit([edit], false, undefined, 'painted', 'preserve');
          return this.paintedProducer();
        },
        (stroke) => {
          if (this.paint === paint) {
            this.history.record({
              scope: 'painted',
              label: 'Paint stroke',
              forward: [stroke.forward],
              inverse: [stroke.inverse],
            });
            this.historyRevision.value++;
          }
        },
      ));
      await controller.beginStroke(compositionTransformPoint(frame, point.x, point.y), brush);
      const latest = paint.latest;
      await controller.moveStroke(
        compositionTransformPoint(frame, latest.point.x, latest.point.y),
        latest.brush,
      );
      if (this.paint === paint && controller.error) {
        this.error.value = controller.error;
      }
    })();
    void paint.started.catch((error) => {
      if (this.paint === paint && !paint.finishing) {
        this.reportError(error);
      }
    });
    return true;
  }
  movePaint(point: PaintPoint) {
    const paint = this.paint;
    if (!paint || paint.finishing) {
      return;
    }
    paint.latest = { point, brush: this.workspace.value.modes.painted.brushValue };
    const controller = paint.controller;
    if (!controller) {
      return;
    }
    void controller
      .moveStroke(
        compositionTransformPoint(paint.frame, point.x, point.y),
        this.workspace.value.modes.painted.brushValue,
      )
      .then(() => {
        if (this.paint === paint && controller.error) {
          this.error.value = controller.error;
        }
      })
      .catch((error) => this.reportError(error));
  }
  async endPaint(point: PaintPoint): Promise<void> {
    const paint = this.paint;
    if (!paint) {
      return;
    }
    paint.latest = { point, brush: this.workspace.value.modes.painted.brushValue };
    paint.finishing = true;
    try {
      await paint.started;
      if (this.paint !== paint || !paint.controller) {
        return;
      }
      await paint.controller.finishStroke(
        compositionTransformPoint(paint.frame, point.x, point.y),
        paint.latest.brush,
      );
    } catch (error) {
      if (paint.controller?.error) {
        await paint.controller.endAcceptedPrefix();
      }
      if (this.paint === paint) {
        this.reportError(error);
      }
    } finally {
      if (this.paint === paint) {
        this.paint = undefined;
        this.painting.value = false;
      }
      void this.drain();
    }
  }
  inspectCell(cell: readonly [number, number], output?: FieldRef) {
    const workspace = this.workspace.value;
    const active = workspace.experiments.active;
    const mode = workspace.modes[active];
    const selected = output ?? mode.primary.output;
    if (selected.kind !== 'scalar') {
      this.error.value = 'Cell inspection needs an explicit scalar output';
      return;
    }
    this.cell.value = null;
    this.pendingCell = cell;
    this.updateWorkspace({
      ...workspace,
      modes: {
        ...workspace.modes,
        [active]: { ...mode, inspectedCell: { output: selected, cell } },
      },
    });
  }
  resize(size: ViewRaster | number, height?: number, dpr?: number) {
    const raster = typeof size === 'number' ? measuredViewRaster(size, height!, dpr!) : size;
    void this.session.resizeView('primary', raster).catch((error) => {
      if (!this.disposed) {
        this.reportError(error);
      }
    });
  }
  async attachComparison(canvas: HTMLCanvasElement): Promise<void> {
    await this.ready;
    await this.session.attachView('comparison', canvas);
  }
  async detachComparison(): Promise<void> {
    await this.session.detachView('comparison');
    const next = new Map(this.presentedScenes.value);
    next.delete('comparison');
    this.presentedScenes.value = next;
  }
  resizeComparison(size: ViewRaster | number, height?: number, dpr?: number): Promise<void> {
    return this.session.resizeView(
      'comparison',
      typeof size === 'number' ? measuredViewRaster(size, height!, dpr!) : size,
    );
  }
  setValueLabelMeasure(measureText: (text: string) => number) {
    this.valueMeasure = measureText;
    this.valueKey = undefined;
    this.reconcileValueLabels();
    void this.drain();
  }
  pulse(now: number) {
    if (this.disposed) {
      return;
    }
    const elapsed =
      this.lastPulse === undefined ? 0 : Math.max(0, Math.min(0.1, (now - this.lastPulse) / 1000));
    this.lastPulse = now;
    const workspace = this.workspace.value;
    if (workspace.playback.playing && workspace.experiments.active === 'living' && this.available.value) {
      this.accumulatedSeconds = Math.min(0.1, this.accumulatedSeconds + elapsed * workspace.playback.speed);
      const ticks = Math.min(6 - this.pendingTicks, Math.floor(this.accumulatedSeconds * 60));
      this.pendingTicks += ticks;
      this.accumulatedSeconds -= ticks / 60;
    } else {
      this.accumulatedSeconds = 0;
    }
    void this.drain();
  }
  private accept(
    result: FieldSessionPublication,
    document: FieldDocument,
    workspace: MainWorkspace,
    revision: number,
  ) {
    batch(() => {
      if (this.committed.value && this.committed.value.generation.document !== result.generation.document) {
        this.effectiveControls.value = new Map();
        this.scalarControlOutcomes.clear();
        this.executedScalarOutputs.clear();
      }
      this.recordExecutedScalarOutputs(result.outputs, result.generation.session, result.generation.document);
      this.document.value = document;
      this.acceptedWorkspace = workspace;
      this.acceptedWorkspaceRevision = revision;
      this.committed.value = result;
      this.acceptSubmittedViews(result.submittedViews);
      this.reevaluateRecipeSnapshots();
      this.error.value = result.drawErrors.map((error) => error.message).join('; ');
      this.status.value = result.drawErrors.length ? 'Field accepted; view needs attention' : 'Ready';
      const now = performance.now();
      this.frameTimes.push(now);
      while (this.frameTimes.length > 60 || (this.frameTimes.length > 1 && this.frameTimes[0] < now - 1000)) {
        this.frameTimes.shift();
      }
      if (this.frameTimes.length > 1) {
        this.fps.value = ((this.frameTimes.length - 1) * 1000) / (now - this.frameTimes[0]);
      }
      this.reconcileInspection();
      this.reconcileValueLabels();
      this.reconcileProbes();
    });
  }
  private acceptWorkspace(result: FieldSessionWorkspaceResult, workspace: MainWorkspace, revision: number) {
    batch(() => {
      const generation = this.committed.value?.generation;
      if (generation) {
        this.recordExecutedScalarOutputs(result.outputs, generation.session, generation.document);
      }
      this.acceptedWorkspace = workspace;
      this.acceptedWorkspaceRevision = revision;
      const current = this.committed.value;
      if (current) {
        this.committed.value = {
          ...current,
          outputs: result.outputs,
          drawErrors: result.drawErrors,
        };
      }
      this.acceptSubmittedViews(result.submittedViews);
      this.reevaluateRecipeSnapshots();
      this.error.value = result.drawErrors.map((error) => error.message).join('; ');
      this.status.value = result.drawErrors.length ? 'Field accepted; view needs attention' : 'Ready';
      this.reconcileInspection();
      this.reconcileValueLabels();
      this.reconcileProbes();
    });
  }
  private recordExecutedScalarOutputs(
    outputs: readonly FieldSessionOutput[],
    session: number,
    document: number,
  ) {
    for (const { descriptor } of outputs) {
      if (descriptor.ref.kind !== 'scalar') {
        continue;
      }
      const key = fieldRefKey(descriptor.ref);
      this.executedScalarOutputs.set(key, {
        session,
        document,
        latticeId: descriptor.lattice.id,
        policyRevision: this.scalarPolicyRevisions.get(key) ?? 0,
      });
    }
  }
  private inspectionSettings(workspace: MainWorkspace): string {
    const request = workspace.modes[workspace.experiments.active].inspectedCell;
    const policy =
      request &&
      workspace.scalarPolicies.find((policy) => fieldRefKey(policy.output) === fieldRefKey(request.output));
    return JSON.stringify([
      workspace.experiments.active,
      request,
      requestedAnalysisSamples(workspace),
      policy?.threshold,
      policy?.ambiguity,
    ]);
  }
  private reconcileInspection() {
    const workspace = this.workspace.value;
    const request = workspace.modes[workspace.experiments.active].inspectedCell;
    const output =
      request &&
      this.committed.value?.outputs.find(
        (output) => fieldRefKey(output.descriptor.ref) === fieldRefKey(request.output),
      );
    const policy =
      request &&
      workspace.scalarPolicies.find((policy) => fieldRefKey(policy.output) === fieldRefKey(request.output));
    if (
      !request ||
      !output ||
      !policy ||
      request.cell.some((value) => value >= output.descriptor.lattice.samples - 1)
    ) {
      this.cell.value = null;
      this.pendingCell = undefined;
      if (this.cellGeometryKey !== undefined) {
        this.cellGeometryRevision++;
      }
      this.cellGeometryKey = undefined;
      this.cellFrame = undefined;
      return;
    }
    const commit = this.committed.value!;
    const key = JSON.stringify([
      commit.generation.session,
      commit.generation.document,
      workspace.experiments.active,
      request,
      output.descriptor,
      this.scalarPolicyRevisions.get(fieldRefKey(request.output)) ?? 0,
      policy.ambiguity,
    ]);
    if (key !== this.cellGeometryKey) {
      this.cellGeometryKey = key;
      this.cellGeometryRevision++;
      this.cell.value = null;
    }
    const frame = JSON.stringify([commit.generation, key]);
    if (frame !== this.cellFrame) {
      this.cellFrame = frame;
      this.pendingCell = request.cell;
    }
  }
  private async captureProbeObservations() {
    if (
      this.probeRead ||
      this.valueCapture ||
      this.draining ||
      this.disposed ||
      !this.available.value ||
      this.replacementPending.value ||
      this.pendingCommands.length ||
      this.workspaceRevision !== this.acceptedWorkspaceRevision
    ) {
      return;
    }
    const commit = this.committed.value;
    if (!commit) {
      return;
    }
    this.prepareProbeCapture();
    const cell = this.probeCapture && this.preferProbeCapture ? undefined : this.pendingCell;
    if (cell) {
      this.pendingCell = undefined;
    }
    const inspection = this.acceptedWorkspace.modes[this.acceptedWorkspace.experiments.active].inspectedCell;
    const plan = cell ? undefined : this.probeCapture;
    const request = plan?.requests.shift();
    if (!cell && !request) {
      if (plan) {
        this.probeCapture = undefined;
      }
      return;
    }
    const output = cell ? inspection?.output : request!.output;
    const descriptor = commit.outputs.find(
      (entry) => output && fieldRefKey(entry.descriptor.ref) === fieldRefKey(output),
    )?.descriptor;
    if (!output || !descriptor) {
      if (plan && !plan.requests.length) {
        this.probeCapture = undefined;
      }
      void this.captureProbeObservations();
      return;
    }
    const cellKey = this.cellGeometryKey,
      geometryRevision = this.cellGeometryRevision;
    const pointCurrent =
      !!request && request.pointIndex !== null && plan!.revision.point === this.probeRevision.point;
    const lineCurrent =
      !!request && request.lineIndices !== null && plan!.revision.line === this.probeRevision.line;
    if (
      request &&
      ((!pointCurrent && !lineCurrent) ||
        request.latticeId !== descriptor.lattice.id ||
        request.generation.session !== commit.generation.session ||
        request.generation.document !== commit.generation.document)
    ) {
      if (!plan!.requests.length) {
        this.probeCapture = undefined;
      }
      void this.captureProbeObservations();
      return;
    }
    const policyRevision = this.scalarPolicyRevisions.get(fieldRefKey(output)) ?? 0;
    const cellIntent = JSON.stringify([
      this.acceptedWorkspace.experiments.active,
      inspection,
      policyRevision,
    ]);
    const cellCurrent = () =>
      this.cellGeometryKey === cellKey &&
      this.cellGeometryRevision === geometryRevision &&
      cellIntent ===
        JSON.stringify([
          this.workspace.value.experiments.active,
          this.workspace.value.modes[this.workspace.value.experiments.active].inspectedCell,
          this.scalarPolicyRevisions.get(fieldRefKey(output)) ?? 0,
        ]);
    const token = {};
    this.probeRead = token;
    this.preferProbeCapture = !!cell;
    try {
      if (cell) {
        const policy = this.acceptedWorkspace.scalarPolicies.find(
          (entry) => fieldRefKey(entry.output) === fieldRefKey(output),
        );
        if (!policy) {
          throw Error('No accepted scalar policy for inspection');
        }
        const captured = await this.session.observe({
          kind: 'cell',
          output,
          latticeId: descriptor.lattice.id,
          policyRevision,
          geometryRevision,
          cell,
          ambiguity: policy.ambiguity,
          thresholdPolicy: { kind: 'effective' },
        });
        this.recordReadback('cell', captured.readbackMs, captured.time);
        if (this.disposed || this.replacementPending.value || !cellCurrent()) {
          return;
        }
        if (captured.kind !== 'cell') {
          throw Error('Cell inspection requires a captured cell');
        }
        if (
          !this.workspace.value.playback.playing &&
          !sameFieldGeneration(captured.generation, this.committed.value!.generation)
        ) {
          this.pendingCell = cell;
          return;
        }
        this.cell.value = captured;
      } else {
        const captured = await this.session.observe({
          kind: 'samples',
          coordinates: 'world',
          points: request!.points,
          output,
          latticeId: descriptor.lattice.id,
          policyRevision,
          geometryRevision: Math.max(plan!.revision.point, plan!.revision.line),
        });
        this.recordReadback('probe', captured.readbackMs, captured.time);
        if (this.disposed || this.replacementPending.value || this.probeCapture !== plan) {
          return;
        }
        if (captured.kind !== 'samples') {
          throw Error('Probe capture requires captured samples');
        }
        const current = this.committed.value!;
        if (
          !this.workspace.value.playback.playing &&
          !sameFieldGeneration(captured.generation, current.generation)
        ) {
          this.pendingProbes.point ||= pointCurrent;
          this.pendingProbes.line ||= lineCurrent;
          return;
        }
        // Rebuild the existing plan at the capture's clock; never relabel an older result as the latest tick.
        const input = {
          probes: plan!.probes,
          outputs: [{ descriptor: captured.descriptor }],
          generation: captured.generation,
          time: captured.time,
          pointHistory: this.pointHistory.value,
        };
        const rebound = planFieldProbes(input).requests.find(
          (entry) => fieldRefKey(entry.output) === fieldRefKey(output),
        );
        if (!rebound) {
          return;
        }
        const resolved = planFieldProbes({
          ...input,
          gathered: { request: rebound, result: { ...captured, kind: 'gather' } },
        });
        if (resolved.acceptedGather) {
          if (pointCurrent && plan!.revision.point === this.probeRevision.point) {
            this.pointReading.value = resolved.pointReading;
          }
          if (lineCurrent && plan!.revision.line === this.probeRevision.line) {
            this.lineReading.value = resolved.lineReading;
          }
        }
      }
    } catch (error) {
      if (
        !this.disposed &&
        !this.replacementPending.value &&
        (cell ? cellCurrent() : this.probeCapture === plan)
      ) {
        this.error.value = error instanceof Error ? error.message : String(error);
        this.status.value = cell ? 'Cell inspection unavailable' : 'Probe measurements unavailable';
      }
    } finally {
      if (plan && this.probeCapture === plan && !plan.requests.length) {
        this.probeCapture = undefined;
      }
      if (this.probeRead === token) {
        this.probeRead = undefined;
      }
      void this.captureValueLabels();
      void this.captureProbeObservations();
    }
  }
  private reconcileValueLabels() {
    const workspace = this.workspace.value,
      commit = this.committed.value;
    const mode = workspace.modes[workspace.experiments.active];
    const output = commit?.outputs.find(
      (entry) => fieldRefKey(entry.descriptor.ref) === fieldRefKey(mode.primary.output),
    );
    const raster = this.raster.value;
    const presented = this.presentedScene('primary');
    if (
      this.pendingReplace ||
      this.replacementPending.value ||
      !commit ||
      !presented ||
      !output ||
      mode.primary.kind !== 'scalar' ||
      !mode.look.overlays.values ||
      !this.valueMeasure ||
      raster.cssWidth <= 0 ||
      raster.cssHeight <= 0 ||
      workspace.experiments.active !== this.acceptedWorkspace.experiments.active
    ) {
      this.valueKey = undefined;
      this.valueFrameKey = undefined;
      this.valueRefresh = undefined;
      this.valueLabels.value = [];
      this.valueLabelCapture.value = null;
      return;
    }
    if (!sameFieldGeneration(presented.commit.generation, commit.generation)) {
      this.valueRefresh = undefined;
      return;
    }
    const statistics =
      this.getEffectiveControls(mode.primary.output)?.statistics ??
      (commit.kind === 'commit'
        ? commit.outputs.find(
            (entry) => fieldRefKey(entry.descriptor.ref) === fieldRefKey(mode.primary.output),
          )?.summary
        : undefined);
    const numericBounds =
      statistics?.available &&
      statistics.validCount > 0 &&
      statistics.min !== undefined &&
      statistics.max !== undefined &&
      Number.isFinite(statistics.min) &&
      Number.isFinite(statistics.max)
        ? { min: statistics.min, max: statistics.max }
        : undefined;
    const plan = planSampleValues({
      descriptor: output.descriptor,
      view: presented.view,
      ...(numericBounds ? { numericBounds } : {}),
      measureText: this.valueMeasure,
    });
    if (!plan?.points.length) {
      this.valueKey = undefined;
      this.valueFrameKey = undefined;
      this.valueRefresh = undefined;
      this.valueLabels.value = [];
      this.valueLabelCapture.value = null;
      return;
    }
    const key = JSON.stringify([
      commit.generation.session,
      workspace.experiments.active,
      output.descriptor,
      plan.geometryKey,
    ]);
    if (key !== this.valueKey) {
      this.valueKey = key;
      this.valueFrameKey = undefined;
      this.valueGeometryRevision++;
      this.valueLabels.value = [];
      this.valueLabelCapture.value = null;
    }
    const policyRevision = this.scalarPolicyRevisions.get(fieldRefKey(output.descriptor.ref)) ?? 0;
    const frameKey = JSON.stringify([commit.generation, key, policyRevision]);
    if (frameKey === this.valueFrameKey) {
      return;
    }
    this.valueFrameKey = frameKey;
    this.valueRefresh = {
      key,
      plan,
      output: output.descriptor.ref,
      latticeId: output.descriptor.lattice.id,
      geometryRevision: this.valueGeometryRevision,
      policyRevision,
    };
  }
  private async captureValueLabels() {
    if (
      this.valueCapture ||
      this.probeRead ||
      !this.valueRefresh ||
      this.disposed ||
      !this.available.value ||
      this.replacementPending.value ||
      this.pendingCommands.length ||
      this.workspaceRevision !== this.acceptedWorkspaceRevision
    ) {
      return;
    }
    const pending = this.valueRefresh;
    this.valueRefresh = undefined;
    this.valueCapture = pending;
    try {
      const capture = await this.session.observe({
        kind: 'samples',
        coordinates: 'lattice',
        points: pending.plan.points,
        output: pending.output,
        latticeId: pending.latticeId,
        geometryRevision: pending.geometryRevision,
        policyRevision: pending.policyRevision,
      });
      this.recordReadback('values', capture.readbackMs, capture.time);
      if (
        this.disposed ||
        this.valueKey !== pending.key ||
        this.valueGeometryRevision !== pending.geometryRevision
      ) {
        return;
      }
      if (capture.kind !== 'samples' || capture.samples.length !== pending.plan.points.length) {
        throw Error('Sample labels require one complete captured plan');
      }
      this.valueLabels.value = pending.plan.positions.flatMap((position, index) => {
        const sample = capture.samples[index];
        return sample.nativeValid && !sample.numericReject && Number.isFinite(sample.components[0])
          ? [{ ...position, value: sample.components[0] }]
          : [];
      });
      const { samples: _samples, ...stamp } = capture;
      this.valueLabelCapture.value = stamp;
    } catch (error) {
      if (
        !this.disposed &&
        this.valueKey === pending.key &&
        this.valueGeometryRevision === pending.geometryRevision
      ) {
        this.error.value = error instanceof Error ? error.message : String(error);
        this.status.value = 'Sample values unavailable';
      }
    } finally {
      this.valueCapture = undefined;
      void this.captureProbeObservations();
      if (!this.disposed && this.valueRefresh) {
        void this.captureValueLabels();
      }
    }
  }
  private async drain() {
    if (this.draining || this.disposed || !this.available.value) {
      return;
    }
    this.draining = true;
    this.busy.value = true;
    let attemptedRevision = this.acceptedWorkspaceRevision;
    let activeEdits: PendingEdit[] = [];
    try {
      while (!this.disposed && this.available.value) {
        if (this.pendingReplace) {
          const target = this.pendingReplace,
            revision = target.revision;
          this.pendingReplace = undefined;
          attemptedRevision = revision;
          const document =
            target.scope === 'living'
              ? {
                  ...target.document,
                  root: {
                    ...target.document.root,
                    children: target.document.root.children.map((node) =>
                      node.id === target.workspace.experiments.painted
                        ? this.document.value.root.children.find((current) => current.id === node.id)!
                        : node,
                    ),
                  },
                }
              : target.document;
          const candidate = { ...target, document };
          this.inFlightReplacement = candidate;
          let result: FieldSessionCommit;
          try {
            result = await this.session.replace(
              document,
              target.workspace,
              target.activate,
              target.customCodeGrants,
            );
          } finally {
            this.inFlightReplacement = undefined;
            this.replacementPending.value = !!this.pendingReplace;
          }
          this.finishPropertyGesture();
          this.resetProbeContext();
          this.recordCustomActivation(document, true, target.activate, [], target.customCodeGrants);
          if (target.scope === 'living') {
            this.history.clear('living');
          } else {
            this.history.clearAll();
            this.paint = undefined;
            this.painting.value = false;
          }
          this.historyRevision.value++;
          this.scalarPolicyRevisions.clear();
          this.pendingScalarPolicies.clear();
          this.sentScalarPolicies.clear();
          this.effectiveControls.value = new Map();
          this.cell.value = null;
          this.frameTimes.length = 0;
          this.accept(result, document, target.workspace, revision);
          this.captureAuthoredLivingBaseline(document, target.workspace);
          continue;
        }
        const head = this.pendingCommands[0];
        if (head?.kind === 'recording-reset') {
          this.pendingCommands.shift();
          const failureRevision = this.recordingResetFailureRevision;
          try {
            const result = await this.session.resetRecording();
            this.retiredRecordingStreamId = Math.max(
              this.retiredRecordingStreamId,
              result.retiredThroughStreamId,
            );
            this.recordingConsumerStream = undefined;
            this.pendingRecordingResets--;
            if (this.pendingRecordingResets === 0 && failureRevision === this.recordingResetFailureRevision) {
              this.recordingResetFailed = false;
              const pendingError = this.pendingRecordingResetError;
              this.pendingRecordingResetError = undefined;
              if (pendingError && pendingError.stream.streamId > this.retiredRecordingStreamId) {
                this.acceptRecordingEvent(pendingError);
              }
            }
          } catch (error) {
            this.pendingRecordingResets--;
            this.recordingResetFailed = true;
            this.recordingResetFailureRevision++;
            this.recordingFailure(
              `Could not reset point history: ${error instanceof Error ? error.message : String(error)}`,
            );
          }
          continue;
        }
        if (head?.kind === 'edit') {
          const { activate, scope, history, gesture } = head;
          const end = this.pendingCommands.findIndex(
            (edit, index) =>
              edit.kind !== 'edit' ||
              edit.activate !== activate ||
              edit.scope !== scope ||
              edit.history !== history ||
              edit.gesture !== gesture ||
              ((history === 'record' || history === 'structural') && index > 0),
          );
          const edits = (activeEdits = this.pendingCommands
            .splice(0, end < 0 ? this.pendingCommands.length : end)
            .map((command) => {
              if (command.kind !== 'edit') {
                throw Error('History is an edit coalescing boundary');
              }
              return command;
            }));
          const operations = edits.flatMap((edit) => edit.operations);
          const switched = scope !== this.acceptedWorkspace.experiments.active,
            structural = history === 'structural';
          const before = this.document.value;
          const beforePermissions = this.activatedCustomCode.value;
          const applied = applyFieldEdits(before, operations);
          const workspace = structural
            ? this.cleanRemovedWorkspaceReferences(edits[0].workspace, applied.removedIds)
            : switched
              ? edits[0].workspace
              : this.acceptedWorkspace;
          const revision = structural || switched ? edits[0].revision : this.acceptedWorkspaceRevision;
          attemptedRevision = revision;
          if (history === 'record' && applied.inverse.length && !canCollectFieldEdit(before, operations)) {
            throw Error('This edit requires its own history owner');
          }
          const result = await this.session.edit(
            operations,
            activate,
            structural || switched ? workspace : undefined,
            undefined,
            undefined,
            this.scalarPolicyUpdatesForDispatch(),
          );
          if (structural && applied.removedIds.length) {
            this.workspace.value = this.cleanRemovedWorkspaceReferences(
              this.workspace.value,
              applied.removedIds,
            );
            this.workspaceRevision++;
            this.reconcileValueLabels();
            this.reconcileProbes();
          }
          if (structural) {
            this.reconcileCustomPermissions(applied.document);
          } else {
            this.recordCustomActivation(
              applied.document,
              false,
              activate,
              fieldEditCustomCodeTargets(operations),
            );
          }
          this.accept(result, applied.document, workspace, revision);
          if (history === 'record') {
            this.recordPropertyEdit(edits[0], before, applied.document, applied.inverse, beforePermissions);
          } else if (structural) {
            const forward = operations.map((operation): FieldEditOperation => {
              if (operation.kind !== 'insert-object' || operation.index !== undefined) {
                return operation;
              }
              const parent = findFieldObject(applied.document.root, operation.parent);
              if (parent?.kind !== 'group') {
                throw Error('Accepted insert lost its parent');
              }
              const index = parent.children.findIndex((child) => child.id === operation.object.id);
              if (index < 0) {
                throw Error('Accepted insert lost its ordinal');
              }
              return { ...operation, index };
            });
            this.history.record({
              label: edits[0].historyLabel ?? 'Edit structure',
              scope,
              forward,
              inverse: applied.inverse,
              codeGrants: {
                forward: this.codeGrants(forward, applied.document, this.activatedCustomCode.value),
                inverse: this.codeGrants(applied.inverse, before, beforePermissions),
              },
            });
            this.historyRevision.value++;
          } else if (history === 'baseline') {
            this.finishPropertyGesture();
            this.history.clear(scope);
            this.historyRevision.value++;
          }
          for (const edit of edits) {
            for (const waiter of edit.waiters) {
              waiter.acceptResult?.(result);
              waiter.resolve();
            }
          }
          activeEdits = [];
          continue;
        }
        if (this.acceptedPropertyGesture && this.acceptedPropertyGesture.gesture !== this.propertyGesture) {
          this.finishPropertyGesture();
        }
        if (head?.kind === 'history') {
          const request = head;
          this.pendingCommands.shift();
          this.inFlightHistory = request;
          this.finishPropertyGesture();
          try {
            const token =
              request.direction === 'undo'
                ? this.history.peekUndo(request.scope)
                : this.history.peekRedo(request.scope);
            if (!token) {
              continue;
            }
            const switched = request.scope !== this.acceptedWorkspace.experiments.active;
            const workspace = switched ? request.workspace : this.acceptedWorkspace;
            const revision = switched ? request.revision : this.acceptedWorkspaceRevision;
            attemptedRevision = revision;
            const operations = request.direction === 'undo' ? token.entry.inverse : token.entry.forward;
            const applied = applyFieldEdits(this.document.value, operations);
            const grants =
              request.direction === 'undo'
                ? token.entry.codeGrants?.inverse
                : token.entry.codeGrants?.forward;
            const spatialReplay = operations.some((operation) => operation.kind === 'patch-spatial-transform')
              ? 'restart-affected'
              : undefined;
            const result = await this.session.edit(
              operations,
              false,
              switched ? workspace : undefined,
              grants,
              spatialReplay,
              this.scalarPolicyUpdatesForDispatch(),
            );
            if (grants?.length) {
              this.activatedCustomCode.value = new Map([
                ...this.activatedCustomCode.value,
                ...grants.map(({ id, code }) => [id, code] as const),
              ]);
            }
            if (
              operations.some(
                (operation) => operation.kind === 'insert-object' || operation.kind === 'remove-object',
              )
            ) {
              this.reconcileCustomPermissions(applied.document, grants);
            }
            this.accept(result, applied.document, workspace, revision);
            const accepted =
              request.direction === 'undo'
                ? this.history.acceptUndo(request.scope, token)
                : this.history.acceptRedo(request.scope, token);
            if (!accepted) {
              throw Error('History scope changed before its accepted edit');
            }
            this.historyRevision.value++;
            continue;
          } finally {
            this.settleHistory(request);
          }
        }
        if (
          this.acceptedWorkspaceRevision !== this.workspaceRevision ||
          this.acceptedWorkspace.experiments.active !== this.workspace.value.experiments.active
        ) {
          const target = this.workspace.value,
            revision = this.workspaceRevision;
          attemptedRevision = revision;
          this.acceptWorkspace(
            await this.session.setWorkspace(target, this.scalarPolicyUpdatesForDispatch()),
            target,
            revision,
          );
          continue;
        }
        if (this.pendingTicks) {
          const ticks = this.pendingTicks;
          this.pendingTicks = 0;
          const result = await this.session.advance(ticks);
          this.accept(result, this.document.value, this.acceptedWorkspace, this.acceptedWorkspaceRevision);
          continue;
        }
        break;
      }
    } catch (error) {
      for (const edit of activeEdits) {
        for (const waiter of edit.waiters) {
          waiter.reject(error);
        }
      }
      if (this.disposed || this.terminalError) {
        return;
      }
      this.pendingTicks = 0;
      this.pendingCell = undefined;
      if (this.workspaceRevision <= attemptedRevision) {
        this.workspace.value = this.acceptedWorkspace;
        this.workspaceRevision = this.acceptedWorkspaceRevision;
      }
      this.reportError(error);
    } finally {
      this.draining = false;
      if (
        this.acceptedPropertyGesture &&
        this.acceptedPropertyGesture.gesture !== this.propertyGesture &&
        !this.pendingCommands.some(
          (edit) => edit.kind === 'edit' && edit.gesture === this.acceptedPropertyGesture!.gesture,
        )
      ) {
        this.finishPropertyGesture();
      }
      this.busy.value = false;
      void this.captureProbeObservations();
      void this.captureValueLabels();
      if ((this.pendingReplace || this.pendingCommands.length) && !this.disposed && this.available.value) {
        queueMicrotask(() => {
          void this.drain();
        });
      }
    }
  }
  private setLook(look: LookSettings, lookId: string) {
    const w = this.workspace.value,
      active = w.experiments.active;
    this.updateWorkspace({ ...w, modes: { ...w.modes, [active]: { ...w.modes[active], look, lookId } } });
  }
  private loadScene(id: string, seed: number) {
    const replacement = this.pendingReplace ?? this.inFlightReplacement;
    const retainedDocument = replacement?.document ?? this.document.value;
    const previous = this.workspace.value;
    const incoming = initialMainRecipe(id, seed);
    const source = incoming.document.root.children.find(
      (node) => node.id === incoming.workspace.experiments.living,
    );
    if (source?.kind !== 'group') {
      throw Error('Scene has no Living branch');
    }
    const collectIds = (node: FieldObjectDefinition): string[] => [
      node.id,
      ...(node.kind === 'group' ? node.children.flatMap(collectIds) : []),
    ];
    const ids = allocateFieldIds(
      source.children.flatMap(collectIds),
      new Set([retainedDocument.root.id, previous.experiments.painted, previous.experiments.living]),
    );
    const document: FieldDocument = {
      ...retainedDocument,
      root: {
        ...retainedDocument.root,
        children: retainedDocument.root.children.map((node) =>
          node.id === previous.experiments.living && node.kind === 'group'
            ? { ...node, children: source.children.map((child) => remapFieldSubtree(child, ids)) }
            : node,
        ),
      },
    };
    const remapBinding = (binding: ViewBinding): ViewBinding => {
      const copy = copyViewBinding(binding);
      switch (copy.kind) {
        case 'scalar':
          return { ...copy, output: remapFieldRef(copy.output, ids) };
        case 'velocity':
          return { ...copy, output: remapFieldRef(copy.output, ids) };
        case 'phase-density':
          return { ...copy, output: remapFieldRef(copy.output, ids) };
      }
    };
    const { analysisPresetOverride: _override, ...retained } = previous;
    const mode = incoming.workspace.modes.living;
    const aggregate = incoming.workspace.experiments.scalarAggregate;
    const workspace: MainWorkspace = {
      ...retained,
      experiments: {
        ...previous.experiments,
        active: 'living',
        scalarAggregate: aggregate === null ? null : (ids.get(aggregate) ?? aggregate),
      },
      modes: {
        ...previous.modes,
        living: {
          ...mode,
          primary: remapBinding(mode.primary),
          comparison: mode.comparison ? remapBinding(mode.comparison) : null,
          inspectedCell: mode.inspectedCell
            ? { ...mode.inspectedCell, output: remapFieldRef(mode.inspectedCell.output, ids) }
            : null,
          look: previous.keepCurrentLook
            ? previous.modes.living.look
            : createLook('recommended', sceneLookReference(id, seed)),
          lookId: previous.keepCurrentLook ? previous.modes.living.lookId : 'recommended',
        },
      },
      scalarPolicies: [
        ...previous.scalarPolicies.filter((policy) => policy.output.object === previous.experiments.painted),
        ...incoming.workspace.scalarPolicies
          .filter((policy) => policy.output.object !== incoming.workspace.experiments.painted)
          .map((policy) => ({ ...policy, output: remapFieldRef(policy.output, ids) })),
      ],
      selection: incoming.workspace.selection.map((id) => ids.get(id) ?? id),
      probes: { point: null, line: null, recording: false },
      playback: incoming.workspace.playback,
      ...(incoming.workspace.analysisPresetOverride
        ? { analysisPresetOverride: incoming.workspace.analysisPresetOverride, tool: 'inspect' }
        : {}),
    };
    this.replace(document, workspace, false, replacement?.scope === 'all' ? 'all' : 'living');
  }
  handle(intent: MainControlIntent) {
    const w = this.workspace.value,
      active = w.experiments.active,
      mode = w.modes[active];
    switch (intent.kind) {
      case 'remix':
        this.remix();
        return;
      case 'experiment':
        this.pendingTicks = 0;
        this.updateWorkspace({
          ...w,
          experiments: { ...w.experiments, active: intent.mode },
          selection: [],
          probes: { point: null, line: null, recording: false },
        });
        return;
      case 'scene':
        this.loadScene(intent.id, crypto.getRandomValues(new Uint32Array(1))[0]);
        return;
      case 'scene-seed':
        if (mode.provenance.kind === 'preset') {
          this.loadScene(mode.provenance.id, intent.seed);
        }
        return;
      case 'random-scene':
        if (mode.provenance.kind === 'preset') {
          this.loadScene(mode.provenance.id, crypto.getRandomValues(new Uint32Array(1))[0]);
        }
        return;
      case 'playing':
        this.pendingTicks = 0;
        this.updateWorkspace({ ...w, playback: { ...w.playback, playing: intent.value } });
        return;
      case 'step':
        this.pendingTicks = Math.min(6, this.pendingTicks + 1);
        void this.drain();
        return;
      case 'speed':
        this.updateWorkspace({ ...w, playback: { ...w.playback, speed: intent.value } });
        return;
      case 'tool':
        this.updateWorkspace({ ...w, tool: intent.tool });
        return;
      case 'zoom':
        this.updateWorkspace({ ...w, camera: { ...w.camera, zoom: intent.value } });
        return;
      case 'fit-camera':
        this.updateWorkspace({ ...w, camera: { x: 0.5, y: 0.5, zoom: 1 } });
        return;
      case 'comparison': {
        const primary = copyViewBinding(mode.primary);
        const comparison = intent.enabled
          ? (mode.comparison ??
            (primary.kind === 'scalar'
              ? {
                  ...primary,
                  shadingOverride:
                    mode.look.shading === 'heatmap' ? ('solid' as const) : ('heatmap' as const),
                }
              : primary))
          : null;
        this.updateWorkspace({ ...w, modes: { ...w.modes, [active]: { ...mode, comparison } } });
        return;
      }
      case 'comparison-shading':
        if (mode.comparison?.kind === 'scalar') {
          this.updateWorkspace({
            ...w,
            modes: {
              ...w.modes,
              [active]: { ...mode, comparison: { ...mode.comparison, shadingOverride: intent.shading } },
            },
          });
        }
        return;
      case 'keep-look':
        this.updateWorkspace({ ...w, keepCurrentLook: intent.value });
        return;
      case 'analysis-samples':
        this.updateWorkspace(withPreferredAnalysisSamples(w, intent.samples));
        return;
      case 'edit-handles':
        this.updateWorkspace({ ...w, editHandles: intent.value });
        return;
      case 'diagram':
        this.updateWorkspace({ ...w, diagram: intent.value });
        return;
      case 'brush':
        this.updateWorkspace({
          ...w,
          modes: { ...w.modes, painted: { ...w.modes.painted, brushValue: intent.value } },
        });
        return;
      case 'paint-pattern':
        if (active !== 'painted') {
          return;
        }
        this.replacePaintedProducer(
          createPaintedPattern(
            intent.id,
            (this.pendingPaintedBase?.producer ?? this.paintedProducer()).samples,
          ),
          intent.id,
        );
        return;
      case 'paint-grid-samples':
        if (active !== 'painted') {
          return;
        }
        {
          const current = this.pendingPaintedBase?.producer ?? this.paintedProducer(),
            producer = resamplePaintedProducer(current, intent.samples);
          if (producer !== current) {
            this.replacePaintedProducer(producer, undefined, 'paint-grid-samples');
          }
        }
        return;
      case 'combine':
        this.edit(
          [{ kind: 'patch-scalar-aggregate', target: intent.object, patch: { method: intent.method } }],
          false,
          'combine',
        );
        return;
      case 'look-settings':
        this.updateWorkspace({
          ...w,
          modes: {
            ...w.modes,
            [intent.mode]: { ...w.modes[intent.mode], look: intent.look, lookId: 'custom' },
          },
        });
        return;
      case 'scalar-policy':
        {
          const key = fieldRefKey(intent.policy.output);
          const requested = w.scalarPolicies.find((policy) => fieldRefKey(policy.output) === key);
          const shown = this.displayWorkspace.scalarPolicies.find(
            (policy) => fieldRefKey(policy.output) === key,
          );
          if (!requested || !shown) {
            return;
          }
          const thresholdExplicit = intent.policy.threshold !== shown.threshold;
          const boundsExplicit =
            intent.policy.bounds.min !== shown.bounds.min || intent.policy.bounds.max !== shown.bounds.max;
          const policy = {
            ...intent.policy,
            // UI intents carry the displayed effective values. Keep requested recipe settings
            // separate unless the numeric channel itself was edited.
            threshold: thresholdExplicit ? intent.policy.threshold : requested.threshold,
            bounds: boundsExplicit ? intent.policy.bounds : requested.bounds,
          };
          this.updateWorkspace({
            ...w,
            scalarPolicies: w.scalarPolicies.map((candidate) =>
              fieldRefKey(candidate.output) === key ? policy : candidate,
            ),
          });
        }
        return;
      case 'look': {
        const provenance = mode.provenance,
          reference = sceneLookReference(
            provenance.kind === 'preset' ? provenance.id : 'droplets',
            provenance.kind === 'preset' ? provenance.seed : 17,
          );
        this.setLook(createLook(intent.id, reference), intent.id);
        return;
      }
      case 'select-output': {
        const output = intent.output;
        const primary =
          output.kind === 'scalar'
            ? { kind: 'scalar' as const, output }
            : output.kind === 'complex'
              ? { kind: 'phase-density' as const, output, densityBounds: [0, 1] as const }
              : {
                  kind: 'velocity' as const,
                  output,
                  appearance: {
                    arrows: true,
                    tracers: true,
                    arrowDensity: 3,
                    arrowColor: '#75f1d1',
                    tracerColor: '#e5eaff',
                    tracerRadiusCss: 1.5,
                  },
                };
        this.updateWorkspace({
          ...w,
          modes: { ...w.modes, [active]: { ...mode, primary, inspectedCell: null } },
          scalarPolicies:
            output.kind === 'scalar' &&
            !w.scalarPolicies.some((policy) => fieldRefKey(policy.output) === fieldRefKey(output))
              ? [...w.scalarPolicies, defaultScalarOutputPolicy(output)]
              : w.scalarPolicies,
        });
        return;
      }
      case 'fit-threshold': {
        const policy = w.scalarPolicies.find(
          (candidate) => fieldRefKey(candidate.output) === fieldRefKey(intent.output),
        );
        if (policy) {
          this.updateWorkspace({
            ...w,
            scalarPolicies: w.scalarPolicies.map((candidate) =>
              candidate === policy ? { ...policy, rangeMode: 'auto', autoThreshold: true } : candidate,
            ),
          });
        }
        return;
      }
      case 'reset': {
        if (intent.mode === 'painted') {
          if (active === 'painted') {
            this.replacePaintedProducer(
              createPaintedPattern(
                w.modes.painted.preset,
                (this.pendingPaintedBase?.producer ?? this.paintedProducer()).samples,
              ),
            );
          }
        } else if (active === 'living' && mode.provenance.kind === 'preset') {
          this.loadScene(mode.provenance.id, mode.provenance.seed);
        } else if (active === 'living') {
          this.resetAuthoredLiving();
        }
        return;
      }
      default:
        this.error.value = `${intent.kind} is awaiting main-page integration`;
        return;
    }
  }
  dispose() {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.rejectPendingEdits(new Error('Controller is disposed'));
    this.rejectRecipeSnapshots(new Error('Controller is disposed'));
    this.available.value = false;
    this.session.dispose();
  }
}
