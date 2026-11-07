import { batch, signal, type Signal } from '@preact/signals';

import { compositionTransformPoint, inverseCompositionFrame, type CompositionFrame } from '../composition';
import {
  browserStorage,
  clampDisplay,
  loadDisplay,
  saveDisplay,
  type DisplaySettings,
  type DisplayStorage,
} from '../display';
import {
  clampFastForward,
  loadFastForward,
  saveFastForward,
  type FastForwardSettings,
} from '../fast-forward';
import { sourceFormulas } from '../field';
import { createLook, type LookSettings } from '../looks';
import type { FieldDocument, FieldGroupDefinition, FieldObjectDefinition } from '../model/field-document';
import { applyFieldEdits, fieldEditCustomCodeTargets, type FieldEditOperation } from '../model/field-edits';
import { allocateFieldIds, remapFieldRef, remapFieldSubtree } from '../model/field-ids';
import { fieldRefKey, type FieldRef, type ScalarSelection } from '../model/field-output';
import { hasRemixableFieldScalars, remixFieldDocument } from '../model/field-remix';
import { createFieldScene, fieldScenePresets, sceneLookReference } from '../model/field-scenes';
import {
  defaultMainWorkspace,
  copyMainWorkspace,
  copyModeWorkspace,
  copyViewBinding,
  withActiveExperiment,
  withBrushValue,
  withComparison,
  withArtContourMode,
  withComparisonShading,
  withDiagram,
  withXray,
  withEditedScalarPolicy,
  withEditHandles,
  withFittedCamera,
  withFittedThreshold,
  withKeepCurrentLook,
  withLookSettings,
  withPlaying,
  withFixedGrid,
  withPreferredAnalysisSamples,
  withSelectedOutput,
  speedRange,
  withSpeed,
  withTool,
  withZoom,
  type MainWorkspace,
  type ProbeWorkspace,
  type ScalarOutputPolicy,
  type ViewBinding,
} from '../model/field-workspace';
import { createPaintedPattern, resamplePaintedProducer } from '../model/painted-patterns';
import { scalarObjectDefaults } from '../model/scalar-document';
import { convertSceneDefinition } from '../model/scene-document';
import {
  createViewTransform,
  measuredViewRaster,
  type ViewTransform,
  type ViewRaster,
} from '../model/view-transform';
import {
  FieldSession,
  type AutoSnap,
  type FieldCustomCodeGrant,
  type FieldFrame,
  type FieldSessionCommit,
  type FieldSessionDiagnostics,
  type FieldSessionObserveSpec,
  type FieldSessionUpdateTimings,
  type FieldSubmittedView,
  type FieldSurfaceId,
  type FieldSessionOutput,
  type FieldSessionWorkspaceResult,
  type FieldScalarPolicyUpdate,
} from '../runtime/field-session';
import type {
  FieldGpuScalarFrameIdentity,
  FieldGpuScalarFrameObservation,
} from '../runtime/field-webgpu-queries';
import { fixedStepsPerSecond } from '../runtime/fixed-steps';
import { spatialWorldFrames } from '../runtime/spatial-state';
import type { OutputReport } from '../runtime/webgpu-context';
import type { WebGpuProfilerSample, WebGpuProfilerStamp } from '../runtime/webgpu-profiler';
import { createScene } from '../scenes';
import {
  FieldCommandQueue,
  rejectEdits,
  resolveEdits,
  type PendingEdit,
  type PendingHistory,
  type PropertyGesture,
  type Replacement,
} from './field-command-queue';
import { canCollectFieldEdit } from './field-edit-gesture';
import { FieldHistory } from './field-history';
import type { MainControlIntent } from './main-controls';
import { PaintController, type PaintedProducer } from './paint-controller';
import type { PaintPoint } from './paint-stroke';
import { ProbeCoordinator } from './probe-coordinator';
import { PropertyGestureRecorder } from './property-gesture-recorder';
import { ValueLabelCoordinator } from './value-label-coordinator';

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
              rangeMode: scene.autoThreshold ? ('auto' as const) : ('manual' as const),
              autoRule: scene.autoRule,
              autoFraction: scene.autoFraction,
              bounds: { ...scene.bounds },
              ambiguity: scene.ambiguity,
            }
          : policy,
      ),
      ...(sceneId === 'contour-lab'
        ? {
            analysisPresetOverride: { preset: 'contour-lab' as const, samples: 16 as const },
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
type AuthoredLivingBaseline = {
  branch: FieldGroupDefinition;
  mode: MainWorkspace['modes']['living'];
  scalarAggregate: string | null;
  scalarPolicies: readonly ScalarOutputPolicy[];
  customCodeGrants: readonly FieldCustomCodeGrant[];
};
export type EffectiveScalarControls = Readonly<{
  identity: FieldGpuScalarFrameIdentity;
  queryRevision: number;
  threshold: number;
  bounds: Readonly<{ min: number; max: number }>;
  step: number;
  fieldRange?: Readonly<{ min: number; max: number }>;
  statistics: FieldGpuScalarFrameObservation['statistics'];
}>;
type PendingScalarPolicy = {
  revision: number;
  threshold?: { revision: number; value: number };
  bounds?: { revision: number; value: Readonly<{ min: number; max: number }> };
};
type SentScalarPolicy = { revision: number; thresholdRevision?: number; boundsRevision?: number };
type RecipeSnapshot = Readonly<{ document: FieldDocument; workspace: MainWorkspace }>;
type ExecutedScalarOutput = Readonly<{
  session: number;
  document: number;
  latticeId: number;
}>;
export type PresentedFieldScene = Readonly<{
  document: FieldDocument;
  workspace: MainWorkspace;
  commit: FieldSessionCommit;
  view: ViewTransform;
  submitted: FieldSubmittedView;
}>;

/** One bounded intent pump, separate from the session's sole simulation clock/publication. */
const READOUT_WINDOW_MS = 2000;
/** Wall time one frame may measure: a stall slips instead of catching up. */
const MAX_FRAME_SECONDS = 0.1;
/** Scene time one frame may carry, so a frame stays responsive at any Speed. */
const MAX_SCENE_SECONDS_PER_FRAME = 2;
/** The rate reached is shown only under this share of Speed, so jitter does not flash it. */
const REACHED_SHOWN_BELOW = 0.9;

export class MainController {
  readonly document;
  readonly workspace;
  private readonly labels = new ValueLabelCoordinator({
    ...this.observationHost(),
    raster: () => this.raster.value,
    presentedPrimary: () => this.presentedScene('primary'),
    effectiveStatistics: (output) => this.getDisplayControls(output)?.statistics,
    replacementOutstanding: () => this.commands.replacementQueued || this.replacementPending.value,
    probeReading: () => this.probes.reading,
    captureProbes: () => void this.probes.capture(),
  });
  private readonly probes = new ProbeCoordinator({
    ...this.observationHost(),
    available: () => this.available.value,
    replacementPending: () => this.replacementPending.value,
    pumping: () => this.draining,
    valueLabelsReading: () => this.labels.reading,
    captureValueLabels: () => void this.labels.captureLabels(),
  });
  readonly committed = signal<FieldSessionCommit | null>(null);
  readonly effectiveControls = signal<ReadonlyMap<string, EffectiveScalarControls>>(new Map());
  readonly cell = this.probes.cell;
  readonly error = signal('');
  readonly status = signal('Starting GPU…');
  readonly available = signal(false);
  readonly busy = signal(false);
  /** Frames drawn per second over the last 2 s; 'idle' when none was drawn in that time. */
  readonly fps = signal<number | 'idle' | null>(null);
  /** Scene seconds taken per real second over the last 2 s, when clearly under Speed (any cause); null otherwise. */
  readonly reachedSpeed = signal<number | null>(null);
  readonly drawMs = signal<number | null>(null);
  readonly updateMs = signal<number | null>(null);
  /** Each update stage's mean over the same window; an update where a stage did not run counts 0 for it. */
  readonly stageMs = signal<Readonly<Record<string, number>>>({});
  readonly lastReadback = signal<Readonly<{ kind: string; milliseconds: number; time: number }> | null>(null);
  readonly gpuTimingSupported = signal<boolean | null>(null);
  readonly gpuTimingWithheld = signal(false);
  readonly gpuProfiling = signal(false);
  /** How this browser shows the picture: kept in its storage, never in a Look, scene or recipe. */
  readonly display: Signal<DisplaySettings>;
  /** How the canvas is configured now; undefined until the session first says. */
  readonly output = signal<OutputReport | undefined>(undefined);
  private readonly displayStorage: DisplayStorage | undefined;
  /** How the fast-forward key behaves: kept in this browser like `display`. */
  readonly fastForward: Signal<FastForwardSettings>;
  /** The Speed a boost drives the Speed control to, or null. Never in the workspace, so it is never saved. */
  readonly boost = signal<number | null>(null);
  /** The key press in progress; `afterBurst` when it began while a tap's burst was running. */
  private pressed: { at: number; afterBurst: boolean } | null = null;
  private burstTimer: ReturnType<typeof setTimeout> | undefined;
  readonly gpuTimingStatus = signal<WebGpuProfilerSample | null>(null);
  readonly gpuPassTimings = signal<
    ReadonlyMap<string, Readonly<{ milliseconds: number; sequence: number; stamp: WebGpuProfilerStamp }>>
  >(new Map());
  readonly activatedCustomCode = signal<ReadonlyMap<string, string>>(new Map());
  readonly painting = signal(false);
  readonly replacementPending = signal(false);
  readonly remixStatus = signal('');
  private readonly pendingRemix = signal<{ seed: number } | null>(null);
  readonly pointReading = this.probes.pointReading;
  readonly lineReading = this.probes.lineReading;
  readonly pointHistory = this.probes.pointHistory;
  readonly valueLabels = this.labels.labels;
  readonly valueLabelCapture = this.labels.captureStamp;
  readonly raster = signal({ cssWidth: 0, cssHeight: 0, width: 0, height: 0, dpr: 1 });
  readonly presentedScenes = signal<ReadonlyMap<FieldSurfaceId, PresentedFieldScene>>(new Map());
  private readonly history = new FieldHistory();
  private readonly historyRevision = signal(0);
  private propertyGesture: PropertyGesture | undefined;
  private readonly gestures = new PropertyGestureRecorder({
    history: this.history,
    permissions: () => this.activatedCustomCode.value,
    recorded: () => this.historyRevision.value++,
    finished: () => (this.autoSnapDue = true),
  });
  /** A finished edit is waiting to re-fit Auto's memory to the field; it runs once no gesture is open. */
  private autoSnapDue = false;
  /** Outputs Fit colors now asked to re-fit. */
  private readonly autoSnapOutputs = new Map<string, FieldRef<ScalarSelection>>();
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
  private readonly commands = new FieldCommandQueue();
  /** Simulated time owed to the scene: playing adds each frame's share, Step adds 1/60 s, and an advance takes all of it. */
  private pendingSeconds = 0;
  /** Scene seconds each advance took, stamped with the frame that took them; the window behind `reachedSpeed`. */
  private recentAdvances: { at: number; seconds: number }[] = [];
  private draining = false;
  private disposed = false;
  private terminalError: Error | undefined;
  private lastFrame: number | undefined;
  private readonly recentCommits: { at: number; updateMs: number; timings?: FieldSessionUpdateTimings }[] =
    [];
  private readonly recentFrames: number[] = [];
  /** The draw-error text acceptFrame last showed; commits leave it alone and a clean frame clears it. */
  private shownDrawError = '';
  private readonly scalarPolicyRevisions = new Map<string, number>();
  private readonly pendingScalarPolicies = new Map<string, PendingScalarPolicy>();
  private readonly sentScalarPolicies = new Map<string, SentScalarPolicy[]>();
  private readonly scalarControlRevisions = new Map<string, number>();
  private readonly executedScalarOutputs = new Map<string, ExecutedScalarOutput>();

  constructor(
    canvas: HTMLCanvasElement,
    initial = initialMainRecipe(),
    displayStorage: DisplayStorage | undefined = browserStorage(),
  ) {
    this.displayStorage = displayStorage;
    this.display = signal(loadDisplay(displayStorage));
    this.fastForward = signal(loadFastForward(displayStorage));
    this.document = signal(initial.document);
    this.workspace = signal(initial.workspace);
    this.acceptedWorkspace = initial.workspace;
    const session = (this.session = new FieldSession(canvas, {
      onEvent: (event) => {
        if (event.kind === 'output') {
          this.output.value = event.output;
        } else if (event.kind === 'gpu-timing') {
          this.acceptGpuTiming(event.sample);
        } else if (event.kind === 'recording-batch' || event.kind === 'recording-error') {
          if (event.kind === 'recording-batch' && event.observations.length) {
            this.recordReadback(
              'recording',
              event.readbackMs,
              event.observations[event.observations.length - 1].time,
            );
          }
          this.probes.acceptRecordingEvent(event);
        } else if (event.kind === 'scalar-controls') {
          this.recordReadback('controls', event.readbackMs, event.observation.identity.time);
          this.acceptScalarControls(event.observation);
        } else if (event.kind === 'scalar-controls-error') {
          this.acceptScalarControlsError(event.identity, event.revision, event.failure.message);
        } else if (event.kind === 'context-lost') {
          this.retireGateway(new Error(event.failure.message));
          this.status.value = 'GPU unavailable';
        } else if (event.kind === 'error') {
          this.retireGateway(new Error(event.failure.message));
        }
      },
    }));
    session.setDisplay(this.display.value);
    const initialRevision = this.workspaceRevision;
    this.ready = (async () => {
      try {
        const capabilities = await session.ready;
        this.gpuTimingSupported.value = capabilities.gpuTimingSupported === true;
        this.gpuTimingWithheld.value = capabilities.gpuTimingWithheld === true;
        const result = await session.replace(initial.document, initial.workspace, false);
        if (this.disposed) {
          return;
        }
        this.accept(result, initial.document, initial.workspace, initialRevision);
        this.captureAuthoredLivingBaseline(initial.document, initial.workspace);
        this.available.value = true;
      } catch (error) {
        this.retireGateway(error);
        throw error;
      }
    })();
    void this.ready.catch(() => undefined);
  }
  private rejectionPending = false;
  private reportError(error: unknown) {
    this.rejectionPending = true;
    this.error.value = error instanceof Error ? error.message : String(error);
    this.status.value = 'Paused after rejected intent';
    this.workspace.value = {
      ...this.workspace.value,
      playback: { ...this.workspace.value.playback, playing: false },
    };
    this.workspaceRevision++;
    this.pendingSeconds = 0;
    this.labels.reconcile();
  }
  private observationHost() {
    return {
      workspace: () => this.workspace.value,
      acceptedWorkspace: () => this.acceptedWorkspace,
      commit: () => this.committed.value,
      observationsAdmitted: () => this.observationsAdmitted(),
      disposed: () => this.disposed,
      policyRevision: (output: FieldRef) => this.scalarPolicyRevisions.get(fieldRefKey(output)) ?? 0,
      observe: (spec: FieldSessionObserveSpec) =>
        this.session.observe(spec, this.committed.value?.generation.document ?? -1),
      recordReadback: (kind: string, milliseconds: number | undefined, time: number) =>
        this.recordReadback(kind, milliseconds, time),
      reportFailure: (message: string, status: string) => this.reportFailure(message, status),
    };
  }
  private reportFailure(message: string, status: string) {
    this.error.value = message;
    this.status.value = status;
  }
  private recordReadback(kind: string, milliseconds: number | undefined, time: number) {
    if (milliseconds !== undefined) {
      this.lastReadback.value = { kind, milliseconds, time };
    }
  }
  setDisplay(next: DisplaySettings): void {
    if (this.disposed || this.terminalError) {
      return;
    }
    const display = clampDisplay(next);
    saveDisplay(this.displayStorage, display);
    this.session.setDisplay(display);
    this.display.value = display;
  }
  setFastForward(next: FastForwardSettings): void {
    const settings = clampFastForward(next);
    saveFastForward(this.displayStorage, settings);
    this.fastForward.value = settings;
  }
  /** The Speed the frame loop runs at: a boost's, else the workspace's. */
  private get speed(): number {
    return this.boost.value ?? this.workspace.value.playback.speed;
  }
  private setBoost(speed: number | null) {
    clearTimeout(this.burstTimer);
    this.burstTimer = undefined;
    if (this.boost.value !== speed) {
      this.recentAdvances.length = 0;
      this.boost.value = speed;
    }
  }
  /** Key down: the boost starts at once. Pressing during a tap's burst takes it over until release. */
  boostPress() {
    if (this.pressed || this.disposed) {
      return;
    }
    const afterBurst = this.burstTimer !== undefined;
    this.pressed = { at: performance.now(), afterBurst };
    if (!afterBurst) {
      this.setBoost(speedRange.max);
    }
  }
  /** Key up: before the hold threshold it continues as a timed burst; after it, or ending a burst, it stops. */
  boostRelease() {
    const pressed = this.pressed;
    if (!pressed) {
      return;
    }
    this.pressed = null;
    if (!pressed.afterBurst && performance.now() - pressed.at < this.fastForward.value.holdSeconds * 1000) {
      this.burstTimer = setTimeout(() => {
        this.burstTimer = undefined;
        if (!this.pressed) {
          this.setBoost(null);
        }
      }, this.fastForward.value.burstSeconds * 1000);
    } else {
      this.setBoost(null);
    }
  }
  /** Blur: a press still down ends, starting no burst; a running burst runs out its time. */
  boostCancel() {
    const held = this.pressed;
    this.pressed = null;
    if (held && this.burstTimer === undefined) {
      this.setBoost(null);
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
    this.gpuTimingWithheld.value = false;
    this.gpuProfiling.value = false;
    this.available.value = false;
    this.rejectPendingEdits(this.terminalError);
    this.reportError(this.terminalError);
    this.status.value = 'Execution unavailable';
  }
  private updateWorkspace(next: MainWorkspace) {
    const previous = this.workspace.value;
    if (this.probes.recordedPointMoved(previous.probes, next.probes)) {
      this.queueRecordingReset();
    }
    this.captureScalarPolicyChanges(this.workspace.value, next);
    if (this.propertyGesture && this.propertyGesture.scope !== next.experiments.active) {
      this.endPropertyGesture();
    }
    this.probes.noteInspectionIntent(this.workspace.value, next);
    this.workspace.value = next;
    this.workspaceRevision++;
    this.labels.reconcile();
    this.probes.reconcile();
  }
  setWorkspace(next: MainWorkspace) {
    this.updateWorkspace(next);
  }
  /** Dragging freezes level and range at what's shown. */
  setScalarThreshold(output: FieldRef<ScalarSelection>, threshold: number) {
    const key = fieldRefKey(output),
      shown = this.displayWorkspace.scalarPolicies.find((candidate) => fieldRefKey(candidate.output) === key);
    if (!shown) {
      return;
    }
    this.updateWorkspace(
      withEditedScalarPolicy(this.workspace.value, {
        ...shown,
        threshold,
        bounds: { ...shown.bounds },
        rangeMode: 'manual',
        autoThreshold: false,
      }),
    );
  }
  /** A typed range keeps Auto level; the GPU clamps the level into it. */
  setScalarBounds(output: FieldRef<ScalarSelection>, bounds: Readonly<{ min: number; max: number }>) {
    const key = fieldRefKey(output),
      shown = this.displayWorkspace.scalarPolicies.find((candidate) => fieldRefKey(candidate.output) === key);
    if (!shown) {
      return;
    }
    this.updateWorkspace(
      withEditedScalarPolicy(this.workspace.value, {
        ...shown,
        bounds: { ...bounds },
        threshold: Math.max(bounds.min, Math.min(bounds.max, shown.threshold)),
        rangeMode: 'manual',
      }),
    );
  }
  /**
   * What the workspace holds: every Threshold edit stores the values shown, so nothing waits on the GPU. A
   * scene load sets the workspace at once but the document at commit, so the newest replacement's wins.
   */
  snapshotForRecipe(): RecipeSnapshot {
    return {
      document: this.commands.latestReplacement?.document ?? this.document.value,
      workspace: this.workspace.value,
    };
  }
  get displayWorkspace(): MainWorkspace {
    const workspace = this.workspace.value;
    if (!this.committed.value) {
      return workspace;
    }
    const policies = workspace.scalarPolicies.map((policy) => {
      const effective = this.getDisplayControls(policy.output);
      if (!effective) {
        return policy;
      }
      // Only what Auto owns comes from the GPU; a typed or dragged value shows as stored. An Auto range also
      // clamps a fixed level, which old recipes can still hold.
      return {
        ...policy,
        ...(policy.autoThreshold || policy.rangeMode === 'auto' ? { threshold: effective.threshold } : {}),
        ...(policy.rangeMode === 'auto' ? { bounds: effective.bounds } : {}),
      };
    });
    return policies.every((policy, index) => policy === workspace.scalarPolicies[index])
      ? workspace
      : { ...workspace, scalarPolicies: policies };
  }
  /**
   * What the dock, Observed line and value labels show: the last controls for this output, kept across edits
   * while the lattice matches. A read takes a GPU round trip (about 107 ms in Firefox), so without this each
   * edit would blank the Observed line and drop the display back to the stored values. Only what Auto owns is
   * taken for the policy (`displayWorkspace`), so a stale read of a frozen value is never shown.
   */
  getDisplayControls(output: FieldRef<ScalarSelection>): EffectiveScalarControls | undefined {
    const key = fieldRefKey(output),
      publication = this.committed.value,
      effective = this.effectiveControls.value.get(key),
      descriptor = publication?.outputs.find(
        ({ descriptor }) => fieldRefKey(descriptor.ref) === key,
      )?.descriptor;
    return effective &&
      publication &&
      descriptor &&
      effective.identity.generation.session === publication.generation.session &&
      effective.identity.latticeId === descriptor.lattice.id
      ? effective
      : undefined;
  }
  private captureScalarPolicyChanges(previous: MainWorkspace, next: MainWorkspace) {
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
      if (before && JSON.stringify(before) === JSON.stringify(policy)) {
        continue;
      }
      const revision = (this.scalarPolicyRevisions.get(key) ?? 0) + 1;
      this.scalarPolicyRevisions.set(key, revision);
      const pending = this.pendingScalarPolicies.get(key) ?? { revision };
      pending.revision = revision;
      // Auto owns a channel again: a value still waiting to be sent would pin it.
      if (policy.autoThreshold) {
        delete pending.threshold;
      }
      if (policy.rangeMode === 'auto') {
        delete pending.bounds;
      }
      // A value goes to the GPU only when Auto doesn't own it, and then when it is new or Auto just let go.
      if (
        before &&
        !policy.autoThreshold &&
        (before.autoThreshold || policy.threshold !== before.threshold)
      ) {
        pending.threshold = { revision, value: policy.threshold };
      }
      if (
        before &&
        policy.rangeMode !== 'auto' &&
        (before.rangeMode === 'auto' ||
          policy.bounds.min !== before.bounds.min ||
          policy.bounds.max !== before.bounds.max)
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
      identity.generation.update > publication.generation.update ||
      latticeId !== identity.latticeId ||
      identity.policyRevision !== (this.scalarPolicyRevisions.get(key) ?? 0) ||
      observation.revision <= (this.scalarControlRevisions.get(key) ?? 0)
    ) {
      return;
    }
    this.scalarControlRevisions.set(key, observation.revision);
    const effective: EffectiveScalarControls = {
      identity,
      queryRevision: observation.revision,
      threshold: observation.effective.threshold,
      bounds: { ...observation.effective.bounds },
      step: observation.effective.step,
      ...(observation.effective.fieldRange ? { fieldRange: { ...observation.effective.fieldRange } } : {}),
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
    this.labels.reconcile();
    void this.labels.captureLabels();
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
      identity.generation.update > publication.generation.update ||
      latticeId !== identity.latticeId ||
      identity.policyRevision !== (this.scalarPolicyRevisions.get(key) ?? 0) ||
      revision <= (this.scalarControlRevisions.get(key) ?? 0)
    ) {
      return;
    }
    this.scalarControlRevisions.set(key, revision);
    this.error.value = message;
    this.status.value = 'Field accepted; scalar controls unavailable';
  }
  setProbes(probes: ProbeWorkspace) {
    this.probes.noteProbesIntent(this.workspace.value.probes, probes);
    this.updateWorkspace({ ...this.workspace.value, probes });
  }
  get canCaptureProbes(): boolean {
    return this.probes.canCapture;
  }
  captureProbes() {
    if (!this.canCaptureProbes) {
      return;
    }
    this.probes.requestCapture();
  }
  clearProbes() {
    this.probes.clear();
    this.queueRecordingReset();
  }
  private queueRecordingReset() {
    if (this.commands.full) {
      this.probes.recordingResetRefused();
      return;
    }
    this.probes.recordingResetQueued();
    this.commands.push({ kind: 'recording-reset' });
  }
  private resetProbeContext() {
    this.clearProbes();
    this.probes.forgetContext();
  }
  get acceptedView() {
    return { document: this.document.value, workspace: this.acceptedWorkspace, commit: this.committed.value };
  }
  presentedScene(surface: FieldSurfaceId): PresentedFieldScene | undefined {
    return this.presentedScenes.value.get(surface);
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
    if (!this.commands.enqueueEdit(entry)) {
      this.error.value = 'Too many pending edits; wait for the current edit to finish';
      reject(new Error(this.error.value));
      return completion;
    }
    return completion;
  }
  async addSource(formula = 'blob'): Promise<FieldSessionCommit> {
    const preset = sourceFormulas.find((item) => item.id === formula)!;
    const id = this.allocateStructuralId('source'),
      object: FieldObjectDefinition = {
        ...scalarObjectDefaults(id),
        kind: 'field',
        name: formula === 'blob' ? 'Source' : preset.name,
        frame: { x: 0.5, y: 0.5, size: 0.18, rotation: 0 },
        gain: 1,
        offset: 0,
        producer: { kind: 'influence', formula, code: preset.expression, softness: 0.12 },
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
        aggregate: { kind: 'scalar', method: 'sum', units: 'dimensionless', gain: 1, offset: 0 },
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
      node.aggregate.units === 'dimensionless' &&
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
    throw Error('No compatible scalar group is available for structural additions');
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
    this.commands.queuedInsertions(this.history).forEach(collect);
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
    if (!this.available.value || this.commands.full) {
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
      this.commands.push(entry);
    });
  }
  editSpatialTransform(operations: readonly FieldEditOperation[]): Promise<void> {
    if (operations.some((operation) => operation.kind !== 'patch-spatial-transform')) {
      return Promise.reject(new Error('Canvas spatial gestures require spatial transform operations'));
    }
    return this.edit(operations, false, 'canvas-spatial-transform', 'living');
  }
  beginPropertyGesture(key: string, label = key) {
    const scope = this.workspace.value.experiments.active;
    if (this.propertyGesture?.key === key && this.propertyGesture.scope === scope) {
      return;
    }
    this.endPropertyGesture();
    this.propertyGesture = { key, label, scope };
    this.historyRevision.value++;
  }
  endPropertyGesture() {
    this.propertyGesture = undefined;
    if (!this.draining) {
      this.gestures.finish();
    }
    this.historyRevision.value++;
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
  private rejectPendingEdits(error: unknown) {
    this.commands.rejectAll(error, () => this.probes.recordingResetDropped());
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
    this.commands.queueReplacement({
      document,
      workspace,
      activate,
      ...(customCodeGrants ? { customCodeGrants } : {}),
      revision: this.workspaceRevision + 1,
      scope,
    });
    this.rejectPendingEdits(new Error('Edit superseded by scene replacement'));
    this.pendingSeconds = 0;
    this.probes.dropPendingCell();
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
  /** The name of the step Undo would revert. */
  get undoLabel(): string | undefined {
    return this.canUndo
      ? this.history.peekUndo(this.workspace.value.experiments.active)?.entry.label
      : undefined;
  }
  /** The name of the step Redo would reapply. */
  get redoLabel(): string | undefined {
    return this.canRedo
      ? this.history.peekRedo(this.workspace.value.experiments.active)?.entry.label
      : undefined;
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
    if (this.commands.full) {
      this.error.value = 'Too many pending edits; wait for the current edit to finish';
      return;
    }
    this.commands.enqueueHistory({
      scope: this.workspace.value.experiments.active,
      direction,
      workspace: this.workspace.value,
      revision: this.workspaceRevision,
    });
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
          modes: { ...current.modes, painted: { ...current.modes.painted, preset } },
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
      update: committed.generation.update,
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
      ...(this.pendingPaintedBase ? [this.pendingPaintedBase.ready] : []),
      ...this.commands.outstandingHistory('painted'),
    ];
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
        this.autoSnapDue = true;
      }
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
    this.probes.inspect(cell);
    this.updateWorkspace({
      ...workspace,
      modes: { ...workspace.modes, [active]: { ...mode, inspectedCell: { output: selected, cell } } },
    });
  }
  resize(size: ViewRaster | number, height?: number, dpr?: number) {
    const raster = typeof size === 'number' ? measuredViewRaster(size, height!, dpr!) : size;
    try {
      this.session.resizeView('primary', raster);
    } catch (error) {
      if (!this.disposed) {
        this.reportError(error);
      }
    }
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
  setViewVisible(surface: FieldSurfaceId, visible: boolean): void {
    this.session.setViewVisible(surface, visible);
  }
  async resizeComparison(size: ViewRaster | number, height?: number, dpr?: number): Promise<void> {
    this.session.resizeView(
      'comparison',
      typeof size === 'number' ? measuredViewRaster(size, height!, dpr!) : size,
    );
  }
  setValueLabelMeasure(measureText: (text: string) => number) {
    this.labels.setMeasure(measureText);
  }
  /** The display frame: counts the time owed, reads FPS as idle when nothing was drawn, and runs one pass. */
  frame(now: number): Promise<void> {
    if (this.disposed) {
      return Promise.resolve();
    }
    const elapsed =
      this.lastFrame === undefined
        ? 0
        : Math.max(0, Math.min(MAX_FRAME_SECONDS, (now - this.lastFrame) / 1000));
    // A stall (resumed tab, long compile) is bounded, not reported: it leaves the rate window empty.
    if (this.lastFrame !== undefined && now - this.lastFrame >= MAX_FRAME_SECONDS * 1000) {
      this.recentAdvances.length = 0;
    }
    this.lastFrame = now;
    const workspace = this.workspace.value;
    if (workspace.playback.playing && workspace.experiments.active === 'living' && this.available.value) {
      // A pass still running (a compile, a readback) lets at most MAX_FRAME_SECONDS of wall time pile up, so a
      // stall slips instead of landing as one long advance.
      this.pendingSeconds = Math.min(
        MAX_SCENE_SECONDS_PER_FRAME,
        MAX_FRAME_SECONDS * this.speed,
        this.pendingSeconds + elapsed * this.speed,
      );
      this.reachedSpeed.value = this.measureReachedSpeed(now, this.speed);
    } else {
      this.recentAdvances.length = 0;
      this.reachedSpeed.value = null;
    }
    if (
      this.recentFrames.length &&
      performance.now() - this.recentFrames[this.recentFrames.length - 1] > READOUT_WINDOW_MS
    ) {
      this.recentFrames.length = 0;
      this.fps.value = 'idle';
    }
    return this.drain();
  }
  /** Scene seconds taken per real second over the readout window, when that is clearly under Speed. */
  private measureReachedSpeed(now: number, speed: number): number | null {
    while (this.recentAdvances.length && this.recentAdvances[0].at < now - READOUT_WINDOW_MS) {
      this.recentAdvances.shift();
    }
    const first = this.recentAdvances[0],
      last = this.recentAdvances[this.recentAdvances.length - 1];
    if (!first || last.at - first.at < READOUT_WINDOW_MS / 2) {
      return null;
    }
    // The first advance covers time before the window, as in the FPS count.
    const rate =
      (this.recentAdvances.reduce((sum, advance) => sum + advance.seconds, 0) - first.seconds) /
      ((last.at - first.at) / 1000);
    return rate < speed * REACHED_SHOWN_BELOW ? rate : null;
  }
  private accept(
    result: FieldSessionCommit,
    document: FieldDocument,
    workspace: MainWorkspace,
    revision: number,
  ) {
    batch(() => {
      if (this.committed.value && this.committed.value.generation.document !== result.generation.document) {
        // effectiveControls survives for display; getDisplayControls matches session and lattice.
        this.scalarControlRevisions.clear();
        this.executedScalarOutputs.clear();
      }
      this.recordExecutedScalarOutputs(result.outputs, result.generation.session, result.generation.document);
      this.document.value = document;
      this.acceptedWorkspace = workspace;
      this.acceptedWorkspaceRevision = revision;
      this.committed.value = result;
      this.rejectionPending = false;
      this.clearRefusal();
      this.updateReadouts(result.diagnostics);
      this.probes.reconcileInspection();
      this.probes.reconcile();
    });
  }
  /** Averaged because Firefox's clock moves in whole milliseconds: one update reads 0 or 1, many read true. */
  private updateReadouts({ updateMs, timings }: FieldSessionDiagnostics) {
    const now = performance.now();
    this.recentCommits.push({ at: now, updateMs, timings });
    while (this.recentCommits[0].at < now - READOUT_WINDOW_MS) {
      this.recentCommits.shift();
    }
    this.updateMs.value =
      this.recentCommits.reduce((sum, commit) => sum + commit.updateMs, 0) / this.recentCommits.length;
    const sums: Record<string, number> = {};
    for (const { timings: stages } of this.recentCommits) {
      for (const [key, ms] of Object.entries(stages ?? {})) {
        if (typeof ms === 'number') {
          sums[key] = (sums[key] ?? 0) + ms;
        }
      }
    }
    this.stageMs.value = Object.fromEntries(
      Object.entries(sums).map(([key, sum]) => [key, sum / this.recentCommits.length]),
    );
  }
  /** A success clears a shown refusal; a draw error stays until a frame draws clean (`acceptFrame` owns it). */
  private clearRefusal() {
    if (!this.drawErrorShown()) {
      this.error.value = '';
      this.status.value = 'Ready';
    }
  }
  private drawErrorShown() {
    return this.shownDrawError !== '' && this.error.value === this.shownDrawError;
  }
  /** The single owner of what a drawn frame changes: the presented scene, draw errors, FPS and render time. */
  private acceptFrame(frame: FieldFrame | undefined) {
    const commit = this.committed.value;
    if (!frame || this.disposed || !commit) {
      return;
    }
    batch(() => {
      const next = new Map(this.presentedScenes.value);
      for (const submitted of frame.views) {
        next.set(submitted.surface, {
          document: this.document.value,
          workspace: this.acceptedWorkspace,
          commit,
          view: createViewTransform(submitted.camera, submitted.raster),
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
      const message = frame.drawErrors.map((error) => error.message).join('; ');
      if (message) {
        this.error.value = this.shownDrawError = message;
        this.status.value = 'Field accepted; view needs attention';
      } else {
        if (this.drawErrorShown()) {
          this.error.value = '';
          this.status.value = 'Ready';
        }
        this.shownDrawError = '';
      }
      this.drawMs.value = frame.drawMs;
      const now = performance.now();
      this.recentFrames.push(now);
      while (this.recentFrames[0] < now - READOUT_WINDOW_MS) {
        this.recentFrames.shift();
      }
      if (this.recentFrames.length > 1) {
        this.fps.value = ((this.recentFrames.length - 1) * 1000) / (now - this.recentFrames[0]);
      }
      this.labels.reconcile();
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
        this.committed.value = { ...current, outputs: result.outputs };
      }
      // Accepting the pause that follows a rejected intent must not erase that intent's message.
      if (!this.rejectionPending) {
        this.clearRefusal();
      }
      this.rejectionPending = false;
      this.probes.reconcileInspection();
      this.probes.reconcile();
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
      });
    }
  }
  /** Observation reads run only against the accepted intent, with no command queued ahead of them. */
  private observationsAdmitted(): boolean {
    return (
      !this.disposed &&
      this.available.value &&
      !this.replacementPending.value &&
      !this.commands.length &&
      this.workspaceRevision === this.acceptedWorkspaceRevision
    );
  }
  private withRetainedPainted(target: Replacement): Replacement {
    if (target.scope !== 'living') {
      return target;
    }
    return {
      ...target,
      document: {
        ...target.document,
        root: {
          ...target.document.root,
          children: target.document.root.children.map((node) =>
            node.id === target.workspace.experiments.painted
              ? this.document.value.root.children.find((current) => current.id === node.id)!
              : node,
          ),
        },
      },
    };
  }
  private acceptReplacement(replacement: Replacement, result: FieldSessionCommit) {
    const { document, workspace, activate, customCodeGrants, scope, revision } = replacement;
    this.gestures.finish();
    this.resetProbeContext();
    this.recordCustomActivation(document, true, activate, [], customCodeGrants);
    if (scope === 'living') {
      this.history.clear('living');
    } else {
      this.history.clearAll();
      this.paint = undefined;
      this.painting.value = false;
    }
    this.historyRevision.value++;
    this.autoSnapDue = false;
    this.autoSnapOutputs.clear();
    this.scalarPolicyRevisions.clear();
    this.pendingScalarPolicies.clear();
    this.sentScalarPolicies.clear();
    this.effectiveControls.value = new Map();
    this.probes.cell.value = null;
    this.recentCommits.length = 0;
    this.accept(result, document, workspace, revision);
    // An edit made while the scene loaded is stored but was never sent; send it with the follow-up workspace.
    this.captureScalarPolicyChanges(workspace, this.workspace.value);
    this.captureAuthoredLivingBaseline(document, workspace);
  }
  private planEditBatch(edits: readonly PendingEdit[]) {
    const { activate, scope, history } = edits[0];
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
    const sendsWorkspace = structural || switched;
    const revision = sendsWorkspace ? edits[0].revision : this.acceptedWorkspaceRevision;
    return {
      edits,
      operations,
      activate,
      scope,
      history,
      structural,
      before,
      beforePermissions,
      applied,
      workspace,
      sendsWorkspace,
      revision,
    };
  }
  private acceptEditBatch(plan: ReturnType<MainController['planEditBatch']>, result: FieldSessionCommit) {
    const { edits, operations, activate, scope, history, structural, before, beforePermissions, applied } =
      plan;
    if (structural && applied.removedIds.length) {
      this.workspace.value = this.cleanRemovedWorkspaceReferences(this.workspace.value, applied.removedIds);
      this.workspaceRevision++;
      this.labels.reconcile();
      this.probes.reconcile();
    }
    if (structural) {
      this.reconcileCustomPermissions(applied.document);
    } else {
      this.recordCustomActivation(applied.document, false, activate, fieldEditCustomCodeTargets(operations));
    }
    this.accept(result, applied.document, plan.workspace, plan.revision);
    if (history === 'record') {
      this.gestures.record(edits[0], before, applied.document, applied.inverse, beforePermissions);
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
          forward: this.gestures.codeGrants(forward, applied.document, this.activatedCustomCode.value),
          inverse: this.gestures.codeGrants(applied.inverse, before, beforePermissions),
        },
      });
      this.historyRevision.value++;
    } else if (history === 'baseline') {
      this.gestures.finish();
      this.history.clear(scope);
      this.historyRevision.value++;
    }
    if (history === 'structural' || history === 'baseline') {
      this.autoSnapDue = true;
    }
    resolveEdits(edits, result);
  }
  // Session awaits stay in this one loop: an async helper's extra microtask hops would let waiters
  // and observation captures run between a command's acceptance and the next pump decision.
  private async drain() {
    if (this.draining || this.disposed || !this.available.value) {
      return;
    }
    this.draining = true;
    this.busy.value = true;
    let attemptedRevision = this.acceptedWorkspaceRevision;
    let activeEdits: PendingEdit[] = [];
    try {
      // One bounded pass: each stage looks at the queue once, then the frame draws once. Work that arrives
      // while a stage awaits waits for the next frame, so a slow custom source cannot starve the draw.
      const replacement = this.commands.takeReplacement();
      if (replacement) {
        attemptedRevision = replacement.revision;
        const candidate = this.withRetainedPainted(replacement);
        this.commands.setRunningReplacement(candidate);
        let result: FieldSessionCommit;
        try {
          result = await this.session.replace(
            candidate.document,
            candidate.workspace,
            candidate.activate,
            candidate.customCodeGrants,
          );
        } finally {
          this.commands.setRunningReplacement(undefined);
          this.replacementPending.value = this.commands.replacementQueued;
        }
        this.acceptReplacement(candidate, result);
      }
      if (this.commands.head?.kind === 'recording-reset') {
        this.commands.shift();
        const failureRevision = this.probes.recordingResetStarted();
        try {
          const result = await this.session.resetRecording();
          this.probes.recordingResetAccepted(result.retiredThroughStreamId, failureRevision);
        } catch (error) {
          this.probes.recordingResetRejected(error);
        }
      }
      if (this.commands.head?.kind === 'edit') {
        const plan = this.planEditBatch((activeEdits = this.commands.takeEditBatch()));
        attemptedRevision = plan.revision;
        if (
          plan.history === 'record' &&
          plan.applied.inverse.length &&
          !canCollectFieldEdit(plan.before, plan.operations)
        ) {
          throw Error('This edit requires its own history owner');
        }
        const result = await this.session.edit(
          plan.operations,
          plan.activate,
          plan.sendsWorkspace ? plan.workspace : undefined,
          undefined,
          undefined,
          this.scalarPolicyUpdatesForDispatch(),
        );
        this.acceptEditBatch(plan, result);
        activeEdits = [];
      }
      if (this.gestures.acceptedGesture && this.gestures.acceptedGesture !== this.propertyGesture) {
        this.gestures.finish();
      }
      const historyHead = this.commands.head;
      if (historyHead?.kind === 'history') {
        const request = historyHead;
        this.commands.shift();
        this.commands.startHistory(request);
        this.gestures.finish();
        try {
          const token =
            request.direction === 'undo'
              ? this.history.peekUndo(request.scope)
              : this.history.peekRedo(request.scope);
          if (token) {
            const switched = request.scope !== this.acceptedWorkspace.experiments.active;
            const operations = request.direction === 'undo' ? token.entry.inverse : token.entry.forward;
            const applied = applyFieldEdits(this.document.value, operations);
            // Removing objects (Undo of an add, Redo of a removal) drops selections and bindings to them.
            const removes = applied.removedIds.length > 0;
            const sendsWorkspace = switched || removes;
            const workspace = removes
              ? this.cleanRemovedWorkspaceReferences(request.workspace, applied.removedIds)
              : switched
                ? request.workspace
                : this.acceptedWorkspace;
            const revision = sendsWorkspace ? request.revision : this.acceptedWorkspaceRevision;
            attemptedRevision = revision;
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
              sendsWorkspace ? workspace : undefined,
              grants,
              spatialReplay,
              this.scalarPolicyUpdatesForDispatch(),
              true,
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
            if (removes) {
              this.workspace.value = this.cleanRemovedWorkspaceReferences(
                this.workspace.value,
                applied.removedIds,
              );
              this.workspaceRevision++;
              this.labels.reconcile();
              this.probes.reconcile();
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
          }
        } finally {
          this.commands.settleHistory(request);
        }
      }
      // A replacement queued during an earlier stage carries its own workspace: wait for the next pass.
      const snap = this.takeAutoSnap();
      if (
        !this.commands.replacementQueued &&
        (snap ||
          this.acceptedWorkspaceRevision !== this.workspaceRevision ||
          this.acceptedWorkspace.experiments.active !== this.workspace.value.experiments.active)
      ) {
        const target = this.workspace.value,
          revision = this.workspaceRevision;
        attemptedRevision = revision;
        this.acceptWorkspace(
          await this.session.setWorkspace(target, this.scalarPolicyUpdatesForDispatch(), snap),
          target,
          revision,
        );
      }
      if (this.pendingSeconds > 0) {
        const seconds = this.pendingSeconds;
        this.pendingSeconds = 0;
        this.recentAdvances.push({ at: this.lastFrame ?? 0, seconds });
        const result = await this.session.advance(seconds);
        this.accept(result, this.document.value, this.acceptedWorkspace, this.acceptedWorkspaceRevision);
      }
      this.acceptFrame(await this.session.draw());
    } catch (error) {
      rejectEdits(activeEdits, error);
      if (this.disposed || this.terminalError) {
        return;
      }
      this.pendingSeconds = 0;
      this.probes.dropPendingCell();
      if (this.workspaceRevision <= attemptedRevision) {
        this.workspace.value = this.acceptedWorkspace;
        this.workspaceRevision = this.acceptedWorkspaceRevision;
      }
      this.reportError(error);
    } finally {
      this.draining = false;
      if (
        this.gestures.acceptedGesture &&
        this.gestures.acceptedGesture !== this.propertyGesture &&
        !this.commands.hasEditInGesture(this.gestures.acceptedGesture)
      ) {
        this.gestures.finish();
      }
      this.busy.value = false;
      void this.probes.capture();
      void this.labels.captureLabels();
    }
  }
  /** What to re-fit now: everything after a finished edit with no gesture open, plus what Fit colors now named. */
  private takeAutoSnap(): AutoSnap | undefined {
    const all = this.autoSnapDue && !this.gestures.acceptedGesture;
    const named = [...this.autoSnapOutputs.values()];
    if (all) {
      this.autoSnapDue = false;
    }
    this.autoSnapOutputs.clear();
    return all ? 'all' : named.length ? named : undefined;
  }
  private setLook(look: LookSettings, lookId: string) {
    const w = this.workspace.value;
    this.updateWorkspace(withLookSettings(w, w.experiments.active, look, lookId));
  }
  private loadScene(id: string, seed: number) {
    const replacement = this.commands.latestReplacement;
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
        this.pendingSeconds = 0;
        this.updateWorkspace(withActiveExperiment(w, intent.mode));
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
        this.pendingSeconds = 0;
        this.recentAdvances.length = 0;
        this.updateWorkspace(withPlaying(w, intent.value));
        return;
      case 'step':
        this.pendingSeconds = Math.min(
          MAX_SCENE_SECONDS_PER_FRAME,
          this.pendingSeconds + 1 / fixedStepsPerSecond,
        );
        return;
      case 'speed':
        this.pressed = null;
        this.setBoost(null);
        this.recentAdvances.length = 0;
        this.updateWorkspace(withSpeed(w, intent.value));
        return;
      case 'tool':
        this.updateWorkspace(withTool(w, intent.tool));
        return;
      case 'zoom':
        this.updateWorkspace(withZoom(w, intent.value));
        return;
      case 'fit-camera':
        this.updateWorkspace(withFittedCamera(w));
        return;
      case 'comparison':
        this.updateWorkspace(withComparison(w, intent.enabled));
        return;
      case 'comparison-shading': {
        const next = withComparisonShading(w, intent.shading);
        if (next !== w) {
          this.updateWorkspace(next);
        }
        return;
      }
      case 'art-contour-mode':
        this.updateWorkspace(withArtContourMode(w, intent.mode, intent.side));
        return;
      case 'keep-look':
        this.updateWorkspace(withKeepCurrentLook(w, intent.value));
        return;
      case 'analysis-samples':
        this.updateWorkspace(withPreferredAnalysisSamples(w, intent.samples));
        return;
      case 'fixed-grid':
        this.updateWorkspace(withFixedGrid(w, intent.value));
        return;
      case 'edit-handles':
        this.updateWorkspace(withEditHandles(w, intent.value));
        return;
      case 'diagram':
        this.updateWorkspace(withDiagram(w, intent.value));
        return;
      case 'xray':
        this.updateWorkspace(withXray(w, intent.value));
        return;
      case 'brush':
        this.updateWorkspace(withBrushValue(w, intent.value));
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
        this.updateWorkspace(withLookSettings(w, intent.mode, intent.look, 'custom'));
        return;
      case 'scalar-policy': {
        const next = withEditedScalarPolicy(w, intent.policy);
        if (next !== w) {
          this.updateWorkspace(next);
        }
        return;
      }
      case 'look': {
        const provenance = mode.provenance,
          reference = sceneLookReference(
            provenance.kind === 'preset' ? provenance.id : 'droplets',
            provenance.kind === 'preset' ? provenance.seed : 17,
          );
        this.setLook(createLook(intent.id, reference), intent.id);
        return;
      }
      case 'select-output':
        this.updateWorkspace(withSelectedOutput(w, intent.output));
        return;
      case 'fit-colors':
        if (intent.output.kind === 'scalar') {
          this.autoSnapOutputs.set(fieldRefKey(intent.output), intent.output);
        }
        return;
      case 'fit-threshold': {
        const next = withFittedThreshold(w, intent.output);
        if (next !== w) {
          this.updateWorkspace(next);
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
    this.pressed = null;
    this.setBoost(null);
    this.rejectPendingEdits(new Error('Controller is disposed'));
    this.available.value = false;
    this.session.dispose();
  }
}
