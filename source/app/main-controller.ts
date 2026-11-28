import { batch, computed, signal, type Signal } from '@preact/signals';

import {
  compositionTransformPoint,
  inverseCompositionFrame,
  sameCompositionValue,
  type CompositionFrame,
} from '../composition';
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
import { shapeKinds, shapeNames } from '../fields/shape-field';
import { copyLook, createLook, fitLook, resolve as resolveQuantity, type LookReference } from '../looks';
import { analyticSetupOverview } from '../model/analytic-setup-preset';
import {
  defaultOrbitalModelTimeRate,
  newOrbitalScale,
  orbitalPresets,
  defaultOrbitalSlice,
  type Axes3,
} from '../model/complex-field';
import {
  desktopComparePairs,
  desktopPresetFamilies,
  desktopShowPresets,
  globalLookPreset,
  gravitySetupChoices,
  scalarSetup,
  scalarSetupBaseline,
  scalarSetupTarget,
  scalarShowLook,
} from '../model/desktop-preset-catalogue';
import { defaultEmitterDetail, openSpaceSpeed } from '../model/emitter';
import {
  fieldGroupMemberMotion,
  fieldOutputAvailable,
  fieldOutputUnits,
  hasWetShoreline,
  type FieldDocument,
  type FieldGroupDefinition,
  type FieldObjectDefinition,
} from '../model/field-document';
import {
  addGroupPlacement,
  addPlacement,
  applyFieldEdits,
  isPresentationEdit,
  combineAmplitudeGroupOperations,
  duplicateObjectsOperations,
  fieldEditCustomCodeTargets,
  fieldEditTargets,
  type AddPlacement,
  type FieldEditOperation,
} from '../model/field-edits';
import { allocateFieldIds, remapFieldRef, remapFieldSubtree } from '../model/field-ids';
import { fieldRefKey, type AmplitudeUnit, type FieldRef, type ScalarUnit } from '../model/field-output';
import { hasRemixableFieldScalars, remixFieldDocument } from '../model/field-remix';
import { createFieldScene, fieldScenePresets, sceneLookReference } from '../model/field-scenes';
import {
  activeView,
  activeViews,
  copyScalarPolicy,
  defaultMainWorkspace,
  defaultScalarPolicy,
  policyOf,
  subjectPolicy,
  viewQuantities,
  copyModeWorkspace,
  copyWorkspaceView,
  editedScalarPolicy,
  removableView,
  scalarChannelKey,
  viewGridKey,
  withActiveExperiment,
  withAddedView,
  withBrushValue,
  withArtContourMode,
  withDiagram,
  withEditHandles,
  withFittedCamera,
  withKeepCurrentLook,
  withPlaying,
  withReferencePhase,
  withRetainedViews,
  withSelectedOutput,
  withViewFixedGrid,
  withViewLook,
  withViewLookChanges,
  withViewSamples,
  withViewXray,
  withViewThresholdQuantity,
  withEligibleThreshold,
  withEligibleLineProbe,
  speedRange,
  withLoop,
  withSpeed,
  withTool,
  withZoom,
  viewScalars,
  viewScalarPolicyQuantities,
  withPolicy,
  type MainWorkspace,
  type ModeWorkspace,
  type ProbeWorkspace,
  type ScalarPolicy,
  type ViewQuantities,
  type WorkspaceView,
} from '../model/field-workspace';
import type { GravityOrbitSpeed } from '../model/gravity-orbit';
import { gasInflows, gridCellTransform, gridLattice, gridSolverRows } from '../model/grid-field';
import { gridSetupChoices } from '../model/grid-setup-preset';
import { opticalHalfAdderCalibration } from '../model/optical-half-adder';
import { createPaintedPattern, resamplePaintedProducer } from '../model/painted-patterns';
import { kindOf } from '../model/quantity';
import { quantumSetupOverview } from '../model/quantum-setup-preset';
import { scalarObjectDefaults } from '../model/scalar-document';
import type { ProbePoint } from '../model/scalar-probes';
import { mutateAmountPercent } from '../model/scalar-remix';
import { convertSceneDefinition } from '../model/scene-document';
import { planMorph, type MorphShowing, type MorphStep } from '../model/scene-morph';
import { copySceneCallout, decorKinds, type DecorKind } from '../model/scene-presentation';
import type { FieldSymmetry } from '../model/symmetry';
import {
  createViewTransform,
  measuredViewRaster,
  type ViewPoint,
  type ViewTransform,
  type ViewRaster,
} from '../model/view-transform';
import { waveOverviewGrid, waveSetupOverview } from '../model/wave-setup-preset';
import {
  FieldSession,
  FieldSessionError,
  type AutoSnap,
  type FieldCustomCodeGrant,
  type FieldCapturePanes,
  type FieldCaptureView,
  type FieldLensFocusObservation,
  type FieldFrame,
  type FieldLookPreview,
  type FieldSessionCommit,
  type FieldSessionCompiling,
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
import { spatialWorldFrames, type MotionGroup } from '../runtime/spatial-state';
import type { OutputReport } from '../runtime/webgpu-context';
import type { WebGpuProfilerSample, WebGpuProfilerStamp } from '../runtime/webgpu-profiler';
import { createScene } from '../scenes';
import { captureCanvas, captureCanvasPane } from './canvas-capture';
import { currentEditOrigin, flashRefusedEditOrigins } from './edit-origin';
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
import { publishedViewOutput } from './field-probe-plan';
import { gridSizeRefusal, type GridSizeRefusal } from './grid-size-refusal';
import { lookDifferences } from './look-preset-differences';
import type { MainControlIntent } from './main-controls';
import { descendants, withFollowedOutputs } from './output-choices';
import { PaintController, type PaintedProducer } from './paint-controller';
import type { PaintPoint } from './paint-stroke';
import { ProbeCoordinator } from './probe-coordinator';
import { PropertyGestureRecorder } from './property-gesture-recorder';
import { paintCapturedPresentation } from './scene-capture-artwork';
import { matchesLineReading } from './sod-front-plan';
import { ValueLabelCoordinator } from './value-label-coordinator';

/** Probes on a view the active mode no longer has go, with the recording on the point. */
function withoutDanglingProbes(workspace: MainWorkspace): MainWorkspace {
  const ids = activeViews(workspace).map((view) => view.id);
  const { point, line } = workspace.probes;
  const keptPoint = point && ids.includes(point.view) ? point : null,
    keptLine = line && ids.includes(line.view) ? line : null;
  return keptPoint === point && keptLine === line
    ? workspace
    : {
        ...workspace,
        probes: {
          point: keptPoint,
          line: keptLine,
          recording: keptPoint ? workspace.probes.recording : false,
        },
      };
}
function objectIn(root: FieldObjectDefinition, id: string): FieldObjectDefinition | undefined {
  return root.id === id
    ? root
    : root.kind === 'group'
      ? root.children.map((child) => objectIn(child, id)).find(Boolean)
      : undefined;
}
export function sceneReplacesViewLayout(scene: { carriesViews?: true }, keepCurrentLook: boolean) {
  return scene.carriesViews === true && !keepCurrentLook;
}

export function initialMainRecipe(
  sceneId = 'droplets',
  seed = 17,
): { document: FieldDocument; workspace: MainWorkspace; carriesViews?: true } {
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
    format: 'nablab',
    version: 2,
    ...(sceneId === 'kaleido-droplets' ? { symmetry: { mirrors: 6, twins: 'same' as const } } : {}),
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
  const scalar = desktopPresetFamilies.scalar;
  const openingShow =
    sceneId === 'droplets'
      ? scalarShowLook(scalar.views.find((preset) => preset.default)!.id, scene, sceneId)
      : undefined;
  const openingSetup =
    sceneId === 'droplets'
      ? scalarSetup(scalar.setups.find((preset) => preset.default)!.id, converted.root)
      : undefined;
  const base = defaultMainWorkspace(
    { painted: '$painted', living: '$living', scalarAggregate: converted.root.id },
    { painted: look, living: openingShow?.look ?? look },
  );
  return {
    document: openingSetup ? applyFieldEdits(document, openingSetup.operations).document : document,
    workspace: {
      ...base,
      playback: {
        playing: scene.running,
        speed: scene.speed,
        ...(scene.loop ? { loop: scene.loop } : {}),
      },
      ...(sceneId === 'contour-lab'
        ? {
            analysisPresetOverride: { preset: 'contour-lab' as const, samples: 16 as const },
          }
        : {}),
      modes: {
        painted: {
          ...base.modes.painted,
          preset: 'saddle',
          views: [{ ...base.modes.painted.views[0], lookId: 'color-field' }],
        },
        living: {
          ...base.modes.living,
          views: base.modes.living.views.map((view) => ({
            ...view,
            lookId: openingShow?.existing ?? 'color-field',
            ...(openingShow ? { showPresetId: openingShow.key } : {}),
            ...viewQuantities(view.subject, {
              ...(subjectPolicy(view) ?? defaultScalarPolicy()),
              threshold: scene.threshold,
              autoThreshold: scene.autoThreshold,
              rangeMode: scene.autoThreshold ? ('auto' as const) : ('manual' as const),
              autoRule: scene.autoRule,
              autoFraction: scene.autoFraction,
              bounds: { ...scene.bounds },
              ambiguity: scene.ambiguity,
              ...(scene.breathe ? { breathe: { ...scene.breathe } } : {}),
            }),
          })),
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
function findEnabledFieldObject(
  node: FieldObjectDefinition,
  id: string,
  ancestorsEnabled = true,
): Readonly<{ node: FieldObjectDefinition; enabled: boolean }> | undefined {
  const enabled = ancestorsEnabled && node.enabled;
  if (node.id === id) {
    return { node, enabled };
  }
  if (node.kind === 'group') {
    for (const child of node.children) {
      const found = findEnabledFieldObject(child, id, enabled);
      if (found) {
        return found;
      }
    }
  }
  return undefined;
}
type AuthoredLivingBaseline = {
  origin: Replacement['origin'];
  branch: FieldGroupDefinition;
  props: FieldDocument['props'];
  callouts: FieldDocument['callouts'];
  mode: MainWorkspace['modes']['living'];
  scalarAggregate: string | null;
  playback: MainWorkspace['playback'];
  analysisPresetOverride: MainWorkspace['analysisPresetOverride'];
  customCodeGrants: readonly FieldCustomCodeGrant[];
};
/** A view's subject and policies, copied from `scene` (a view keeps its own contour mode). */
function quantitiesOf(scene: ViewQuantities): ViewQuantities {
  return viewQuantities(scene.subject, subjectPolicy(scene));
}
export type EffectiveScalarControls = Readonly<{
  identity: FieldGpuScalarFrameIdentity;
  queryRevision: number;
  threshold: number;
  /** The threshold swept by Breathe, as drawn; equals `threshold` with Breathe off. */
  level: number;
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
export type SlotSetup = RecipeSnapshot & Readonly<{ customCodeGrants: readonly FieldCustomCodeGrant[] }>;
export type RendererRecoverySetup = SlotSetup &
  Readonly<{
    baseline: AuthoredLivingBaseline | undefined;
    history: FieldHistory;
    selectedViews: readonly number[];
    carriedViewLoads: number;
  }>;
type DepartureCapture = Readonly<{ still: string | null; morph: boolean }>;
type SceneDeparture = {
  setup: SlotSetup;
  showing: MorphShowing;
  capture: Promise<DepartureCapture>;
  accepted: boolean;
};
type SceneGlide = {
  step: (e: number) => MorphStep;
  document: FieldDocument;
  landing: MorphStep;
  landedEdits: boolean;
  landingCameraRevision?: number;
};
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

/** How far a duplicate sits from its original, in its parent's frame. */
const duplicateOffset = { x: 0.03, y: 0.03 };
/** The Emitter and Ideal wave Add defaults share one wavelength. */
const defaultAddedWaveLength = 0.1;

type ReplacedLook = Pick<WorkspaceView, 'look' | 'lookId' | 'showPresetId'>;
type ReplacedLooks = Partial<Record<keyof MainWorkspace['modes'], ReadonlyMap<number, ReplacedLook>>>;

export class MainController {
  private readonly outputIndex = computed(
    () => new Map(descendants(this.document.value.root).map((node) => [node.id, node])),
  );
  readonly outputAvailable = (ref: FieldRef) => this.outputUnits(ref) !== undefined;
  showPresetsFor(view: WorkspaceView, reference: LookReference, sceneId?: string) {
    const object = this.outputIndex.value.get(view.subject.object);
    if (!object || this.acceptedView.workspace.experiments.active !== 'living') {
      return [];
    }
    return desktopShowPresets({
      root: this.document.value.root,
      subject: view.subject,
      object,
      available: this.outputAvailable,
      reference,
      sceneId,
    });
  }
  private comparisonWorkspace() {
    const workspace = this.workspace.value;
    return this.solo ? this.withoutSolo(workspace, this.solo) : workspace;
  }
  comparePairs(workspace = this.comparisonWorkspace()) {
    if (
      workspace.experiments.active !== 'living' ||
      this.acceptedView.workspace.experiments.active !== 'living' ||
      this.replacementPending.value ||
      this.commands.replacementQueued
    ) {
      return [];
    }
    const targets = activeViews(workspace).filter(({ id }) => this.viewSelection.includes(id));
    if (targets.length > 2) {
      return [];
    }
    const document = this.document.value;
    const provenance = this.acceptedView.workspace.modes.living.provenance;
    const sceneId = provenance.kind === 'preset' ? provenance.id : undefined;
    const reference = sceneLookReference(
      sceneId ?? 'droplets',
      provenance.kind === 'preset' ? provenance.seed : 17,
    );
    const objectById = (id: string) => this.outputIndex.value.get(id);
    const context = (view: WorkspaceView) => {
      const subject = view.subject;
      const object = objectById(subject.object);
      return (
        object && {
          root: document.root,
          subject,
          object,
          available: this.outputAvailable,
          reference,
          sceneId,
        }
      );
    };
    const first = context(targets[0]);
    const second = targets[1] ? context(targets[1]) : first;
    return first && second
      ? desktopComparePairs(document, workspace.experiments.living, first, second, objectById)
      : [];
  }
  inspectedSetup(id: string, emitter?: string) {
    const { document, workspace } = this.acceptedView;
    const { root } = document;
    const { active, living } = workspace.experiments;
    const branch = root.children.find((node) => node.id === living);
    const found =
      active === 'living' && branch && id !== living && findEnabledFieldObject(branch, id, root.enabled);
    if (!found || !found.enabled) {
      return;
    }
    const target = found.node;
    if (target.kind === 'grid') {
      if (target.grid.solver === 'wave') {
        const overview = waveSetupOverview(root, target, emitter);
        return {
          object: id,
          choices: overview.choices,
          applied: overview.applied,
          emitters: overview.emitters,
          otherEmitter:
            target.setupBoundTargetId !== undefined && target.setupBoundTargetId !== overview.emitter?.id,
        };
      }
      if (target.grid.solver === 'quantum') {
        const { choices, applied } = quantumSetupOverview(document, target);
        return { object: id, choices, applied };
      }
      const choices = gridSetupChoices(target.grid);
      return choices.length
        ? { object: id, choices, applied: choices.find((choice) => choice.id === target.setupPresetId) }
        : undefined;
    }
    const analytic = analyticSetupOverview(root, living, id);
    if (analytic) {
      return {
        object: analytic.anchor.id,
        choices: analytic.choices,
        applied: analytic.applied,
      };
    }
    const gravity = gravitySetupChoices(root, living, id);
    if (gravity) {
      return { object: id, choices: gravity.choices, applied: gravity.setup };
    }
    const group = scalarSetupTarget(root, target);
    const motion = group && fieldGroupMemberMotion(root, id);
    if (group && motion) {
      return {
        object: id,
        choices: desktopPresetFamilies.scalar.setups,
        applied: scalarSetupBaseline(group, motion),
      };
    }
  }
  applyComparePair(id: string): boolean {
    const workspace = this.comparisonWorkspace();
    const pair = this.comparePairs(workspace).find((choice) => choice.id === id);
    if (!pair) {
      return false;
    }
    const [first, second] = this.viewSelection;
    const added = second === undefined ? withAddedView(workspace, first) : undefined;
    const other = second ?? added?.id;
    if (other === undefined) {
      return false;
    }
    let next = added?.workspace ?? workspace;
    if (added) {
      next = withArtContourMode(next, [other], activeView(workspace, first)?.contourMode ?? 'field');
    }
    for (const [target, { subject, preset }] of [
      [first, pair.a],
      [other, pair.b],
    ] as const) {
      next = withSelectedOutput(next, [target], subject);
      next = withViewLook(next, [target], preset.look, preset.lookId, preset.key);
    }
    batch(() => {
      this.dropSolo();
      this.replaceViewLooks(workspace, next);
      this.selectViews([first, other]);
    });
    return true;
  }
  readonly hasWetShoreline = (ref: FieldRef) => hasWetShoreline(this.outputIndex.value, ref);
  readonly hasGasInlet = (ref: FieldRef) => {
    const object = this.outputIndex.value.get(ref.object);
    return kindOf(ref) === 'vector' && object?.kind === 'grid' && gasInflows(object.grid);
  };
  readonly document;
  readonly workspace;
  private readonly labels = new ValueLabelCoordinator({
    ...this.observationHost(),
    presented: (view) => this.presentedScene(view),
    effectiveStatistics: (view, output) => this.getQuantityControls(view, output)?.statistics,
    analysisCells: () => clampDisplay(this.display.value, this.maxAnalysisCells.value).analysisCells,
    replacementOutstanding: () => this.commands.replacementQueued || this.replacementPending.value,
    probeReading: () => this.probes.reading,
    captureProbes: () => {
      void this.captureLensFocus();
      void this.probes.capture();
    },
  });
  private readonly probes = new ProbeCoordinator({
    ...this.observationHost(),
    available: () => this.available.value,
    replacementPending: () => this.replacementPending.value,
    pumping: () => this.draining,
    valueLabelsReading: () => this.labels.reading,
    captureValueLabels: () => {
      void this.captureLensFocus();
      void this.labels.captureLabels();
    },
  });
  readonly committed = signal<FieldSessionCommit | null>(null);
  readonly effectiveControls = signal<ReadonlyMap<string, EffectiveScalarControls>>(new Map());
  readonly cell = this.probes.cell;
  readonly error = signal('');
  readonly customTimeoutSourceId = signal<string | null>(null);
  readonly gridSizeRefusal = signal<GridSizeRefusal | null>(null);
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
  /** The device's cap on the analysis grid; unbounded until the session reports it. */
  readonly maxAnalysisCells = signal(Infinity);
  /** The density each view's analysis grid is drawn at, per view; below its Grid density when the budget coarsened it. */
  readonly drawnSamples = signal<ReadonlyMap<number, number>>(new Map());
  /** How the canvas is configured now; undefined until the session first says. */
  readonly output = signal<OutputReport | undefined>(undefined);
  /** Grids whose values ran away and stopped, by id, until Restart, a scene load or the grid's removal; the notice offers Restart. */
  readonly haltedGrids = signal<ReadonlySet<string>>(new Set());
  /** Grid ids whose Restart waits for the next pass. */
  private readonly pendingGridRestarts = new Set<string>();
  private pendingRestartTime = false;
  /** Objects a canvas drag holds, and released velocities the next advance sets (fx-oi6xf): running state only. */
  private heldObjects: readonly string[] = [];
  private pendingLaunch: Record<string, Readonly<{ x: number; y: number }>> = {};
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
  /** The incoming workspace while its actual replacement program is compiling. */
  readonly preparingReplacement = signal<MainWorkspace | null>(null);
  /** The canvas over the stage that holds the old picture while a replacement dissolves in; the explorer mounts it. */
  morphOverlay: HTMLCanvasElement | undefined;
  /** The explorer supplies the displayed pane and receives the outgoing setup after a replacement commits. */
  slotSurface: (() => FieldSurfaceId) | undefined;
  morphPanes: (() => FieldCapturePanes | undefined) | undefined;
  onLeave: ((setup: SlotSetup, still: Promise<string | null>) => void) | undefined;
  /** What the outstanding replacements leave, captured by the first of them: the setup and its still for the back
   * slot, and what is showing for the glide. */
  private leaving: SceneDeparture | undefined;
  /**
   * The dissolve in progress: from the capture to the end of the fade. `accepted` once its scene is committed.
   * `glide` runs beneath it (fx-kngk2): paired objects travel from where they showed to the target's places while the
   * scene clock holds. The target is the accepted document; `document.value` and the camera are intermediates until
   * the glide finishes.
   */
  private fade:
    | {
        revision: number;
        accepted: boolean;
        running: boolean;
        frame?: number;
        glide?: SceneGlide;
      }
    | undefined;
  /** The authored destination survives the fade until the final edit and camera are accepted. */
  private acceptedGlide: SceneGlide | undefined;
  /** The source type a click on a view will place (armed by picking a type in Add); runtime-only, never in history. */
  readonly placement = signal<string | { prop: DecorKind } | null>(null);
  readonly selectedProp = signal<string | null>(null);
  /** A tree keyboard selection keeps focus in the drawer. The stage still offers its edit anchor. */
  readonly keyboardInspectedObject = signal<string | undefined>(undefined);
  /** The soloed object's name while S shows only its field (fx-7pag4); runtime-only like ripples. */
  readonly soloName = signal<string | null>(null);
  private solo: {
    output: FieldRef;
    originals: ReadonlyMap<number, ViewQuantities>;
    inspectedCell: ModeWorkspace['inspectedCell'];
  } | null = null;
  /** Solo belongs to the workspace that carried it, even after a newer intent ends it. */
  private readonly workspaceSolos = new WeakMap<MainWorkspace, NonNullable<MainController['solo']>>();
  readonly mutateStatus = signal('');
  /** Mutate's Amount in percent (5 to 100); a view setting, never in history or a recipe. */
  readonly mutateAmount = signal<number>(mutateAmountPercent.default);
  private readonly pendingMutate = signal<{ seed: number } | null>(null);
  readonly pointReading = this.probes.pointReading;
  readonly pointReadings = this.probes.pointReadings;
  readonly cursorValue = this.probes.cursorValue;
  readonly lineReading = this.probes.lineReading;
  readonly lensReadings = signal<ReadonlyMap<number, FieldLensFocusObservation>>(new Map());
  private lensReadingPending = false;
  private readonly lensAttempts = new Map<
    number,
    Readonly<{
      region: string;
      generation: FieldLensFocusObservation['generation'];
      time: number;
      playing: boolean;
    }>
  >();
  readonly pointHistory = this.probes.pointHistory;
  readonly pointContributions = this.probes.pointContributions;
  readonly valueLabels = this.labels.labels;
  readonly valueLabelCapture = this.labels.captureStamp;
  readonly presentedScenes = signal<ReadonlyMap<FieldSurfaceId, PresentedFieldScene>>(new Map());
  /**
   * Selected view ids, explorer state never saved or in history; read it through `viewSelection`, which keeps
   * only the active mode's views and falls back to A.
   */
  private readonly selectedViews = signal<readonly number[]>([0]);
  private readonly replacedLooks = signal<ReplacedLooks>({});
  private acceptedReplacedLooks: ReplacedLooks = {};
  private readonly pendingReplacedLooks = new Map<number, ReplacedLooks>();
  /** Counts scene loads that set carried views; the stage layout returns to the grid on each (fx-4jjjf). */
  readonly carriedViewLoads = signal(0);
  private readonly viewOwners = new Map<FieldSurfaceId, { synchronizeRaster: () => void }>();
  private initialViewAdopted = false;
  private viewChanges: Promise<unknown> = Promise.resolve();
  private readonly history: FieldHistory;
  private readonly historyRevision = signal(0);
  private propertyGesture: PropertyGesture | undefined;
  private readonly gestures: PropertyGestureRecorder;
  /** A finished edit is waiting to re-fit Auto's memory to the field; it runs once no gesture is open. */
  private autoSnapDue = false;
  /** Scalar channels Fit colors now asked to re-fit. */
  private readonly autoSnapChannels = new Set<string>();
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
  readonly rendererRecovery = signal<Promise<RendererRecoverySetup> | null>(null);
  private readonly session: FieldSession;
  private lookPreview: FieldLookPreview | undefined;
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
  /**
   * The command whose shaders are compiling: the queued edit batch, the history request, the replacement or the
   * workspace. The scene keeps advancing and drawing as it is; the command commits in the first pass after they are
   * ready, or fails with the error that refused them.
   */
  private compiling:
    | ({ done: boolean; error?: unknown } & (
        | { edits: readonly PendingEdit[] }
        | { history: PendingHistory }
        | { replacement: Replacement }
        | { workspace: true }
      ))
    | undefined;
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
    initial: RecipeSnapshot | RendererRecoverySetup = initialMainRecipe(),
    displayStorage: DisplayStorage | undefined = browserStorage(),
  ) {
    const recovery = 'history' in initial ? initial : undefined;
    this.history = recovery?.history.copy() ?? new FieldHistory();
    this.gestures = new PropertyGestureRecorder({
      history: this.history,
      permissions: () => this.activatedCustomCode.value,
      recorded: () => this.historyRevision.value++,
      finished: () => (this.autoSnapDue = true),
    });
    if (recovery) {
      this.selectedViews.value = recovery.selectedViews;
      this.carriedViewLoads.value = recovery.carriedViewLoads;
    }
    this.displayStorage = displayStorage;
    this.display = signal(loadDisplay(displayStorage));
    this.fastForward = signal(loadFastForward(displayStorage));
    this.document = signal(initial.document);
    this.workspace = signal(initial.workspace);
    this.acceptedWorkspace = initial.workspace;
    const session = (this.session = new FieldSession(canvas, {
      readLookPreview: () => this.lookPreview,
      onEvent: (event) => {
        if (this.disposed || this.terminalError) {
          return;
        }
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
        } else if (event.kind === 'analysis-grid') {
          this.drawnSamples.value = event.drawnSamples;
        } else if (event.kind === 'grid-halted') {
          this.haltedGrids.value = new Set([...this.haltedGrids.value, event.id]);
        } else if (event.kind === 'context-lost') {
          this.retireGateway(new Error(event.failure.message), event.cause);
        } else if (event.kind === 'error') {
          if (event.failure.sourceId) {
            this.customTimeoutSourceId.value = event.failure.sourceId;
          }
          this.retireGateway(new Error(event.failure.message));
        }
      },
    }));
    session.setDisplay(this.display.value);
    const initialRevision = this.workspaceRevision;
    this.ready = (async () => {
      try {
        const capabilities = await session.ready;
        if (this.terminalError) {
          throw this.terminalError;
        }
        this.gpuTimingSupported.value = capabilities.gpuTimingSupported === true;
        this.gpuTimingWithheld.value = capabilities.gpuTimingWithheld === true;
        this.maxAnalysisCells.value = capabilities.maxAnalysisCells;
        const result = await session.replace(
          initial.document,
          initial.workspace,
          false,
          recovery?.customCodeGrants,
        );
        if (this.disposed) {
          return;
        }
        this.assertExecutionOpen();
        if (recovery) {
          this.recordCustomActivation(initial.document, true, false, [], recovery.customCodeGrants);
        }
        this.accept(result, initial.document, initial.workspace, initialRevision);
        if (recovery) {
          this.authoredLivingBaseline = recovery.baseline;
        } else {
          this.captureAuthoredLivingBaseline(
            initial.document,
            initial.workspace,
            initial.workspace.modes.living.provenance.kind === 'preset' ? 'preset' : 'file',
          );
        }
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
    const workspace = this.workspace.value;
    this.workspace.value = this.withWorkspaceSolo(workspace, {
      ...workspace,
      playback: { ...workspace.playback, playing: false },
    });
    this.workspaceRevision++;
    this.pendingSeconds = 0;
    this.labels.reconcile();
  }
  private observationHost() {
    return {
      workspace: () => this.workspace.value,
      acceptedWorkspace: () => this.acceptedWorkspace,
      outputAvailable: this.outputAvailable,
      commit: () => this.committed.value,
      observationsAdmitted: () => !this.lensReadingPending && this.observationsAdmitted(),
      disposed: () => this.disposed || this.terminalError !== undefined,
      policyRevision: (view: number, output: FieldRef) =>
        this.scalarPolicyRevisions.get(this.channel(view, output)) ?? 0,
      observe: (spec: FieldSessionObserveSpec) =>
        this.session.observe(spec, this.committed.value?.generation.document ?? -1),
      recordReadback: (kind: string, milliseconds: number | undefined, time: number) =>
        this.recordReadback(kind, milliseconds, time),
      reportFailure: (message: string, status: string) => this.reportFailure(message, status),
    };
  }
  private reportFailure(message: string, status: string) {
    if (this.disposed || this.terminalError) {
      return;
    }
    this.error.value = message;
    this.status.value = status;
  }
  private async captureLensFocus() {
    if (
      !this.observationsAdmitted() ||
      this.lensReadingPending ||
      this.probes.reading ||
      this.labels.reading
    ) {
      return;
    }
    const commit = this.committed.peek();
    if (!commit) {
      return;
    }
    const views = this.presentedScenes.peek();
    for (const view of this.lensAttempts.keys()) {
      if (!views.get(view)?.submitted.lensFocus) {
        this.lensAttempts.delete(view);
      }
    }
    for (const [view, scene] of views) {
      const basis = scene.submitted.lensFocus;
      if (
        !basis ||
        scene.commit.generation.update !== commit.generation.update ||
        scene.commit.generation.document !== commit.generation.document
      ) {
        continue;
      }
      const previous = this.lensAttempts.get(view);
      if (
        previous?.region === basis.region &&
        previous.generation.document === commit.generation.document &&
        ((previous.generation.update === commit.generation.update &&
          previous.playing === scene.workspace.playback.playing) ||
          (scene.workspace.playback.playing &&
            commit.time >= previous.time &&
            commit.time - previous.time < 0.16))
      ) {
        continue;
      }
      this.lensAttempts.set(view, {
        region: basis.region,
        time: commit.time,
        generation: commit.generation,
        playing: scene.workspace.playback.playing,
      });
      this.lensReadingPending = true;
      try {
        const reading = await this.session.observeLensFocus(view, commit.generation.document);
        if (!this.disposed && !this.terminalError) {
          const accepted = this.presentedScenes.peek().get(view);
          const next = new Map(this.lensReadings.peek());
          if (
            reading &&
            accepted?.submitted.lensFocus?.region === reading.region &&
            accepted.commit.generation.document === reading.generation.document
          ) {
            next.set(view, reading);
          } else {
            next.delete(view);
          }
          this.lensReadings.value = next;
        }
      } catch (error) {
        if (error instanceof FieldSessionError && error.code === 'busy') {
          this.lensAttempts.delete(view);
          return;
        }
        if (!(error instanceof FieldSessionError) || error.code !== 'stale-basis') {
          this.reportFailure(error instanceof Error ? error.message : String(error), 'Focus unavailable');
        }
      } finally {
        this.lensReadingPending = false;
        if (!this.disposed && !this.terminalError) {
          void this.probes.capture();
          void this.labels.captureLabels();
        }
      }
      // Paused panes have no next simulation tick. Give another pane a turn if the other readers have no work.
      void this.captureLensFocus();
      break;
    }
  }
  private recordReadback(kind: string, milliseconds: number | undefined, time: number) {
    if (!this.disposed && !this.terminalError && milliseconds !== undefined) {
      this.lastReadback.value = { kind, milliseconds, time };
    }
  }
  setDisplay(next: DisplaySettings): void {
    if (this.disposed || this.terminalError) {
      return;
    }
    const display = clampDisplay(next, this.maxAnalysisCells.value);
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
  /** The Speed the scene runs at now: a boost's, else the Speed setting. */
  get speed(): number {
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
  private retireGateway(error: unknown, cause?: 'device-lost' | 'context-error') {
    if (this.terminalError) {
      return;
    }
    this.terminalError = error instanceof Error ? error : new Error(String(error));
    const terminalError = this.terminalError;
    batch(() => {
      if (cause === 'device-lost' && this.committed.peek()) {
        const recovery = this.captureRendererRecovery();
        this.rendererRecovery.value = recovery;
        void recovery.catch(() => undefined);
        this.commands.takeReplacement();
        this.commands.setRunningReplacement(undefined);
        this.replacementPending.value = false;
        this.leaving = undefined;
        this.endFade();
      }
      this.gpuTimingSupported.value = false;
      this.gpuTimingWithheld.value = false;
      this.gpuProfiling.value = false;
      this.available.value = false;
      this.rejectPendingEdits(terminalError);
      this.reportError(terminalError);
      this.status.value = cause ? 'GPU unavailable' : 'Execution unavailable';
    });
  }
  private assertExecutionOpen() {
    if (this.terminalError || this.disposed) {
      throw this.terminalError ?? new Error('Controller is disposed');
    }
  }
  private async captureRendererRecovery(): Promise<RendererRecoverySetup> {
    const glide = this.acceptedGlide;
    const document =
      glide && !glide.landedEdits
        ? applyFieldEdits(this.document.peek(), glide.landing.operations).document
        : this.document.peek();
    const solo = this.workspaceSolos.get(this.acceptedWorkspace);
    const accepted = solo ? this.withoutSolo(this.acceptedWorkspace, solo) : this.acceptedWorkspace;
    const workspace: MainWorkspace = {
      ...accepted,
      camera:
        glide &&
        (glide.landingCameraRevision === undefined ||
          this.acceptedWorkspaceRevision < glide.landingCameraRevision)
          ? glide.landing.camera
          : accepted.camera,
      playback: { ...accepted.playback, playing: false },
      probes: { ...accepted.probes, recording: false },
      tool: 'pan',
    };
    const baseline = this.authoredLivingBaseline;
    const customCodeGrants = this.activatedGrants(document);
    const selectedViews = this.selectedViews.peek();
    const carriedViewLoads = this.carriedViewLoads.peek();
    this.propertyGesture = undefined;
    this.gestures.finish();
    const paint = this.paint;
    if (paint) {
      paint.finishing = true;
      await paint.controller?.sealAcceptedPrefix();
      this.paint = undefined;
      this.painting.value = false;
    }
    return {
      document,
      workspace,
      customCodeGrants,
      baseline,
      history: this.history.copy(),
      selectedViews,
      carriedViewLoads,
    };
  }
  private updateWorkspace(next: MainWorkspace) {
    this.lookPreview = undefined;
    const previous = this.workspace.value;
    if (this.probes.recordedPointMoved(previous.probes, next.probes)) {
      this.queueRecordingReset();
    }
    this.captureScalarPolicyChanges(this.workspace.value, next);
    if (this.propertyGesture && this.propertyGesture.scope !== next.experiments.active) {
      this.endPropertyGesture();
    }
    this.probes.noteInspectionIntent(this.workspace.value, next);
    if (next.tool !== previous.tool || next.experiments.active !== previous.experiments.active) {
      this.placement.value = null;
    }
    if (next.experiments.active !== previous.experiments.active || next.selection.length > 0) {
      this.selectedProp.value = null;
    }
    if (this.solo) {
      this.workspaceSolos.set(next, this.solo);
    }
    this.workspace.value = next;
    this.workspaceRevision++;
    this.labels.reconcile();
    this.probes.reconcile();
  }
  setWorkspace(next: MainWorkspace) {
    this.updateWorkspace(next);
  }
  get soloObject(): string | undefined {
    return this.solo?.output.object;
  }

  /** Shows only `output` in the selected views until `endSolo`; it is never in history or a saved recipe. */
  startSolo(output: FieldRef, name: string) {
    this.endSolo();
    const w = this.workspace.value,
      views = this.viewSelection,
      originals = new Map<number, ViewQuantities>();
    for (const id of views) {
      const view = activeView(w, id);
      if (view) {
        originals.set(id, quantitiesOf(view));
      }
    }
    this.solo = { output, originals, inspectedCell: w.modes[w.experiments.active].inspectedCell };
    this.soloName.value = name;
    this.updateView(withSelectedOutput(w, views, output));
  }
  /** Returns every soloed view to the output it had. */
  endSolo() {
    const solo = this.solo;
    if (!solo) {
      return;
    }
    this.solo = null;
    this.soloName.value = null;
    this.updateView(this.withoutSolo(this.workspace.value, solo));
  }
  /** Ends the solo without restoring: the workspace is being replaced as a whole. */
  private dropSolo() {
    this.solo = null;
    this.soloName.value = null;
  }
  private withoutSolo(w: MainWorkspace, solo: NonNullable<MainController['solo']>): MainWorkspace {
    const active = w.experiments.active,
      mode = w.modes[active];
    // The subject and its policy go back; a view the user pointed elsewhere keeps their choice.
    const views = mode.views.map((view) => {
      const original = solo.originals.get(view.id);
      return original && fieldRefKey(view.subject) === fieldRefKey(solo.output)
        ? { ...view, ...original }
        : view;
    });
    const inspectedCell =
      mode.inspectedCell === null &&
      solo.inspectedCell &&
      views.some((v) => v.id === solo.inspectedCell?.view)
        ? solo.inspectedCell
        : mode.inspectedCell;
    return { ...w, modes: { ...w.modes, [active]: { ...mode, views, inspectedCell } } };
  }
  private withWorkspaceSolo(from: MainWorkspace, to: MainWorkspace): MainWorkspace {
    const solo = this.workspaceSolos.get(from);
    if (solo) {
      this.workspaceSolos.set(to, solo);
    }
    return to;
  }
  /** The active mode's scalar channel of a view showing `output`. */
  private channel(view: number, output: FieldRef): string {
    return scalarChannelKey(this.workspace.value.experiments.active, view, output);
  }
  /** The selected views of the active mode, in view order; A when none of them is still there. */
  get viewSelection(): readonly number[] {
    const views = activeViews(this.workspace.value),
      selected = views.filter((view) => this.selectedViews.value.includes(view.id)).map((view) => view.id);
    return selected.length ? selected : [views[0].id];
  }
  selectViews(views: readonly number[]) {
    this.lookPreview = undefined;
    this.selectedViews.value = [...views];
  }
  previewLook = (preview?: FieldLookPreview) => {
    this.lookPreview =
      this.workspaceRevision === this.acceptedWorkspaceRevision && !this.replacementPending.value
        ? preview
        : undefined;
  };
  /** Each targeted scalar view's policy becomes `edit` of the policy it shows (fx-94gme: whatever its output). */
  private editShownPolicies(
    views: readonly number[],
    edit: (shown: ScalarPolicy) => ScalarPolicy,
    quantity?: FieldRef,
  ) {
    const display = this.displayWorkspace;
    const workspace = this.workspace.value,
      active = workspace.experiments.active,
      mode = workspace.modes[active],
      next = quantity
        ? {
            ...workspace,
            modes: {
              ...workspace.modes,
              [active]: {
                ...mode,
                views: mode.views.map((view) => {
                  if (!views.includes(view.id)) {
                    return view;
                  }
                  const target = viewScalars(view, this.outputAvailable).find(
                    (ref) => fieldRefKey(ref) === fieldRefKey(quantity),
                  );
                  if (!target) {
                    return view;
                  }
                  const shown = activeView(display, view.id),
                    policy = policyOf(shown ?? view, target);
                  return withPolicy(view, target, edit(policy));
                }),
              },
            },
          }
        : {
            ...workspace,
            modes: {
              ...workspace.modes,
              [active]: {
                ...mode,
                views: mode.views.map((view) => {
                  if (!views.includes(view.id) || kindOf(view.subject) !== 'scalar') {
                    return view;
                  }
                  const shown = activeView(display, view.id),
                    policy = policyOf(shown ?? view, view.subject);
                  return withPolicy(view, view.subject, edit(policy));
                }),
              },
            },
          };
    if (next !== this.workspace.value) {
      this.updateWorkspace(next);
    }
  }
  /** Dragging freezes level and range at what's shown; a typed range widens just enough to hold the level (fx-m11pm). */
  setScalarThreshold(views: readonly number[], threshold: number, quantity?: FieldRef) {
    this.editShownPolicies(
      views,
      (shown) => ({
        ...shown,
        threshold,
        bounds:
          shown.rangeMode === 'manual'
            ? { min: Math.min(shown.bounds.min, threshold), max: Math.max(shown.bounds.max, threshold) }
            : { ...shown.bounds },
        rangeMode: 'manual',
        autoThreshold: false,
      }),
      quantity,
    );
  }
  /** A typed range keeps Auto level; the GPU clamps the level into it. */
  setScalarBounds(
    views: readonly number[],
    bounds: Readonly<{ min: number; max: number }>,
    quantity?: FieldRef,
  ) {
    this.editShownPolicies(
      views,
      (shown) => ({
        ...shown,
        bounds: { ...bounds },
        threshold: Math.max(bounds.min, Math.min(bounds.max, shown.threshold)),
        rangeMode: 'manual',
      }),
      quantity,
    );
  }
  /** Snapshot each selected quantity's current observed range into manual bounds, leaving Auto level independent. */
  private fitCurrentScalarRanges(views: readonly number[], quantity?: FieldRef) {
    if (this.fitCurrentRangeUnavailable(views, quantity)) {
      return;
    }
    for (const id of views) {
      const view = activeView(this.workspace.value, id),
        output = quantity
          ? view &&
            viewScalars(view, this.outputAvailable).find((ref) => fieldRefKey(ref) === fieldRefKey(quantity))
          : view && kindOf(view.subject) === 'scalar'
            ? view.subject
            : undefined;
      if (!view || !output || kindOf(output) !== 'scalar') {
        continue;
      }
      const statistics = this.getQuantityControls(id, output)?.statistics;
      if (
        !statistics?.available ||
        statistics.validCount === 0 ||
        statistics.min === undefined ||
        statistics.max === undefined ||
        !Number.isFinite(statistics.min) ||
        !Number.isFinite(statistics.max) ||
        statistics.min > statistics.max
      ) {
        continue;
      }
      const span = statistics.max - statistics.min,
        padding = span > 0 ? span * 0.1 : Math.abs(statistics.min) * 0.1 || 1;
      this.setScalarBounds([id], { min: statistics.min - padding, max: statistics.max + padding }, quantity);
    }
  }
  /**
   * What the workspace holds: every Threshold edit stores the values shown, so nothing waits on the GPU. A
   * scene load sets the workspace at once but the document at commit, so the newest replacement's wins.
   */
  snapshotForRecipe(): RecipeSnapshot {
    const glide = this.fade?.glide,
      workspace = this.solo ? this.withoutSolo(this.workspace.value, this.solo) : this.workspace.value;
    // Mid-glide the target is what is saved or pinned, not the intermediate on screen.
    return {
      document: glide?.document ?? this.commands.latestReplacement?.document ?? this.document.value,
      workspace: glide ? { ...workspace, camera: glide.landing.camera } : workspace,
    };
  }
  /** What a snapshot slot pins: the recipe snapshot and the custom code already activated in it. */
  slotSetup(): SlotSetup {
    const snapshot = this.snapshotForRecipe();
    return { ...snapshot, customCodeGrants: this.activatedGrants(snapshot.document) };
  }
  private captureMatchesSetup({ document, workspace, submitted }: FieldCaptureView, setup: RecipeSnapshot) {
    const expected = activeView(setup.workspace, submitted.surface);
    return (
      workspace.experiments.active === setup.workspace.experiments.active &&
      sameCompositionValue(submitted.camera, setup.workspace.camera) &&
      expected !== undefined &&
      sameCompositionValue(activeView(workspace, submitted.surface), copyWorkspaceView(expected)) &&
      sameCompositionValue(document, setup.document)
    );
  }
  private captureMatches(
    basis: FieldCaptureView,
    setup: RecipeSnapshot,
    pane: FieldSubmittedView | undefined,
  ) {
    const { submitted } = basis;
    return (
      pane !== undefined &&
      submitted.revision === pane.revision &&
      sameCompositionValue(submitted.raster, pane.raster) &&
      submitted.generation.document === pane.generation.document &&
      this.captureMatchesSetup(basis, setup)
    );
  }
  private captureSlotPane(setup: SlotSetup, surface: FieldSurfaceId): Promise<string | null> {
    const overlay = document.createElement('canvas');
    const reading = this.lineReading.peek();
    const matchingReading = reading && matchesLineReading(setup.workspace, reading) ? reading : undefined;
    const focus = this.lensReadings.peek().get(surface);
    return this.session
      .captureNextDraw(overlay, {
        surface,
        // The session protects this draw's pane revision. The previous presentation can still have the
        // raster from before a layout change even though the saved view and camera are already current.
        accept: (basis) => this.captureMatchesSetup(basis, setup),
        compose: (context, basis) => paintCapturedPresentation(context, basis, matchingReading, focus),
      })
      .then(
        (captured) => (captured ? captureCanvas(overlay) : null),
        () => null,
      );
  }
  captureSlotStill(setup: SlotSetup, surface: FieldSurfaceId): Promise<string | null> {
    if (!this.committed.value || this.replacementPending.value) {
      return Promise.resolve(null);
    }
    this.viewOwners.get(surface)?.synchronizeRaster();
    return this.captureSlotPane(setup, surface);
  }
  /** The activated custom code that `document` still holds unchanged, optionally only for the ids given. */
  private activatedGrants(document: FieldDocument, ids?: ReadonlySet<string>): FieldCustomCodeGrant[] {
    return [...this.activatedCustomCode.value].flatMap(([id, code]) =>
      (!ids || ids.has(id)) && findCustomCode(document, id) === code ? [{ id, code }] : [],
    );
  }
  get displayWorkspace(): MainWorkspace {
    const workspace = this.workspace.value;
    if (!this.committed.value) {
      return workspace;
    }
    const active = workspace.experiments.active,
      mode = workspace.modes[active];
    const views = mode.views.map((view) => {
      let displayed = view;
      for (const quantity of viewScalars(view, this.outputAvailable)) {
        const effective = this.getQuantityControls(view.id, quantity);
        const policy = policyOf(view, quantity);
        if (!effective || (!policy.autoThreshold && policy.rangeMode !== 'auto')) {
          continue;
        }
        displayed = withPolicy(displayed, quantity, {
          ...policy,
          threshold: effective.threshold,
          ...(policy.rangeMode === 'auto' ? { bounds: effective.bounds } : {}),
        });
      }
      return displayed;
    });
    return views.every((view, index) => view === mode.views[index])
      ? workspace
      : { ...workspace, modes: { ...workspace.modes, [active]: { ...mode, views } } };
  }
  /**
   * What the dock, Observed line and value labels show: the view's last controls, kept across edits while the
   * lattice matches. A read takes a GPU round trip (about 107 ms in Firefox), so without this each edit would
   * blank the Observed line and drop the display back to the stored values. Only what Auto owns is taken for
   * the policy (`displayWorkspace`), so a stale read of a frozen value is never shown.
   */
  getDisplayControls(id: number): EffectiveScalarControls | undefined {
    const view = activeView(this.workspace.value, id);
    return view && kindOf(view.subject) === 'scalar' ? this.getQuantityControls(id, view.subject) : undefined;
  }
  /** `getDisplayControls` for any scalar quantity view `id` draws: its channel's last controls (the legend's ranges). */
  getQuantityControls(id: number, output: FieldRef): EffectiveScalarControls | undefined {
    const workspace = this.workspace.value,
      view = activeView(workspace, id),
      publication = this.committed.value;
    if (!view || !publication) {
      return undefined;
    }
    const grid = viewGridKey(workspace, view),
      effective = this.effectiveControls.value.get(this.channel(id, output)),
      descriptor = publication.outputs.find(
        (entry) => entry.grid === grid && fieldRefKey(entry.descriptor.ref) === fieldRefKey(output),
      )?.descriptor;
    return effective &&
      descriptor &&
      effective.identity.generation.session === publication.generation.session &&
      effective.identity.latticeId === descriptor.lattice.id
      ? effective
      : undefined;
  }
  /** Whether Fit current range has measurements from the currently accepted document for every target. */
  fitCurrentRangeUnavailable(views: readonly number[], quantity?: FieldRef): string | null {
    if (this.replacementPending.value || this.commands.replacementQueued) {
      return 'Waiting for the scene replacement to finish.';
    }
    const publication = this.committed.value;
    let targets = 0;
    for (const id of views) {
      const view = activeView(this.workspace.value, id),
        output = quantity
          ? view &&
            viewScalars(view, this.outputAvailable).find((ref) => fieldRefKey(ref) === fieldRefKey(quantity))
          : view && kindOf(view.subject) === 'scalar'
            ? view.subject
            : undefined;
      if (!view || !output || kindOf(output) !== 'scalar') {
        continue;
      }
      targets++;
      const controls = this.getQuantityControls(id, output),
        statistics = controls?.statistics;
      if (
        !publication ||
        !controls ||
        controls.identity.generation.session !== publication.generation.session ||
        controls.identity.generation.document !== publication.generation.document ||
        controls.identity.channel !== this.channel(id, output) ||
        fieldRefKey(controls.identity.output) !== fieldRefKey(output)
      ) {
        return 'Waiting for current field observations.';
      }
      if (
        !statistics?.available ||
        statistics.validCount === 0 ||
        statistics.min === undefined ||
        statistics.max === undefined ||
        !Number.isFinite(statistics.min) ||
        !Number.isFinite(statistics.max) ||
        statistics.min > statistics.max
      ) {
        return 'Current field values are unavailable to fit.';
      }
    }
    return targets ? null : 'Fit current range needs a scalar quantity.';
  }
  /** The policies of the scalar quantities the session evaluates, keyed by channel. */
  private policyChannels(workspace: MainWorkspace): ReadonlyMap<string, ScalarPolicy> {
    const active = workspace.experiments.active;
    return new Map(
      workspace.modes[active].views.flatMap((view) =>
        viewScalarPolicyQuantities(view, this.outputAvailable).map(
          (ref) => [scalarChannelKey(active, view.id, ref), policyOf(view, ref)] as const,
        ),
      ),
    );
  }
  private captureScalarPolicyChanges(previous: MainWorkspace, next: MainWorkspace) {
    const prior = this.policyChannels(previous),
      current = this.policyChannels(next);
    for (const key of this.pendingScalarPolicies.keys()) {
      if (!current.has(key)) {
        this.pendingScalarPolicies.delete(key);
        this.sentScalarPolicies.delete(key);
      }
    }
    // Drop controls for quantities the view stops evaluating. A mode switch keeps them for the return.
    if (previous.experiments.active === next.experiments.active) {
      const gone = [...prior.keys()].filter((key) => !current.has(key));
      if (gone.some((key) => this.effectiveControls.value.has(key))) {
        const kept = new Map(this.effectiveControls.value);
        gone.forEach((key) => kept.delete(key));
        this.effectiveControls.value = kept;
      }
      for (const key of gone) {
        this.executedScalarOutputs.delete(key);
      }
    }
    for (const [key, policy] of current) {
      const before = prior.get(key);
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
  /**
   * The pending updates for a command that leaves the session on `dispatched`. The session rejects an update for a
   * channel its workspace lacks, so one `dispatched` doesn't have yet (an edit sent on the accepted workspace right
   * after Add view, fx-463rp) waits for the follow-up workspace.
   */
  private scalarPolicyUpdatesForDispatch(dispatched: MainWorkspace): readonly FieldScalarPolicyUpdate[] {
    const updates: FieldScalarPolicyUpdate[] = [];
    const current = this.policyChannels(this.workspace.value),
      target = this.policyChannels(dispatched);
    for (const [key, pending] of this.pendingScalarPolicies) {
      if (!current.has(key) || !target.has(key)) {
        continue;
      }
      const update: FieldScalarPolicyUpdate = {
        channel: key,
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
    const key = identity.channel,
      publication = this.committed.value;
    const executed = this.executedScalarOutputs.get(key),
      latticeId = executed?.latticeId;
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
      level: observation.effective.level,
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
    const key = identity.channel,
      publication = this.committed.value;
    const executed = this.executedScalarOutputs.get(key),
      latticeId = executed?.latticeId;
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
    this.updateWorkspace(withEligibleLineProbe({ ...this.workspace.value, probes }));
  }
  removeProbe(role: 'point' | 'line', surface?: FieldSurfaceId): void {
    const probes = this.workspace.value.probes;
    const probe = probes[role];
    if (probe && (surface === undefined || probe.view === surface)) {
      this.setProbes({ ...probes, [role]: null, ...(role === 'point' ? { recording: false } : {}) });
    }
  }
  /** Whether the Contributions panel can be seen, which is what makes the rows worth reading. */
  setContributionsWanted(wanted: boolean) {
    this.probes.setContributionsWanted(wanted);
    void this.probes.capture();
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
  /** Why this visible pane cannot receive a runtime ripple, or null when it can. */
  rippleReason(surface: FieldSurfaceId): string | null {
    if (this.replacementPending.value || this.commands.replacementQueued) {
      return 'Touch is unavailable while a scene is replacing.';
    }
    return this.rippleTarget(surface)
      ? null
      : 'Choose an enabled, directly shown Wave value or Water Surface/Depth.';
  }
  /** Queues one ephemeral drop against the pane the player actually saw. */
  dropRipple(surface: FieldSurfaceId, point: ProbePoint): boolean {
    const target = this.rippleTarget(surface),
      accepted = this.acceptedView;
    if (
      !target ||
      this.replacementPending.value ||
      this.commands.replacementQueued ||
      !accepted.commit ||
      this.commands.full ||
      !this.pointFitsGrid(accepted.document, target.node, accepted.commit, point)
    ) {
      return false;
    }
    this.commands.push({
      kind: 'grid-poke',
      surface,
      session: accepted.commit.generation.session,
      document: accepted.commit.generation.document,
      output: target.output,
      grid: target.node.id,
      point,
    });
    return true;
  }
  private rippleTarget(surface: FieldSurfaceId) {
    const accepted = this.acceptedView,
      presented = this.presentedScene(surface);
    if (
      !accepted.commit ||
      accepted.workspace.experiments.active !== 'living' ||
      !presented ||
      presented.workspace.experiments.active !== 'living' ||
      presented.commit.generation.session !== accepted.commit.generation.session ||
      presented.commit.generation.document !== accepted.commit.generation.document
    ) {
      return undefined;
    }
    const shown = publishedViewOutput(accepted.workspace, accepted.commit.outputs, surface),
      presentedShown = publishedViewOutput(presented.workspace, presented.commit.outputs, surface);
    if (
      !shown?.descriptor ||
      !presentedShown?.descriptor ||
      fieldRefKey(shown.output) !== fieldRefKey(presentedShown.output) ||
      fieldRefKey(shown.output) !== fieldRefKey(shown.descriptor.ref)
    ) {
      return undefined;
    }
    const found = findEnabledFieldObject(accepted.document.root, shown.output.object),
      node = found?.node;
    if (
      !found?.enabled ||
      node?.kind !== 'grid' ||
      accepted.commit.poses[node.id]?.removed ||
      this.haltedGrids.value.has(node.id) ||
      kindOf(shown.output) !== 'scalar' ||
      shown.output.derive
    ) {
      return undefined;
    }
    const supported =
      (node.grid.solver === 'wave' && shown.output.output === 'value') ||
      (node.grid.solver === 'shallow-water' &&
        (shown.output.output === 'value' ||
          (shown.output.output === 'named' && shown.output.name === 'depth')));
    return supported ? { node, output: shown.output } : undefined;
  }
  private pointFitsGrid(
    document: FieldDocument,
    node: Extract<FieldObjectDefinition, { kind: 'grid' }>,
    commit: FieldSessionCommit,
    point: ProbePoint,
  ): boolean {
    const frames = spatialWorldFrames(document.root as unknown as MotionGroup, {
      update: commit.generation.update,
      time: commit.time,
      poses: commit.poses,
    });
    const world = frames.get(node.id);
    if (!world || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) {
      return false;
    }
    const [a, b, c, d, e, f] = gridCellTransform(node, world),
      x = a * point[0] + b * point[1] + c,
      y = d * point[0] + e * point[1] + f,
      { nx, ny } = gridLattice(node.grid, node.frame);
    return Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y <= ny - 1 && x <= nx - 1 && y >= 0;
  }
  selectObject(
    id: string,
    options: { extend?: boolean; selected?: boolean; fromTreeKeyboard?: boolean } = {},
  ): boolean {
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
    this.keyboardInspectedObject.value = options.fromTreeKeyboard ? id : undefined;
    this.selectedProp.value = null;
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
  selectProp(id: string): void {
    const workspace = this.workspace.value;
    if (
      workspace.experiments.active !== 'living' ||
      this.replacementPending.value ||
      !this.document.value.props?.some((prop) => prop.id === id)
    ) {
      return;
    }
    this.endPropertyGesture();
    if (workspace.selection.length) {
      this.updateWorkspace({ ...workspace, selection: [] });
    }
    this.selectedProp.value = id;
  }

  async addProp(kind: DecorKind, point: ViewPoint): Promise<void> {
    this.placement.value = null;
    const name = decorKinds.find(({ id }) => id === kind)!.name;
    const id = crypto.randomUUID();
    await this.edit([
      { kind: 'put-decor-prop', prop: { id, kind, name, frame: { ...point, size: 0.04, rotation: 0 } } },
    ]);
    this.selectProp(id);
  }

  edit(
    operations: readonly FieldEditOperation[],
    activate = false,
    key?: string,
    scope = this.workspace.value.experiments.active,
    history: PendingEdit['history'] = 'record',
    details?: Pick<PendingEdit, 'inspectedSetup' | 'paintedPreset'>,
  ): Promise<void> {
    this.gridSizeRefusal.value = null;
    if (history !== 'preserve') {
      this.finishGlide();
    }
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
    const originControlId = currentEditOrigin();
    const entry: PendingEdit = {
      kind: 'edit',
      operations,
      ...(originControlId ? { originControlIds: [originControlId] } : {}),
      activate,
      scope,
      history,
      ...details,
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
      if (originControlId) {
        flashRefusedEditOrigins([originControlId]);
      }
      reject(new Error(this.error.value));
      return completion;
    }
    return completion;
  }
  /**
   * `type` is an influence formula, shape, orbital, emitter or Ideal wave; the placement rule picks its group
   * (`addPlacement`). `at` is the world point to place it on; without one it lands at the scene centre.
   */
  async addSource(type: string = 'blob', at?: ViewPoint): Promise<FieldSessionCommit> {
    this.placement.value = null;
    let object = this.newSource(type, this.allocateStructuralId('source'));
    const placed = this.placementOf(object);
    if (!placed) {
      throw Error(`No group takes ${object.name}: ${this.addRefusal(type)}`);
    }
    const parent = objectIn(this.document.value.root, placed.parent) as FieldGroupDefinition;
    if (object.kind === 'complex-field' && object.producer.kind === 'orbital') {
      const { bohrPerLocalUnit, size } = newOrbitalScale(object.producer.terms, parent);
      object = {
        ...object,
        frame: { ...object.frame, size },
        producer: { ...object.producer, slice: { ...object.producer.slice, bohrPerLocalUnit } },
      };
    }
    if (at) {
      object = { ...object, frame: { ...object.frame, ...this.worldToGroupFrame(placed.parent, at) } };
    }
    return this.queueStructuralEdit(
      [
        {
          kind: 'insert-object',
          parent: placed.parent,
          object,
          ...(placed.childOutput && { childOutput: placed.childOutput }),
        },
      ],
      object.kind === 'complex-field' && object.producer.kind === 'orbital'
        ? 'Add orbital'
        : `Add ${object.name}`,
    );
  }
  /** What `type` is as a new object, before it has a group (an orbital's scale waits for its neighbours). */
  private newSource(type: string, id: string): FieldObjectDefinition {
    const frequency = openSpaceSpeed / defaultAddedWaveLength;
    if (type === 'flow') {
      return {
        ...scalarObjectDefaults(id),
        kind: 'vector-field',
        name: 'Flow',
        producer: { kind: 'velocity', kernel: 'uniform', strength: 0.25, scale: 1, seed: 17 },
      };
    }
    if (type === 'emitter') {
      return {
        ...scalarObjectDefaults(id),
        kind: 'complex-field',
        name: 'Emitter',
        producer: {
          kind: 'emitter',
          waveform: { kind: 'steady' },
          frequency,
          amplitude: [0.25, 0],
          phaseRate: 0,
          start: 0,
          detail: defaultEmitterDetail,
        },
      };
    }
    if (type === 'idealWave') {
      return {
        ...scalarObjectDefaults(id),
        kind: 'complex-field',
        name: 'Ideal wave',
        producer: {
          kind: 'complex-wave',
          geometry: 'plane',
          coefficient: [0.25, 0],
          wavenumber: (2 * Math.PI) / defaultAddedWaveLength,
          angularFrequency: 2 * Math.PI * frequency,
        },
      };
    }
    const shape = shapeKinds.find((kind) => kind === type);
    if (shape) {
      return {
        ...scalarObjectDefaults(id),
        kind: 'field',
        name: shapeNames[shape],
        frame: { x: 0.5, y: 0.5, size: 0.08, rotation: 0 },
        gain: 1,
        offset: 0,
        producer: shape === 'circle' ? { kind: 'shape', shape } : { kind: 'shape', shape, aspect: 1.6 },
      };
    }
    if (type in orbitalPresets) {
      const preset = orbitalPresets[type as keyof typeof orbitalPresets];
      return {
        ...scalarObjectDefaults(id),
        kind: 'complex-field',
        name: preset.name,
        producer: {
          kind: 'orbital',
          terms: preset.terms.map((term) => ({ ...term, coefficient: [...term.coefficient] as const })),
          slice: { ...defaultOrbitalSlice },
          orientation: preset.orientation.map((axis) => [...axis]) as unknown as Axes3,
          modelTimeRate: defaultOrbitalModelTimeRate,
        },
      };
    }
    const preset = sourceFormulas.find((item) => item.id === type)!;
    return {
      ...scalarObjectDefaults(id),
      kind: 'field',
      name: type === 'blob' ? 'Source' : preset.name,
      frame: { x: 0.5, y: 0.5, size: 0.18, rotation: 0 },
      gain: 1,
      offset: 0,
      producer: { kind: 'influence', formula: type, code: preset.expression, softness: 0.12 },
    };
  }
  /** The designated aggregate the Living adds go into, or why there is none. */
  private designatedGroup(): FieldGroupDefinition {
    const workspace = this.workspace.value;
    if (workspace.experiments.active !== 'living') {
      throw Error('Structural edits require the Living experiment');
    }
    const living = this.document.value.root.children.find((node) => node.id === workspace.experiments.living);
    if (living?.kind !== 'group') {
      throw Error('The Living branch is unavailable');
    }
    const { scalarAggregate } = workspace.experiments,
      designated = scalarAggregate ? objectIn(living, scalarAggregate) : undefined;
    if (designated?.kind !== 'group') {
      throw Error('No designated scalar aggregate is available for structural additions');
    }
    return designated;
  }
  /** The active Living organization wrapper, including scenes with no designated scalar aggregate. */
  private livingGroup(): FieldGroupDefinition | undefined {
    if (this.workspace.value.experiments.active !== 'living') {
      return undefined;
    }
    const living = objectIn(this.document.value.root, this.workspace.value.experiments.living);
    return living?.kind === 'group' ? living : undefined;
  }
  private placementOf(object: FieldObjectDefinition): AddPlacement | undefined {
    if (object.kind === 'vector-field') {
      const living = this.livingGroup();
      return living ? addPlacement(living, this.workspace.value.selection, object) : undefined;
    }
    if (
      object.kind === 'complex-field' &&
      (object.producer.kind === 'emitter' || object.producer.kind === 'complex-wave')
    ) {
      const workspace = this.workspace.value,
        living = objectIn(this.document.value.root, workspace.experiments.living);
      if (living?.kind !== 'group') {
        return undefined;
      }
      const eligible = this.waveSourcePlacementGroups(living, object.producer.kind === 'emitter');
      return addPlacement(living, workspace.selection, object, eligible);
    }
    return addPlacement(this.designatedGroup(), this.workspace.value.selection, object);
  }
  /** Groups actually read by Living exact outputs, plus enabled grids' native Emitters input. */
  private waveSourcePlacementGroups(
    living: FieldGroupDefinition,
    includeGridEmitters: boolean,
  ): ReadonlySet<string> {
    const eligibleGroups = new Set<string>(),
      enabled = new Map<string, boolean>();
    const index = (node: FieldObjectDefinition, ancestorsEnabled: boolean) => {
      const active = ancestorsEnabled && node.enabled;
      enabled.set(node.id, active);
      if (node.kind === 'group') {
        node.children.forEach((child) => index(child, active));
      }
    };
    index(living, this.document.value.root.enabled);
    const addEnabledSubtree = (node: FieldObjectDefinition | undefined) => {
      if (!node || !enabled.get(node.id)) {
        return;
      }
      if (node.kind === 'group') {
        eligibleGroups.add(node.id);
        node.children.forEach(addEnabledSubtree);
      }
    };
    const exactConsumers = this.workspace.value.modes.living.views;
    for (const view of exactConsumers) {
      for (const ref of [view.subject, ...viewScalars(view, this.outputAvailable)]) {
        const target = objectIn(living, ref.object);
        if (target?.kind === 'group') {
          addEnabledSubtree(target);
        }
      }
    }
    if (includeGridEmitters) {
      const visit = (node: FieldObjectDefinition) => {
        if (node.kind === 'grid' && enabled.get(node.id)) {
          const role = gridSolverRows[node.grid.solver].roles.find((item) => item.kind === 'emitters');
          const target = role && objectIn(living, node.grid.inputs[role.key]?.object ?? '');
          if (target?.kind === 'group') {
            addEnabledSubtree(target);
          }
        } else if (node.kind === 'group') {
          node.children.forEach(visit);
        }
      };
      visit(living);
    }
    return eligibleGroups;
  }
  /** Whether a new `type` has a group to go into, by the rule Add itself follows; false where Living is not open. */
  canAddInto(type: string): boolean {
    try {
      return this.placementOf(this.newSource(type, 'probe')) !== undefined;
    } catch {
      return false;
    }
  }
  /** Why no group takes `type`, for the type row's title. */
  addRefusal(type: string): string {
    if (type === 'flow') {
      return 'Flow needs a Flow group first';
    }
    if (type === 'emitter') {
      return 'emitters need an enabled compatible group read by an exact view or an enabled grid Emitters input';
    }
    if (type === 'idealWave') {
      return 'Ideal waves need an enabled compatible group read by an exact Living view';
    }
    return type in orbitalPresets
      ? 'orbitals need a group of orbitals; open an orbital scene'
      : shapeKinds.some((kind) => kind === type)
        ? 'shapes go in a shape group'
        : 'sources need a group of plain values; shape groups take shapes';
  }
  /** `world` in the frame objects of group `parent` are authored in, as the group stands now. */
  private worldToGroupFrame(parent: string, world: ViewPoint): ViewPoint {
    const committed = this.committed.value;
    if (!committed) {
      return world;
    }
    const frames = spatialWorldFrames(this.document.value.root, {
      poses: committed.poses,
      update: committed.generation.update,
      time: committed.time,
    });
    return compositionTransformPoint(inverseCompositionFrame(frames.get(parent)!), world.x, world.y);
  }
  /**
   * A group copies its parent's kind: a sum in the parent's units under a value group, an amplitude group under an
   * amplitude or density group. A shape group starts as a hard Union; adding one inside a shape group nests it.
   */
  async addGroup(units: 'dimensionless' | 'world' = 'dimensionless'): Promise<FieldSessionCommit> {
    const id = this.allocateStructuralId('group'),
      base = {
        ...scalarObjectDefaults(id),
        kind: 'group' as const,
        memberMotion: { mode: 'still' as const },
        children: [],
      };
    if (units === 'world') {
      const object = this.emptyShapeGroup(id),
        placed = this.placementOf(object);
      if (!placed) {
        throw Error('No group takes a shape group: shape groups go in a shape group');
      }
      return this.queueStructuralEdit(
        [{ kind: 'insert-object', parent: placed.parent, object }],
        'Add shape group',
      );
    }
    const placed = this.groupPlacement();
    if (!placed) {
      throw Error('No group here can hold another group');
    }
    return this.queueStructuralEdit(
      [
        {
          kind: 'insert-object',
          parent: placed.parent,
          object: { ...base, name: 'Group', aggregate: placed.aggregate },
        },
      ],
      'Add group',
    );
  }
  /** Add an explicit vector sum under the selected Flow sum, or directly under Living. */
  async addFlowGroup(): Promise<FieldSessionCommit> {
    const placement = this.flowGroupPlacement();
    if (!placement) {
      throw Error('Flow groups can only be added in the Living experiment');
    }
    const id = this.allocateStructuralId('group');
    return this.queueStructuralEdit(
      [
        {
          kind: 'insert-object',
          parent: placement.parent,
          object: {
            ...scalarObjectDefaults(id),
            kind: 'group',
            name: 'Flow group',
            aggregate: { kind: 'velocity-sum' },
            memberMotion: { mode: 'still' },
            children: [],
          },
        },
      ],
      'Add Flow group',
    );
  }
  /** Availability and insertion share this resolver: selected compatible Flow sum, else Living. */
  private flowGroupPlacement(): Readonly<{ parent: string }> | undefined {
    const living = this.livingGroup();
    if (!living) {
      return undefined;
    }
    for (const id of this.workspace.value.selection) {
      const selected = objectIn(living, id);
      if (selected?.kind === 'group' && selected.aggregate?.kind === 'velocity-sum') {
        return { parent: selected.id };
      }
    }
    return { parent: living.id };
  }
  canAddFlowGroup(): boolean {
    return this.flowGroupPlacement() !== undefined;
  }
  private emptyShapeGroup(id: string): FieldGroupDefinition {
    return {
      ...scalarObjectDefaults(id),
      kind: 'group',
      name: 'Shape group',
      memberMotion: { mode: 'still' },
      aggregate: {
        kind: 'scalar',
        method: 'union',
        units: 'world',
        gain: 1,
        offset: 0,
        blend: { width: 0, profile: 'cubic' },
      },
      children: [],
    };
  }
  private groupPlacement() {
    return addGroupPlacement(this.designatedGroup(), this.workspace.value.selection);
  }
  /** Whether Add group has a parent that can hold one (the selected group, else the designated one). */
  canAddGroup(units: 'dimensionless' | 'world'): boolean {
    try {
      return units === 'world'
        ? this.placementOf(this.emptyShapeGroup('probe')) !== undefined
        : this.groupPlacement() !== undefined;
    } catch {
      return false;
    }
  }
  /** What a value of `output` reads in, for labels; undefined where the output is not admitted. */
  outputUnits(output: FieldRef | undefined): ScalarUnit | AmplitudeUnit | undefined {
    if (!output) {
      return undefined;
    }
    try {
      return fieldOutputUnits(this.outputIndex.value, output);
    } catch {
      return undefined;
    }
  }
  /** Switches an amplitude group between summing amplitudes and summing densities, with its parent's read. */
  combineAmplitudeGroup(
    id: string,
    kind: 'coherent-amplitude' | 'incoherent-density',
  ): Promise<FieldSessionCommit | undefined> {
    const operations = combineAmplitudeGroupOperations(this.document.value, id, kind);
    return operations.length ? this.queueStructuralEdit(operations, 'Combine') : Promise.resolve(undefined);
  }
  /** Sets the scene's mirror lines (null removes them) as one Undo step named Symmetry. */
  setSymmetry(symmetry: FieldSymmetry | null): Promise<FieldSessionCommit> {
    return this.queueStructuralEdit([{ kind: 'set-symmetry', symmetry }], 'Symmetry');
  }
  /**
   * A Quality edit that sets the scene's slice rate: one Undo step named `label`. The rate has no target for a
   * property gesture to collect, so this is a step of its own, as Symmetry.
   */
  editQualityWithRate(operations: readonly FieldEditOperation[], label: string): void {
    this.queueStructuralEdit(operations, label).catch((error: unknown) => {
      this.error.value = error instanceof Error ? error.message : String(error);
    });
  }
  /** The selected objects inside Living with their parents, or undefined when a selection is outside it or empty. */
  private selectedInLiving(): Map<string, FieldObjectDefinition> | undefined {
    const workspace = this.workspace.value,
      selected = new Map<string, FieldObjectDefinition>();
    if (!this.available.value || workspace.experiments.active !== 'living') {
      return undefined;
    }
    const wanted = new Set(workspace.selection);
    const visit = (node: FieldObjectDefinition): void => {
      if (wanted.has(node.id)) {
        selected.set(node.id, node);
      }
      if (node.kind === 'group') {
        node.children.forEach(visit);
      }
    };
    const living = this.document.value.root.children.find((node) => node.id === workspace.experiments.living);
    if (living?.kind === 'group') {
      living.children.forEach(visit);
    }
    return selected.size > 0 && selected.size === wanted.size ? selected : undefined;
  }
  /** Whether Remove selected (and Delete) applies: Living objects, none inside another selected one, none holding the designated aggregate. */
  canRemoveSelection(): boolean {
    const selected = this.selectedInLiving();
    if (!selected) {
      return false;
    }
    const designated = this.workspace.value.experiments.scalarAggregate;
    const holds = (node: FieldObjectDefinition): boolean =>
      node.id === designated || (node.kind === 'group' && node.children.some(holds));
    const nested = (node: FieldObjectDefinition): boolean =>
      node.kind === 'group' && node.children.some((child) => selected.has(child.id) || nested(child));
    return [...selected.values()].every((node) => !holds(node) && !nested(node));
  }
  /** Whether Duplicate selected (and D) applies: any selection of Living objects. */
  canDuplicateSelection(): boolean {
    return this.selectedInLiving() !== undefined;
  }
  removeSelection(): Promise<FieldSessionCommit> {
    this.endPropertyGesture();
    this.endSolo();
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
  /** Copies the selection (D) a small step aside as one Undo step; the selection moves to the copies. */
  async duplicateSelection(): Promise<FieldSessionCommit> {
    this.endPropertyGesture();
    this.endSolo();
    const workspace = this.workspace.value;
    if (workspace.experiments.active !== 'living') {
      throw Error('Structural edits require the Living experiment');
    }
    if (!workspace.selection.length) {
      throw Error('Select an object to duplicate');
    }
    const { operations, copies } = duplicateObjectsOperations(
      this.document.value,
      workspace.selection,
      (kind) => this.allocateStructuralId(kind),
      duplicateOffset,
    );
    const commit = await this.queueStructuralEdit(operations, 'Duplicate', workspace);
    this.setWorkspace({ ...this.workspace.value, selection: copies });
    return commit;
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
  /**
   * Restarts a Living grid from the current document at the next pass: rest state, grid time at scene time plus one
   * slice, the halt cleared. Never a history entry.
   */
  restartGrid(id: string) {
    this.pendingGridRestarts.add(id);
    this.haltedGrids.value = new Set([...this.haltedGrids.value].filter((halted) => halted !== id));
  }
  /** Restarts the scene from time 0 at the next pass with its edits kept; never a history entry. */
  restartTime() {
    this.pendingRestartTime = true;
  }
  /** A removed grid's halt goes with it: Undo restores the grid at rest. */
  private forgetHaltedGrids(removedIds: readonly string[]) {
    this.haltedGrids.value = new Set([...this.haltedGrids.value].filter((id) => !removedIds.includes(id)));
  }
  /** A canvas drag holds these objects still until `releaseObjects`. */
  holdObjects(ids: readonly string[]) {
    this.heldObjects = [...ids];
  }
  /** Lets the held objects go; `launch` sets running velocities (parent units) from the next step on. */
  releaseObjects(launch: Readonly<Record<string, Readonly<{ x: number; y: number }>>> = {}) {
    this.heldObjects = [];
    this.pendingLaunch = { ...this.pendingLaunch, ...launch };
  }
  editSpatialTransform(operations: readonly FieldEditOperation[]): Promise<void> {
    if (operations.some((operation) => operation.kind !== 'patch-spatial-transform')) {
      return Promise.reject(new Error('Canvas spatial gestures require spatial transform operations'));
    }
    return this.edit(operations, false, 'canvas-spatial-transform', 'living');
  }
  applyGravityOrbitSpeed(id: string, speed: GravityOrbitSpeed): void {
    if (
      this.acceptedView.workspace.experiments.active !== 'living' ||
      this.replacementPending.value ||
      this.commands.replacementQueued
    ) {
      return;
    }
    this.beginPropertyGesture('gravity-orbit-speed', speed === 'circular' ? 'Orbit speed' : 'Escape speed');
    void this.edit([{ kind: 'set-gravity-orbit-speed', target: id, speed }]);
    this.endPropertyGesture();
  }
  beginPropertyGesture(key: string, label = key, owner?: object) {
    const scope = this.workspace.value.experiments.active;
    if (
      this.propertyGesture?.key === key &&
      this.propertyGesture.scope === scope &&
      this.propertyGesture.owner === owner
    ) {
      return;
    }
    this.endPropertyGesture();
    this.propertyGesture = { key, label, scope, owner };
    this.historyRevision.value++;
  }
  endPropertyGesture(owner?: object) {
    if (owner !== undefined && this.propertyGesture?.owner !== owner) {
      return;
    }
    const ended = this.propertyGesture;
    this.propertyGesture = undefined;
    // Edits still queued under the gesture fold into it when the drain accepts them; closing now would split them off.
    if (!this.draining && !(ended && this.commands.hasEditInGesture(ended))) {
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
    return this.withWorkspaceSolo(workspace, {
      ...workspace,
      selection: workspace.selection.filter((id) => !removed.has(id)),
    });
  }
  /** Views an accepted edit left on an output the document no longer offers move with it (`withFollowedOutputs`). */
  private followLiveOutputs(document: FieldDocument) {
    const followed = withFollowedOutputs(this.workspace.value, document);
    if (followed !== this.workspace.value) {
      this.workspace.value = this.withWorkspaceSolo(this.workspace.value, followed);
      this.workspaceRevision++;
      this.labels.reconcile();
      this.probes.reconcile();
    }
  }
  private rejectPendingEdits(error: unknown) {
    this.compiling = undefined;
    this.preparingReplacement.value = null;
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
  private captureAuthoredLivingBaseline(
    document: FieldDocument,
    workspace: MainWorkspace,
    origin: AuthoredLivingBaseline['origin'],
  ) {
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
    this.authoredLivingBaseline = {
      origin,
      branch: structuredClone(branch),
      props: structuredClone(document.props),
      callouts: structuredClone(document.callouts),
      mode: copyModeWorkspace(workspace.modes.living),
      scalarAggregate: workspace.experiments.scalarAggregate,
      analysisPresetOverride: workspace.analysisPresetOverride,
      playback: { ...workspace.playback },
      customCodeGrants: this.activatedGrants(document, ids),
    };
  }
  private resetAuthoredLiving() {
    this.endSolo();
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
    const { props: _props, callouts: _callouts, ...currentScene } = currentDocument;
    const document: FieldDocument = {
      ...currentScene,
      ...(baseline.props === undefined ? {} : { props: structuredClone(baseline.props) }),
      ...(baseline.callouts === undefined ? {} : { callouts: structuredClone(baseline.callouts) }),
      root: {
        ...currentDocument.root,
        children: currentDocument.root.children.map((node) =>
          node.id === baseline.branch.id ? structuredClone(baseline.branch) : node,
        ),
      },
    };
    // As on a scene load (fx-042zc, fx-00j9n): views keep their count, contour mode, density, Fix grid and X-ray;
    // the scene's output and policy, its density override and (without Keep current look) the saved Looks return,
    // by view id. A view the file never had takes A's output and keeps its own Look.
    const saved = baseline.mode.views,
      { analysisPresetOverride: _override, ...retained } = workspace;
    const views = workspace.modes.living.views.map(({ showPresetId, ...view }) => {
      const file = saved.find((candidate) => candidate.id === view.id);
      const scene = file ?? saved[0];
      const restoreLook = file && !workspace.keepCurrentLook;
      const savedShow = restoreLook ? file.showPresetId : showPresetId;
      return {
        ...view,
        ...quantitiesOf(scene),
        ...(restoreLook ? { look: copyLook(file.look), lookId: file.lookId } : {}),
        ...(savedShow === undefined ? {} : { showPresetId: savedShow }),
      };
    });
    const restoredWorkspace: MainWorkspace = withoutDanglingProbes({
      ...retained,
      selection: workspace.selection.filter((id) => findFieldObject(document.root, id)),
      experiments: { ...workspace.experiments, active: 'living', scalarAggregate: baseline.scalarAggregate },
      modes: {
        ...workspace.modes,
        living: { provenance: baseline.mode.provenance, views, inspectedCell: null },
      },
      playback: { ...baseline.playback },
      tool: 'pan',
      ...(baseline.analysisPresetOverride ? { analysisPresetOverride: baseline.analysisPresetOverride } : {}),
    });
    const grants = baseline.customCodeGrants.filter(({ id, code }) => findCustomCode(document, id) === code);
    this.queueReplacement(document, restoredWorkspace, false, 'living', baseline.origin, {
      customCodeGrants: grants,
    });
  }
  replace(
    document: FieldDocument,
    workspace: MainWorkspace,
    activate = false,
    scope: 'all' | 'living' = 'all',
    customCodeGrants?: readonly FieldCustomCodeGrant[],
  ): Promise<void> | undefined {
    this.dropSolo();
    return this.queueReplacement(document, workspace, activate, scope, 'file', { customCodeGrants });
  }
  private queueReplacement(
    document: FieldDocument,
    workspace: MainWorkspace,
    activate: boolean,
    scope: 'all' | 'living',
    origin: Replacement['origin'],
    options: Pick<Replacement, 'customCodeGrants' | 'carriedViews'> = {},
  ): Promise<void> | undefined {
    if (this.disposed || this.terminalError) {
      return;
    }
    this.lookPreview = undefined;
    // The one hook for every scene change (fx-ntrs3): the setup left goes to the back slot once a replacement is
    // committed (fx-d18eq), the showing picture dissolves into the new scene. Only the first outstanding replacement
    // captures: a later one would capture a target never shown. Before the first commit there is nothing to leave.
    const committed = this.committed.value;
    if (committed && !this.leaving) {
      this.leaving = this.captureDeparture(committed);
    }
    const captured = this.beginFade(this.workspaceRevision + 1);
    this.pendingMutate.value = null;
    this.mutateStatus.value = '';
    this.endPropertyGesture();
    this.placement.value = null;
    this.selectedProp.value = null;
    this.replacementPending.value = true;
    this.commands.queueReplacement({
      document,
      workspace,
      activate,
      ...options,
      revision: this.workspaceRevision + 1,
      scope,
      origin,
    });
    this.rejectPendingEdits(new Error('Edit superseded by scene replacement'));
    this.pendingSeconds = 0;
    this.probes.dropPendingCell();
    this.updateWorkspace(workspace);
    return captured;
  }
  private captureDeparture(commit: FieldSessionCommit): SceneDeparture {
    const setup = this.slotSetup();
    const accepted = { document: this.document.value, workspace: this.acceptedWorkspace };
    let showing: MorphShowing = {
      document: accepted.document,
      poses: commit.poses,
      camera: accepted.workspace.camera,
    };
    const surface = this.slotSurface?.();
    const panes = this.presentedScenes.peek();
    const reading = this.lineReading.peek();
    const focus = this.lensReadings.peek();
    const overlay = this.display.value.morphSeconds > 0 ? this.morphOverlay : undefined;
    const morphPanes = overlay ? this.morphPanes?.() : undefined;
    const separateStill = !overlay || (morphPanes?.size ?? 0) > 1;
    let still: string | null = null;
    const morph = overlay
      ? this.session
          .captureNextDraw(overlay, {
            panes: morphPanes,
            accept: (basis) =>
              this.captureMatches(basis, accepted, panes.get(basis.submitted.surface)?.submitted),
            compose: (context, basis) => {
              paintCapturedPresentation(context, basis, reading, focus.get(basis.submitted.surface));
              showing = { document: basis.document, poses: basis.poses, camera: basis.submitted.camera };
              if (
                !separateStill &&
                basis.submitted.surface === surface &&
                this.captureMatches(basis, setup, panes.get(surface)?.submitted) &&
                sameCompositionValue(basis.workspace.probes.line, setup.workspace.probes.line)
              ) {
                const { cssWidth, cssHeight } = basis.submitted.raster;
                still = captureCanvasPane(context, cssWidth, cssHeight);
              }
            },
          })
          .catch(() => false)
      : Promise.resolve(false);
    // A clipped composite cannot supply a full slot image. Queue both draws before the replacement.
    const fullStill =
      separateStill && surface !== undefined ? this.captureSlotPane(setup, surface) : Promise.resolve(null);
    const capture = Promise.all([morph, fullStill]).then(([morph, fullStill]) => ({
      morph,
      still: separateStill ? fullStill : morph ? still : null,
    }));
    return {
      setup,
      get showing() {
        return showing;
      },
      capture,
      accepted: false,
    };
  }

  /** Superseding requests reuse the first outgoing image. Layout changes wait for its copy. */
  private beginFade(revision: number): Promise<void> | undefined {
    this.endFade();
    const departure = this.leaving;
    if (!departure) {
      return;
    }
    const overlay = this.morphOverlay;
    const fade =
      overlay && this.display.value.morphSeconds > 0
        ? (this.fade = { revision, accepted: false, running: false })
        : undefined;
    return departure.capture.then(({ morph }) => {
      if (!overlay || !fade || this.fade !== fade) {
        return;
      }
      if (morph) {
        overlay.style.opacity = '1';
        overlay.dataset.morph = '';
      } else {
        this.endFade();
      }
    });
  }
  private publishDeparture(departure: SceneDeparture) {
    this.leaving = undefined;
    if (departure.accepted) {
      this.onLeave?.(
        departure.setup,
        departure.capture.then(({ still }) => still),
      );
    }
  }
  /** From the new scene's first frame the old picture eases out over Morph time. */
  private runFade() {
    const fade = this.fade,
      overlay = this.morphOverlay;
    if (!fade?.accepted || fade.running || !overlay) {
      return;
    }
    fade.running = true;
    const started = performance.now(),
      milliseconds = this.display.value.morphSeconds * 1000;
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, now - started) / milliseconds);
      if (t >= 1) {
        this.finishGlide();
        this.endFade();
        return;
      }
      // Ease-in-out quadratic.
      const eased = t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t);
      overlay.style.opacity = String(1 - eased);
      this.applyGlide(eased);
      fade.frame = requestAnimationFrame(step);
    };
    fade.frame = requestAnimationFrame(step);
  }
  /** From acceptance, paired objects sit where they showed (`step(0)`); the fade's frames then ease them to the target. */
  private startGlide(showing: MorphShowing, replacement: Replacement) {
    const camera = replacement.workspace.camera,
      step = planMorph(showing, { document: replacement.document, camera });
    if (!this.fade || !step) {
      return;
    }
    const landing = step(1);
    this.acceptedGlide = this.fade.glide = {
      step,
      document: replacement.document,
      landing,
      landedEdits: landing.operations.length === 0,
    };
    this.pendingSeconds = 0;
    this.applyGlide(0);
  }
  private applyGlide(e: number) {
    const glide = this.fade?.glide;
    if (!glide) {
      return;
    }
    const { operations, camera } = e === 1 ? glide.landing : glide.step(e);
    if (operations.length) {
      // Preserved edits keep no history and coalesce under their key; a refused one lands the target.
      this.edit(operations, false, 'glide', 'living', 'preserve').catch(() => {
        if (this.fade?.glide === glide) {
          this.finishGlide();
        }
      });
    }
    const current = this.workspace.value.camera;
    if (camera.x !== current.x || camera.y !== current.y || camera.zoom !== current.zoom) {
      this.updateWorkspace({ ...this.workspace.value, camera });
    }
    if (e === 1) {
      glide.landingCameraRevision = this.workspaceRevision;
    }
  }
  /**
   * Lands the target at once and drops the dissolve: the end of the glide, and the first step of anything that acts on
   * the document (an edit, Undo or Redo). A scene change drops the glide through `endFade` instead.
   */
  private finishGlide() {
    const glide = this.fade?.glide;
    if (!glide) {
      return;
    }
    this.applyGlide(1);
    this.endFade();
    this.autoSnapDue = true;
  }
  /** Camera input starts from the landed target, so later glide frames cannot overwrite it. */
  finishGlideForCameraInput() {
    this.finishGlide();
  }
  private endFade() {
    if (this.fade?.frame !== undefined) {
      cancelAnimationFrame(this.fade.frame);
    }
    this.fade = undefined;
    if (this.morphOverlay) {
      delete this.morphOverlay.dataset.morph;
    }
  }
  get canMutate(): boolean {
    void this.historyRevision.value;
    return (
      this.available.value &&
      !this.replacementPending.value &&
      !this.pendingMutate.value &&
      !this.painting.value &&
      !this.propertyGesture &&
      this.workspace.value.experiments.active === this.acceptedWorkspace.experiments.active &&
      hasRemixableFieldScalars(this.document.value, this.acceptedWorkspace, this.workspace.value.selection)
    );
  }
  private mutate() {
    if (!this.canMutate) {
      return;
    }
    try {
      const seed = crypto.getRandomValues(new Uint32Array(1))[0];
      const before = this.document.value;
      const workspace = this.acceptedWorkspace;
      const amount = this.mutateAmount.value;
      const after = remixFieldDocument(before, workspace, seed, {
        amount: amount / 100,
        selection: this.workspace.value.selection,
      });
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
          if (previous.frame !== next.frame) {
            operations.push({
              kind: 'patch-spatial-transform',
              target: previous.id,
              patch: { frame: { x: next.frame.x, y: next.frame.y, size: next.frame.size } },
            });
          }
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
      this.pendingMutate.value = pending;
      this.mutateStatus.value = `Applying Mutate ${amount}% · Seed ${seed}`;
      void this.edit(operations, false, undefined, workspace.experiments.active).then(
        () => {
          if (this.pendingMutate.value === pending) {
            this.pendingMutate.value = null;
            this.mutateStatus.value = `Applied Mutate ${amount}% · Seed ${seed}`;
          }
        },
        () => {
          if (this.pendingMutate.value === pending) {
            this.pendingMutate.value = null;
            this.mutateStatus.value = `Mutate ${amount}% rejected · Seed ${seed}`;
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
      this.endSolo();
      this.requestHistory('undo');
    }
  }
  redo() {
    if (this.canRedo) {
      this.endSolo();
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
        { paintedPreset: preset },
      );
    const pending = (this.pendingPaintedBase = { ready: edit, producer });
    const clearPending = () => {
      if (this.pendingPaintedBase === pending) {
        this.pendingPaintedBase = undefined;
      }
    };
    void edit.then(clearPending, clearPending);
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
      if (this.paint !== paint || this.disposed || this.terminalError) {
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
      if (this.terminalError) {
        return;
      }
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
        if (this.paint === paint && !this.terminalError && controller.error) {
          this.error.value = controller.error;
        }
      })
      .catch((error) => {
        if (!this.terminalError) {
          this.reportError(error);
        }
      });
  }
  async endPaint(point: PaintPoint): Promise<void> {
    const paint = this.paint;
    if (!paint || this.rendererRecovery.peek()) {
      return;
    }
    paint.latest = { point, brush: this.workspace.value.modes.painted.brushValue };
    paint.finishing = true;
    try {
      await paint.started;
      if (this.paint !== paint || this.rendererRecovery.peek() || !paint.controller) {
        return;
      }
      await paint.controller.finishStroke(
        compositionTransformPoint(paint.frame, point.x, point.y),
        paint.latest.brush,
      );
    } catch (error) {
      if (this.rendererRecovery.peek()) {
        return;
      }
      if (paint.controller?.error) {
        await paint.controller.endAcceptedPrefix();
      }
      if (this.paint === paint) {
        this.reportError(error);
      }
    } finally {
      if (this.paint === paint && !this.rendererRecovery.peek()) {
        this.paint = undefined;
        this.painting.value = false;
        this.autoSnapDue = true;
      }
    }
  }
  /** Feeds the cursor chip: reads the view's output under the cursor, or stops with null (see ProbeCoordinator.watchCursor). */
  watchCursor(target: { view: number; position: ProbePoint } | null) {
    this.probes.watchCursor(target);
  }
  stopWatchingCursor(view: number) {
    this.probes.stopWatchingCursor(view);
  }
  /** One GPU reading of a view's scalar output at a world point; moves no probe (see ProbeCoordinator.readValueAt). */
  readValueAt(view: number, position: ProbePoint, source?: 'threshold'): Promise<number | null> {
    return this.probes.readValueAt(view, position, source);
  }
  /** Inspects a cell of the view clicked, in that view's grid. */
  inspectCell(cell: readonly [number, number], view: number) {
    const workspace = this.workspace.value;
    const active = workspace.experiments.active;
    const mode = workspace.modes[active];
    const inspected = activeView(workspace, view);
    if (!inspected || kindOf(inspected.subject) !== 'scalar') {
      this.error.value = 'Cell inspection needs an explicit scalar output';
      return;
    }
    this.probes.inspect(cell);
    this.updateWorkspace({
      ...workspace,
      modes: { ...workspace.modes, [active]: { ...mode, inspectedCell: { view, cell } } },
    });
  }
  /**
   * Gives a view its canvas. The session starts with the constructor's canvas attached as view 0, so the first claim
   * on view 0 adopts that attachment; once view 0 is removed, a later view 0 attaches like any other. The latest
   * claim on a surface owns it: a stage can mount before the one it replaces has released the surface (seen in
   * Firefox on a quick remove and add), so a release by a superseded owner does nothing.
   */
  attachView(
    surface: FieldSurfaceId,
    canvas: HTMLCanvasElement,
    owner: { synchronizeRaster: () => void },
  ): Promise<void> {
    this.viewOwners.set(surface, owner);
    if (surface === 0 && !this.initialViewAdopted) {
      this.initialViewAdopted = true;
      return Promise.resolve();
    }
    return this.queueViewChange(async () => {
      if (this.viewOwners.get(surface) === owner) {
        // A superseded owner may still hold the surface; detaching first makes this claim's canvas the attached one.
        await this.session.detachView(surface);
        await this.session.attachView(surface, canvas);
      }
    });
  }
  detachView(surface: FieldSurfaceId, owner: object): Promise<void> {
    if (this.viewOwners.get(surface) !== owner) {
      return Promise.resolve();
    }
    this.viewOwners.delete(surface);
    return this.queueViewChange(async () => {
      if (this.viewOwners.has(surface)) {
        return;
      }
      await this.session.detachView(surface);
      const next = new Map(this.presentedScenes.value);
      next.delete(surface);
      this.presentedScenes.value = next;
    });
  }
  /** Attaches and detaches run in call order, after startup. */
  private queueViewChange(change: () => Promise<void>): Promise<void> {
    const result = this.viewChanges.then(() => this.ready).then(change);
    this.viewChanges = result.catch(() => undefined);
    return result;
  }
  setViewVisible(surface: FieldSurfaceId, visible: boolean): void {
    this.session.setViewVisible(surface, visible);
  }
  resizeView(surface: FieldSurfaceId, size: ViewRaster | number, height?: number, dpr?: number): void {
    this.session.resizeView(
      surface,
      typeof size === 'number' ? measuredViewRaster(size, height!, dpr!) : size,
    );
  }
  setValueLabelMeasure(measureText: (text: string) => number) {
    this.labels.setMeasure(measureText);
  }
  /** The display frame: counts the time owed, reads FPS as idle when nothing was drawn, and runs one pass. */
  frame(now: number): Promise<void> {
    if (this.disposed || this.terminalError) {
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
    // The clock holds while objects glide (fx-54phg); the new setup then plays from time 0.
    const gliding = this.fade?.glide !== undefined;
    if (gliding) {
      this.pendingSeconds = 0;
    }
    if (
      workspace.playback.playing &&
      workspace.experiments.active === 'living' &&
      this.available.value &&
      !gliding
    ) {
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
    replacementScope?: Replacement['scope'],
  ) {
    batch(() => {
      this.acceptLookReplacements(revision, replacementScope);
      // Time running back inside one document is a Restart time or a lap, which restart every grid.
      if (
        this.committed.value &&
        this.committed.value.generation.document === result.generation.document &&
        result.time < this.committed.value.time &&
        this.haltedGrids.value.size
      ) {
        this.haltedGrids.value = new Set();
      }
      if (this.committed.value && this.committed.value.generation.document !== result.generation.document) {
        // effectiveControls survives for display; getDisplayControls matches session and lattice.
        this.scalarControlRevisions.clear();
        this.executedScalarOutputs.clear();
      }
      this.document.value = document;
      this.recordExecutedScalarOutputs(
        workspace,
        result.outputs,
        result.generation.session,
        result.generation.document,
      );
      if (this.selectedProp.value && !document.props?.some(({ id }) => id === this.selectedProp.value)) {
        this.selectedProp.value = null;
      }
      this.acceptedWorkspace = workspace;
      this.acceptedWorkspaceRevision = revision;
      this.clearLandedGlide();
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
      this.customTimeoutSourceId.value = null;
      this.gridSizeRefusal.value = null;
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
      this.acceptLookReplacements(revision);
      const generation = this.committed.value?.generation;
      if (generation) {
        this.recordExecutedScalarOutputs(workspace, result.outputs, generation.session, generation.document);
      }
      this.acceptedWorkspace = workspace;
      this.acceptedWorkspaceRevision = revision;
      this.clearLandedGlide();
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
    workspace: MainWorkspace,
    outputs: readonly FieldSessionOutput[],
    session: number,
    document: number,
  ) {
    const active = workspace.experiments.active;
    // Every scalar a view draws has a channel: its subject, and the Field's or the lines' other quantity.
    for (const view of workspace.modes[active].views) {
      const grid = viewGridKey(workspace, view);
      for (const ref of viewScalars(view, this.outputAvailable)) {
        const descriptor = outputs.find(
          (item) => item.grid === grid && fieldRefKey(item.descriptor.ref) === fieldRefKey(ref),
        )?.descriptor;
        if (descriptor) {
          this.executedScalarOutputs.set(scalarChannelKey(active, view.id, ref), {
            session,
            document,
            latticeId: descriptor.lattice.id,
          });
        }
      }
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
    this.acceptedGlide = undefined;
    this.keyboardInspectedObject.value = undefined;
    // A replacement recreates every grid at rest.
    this.haltedGrids.value = new Set();
    this.pendingGridRestarts.clear();
    this.pendingRestartTime = false;
    this.pendingLaunch = {};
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
    this.autoSnapChannels.clear();
    this.scalarPolicyRevisions.clear();
    this.pendingScalarPolicies.clear();
    this.sentScalarPolicies.clear();
    this.effectiveControls.value = new Map();
    this.probes.cell.value = null;
    this.recentCommits.length = 0;
    batch(() => {
      this.accept(result, document, workspace, revision, scope);
      if (replacement.carriedViews || scope === 'all') {
        this.selectViews([workspace.modes[workspace.experiments.active].views[0].id]);
        this.carriedViewLoads.value += 1;
      }
    });
    // An edit made while the scene loaded is stored but was never sent; send it with the follow-up workspace.
    this.captureScalarPolicyChanges(workspace, this.workspace.value);
    this.captureAuthoredLivingBaseline(document, workspace, replacement.origin);
  }
  private planEditBatch(edits: readonly PendingEdit[]) {
    const { activate, scope, history } = edits[0];
    for (const { inspectedSetup } of edits) {
      if (inspectedSetup && this.inspectedSetup(inspectedSetup.selected)?.object !== inspectedSetup.anchor) {
        throw Error('The inspected Setup target changed or is disabled.');
      }
    }
    const operations = edits.flatMap((edit) => edit.operations);
    const presentationOnly = operations.length > 0 && operations.every(isPresentationEdit);
    const switched = scope !== this.acceptedWorkspace.experiments.active,
      structural = history === 'structural';
    const before = this.document.value;
    const beforePermissions = this.activatedCustomCode.value;
    const applied = applyFieldEdits(before, operations);
    const base = structural
      ? this.withWorkspaceSolo(
          edits[0].workspace,
          withFollowedOutputs(
            this.cleanRemovedWorkspaceReferences(edits[0].workspace, applied.removedIds),
            applied.document,
          ),
        )
      : switched
        ? edits[0].workspace
        : this.acceptedWorkspace;
    const paintedPreset = edits.findLast((edit) => edit.paintedPreset !== undefined)?.paintedPreset;
    const workspace = paintedPreset === undefined ? base : this.withPaintedPreset(base, paintedPreset);
    const sendsWorkspace = structural || switched || workspace !== base;
    const revision = structural || switched ? edits[0].revision : this.acceptedWorkspaceRevision;
    return {
      edits,
      operations,
      presentationOnly,
      activate,
      scope,
      history,
      structural,
      paintedPreset,
      before,
      beforePermissions,
      applied,
      workspace,
      sendsWorkspace,
      revision,
    };
  }
  private withPaintedPreset(workspace: MainWorkspace, preset: string): MainWorkspace {
    const painted = workspace.modes.painted;
    return painted.preset === preset
      ? workspace
      : this.withWorkspaceSolo(workspace, {
          ...workspace,
          modes: { ...workspace.modes, painted: { ...painted, preset } },
        });
  }
  private acceptEditBatch(plan: ReturnType<MainController['planEditBatch']>, result: FieldSessionCommit) {
    const { edits, operations, activate, scope, history, structural, before, beforePermissions, applied } =
      plan;
    if (structural && applied.removedIds.length) {
      this.workspace.value = this.cleanRemovedWorkspaceReferences(this.workspace.value, applied.removedIds);
      this.forgetHaltedGrids(applied.removedIds);
      this.workspaceRevision++;
      this.labels.reconcile();
      this.probes.reconcile();
    }
    if (structural) {
      this.reconcileCustomPermissions(applied.document);
    } else {
      this.recordCustomActivation(applied.document, false, activate, fieldEditCustomCodeTargets(operations));
    }
    if (structural) {
      this.followLiveOutputs(applied.document);
    }
    if (applied.gridRestartIds.length) {
      this.forgetHaltedGrids(applied.gridRestartIds);
    }
    const glide = this.acceptedGlide;
    if (glide && operations.includes(glide.landing.operations[0])) {
      glide.landedEdits = true;
    }
    this.accept(result, applied.document, plan.workspace, plan.revision);
    if (plan.paintedPreset !== undefined && !this.commands.replacementQueued) {
      this.workspace.value = this.withPaintedPreset(this.workspace.value, plan.paintedPreset);
    }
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
  private clearLandedGlide() {
    const glide = this.acceptedGlide;
    if (
      glide?.landedEdits &&
      glide.landingCameraRevision !== undefined &&
      this.acceptedWorkspaceRevision >= glide.landingCameraRevision
    ) {
      this.acceptedGlide = undefined;
    }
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
    // An edit waiting for its shaders holds back the stages that must follow it in order; advance and draw go on.
    let held = false;
    try {
      // One bounded pass: each stage looks at the queue once, then the frame draws once. Work that arrives
      // while a stage awaits waits for the next frame, so a slow custom source cannot starve the draw.
      const queued = this.commands.takeReplacement(),
        waitingReplacement =
          !queued && this.compiling && 'replacement' in this.compiling ? this.compiling : undefined;
      if (waitingReplacement && !waitingReplacement.done) {
        held = true;
      } else if (queued || waitingReplacement) {
        const candidate = queued ? this.withRetainedPainted(queued) : waitingReplacement!.replacement,
          refused = waitingReplacement?.error;
        attemptedRevision = candidate.revision;
        this.compiling = undefined;
        this.commands.setRunningReplacement(candidate);
        let result: FieldSessionCommit | FieldSessionCompiling | undefined;
        try {
          if (refused !== undefined) {
            throw refused;
          }
          result = await this.session.replaceAhead(
            candidate.document,
            candidate.workspace,
            candidate.activate,
            candidate.customCodeGrants,
          );
        } finally {
          if (result?.kind !== 'compiling') {
            this.preparingReplacement.value = null;
            this.commands.setRunningReplacement(undefined);
            this.replacementPending.value = this.commands.replacementQueued;
            // Rejected and nothing queued behind it: the setup shown was never left.
            if (!result && !this.disposed && !this.terminalError && !this.commands.replacementQueued) {
              if (this.leaving) {
                this.publishDeparture(this.leaving);
              }
            }
          }
        }
        this.assertExecutionOpen();
        if (result.kind === 'compiling') {
          // The old scene keeps drawing; the replacement stays the running one until it commits or is superseded.
          this.compiling = this.awaitCompile({ replacement: candidate }, result.ready);
          if (!this.commands.replacementQueued) {
            this.preparingReplacement.value = candidate.workspace;
          }
          held = true;
        } else {
          this.acceptReplacement(candidate, result);
          const left = this.leaving;
          if (left) {
            left.accepted = true;
            if (this.commands.replacementQueued) {
              return;
            }
            this.publishDeparture(left);
          }
          if (this.fade?.revision === candidate.revision) {
            this.fade.accepted = true;
            if (left) {
              this.startGlide(left.showing, candidate);
            }
          }
        }
      }
      if (this.commands.head?.kind === 'recording-reset') {
        this.commands.shift();
        const failureRevision = this.probes.recordingResetStarted();
        try {
          const result = await this.session.resetRecording();
          this.assertExecutionOpen();
          this.probes.recordingResetAccepted(result.retiredThroughStreamId, failureRevision);
        } catch (error) {
          this.assertExecutionOpen();
          this.probes.recordingResetRejected(error);
        }
      }
      if (!held && this.commands.head?.kind === 'edit') {
        // The compile belongs to these very entries: a coalesced replacement or a longer batch asks again.
        const edits = this.commands.peekEditBatch(),
          waiting = this.compiling && 'edits' in this.compiling ? this.compiling : undefined,
          compiling =
            waiting?.edits.length === edits.length &&
            waiting.edits.every((edit, index) => edit === edits[index])
              ? waiting
              : undefined;
        this.compiling = compiling;
        if (compiling?.error !== undefined) {
          this.compiling = undefined;
          activeEdits = this.commands.takeEditBatch();
          throw compiling.error;
        }
        if (compiling && !compiling.done) {
          held = true;
        } else {
          this.compiling = undefined;
          const plan = this.planEditBatch((activeEdits = this.commands.takeEditBatch()));
          attemptedRevision = plan.revision;
          if (
            plan.history === 'record' &&
            plan.applied.inverse.length &&
            !canCollectFieldEdit(plan.before, plan.operations)
          ) {
            throw Error('This edit requires its own history owner');
          }
          const result = await this.session.editAhead(
            plan.operations,
            plan.activate,
            plan.sendsWorkspace ? plan.workspace : undefined,
            undefined,
            // Forward edits keep motion running: transforms move the running pose, and a motion edit lets the
            // affected objects continue under the new settings (fx-9khvq).
            undefined,
            plan.presentationOnly ? undefined : this.scalarPolicyUpdatesForDispatch(plan.workspace),
          );
          this.assertExecutionOpen();
          if (result.kind === 'compiling') {
            this.compiling = this.awaitCompile({ edits }, result.ready);
            if (this.disposed || this.commands.replacementQueued) {
              // The scene these edits were planned on is going away: they must not run on the next one.
              this.compiling = undefined;
              rejectEdits(
                activeEdits,
                new Error(this.disposed ? 'Controller is disposed' : 'Scene replaced'),
              );
            } else {
              this.commands.putBack(activeEdits);
              held = true;
            }
            activeEdits = [];
          } else {
            this.acceptEditBatch(plan, result);
            activeEdits = [];
          }
        }
      }
      if (this.gestures.acceptedGesture && this.gestures.acceptedGesture !== this.propertyGesture) {
        this.gestures.finish();
      }
      const historyHead = this.commands.head;
      const waitingHistory =
        historyHead?.kind === 'history' &&
        this.compiling &&
        'history' in this.compiling &&
        this.compiling.history === historyHead
          ? this.compiling
          : undefined;
      if (!held && waitingHistory && !waitingHistory.done) {
        held = true;
      } else if (!held && historyHead?.kind === 'history') {
        const request = historyHead;
        this.compiling = undefined;
        this.commands.shift();
        this.commands.startHistory(request);
        this.gestures.finish();
        // Undo and Redo steps commit one after another, each when its shaders are ready (fx-pewd3): a request that
        // must wait goes back to the head, and its own step is not taken until it commits.
        let putBack = false;
        try {
          const token =
            request.direction === 'undo'
              ? this.history.peekUndo(request.scope)
              : this.history.peekRedo(request.scope);
          if (token) {
            const switched = request.scope !== this.acceptedWorkspace.experiments.active;
            const operations = request.direction === 'undo' ? token.entry.inverse : token.entry.forward;
            const presentationOnly = operations.length > 0 && operations.every(isPresentationEdit);
            const applied = applyFieldEdits(this.document.value, operations);
            // Removing objects (Undo of an add, Redo of a removal) drops selections and bindings to them.
            const removes = applied.removedIds.length > 0;
            const base = removes
              ? this.cleanRemovedWorkspaceReferences(request.workspace, applied.removedIds)
              : request.workspace;
            // Undo or Redo of a Combine changes the outputs a view may show: the views move with it.
            const followed = this.withWorkspaceSolo(base, withFollowedOutputs(base, applied.document));
            const sendsWorkspace = switched || removes || followed !== base;
            const workspace = sendsWorkspace ? followed : this.acceptedWorkspace;
            const revision = sendsWorkspace ? request.revision : this.acceptedWorkspaceRevision;
            attemptedRevision = revision;
            const grants =
              request.direction === 'undo'
                ? token.entry.codeGrants?.inverse
                : token.entry.codeGrants?.forward;
            // Pose Undo and Redo restart from the authored setup, since inverse pose deltas go stale; motion
            // settings without a pose edit continue like the original edit (fx-9khvq). A Gravity Setup may
            // change the release behavior and the authored velocity together.
            const spatialReplay = operations.some((operation) => operation.kind === 'patch-spatial-transform')
              ? 'restart-affected'
              : undefined;
            if (waitingHistory?.error !== undefined) {
              throw waitingHistory.error;
            }
            const result = await this.session.editAhead(
              operations,
              false,
              sendsWorkspace ? workspace : undefined,
              grants,
              spatialReplay,
              presentationOnly ? undefined : this.scalarPolicyUpdatesForDispatch(workspace),
              true,
            );
            this.assertExecutionOpen();
            if (result.kind === 'compiling') {
              // A replay planned on a scene that is going away is dropped.
              if (!this.disposed && !this.commands.replacementQueued) {
                this.compiling = this.awaitCompile({ history: request }, result.ready);
                this.commands.putBackHistory(request);
                putBack = held = true;
              }
            } else {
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
                this.forgetHaltedGrids(applied.removedIds);
                this.workspaceRevision++;
                this.labels.reconcile();
                this.probes.reconcile();
              }
              this.followLiveOutputs(applied.document);
              if (applied.gridRestartIds.length) {
                this.forgetHaltedGrids(applied.gridRestartIds);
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
          }
        } finally {
          if (!putBack) {
            this.commands.settleHistory(request);
          }
        }
      }
      // A replacement queued during an earlier stage carries its own workspace: wait for the next pass.
      const waitingWorkspace = this.compiling && 'workspace' in this.compiling ? this.compiling : undefined;
      if (waitingWorkspace && !waitingWorkspace.done) {
        held = true;
      } else if (waitingWorkspace) {
        this.compiling = undefined;
        if (waitingWorkspace.error !== undefined) {
          attemptedRevision = this.workspaceRevision;
          throw waitingWorkspace.error;
        }
      }
      const snap = held ? undefined : this.takeAutoSnap();
      if (
        !held &&
        !this.commands.replacementQueued &&
        (snap ||
          this.acceptedWorkspaceRevision !== this.workspaceRevision ||
          this.acceptedWorkspace.experiments.active !== this.workspace.value.experiments.active)
      ) {
        const target = this.workspace.value,
          revision = this.workspaceRevision;
        attemptedRevision = revision;
        const result = await this.session.setWorkspaceAhead(
          target,
          this.scalarPolicyUpdatesForDispatch(target),
          snap,
        );
        this.assertExecutionOpen();
        if (result.kind === 'compiling') {
          // A Look that needs a new display compiles while the picture goes on; the Auto snap is still owed.
          this.autoSnapDue ||= snap === 'all';
          if (typeof snap === 'object') {
            snap.forEach((key) => this.autoSnapChannels.add(key));
          }
          this.compiling = this.awaitCompile({ workspace: true as const }, result.ready);
          held = true;
        } else {
          this.acceptWorkspace(result, target, revision);
        }
      }
      for (const id of held ? [] : this.pendingGridRestarts) {
        this.pendingGridRestarts.delete(id);
        const result = await this.session.gridInput(id, { restart: true });
        this.assertExecutionOpen();
        this.accept(result, this.document.value, this.acceptedWorkspace, this.acceptedWorkspaceRevision);
      }
      if (!held && this.commands.head?.kind === 'grid-poke') {
        const poke = this.commands.head;
        this.commands.shift();
        const accepted = this.acceptedView,
          target = this.rippleTarget(poke.surface),
          revision = this.acceptedWorkspaceRevision;
        if (
          target &&
          accepted.commit &&
          !this.commands.replacementQueued &&
          accepted.commit.generation.session === poke.session &&
          accepted.commit.generation.document === poke.document &&
          target.node.id === poke.grid &&
          fieldRefKey(target.output) === fieldRefKey(poke.output) &&
          this.pointFitsGrid(accepted.document, target.node, accepted.commit, poke.point)
        ) {
          const amplitude =
            target.node.grid.solver === 'wave' ? 1 : Math.min(0.04, target.node.grid.params.depthMargin);
          const result = await this.session.gridInput(target.node.id, {
            pokes: [{ x: poke.point[0], y: poke.point[1], amplitude }],
          });
          this.assertExecutionOpen();
          this.accept(result, accepted.document, accepted.workspace, revision);
        }
      }
      if (this.pendingRestartTime && !held) {
        this.pendingRestartTime = false;
        const result = await this.session.restartTime();
        this.assertExecutionOpen();
        this.accept(result, this.document.value, this.acceptedWorkspace, this.acceptedWorkspaceRevision);
      }
      if (this.pendingSeconds > 0) {
        const seconds = this.pendingSeconds;
        this.pendingSeconds = 0;
        this.recentAdvances.push({ at: this.lastFrame ?? 0, seconds });
        const launch = this.pendingLaunch;
        this.pendingLaunch = {};
        const result = await this.session.advance(seconds, undefined, {
          held: this.heldObjects,
          ...(Object.keys(launch).length ? { launch } : {}),
        });
        this.assertExecutionOpen();
        this.accept(result, this.document.value, this.acceptedWorkspace, this.acceptedWorkspaceRevision);
      }
      const frame = await this.session.draw();
      this.assertExecutionOpen();
      this.acceptFrame(frame);
      this.runFade();
    } catch (error) {
      if (error && typeof error === 'object' && 'sourceId' in error && typeof error.sourceId === 'string') {
        this.customTimeoutSourceId.value = error.sourceId;
      }
      flashRefusedEditOrigins(activeEdits.flatMap((edit) => edit.originControlIds ?? []));
      rejectEdits(activeEdits, error);
      if (this.disposed || this.terminalError) {
        return;
      }
      if (!this.fade?.running && !this.commands.replacementQueued) {
        this.finishGlide();
        this.endFade();
      }
      this.pendingSeconds = 0;
      this.probes.dropPendingCell();
      if (this.workspaceRevision <= attemptedRevision) {
        batch(() => {
          this.pendingReplacedLooks.clear();
          this.replacedLooks.value = this.acceptedReplacedLooks;
          this.workspace.value = this.acceptedWorkspace;
          this.workspaceRevision = this.acceptedWorkspaceRevision;
        });
      }
      const message = error instanceof Error ? error.message : String(error);
      for (const operation of activeEdits.flatMap((edit) => edit.operations)) {
        if (operation.kind !== 'replace-grid') {
          continue;
        }
        const current = findFieldObject(this.document.value.root, operation.target);
        const refusal =
          current?.kind === 'grid'
            ? gridSizeRefusal(message, current.id, operation.grid.size, current.grid.size)
            : null;
        if (refusal) {
          this.gridSizeRefusal.value = refusal;
          break;
        }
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
      // Busy until the waiting edit commits, as it was while the pass itself waited for the shaders.
      this.busy.value = held && !this.disposed && !this.terminalError;
      if (!this.disposed && !this.terminalError) {
        this.probes.frame(this.document.value.callouts?.some(({ anchor }) => anchor.kind === 'sod-front'));
        void this.captureLensFocus();
        void this.probes.capture();
        void this.labels.captureLabels();
      }
    }
  }
  /** Tracks a compile the session started for `owner`: the pump asks again once `done`, or throws `error`. */
  private awaitCompile<Owner extends object>(owner: Owner, ready: Promise<void>) {
    const waiting: Owner & { done: boolean; error?: unknown } = { ...owner, done: false };
    ready.then(
      () => {
        waiting.done = true;
      },
      (error) => {
        waiting.done = true;
        waiting.error = error ?? new Error('Shader compilation failed');
      },
    );
    return waiting;
  }
  /** What to re-fit now: everything after a finished edit with no gesture open, plus what Fit colors now named. */
  private takeAutoSnap(): AutoSnap | undefined {
    const all = this.autoSnapDue && !this.gestures.acceptedGesture;
    const named = [...this.autoSnapChannels];
    if (all) {
      this.autoSnapDue = false;
    }
    this.autoSnapChannels.clear();
    return all ? 'all' : named.length ? named : undefined;
  }
  private loadScene(id: string, seed: number) {
    this.endSolo();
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
    // The scene's mirror lines and slice rate replace the retained ones: present sets them, absent removes them.
    const {
      symmetry: _retainedSymmetry,
      sliceRate: _retainedSliceRate,
      props: _retainedProps,
      callouts: _retainedCallouts,
      ...retainedBase
    } = retainedDocument;
    const document: FieldDocument = {
      ...retainedBase,
      ...(incoming.document.symmetry ? { symmetry: incoming.document.symmetry } : {}),
      ...(incoming.document.sliceRate === undefined ? {} : { sliceRate: incoming.document.sliceRate }),
      ...(incoming.document.props === undefined ? {} : { props: incoming.document.props }),
      ...(incoming.document.callouts === undefined
        ? {}
        : { callouts: incoming.document.callouts.map((callout) => copySceneCallout(callout, ids)) }),
      root: {
        ...retainedDocument.root,
        children: retainedDocument.root.children.map((node) =>
          node.id === previous.experiments.living && node.kind === 'group'
            ? { ...node, children: source.children.map((child) => remapFieldSubtree(child, ids)) }
            : node,
        ),
      },
    };
    const remap = (view: WorkspaceView) => ({
      subject: remapFieldRef(view.subject, ids),
      thresholdQuantity: view.thresholdQuantity && remapFieldRef(view.thresholdQuantity, ids),
      policies: view.policies.map(({ quantity, policy }) => ({
        quantity: remapFieldRef(quantity, ids),
        policy: copyScalarPolicy(policy),
      })),
    });
    const { analysisPresetOverride: _override, ...retained } = previous;
    const sceneViews = incoming.workspace.modes.living.views,
      sceneQuantities = remap(sceneViews[0]),
      reference = sceneLookReference(id, seed);
    const incomingIndex = new Map(descendants(document.root).map((node) => [node.id, node]));
    const prior = previous.modes.living.provenance;
    const priorScene = prior.kind === 'preset' ? prior.id : undefined;
    const priorReference = sceneLookReference(
      priorScene ?? 'droplets',
      prior.kind === 'preset' ? prior.seed : 17,
    );
    const priorIndex = new Map(descendants(retainedDocument.root).map((node) => [node.id, node]));
    const recommended = {
      look: createLook('recommended', reference),
      lookId: 'recommended',
      showPresetId: 'look/recommended',
    };
    const keepsEditedLook = (view: WorkspaceView) => {
      if (view.lookId !== 'custom') {
        return false;
      }
      const object = priorIndex.get(view.subject.object);
      const preset =
        globalLookPreset(view.showPresetId, priorReference) ??
        (object &&
          view.showPresetId &&
          desktopShowPresets({
            root: retainedDocument.root,
            subject: view.subject,
            object,
            available: (ref) => fieldOutputAvailable(priorIndex, ref),
            reference: priorReference,
            sceneId: priorScene,
          }).find(({ key }) => key === view.showPresetId));
      return (
        !preset || lookDifferences(fitLook(preset.look, view.subject), view.look, view.subject).length > 0
      );
    };
    const rebuilt = (view: WorkspaceView, subject: FieldRef) => {
      const global = globalLookPreset(view.showPresetId ?? `look/${view.lookId}`, reference);
      if (global) {
        return { look: global.look, lookId: global.lookId, showPresetId: global.key };
      }
      if (view.showPresetId) {
        const object = incomingIndex.get(subject.object);
        const preset =
          object &&
          desktopShowPresets({
            root: document.root,
            subject,
            object,
            available: (ref) => fieldOutputAvailable(incomingIndex, ref),
            reference,
            sceneId: id,
          }).find(({ key }) => key === view.showPresetId);
        return preset ? { look: preset.look, lookId: preset.lookId, showPresetId: preset.key } : recommended;
      }
      return { look: view.look, lookId: view.lookId };
    };
    // A scene carrying views sets them, each with its output and Look, unless Keep current look is on (fx-4udlg).
    // Otherwise views keep their count, contour mode, density, Fix grid and X-ray, and show the scene's output with
    // its policy; without Keep current look, A takes the scene's Look and preset Looks are rebuilt (fx-042zc).
    const setsViews = sceneReplacesViewLayout(incoming, previous.keepCurrentLook);
    const views = (
      setsViews
        ? sceneViews.map(({ showPresetId, ...view }) => {
            const quantities = remap(view);
            return { ...view, ...quantities, ...rebuilt({ ...view, showPresetId }, quantities.subject) };
          })
        : previous.modes.living.views.map((sourceView, index) => {
            const { showPresetId, ...view } = sourceView;
            const keep = previous.keepCurrentLook || (index > 0 && keepsEditedLook(sourceView));
            const look = keep
              ? { look: view.look, lookId: view.lookId }
              : index === 0
                ? sceneViews[0].showPresetId
                  ? rebuilt(sceneViews[0], sceneQuantities.subject)
                  : recommended
                : rebuilt({ ...view, showPresetId }, sceneQuantities.subject);
            return {
              ...view,
              ...sceneQuantities,
              ...look,
              ...(keep && showPresetId ? { showPresetId } : {}),
            };
          })
    )
      // Each view's Look is fitted to the output it now shows (Q4), so a kept or rebuilt Look draws there.
      .map((view) => withEligibleThreshold({ ...view, look: fitLook(view.look, view.subject) }));
    const mode: ModeWorkspace = {
      provenance: incoming.workspace.modes.living.provenance,
      views,
      inspectedCell: null,
    };
    const aggregate = incoming.workspace.experiments.scalarAggregate;
    const authoredPoint = setsViews ? incoming.workspace.probes.point : null;
    const authoredLine = incoming.workspace.probes.line;
    const lineView = authoredLine && views[sceneViews.findIndex(({ id }) => id === authoredLine.view)];
    const setsCamera =
      id === opticalHalfAdderCalibration.sceneId || (id === 'grid-elastic-earthquake' && setsViews);
    const workspace = withEligibleLineProbe({
      ...retained,
      ...(setsCamera && { camera: incoming.workspace.camera }),
      experiments: {
        ...previous.experiments,
        active: 'living',
        scalarAggregate: aggregate === null ? null : (ids.get(aggregate) ?? aggregate),
      },
      modes: { ...previous.modes, living: mode },
      selection: incoming.workspace.selection.map((id) => ids.get(id) ?? id),
      probes: {
        point: authoredPoint,
        line:
          authoredLine && lineView
            ? {
                ...authoredLine,
                view: lineView.id,
                ...(authoredLine.quantity ? { quantity: remapFieldRef(authoredLine.quantity, ids) } : {}),
              }
            : null,
        recording: authoredPoint !== null && incoming.workspace.probes.recording,
      },
      playback: incoming.workspace.playback,
      tool: 'pan',
      ...(incoming.workspace.analysisPresetOverride
        ? { analysisPresetOverride: incoming.workspace.analysisPresetOverride }
        : {}),
    });
    this.queueReplacement(
      document,
      workspace,
      false,
      replacement?.scope === 'all' ? 'all' : 'living',
      'preset',
      setsViews ? { carriedViews: true } : undefined,
    );
  }
  canRestoreLook(view: number): boolean {
    return this.replacedLooks.value[this.workspace.value.experiments.active]?.has(view) ?? false;
  }
  private updateLookReplacements(next: MainWorkspace, saved: ReadonlyMap<number, ReplacedLook>) {
    batch(() => {
      this.updateView(next);
      const looks = { ...this.replacedLooks.peek(), [next.experiments.active]: saved };
      this.pendingReplacedLooks.set(this.workspaceRevision, looks);
      this.replacedLooks.value = looks;
    });
  }
  /** A refusal restores the saved Looks from the same workspace revision it restores on the stage. */
  private acceptLookReplacements(revision: number, scope?: Replacement['scope']) {
    for (const [pending, looks] of this.pendingReplacedLooks) {
      if (pending > revision) {
        break;
      }
      this.acceptedReplacedLooks = looks;
      this.pendingReplacedLooks.delete(pending);
    }
    if (scope) {
      this.acceptedReplacedLooks = scope === 'living' ? { painted: this.acceptedReplacedLooks.painted } : {};
      this.replacedLooks.value = this.acceptedReplacedLooks;
    }
  }
  private replaceViewLooks(before: MainWorkspace, next: MainWorkspace) {
    const mode = before.experiments.active;
    const provenance = before.modes[mode].provenance;
    const sceneId = provenance.kind === 'preset' ? provenance.id : undefined;
    const reference = sceneLookReference(
      sceneId ?? 'droplets',
      provenance.kind === 'preset' ? provenance.seed : 17,
    );
    const saved = new Map(this.replacedLooks.peek()[mode]);
    let changed = false;
    for (const view of before.modes[mode].views) {
      const replacement = activeView(next, view.id);
      if (
        !replacement ||
        (sameCompositionValue(view.look, replacement.look) &&
          view.lookId === replacement.lookId &&
          view.showPresetId === replacement.showPresetId)
      ) {
        continue;
      }
      const baseline =
        view.showPresetId &&
        (globalLookPreset(view.showPresetId, reference) ??
          this.showPresetsFor(view, reference, sceneId).find(({ key }) => key === view.showPresetId));
      if (
        baseline
          ? lookDifferences(fitLook(baseline.look, view.subject), view.look, view.subject).length > 0
          : view.lookId === 'custom'
      ) {
        saved.set(view.id, { look: view.look, lookId: view.lookId, showPresetId: view.showPresetId });
        changed = true;
      } else {
        changed = saved.delete(view.id) || changed;
      }
    }
    if (changed) {
      this.updateLookReplacements(next, saved);
    } else {
      this.updateView(next);
    }
  }
  /** Applies a view reducer's result, skipping one that changed nothing. */
  private updateView(next: MainWorkspace) {
    if (next !== this.workspace.value) {
      this.updateWorkspace(next);
    }
  }
  handle(intent: MainControlIntent) {
    if (intent.kind === 'zoom' || intent.kind === 'fit-camera') {
      this.finishGlideForCameraInput();
    }
    const w = this.workspace.value,
      active = w.experiments.active,
      mode = w.modes[active];
    switch (intent.kind) {
      case 'mutate':
        this.mutate();
        return;
      case 'mutate-amount':
        this.mutateAmount.value = Math.min(
          mutateAmountPercent.max,
          Math.max(mutateAmountPercent.min, intent.percent),
        );
        return;
      case 'experiment':
        this.endSolo();
        this.pendingSeconds = 0;
        this.updateWorkspace(withActiveExperiment(this.workspace.value, intent.mode));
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
      case 'restart-time':
        this.restartTime();
        return;
      case 'loop':
        this.updateWorkspace(withLoop(w, intent.value));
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
      case 'add-view': {
        this.endSolo();
        const added = withAddedView(this.workspace.value, this.viewSelection[0]);
        if (added) {
          this.updateWorkspace(added.workspace);
          this.selectViews([added.id]);
        }
        return;
      }
      case 'remove-view': {
        if (this.replacementPending.value || this.commands.replacementQueued) {
          return;
        }
        this.endSolo();
        const current = this.workspace.value,
          views = current.modes[current.experiments.active].views;
        const removed = removableView(views, this.viewSelection);
        if (removed !== undefined) {
          const kept = views.flatMap(({ id }) => (id === removed ? [] : id)),
            at = views.findIndex(({ id }) => id === removed);
          const next = withRetainedViews(current, kept);
          const saved = this.replacedLooks.peek()[current.experiments.active];
          if (saved?.has(removed)) {
            const retained = new Map(saved);
            retained.delete(removed);
            this.updateLookReplacements(next, retained);
          } else {
            this.updateWorkspace(next);
          }
          // The next view, or the previous when the last went, as closing a browser tab does (fx-506xf).
          this.selectViews([kept[Math.min(at, kept.length - 1)]]);
        }
        return;
      }
      case 'art-contour-mode':
        this.updateView(withArtContourMode(w, intent.views, intent.mode));
        return;
      case 'keep-look':
        this.updateWorkspace(withKeepCurrentLook(w, intent.value));
        return;
      case 'analysis-samples':
        this.updateView(withViewSamples(w, intent.views, intent.samples));
        return;
      case 'fixed-grid':
        this.updateView(withViewFixedGrid(w, intent.views, intent.value));
        return;
      case 'edit-handles':
        this.updateWorkspace(withEditHandles(w, intent.value));
        return;
      case 'diagram':
        this.updateWorkspace(withDiagram(w, intent.value));
        return;
      case 'xray':
        this.updateView(withViewXray(w, intent.views, intent.value));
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
      case 'symmetry':
        void this.setSymmetry(intent.symmetry).catch((error: unknown) => {
          this.error.value = error instanceof Error ? error.message : String(error);
        });
        return;
      case 'member-motion': {
        // Inside the Motion panel's focus bracket the edit joins its gesture, so a typed value is one Undo step;
        // otherwise it is a step of its own. Either way the step has the control's name.
        const held = this.propertyGesture?.key === 'member-motion' && this.propertyGesture.scope === active;
        if (!held) {
          this.beginPropertyGesture('member-motion', 'Field member motion');
        }
        const patch =
          'motion' in intent
            ? { memberMotion: intent.motion }
            : { memberSettings: { activity: intent.activity } };
        void this.edit([{ kind: 'patch-motion', targets: [intent.object], patch }], false, 'member-motion');
        if (!held) {
          this.endPropertyGesture();
        }
        return;
      }
      case 'look-settings':
        this.updateView(withViewLookChanges(w, intent.views, intent.changes));
        return;
      case 'reset-look-setting':
        this.updateView(
          intent.byView.reduce((next, { view, changes }) => withViewLookChanges(next, [view], changes), w),
        );
        return;
      case 'scalar-policy':
        this.editShownPolicies(
          intent.views,
          (shown) => editedScalarPolicy(shown, intent.changes),
          intent.quantity,
        );
        return;
      case 'scalar-threshold':
        this.setScalarThreshold(intent.views, intent.threshold, intent.quantity);
        return;
      case 'scalar-bounds':
        this.setScalarBounds(intent.views, intent.bounds, intent.quantity);
        return;
      case 'restore-look': {
        if (this.replacementPending.value || this.commands.replacementQueued) {
          return;
        }
        const saved = new Map(this.replacedLooks.peek()[active]);
        let next = w;
        for (const id of intent.views) {
          const previous = saved.get(id);
          if (previous) {
            next = withViewLook(next, [id], previous.look, previous.lookId, previous.showPresetId);
            saved.delete(id);
          }
        }
        if (next !== w) {
          this.updateLookReplacements(next, saved);
        }
        return;
      }
      case 'look': {
        if (this.replacementPending.value || this.commands.replacementQueued) {
          return;
        }
        const provenance = mode.provenance,
          reference = sceneLookReference(
            provenance.kind === 'preset' ? provenance.id : 'droplets',
            provenance.kind === 'preset' ? provenance.seed : 17,
          );
        const preset = globalLookPreset(`look/${intent.id}`, reference);
        if (preset) {
          this.replaceViewLooks(w, withViewLook(w, intent.views, preset.look, preset.lookId, preset.key));
        }
        return;
      }
      case 'show-preset': {
        if (active !== 'living' || this.replacementPending.value || this.commands.replacementQueued) {
          return;
        }
        const provenance = this.acceptedView.workspace.modes.living.provenance;
        const sceneId = provenance.kind === 'preset' ? provenance.id : undefined;
        const reference = sceneLookReference(
          sceneId ?? 'droplets',
          provenance.kind === 'preset' ? provenance.seed : 17,
        );
        let next = w;
        for (const view of mode.views) {
          if (intent.views.includes(view.id)) {
            const preset = this.showPresetsFor(view, reference, sceneId).find(({ key }) => key === intent.id);
            if (preset) {
              next = withViewLook(next, [view.id], preset.look, preset.lookId, preset.key);
            }
          }
        }
        if (next !== w) {
          this.replaceViewLooks(w, next);
        }
        return;
      }
      case 'setup-preset': {
        const accepted = this.acceptedView;
        const acceptedWorkspace = accepted.workspace;
        if (
          this.replacementPending.value ||
          this.commands.replacementQueued ||
          active !== 'living' ||
          acceptedWorkspace.experiments.active !== 'living'
        ) {
          return;
        }
        if (
          intent.inspected !== undefined &&
          (w.selection.length !== 1 ||
            w.selection[0] !== intent.inspected.selected ||
            this.inspectedSetup(intent.inspected.selected, intent.inspected.emitter)?.object !==
              intent.object)
        ) {
          return;
        }
        const target = findFieldObject(accepted.document.root, intent.object);
        const subject = intent.inspected?.selected ?? activeViews(acceptedWorkspace)[0].subject.object;
        const scalarTarget = target?.id === subject && scalarSetupTarget(accepted.document.root, target);
        const waveGrid =
          target?.kind === 'grid' && target.grid.solver === 'wave'
            ? waveOverviewGrid(accepted.document, acceptedWorkspace.experiments.living, subject)
            : undefined;
        const wave =
          waveGrid?.id === intent.object
            ? waveSetupOverview(
                accepted.document.root,
                waveGrid,
                intent.inspected?.emitter ?? (w.selection.length === 1 ? w.selection[0] : undefined),
              )
            : undefined;
        const bound =
          wave ??
          (target?.kind === 'grid' && target.grid.solver === 'quantum' && target.id === subject
            ? quantumSetupOverview(accepted.document, target)
            : undefined);
        const boundChoice = intent.reset
          ? bound?.applied?.id === intent.id
            ? bound.applied
            : undefined
          : bound?.choices.find(({ id }) => id === intent.id);
        const analytic = analyticSetupOverview(
          accepted.document.root,
          acceptedWorkspace.experiments.living,
          subject,
        );
        const analyticChoice =
          analytic?.anchor.id === intent.object
            ? analytic.choices.find(({ id }) => id === intent.id)
            : undefined;
        const setup =
          boundChoice ??
          analyticChoice ??
          (target?.kind === 'grid' && subject === target.id
            ? gridSetupChoices(target.grid).find(({ id }) => id === intent.id)
            : scalarTarget
              ? scalarSetup(intent.id, scalarTarget)
              : w.selection.length === 1 && w.selection[0] === intent.object
                ? gravitySetupChoices(
                    accepted.document.root,
                    acceptedWorkspace.experiments.living,
                    intent.object,
                  )?.choices.find(({ id }) => id === intent.id)
                : undefined);
        if (setup && !('reason' in setup && setup.reason)) {
          const operations: readonly FieldEditOperation[] =
            'operations' in setup
              ? analyticChoice === setup
                ? [
                    {
                      kind: 'apply-analytic-setup',
                      targets: [...new Set([intent.object, ...fieldEditTargets(setup.operations), subject])],
                      subject,
                      preset: setup.id,
                    },
                  ]
                : setup.operations
              : 'edits' in setup
                ? [
                    {
                      kind: 'restart' in setup ? 'apply-quantum-setup' : 'apply-wave-setup',
                      targets:
                        'target' in setup && setup.target
                          ? [intent.object, setup.target]
                          : 'emitter' in setup && setup.emitter
                            ? [intent.object, setup.emitter]
                            : [intent.object],
                      preset: setup.id,
                    },
                  ]
                : [{ kind: 'apply-grid-setup', target: intent.object, preset: setup.id }];
          this.endPropertyGesture();
          this.beginPropertyGesture('setup-preset', `Setup · ${setup.label}`);
          const inspectedSetup =
            intent.inspected === undefined
              ? undefined
              : { selected: intent.inspected.selected, anchor: intent.object };
          void this.edit(operations, false, 'setup-preset', 'living', 'record', { inspectedSetup });
          this.endPropertyGesture();
        }
        return;
      }
      case 'select-output':
        this.updateView(withSelectedOutput(w, intent.views, intent.output));
        return;
      case 'threshold-quantity':
        this.updateView(withViewThresholdQuantity(w, intent.views, intent.quantity));
        return;
      case 'reference-phase':
        this.updateView(withReferencePhase(w, intent.views, intent.referencePhase));
        return;
      case 'fit-colors':
        // Snaps the Auto range of the scale's quantity, the subject where the intent names none.
        for (const view of mode.views) {
          const ref = intent.views.includes(view.id)
            ? resolveQuantity(view.subject, intent.quantity)?.ref
            : undefined;
          if (ref && kindOf(ref) === 'scalar') {
            this.autoSnapChannels.add(this.channel(view.id, ref));
          }
        }
        return;
      case 'fit-threshold':
        this.fitCurrentScalarRanges(intent.views, intent.quantity);
        return;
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
        } else if (active === 'living') {
          const origin = this.authoredLivingBaseline?.origin,
            { provenance } = this.authoredLivingBaseline?.mode ?? {};
          if (origin === 'preset' && provenance?.kind === 'preset') {
            this.loadScene(provenance.id, provenance.seed);
            return;
          }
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
    this.endFade();
    this.available.value = false;
    this.session.dispose();
  }
}
