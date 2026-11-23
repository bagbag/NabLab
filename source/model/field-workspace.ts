import { defaultAutoTimes, maxAttackSeconds, maxHoldSeconds, maxMemorySeconds } from '../auto-threshold';
import { isSourceColorMixMode, sourceColorHex } from '../colors';
import {
  bloomSettings,
  causticSettings,
  copyFlowAppearance,
  copyLook,
  copyPhaseDensityAppearance,
  levelSpacings,
  levelStyles,
  gridUpscales,
  offsetRingSettings,
  ribbonBirths,
  ribbonColorings,
  ribbonFollows,
  ribbonStarts,
  ribbonSettings,
  type FlowAppearance,
  type LookSettings,
  type PhaseDensityAppearance,
} from '../looks';
import { fieldPalette, paletteValidateRange } from '../palettes';
import type { SceneDefinition } from '../scenes';
import {
  fieldOutputUnits,
  validateFieldDocument,
  type ExperimentReferences,
  type FieldDocument,
  type FieldObjectDefinition,
} from './field-document';
import {
  ambiguityRules,
  atReferencePhase,
  fieldRefKey,
  referencePhaseOf,
  validateFieldRef,
  type AmplitudeSelection,
  type FieldRef,
  type ScalarSelection,
  type NamedVectorSelection,
  type VelocitySelection,
} from './field-output';
import { kindOf } from './quantity';
import { validateProbePoint, type ProbePoint } from './scalar-probes';
import { viewCenterLimit, viewZoomRange } from './view-transform';

/** How art draws a scalar view's threshold line: per-pixel field lines, or real marching squares segments. */
export type ArtContourMode = 'field' | 'marching-squares';
export const artContourModes: readonly ArtContourMode[] = ['field', 'marching-squares'];
/** A scalar view's threshold and range policy. It lives in the view's binding, so it belongs to the output shown. */
export type ScalarPolicy = Readonly<
  Pick<
    SceneDefinition,
    'threshold' | 'autoThreshold' | 'autoRule' | 'autoFraction' | 'bounds' | 'ambiguity'
  > & {
    rangeMode: 'auto' | 'full' | 'estimated' | 'stress' | 'manual';
    /** Auto's times in scene seconds: see defaultAutoTimes. */
    attackSeconds: number;
    holdSeconds: number;
    memorySeconds: number;
    /** Sweeps the drawn level around the threshold; absent = off. A view setting, never an Undo step. */
    breathe?: Breathe;
  }
>;
/** `amount` is the share of half the threshold range the level swings by; `period` is in scene seconds. */
export type Breathe = Readonly<{ amount: number; period: number }>;
export const defaultBreathe: Breathe = Object.freeze({ amount: 0.45, period: 7 });
export const breathePeriodRange = Object.freeze({ min: 0.5, max: 120 });
/** The level's offset from the threshold in units of half the range, -amount..amount; 0 with Breathe off. */
export function breatheOffset(policy: ScalarPolicy, time: number): number {
  if (!policy.breathe) {
    return 0;
  }
  const cycle = time / policy.breathe.period;
  return policy.breathe.amount * Math.sin(2 * Math.PI * (cycle - Math.floor(cycle)));
}
export type ViewBinding =
  | Readonly<{
      kind: 'scalar';
      output: FieldRef<ScalarSelection>;
      contourMode?: ArtContourMode;
      policy: ScalarPolicy;
    }>
  | Readonly<{
      kind: 'velocity';
      output: FieldRef<VelocitySelection | NamedVectorSelection>;
      appearance: FlowAppearance;
    }>
  | (Readonly<{ kind: 'phase-density'; output: FieldRef<AmplitudeSelection> }> & PhaseDensityAppearance);
/**
 * One view of a mode (docs/architecture.md#view-shape). `id` is unique in its mode and stays with the view, so
 * runtime state follows it when an earlier view goes; letters come from position. `samples` is the view's
 * analysis density, and `fixedGrid` pins its grid to the rectangle that fills the window at zoom 1.
 */
export type WorkspaceView = Readonly<{
  id: number;
  binding: ViewBinding;
  look: LookSettings;
  lookId: string;
  samples: number;
  fixedGrid?: true;
  /** X-ray: the real marching squares over this view's Look, when it is scalar (`xrayLook`). */
  xray?: true;
}>;
export type SceneProvenance =
  | Readonly<{ kind: 'preset'; id: string; seed: number }>
  | Readonly<{ kind: 'authored'; origin: 'authored' | 'imported' }>;
export type ModeWorkspace = Readonly<{
  provenance: SceneProvenance;
  /** At least one; the first is A. */
  views: readonly WorkspaceView[];
  inspectedCell: Readonly<{ view: number; cell: readonly [number, number] }> | null;
}>;
/** Probes name the view they were placed on and read its current output on its grid. */
export type ProbeWorkspace = Readonly<{
  point: Readonly<{ view: number; position: ProbePoint }> | null;
  line: Readonly<{ view: number; start: ProbePoint; end: ProbePoint }> | null;
  recording: boolean;
}>;
export type MainWorkspace = Readonly<{
  experiments: ExperimentReferences & Readonly<{ active: 'painted' | 'living' }>;
  modes: Readonly<{
    painted: ModeWorkspace & Readonly<{ brushValue: number; preset: string }>;
    living: ModeWorkspace;
  }>;
  /** While a scene sets it, it wins over every view's density; editing any view's density clears it (fx-wlm0i). */
  analysisPresetOverride?: Readonly<{ preset: 'contour-lab'; samples: number }>;
  keepCurrentLook: boolean;
  camera: Readonly<{ x: number; y: number; zoom: number }>;
  /** `loop` is a lap in scene seconds; absent or 0 = off. Each lap is a Restart time (docs/architecture.md#scene-clock). */
  playback: Readonly<{ playing: boolean; speed: number; loop?: number }>;
  tool: 'pan' | 'edit' | 'inspect' | 'point' | 'line' | 'ribbon-point' | 'ribbon-line';
  editHandles: boolean;
  diagram: boolean;
  selection: readonly string[];
  probes: ProbeWorkspace;
}>;

function copyRef<S extends ScalarSelection | VelocitySelection | NamedVectorSelection | AmplitudeSelection>(
  ref: FieldRef<S>,
): FieldRef<S> {
  return { ...ref, ...(ref.derive ? { derive: [{ ...ref.derive[0] }] } : {}) };
}
export function copyScalarPolicy(policy: ScalarPolicy): ScalarPolicy {
  return {
    threshold: policy.threshold,
    autoThreshold: policy.autoThreshold,
    autoRule: policy.autoRule,
    autoFraction: policy.autoFraction,
    bounds: { min: policy.bounds.min, max: policy.bounds.max },
    ambiguity: policy.ambiguity,
    rangeMode: policy.rangeMode,
    attackSeconds: policy.attackSeconds,
    holdSeconds: policy.holdSeconds,
    memorySeconds: policy.memorySeconds,
    ...(policy.breathe ? { breathe: { ...policy.breathe } } : {}),
  };
}
export function copyViewBinding(view: ViewBinding): ViewBinding {
  switch (view.kind) {
    case 'scalar':
      return {
        kind: view.kind,
        output: copyRef(view.output),
        ...(view.contourMode === undefined ? {} : { contourMode: view.contourMode }),
        policy: copyScalarPolicy(view.policy),
      };
    case 'velocity':
      return {
        kind: view.kind,
        output: copyRef(view.output),
        appearance: copyFlowAppearance(view.appearance),
      };
    case 'phase-density':
      return { kind: view.kind, output: copyRef(view.output), ...copyPhaseDensityAppearance(view) };
  }
}
export function copyWorkspaceView(view: WorkspaceView): WorkspaceView {
  return {
    id: view.id,
    binding: copyViewBinding(view.binding),
    look: copyLook(view.look),
    lookId: view.lookId,
    samples: view.samples,
    ...(view.fixedGrid === undefined ? {} : { fixedGrid: true as const }),
    ...(view.xray === undefined ? {} : { xray: true as const }),
  };
}
export function copyModeWorkspace(mode: ModeWorkspace): ModeWorkspace {
  return {
    provenance:
      mode.provenance.kind === 'preset'
        ? { kind: 'preset', id: mode.provenance.id, seed: mode.provenance.seed }
        : { kind: 'authored', origin: mode.provenance.origin },
    views: mode.views.map(copyWorkspaceView),
    inspectedCell:
      mode.inspectedCell === null
        ? null
        : { view: mode.inspectedCell.view, cell: [...mode.inspectedCell.cell] },
  };
}
export function copyMainWorkspace(workspace: MainWorkspace): MainWorkspace {
  const { experiments, modes, probes } = workspace;
  return {
    experiments: {
      painted: experiments.painted,
      living: experiments.living,
      scalarAggregate: experiments.scalarAggregate,
      active: experiments.active,
    },
    modes: {
      painted: {
        ...copyModeWorkspace(modes.painted),
        brushValue: modes.painted.brushValue,
        preset: modes.painted.preset,
      },
      living: copyModeWorkspace(modes.living),
    },
    ...(workspace.analysisPresetOverride === undefined
      ? {}
      : {
          analysisPresetOverride: {
            preset: workspace.analysisPresetOverride.preset,
            samples: workspace.analysisPresetOverride.samples,
          },
        }),
    keepCurrentLook: workspace.keepCurrentLook,
    camera: { x: workspace.camera.x, y: workspace.camera.y, zoom: workspace.camera.zoom },
    playback: {
      playing: workspace.playback.playing,
      speed: workspace.playback.speed,
      ...(workspace.playback.loop === undefined ? {} : { loop: workspace.playback.loop }),
    },
    tool: workspace.tool,
    editHandles: workspace.editHandles,
    diagram: workspace.diagram,
    selection: [...workspace.selection],
    probes: {
      recording: probes.recording,
      point: probes.point === null ? null : { view: probes.point.view, position: [...probes.point.position] },
      line:
        probes.line === null
          ? null
          : { view: probes.line.view, start: [...probes.line.start], end: [...probes.line.end] },
    },
  };
}

export function defaultScalarPolicy(): ScalarPolicy {
  return {
    threshold: 0.5,
    autoThreshold: true,
    autoRule: 'otsu',
    autoFraction: 0.5,
    bounds: { min: 0, max: 1 },
    ambiguity: 'center',
    rangeMode: 'auto',
    ...defaultAutoTimes,
  };
}
/** An output's binding with that family's defaults; a scalar keeps `contourMode` when given. */
export function defaultViewBinding(output: FieldRef, contourMode?: ArtContourMode): ViewBinding {
  return kindOf(output) === 'scalar'
    ? {
        kind: 'scalar',
        output: copyRef(output as FieldRef<ScalarSelection>),
        ...(contourMode === undefined ? {} : { contourMode }),
        policy: defaultScalarPolicy(),
      }
    : kindOf(output) === 'complex'
      ? {
          kind: 'phase-density',
          output: copyRef(output as FieldRef<AmplitudeSelection>),
          densityBounds: [0, 1],
          densityFit: true,
        }
      : {
          kind: 'velocity',
          output: copyRef(output as FieldRef<VelocitySelection | NamedVectorSelection>),
          appearance: { arrows: true, arrowDensity: 3, arrowColor: '#75f1d1' },
        };
}
/** Analysis density a new view starts with. */
export const defaultViewSamples = 64;
export function defaultModeWorkspace(
  output: FieldRef<ScalarSelection> | ViewBinding,
  look: LookSettings,
): ModeWorkspace {
  const binding: ViewBinding = 'object' in output ? defaultViewBinding(output) : copyViewBinding(output);
  return {
    provenance: { kind: 'authored', origin: 'authored' },
    views: [{ id: 0, binding, look: copyLook(look), lookId: 'recommended', samples: defaultViewSamples }],
    inspectedCell: null,
  };
}
/** Callers supply actual branch ids and full Look profiles; defaults never infer a catalog identity. */
export function defaultMainWorkspace(
  experiments: ExperimentReferences,
  looks: Readonly<{ painted: LookSettings; living: LookSettings }>,
  livingOutput?: ViewBinding,
): MainWorkspace {
  const painted: FieldRef<ScalarSelection> = { object: experiments.painted, output: 'value' };
  const living: ViewBinding =
    experiments.scalarAggregate !== null
      ? defaultViewBinding({ object: experiments.scalarAggregate, output: 'value' })
      : (livingOutput ??
        (() => {
          throw Error('An explicit Living output is required without a scalar aggregate');
        })());
  const workspace: MainWorkspace = {
    experiments: { ...experiments, active: 'living' },
    modes: {
      painted: { ...defaultModeWorkspace(painted, looks.painted), brushValue: 1, preset: 'islands' },
      living: defaultModeWorkspace(living, looks.living),
    },
    keepCurrentLook: false,
    camera: { x: 0.5, y: 0.5, zoom: 1 },
    playback: { playing: true, speed: 1 },
    tool: 'pan',
    editHandles: true,
    diagram: false,
    selection: [],
    probes: { point: null, line: null, recording: false },
  };
  validateMainWorkspace(workspace);
  return workspace;
}

/** The active mode's views. */
export function activeViews(workspace: MainWorkspace): readonly WorkspaceView[] {
  return workspace.modes[workspace.experiments.active].views;
}
export function activeView(workspace: MainWorkspace, id: number): WorkspaceView | undefined {
  return activeViews(workspace).find((view) => view.id === id);
}
/** Requested analysis only; family/device caps and authored data layouts have other owners. */
export function viewSamples(workspace: MainWorkspace, view: WorkspaceView): number {
  return workspace.analysisPresetOverride?.samples ?? view.samples;
}
/** Views with the same key share one analysis grid and one evaluation per output. */
export function viewGridKey(workspace: MainWorkspace, view: WorkspaceView): string {
  return `${viewSamples(workspace, view)}${view.fixedGrid ? ' fixed' : ''}`;
}
/** Per-view scalar state (threshold, Auto memory, contour segments) is keyed by mode, view and output. */
export function scalarChannelKey(mode: 'painted' | 'living', view: number, output: FieldRef): string {
  return `${mode}/${view}/${fieldRefKey(output)}`;
}
/** Position letters: A, B, … Z, then AA, AB, … */
export function viewLetter(index: number): string {
  const letter = String.fromCharCode(65 + (index % 26));
  return index < 26 ? letter : viewLetter(Math.floor(index / 26) - 1) + letter;
}

// Named intent reducers: pure workspace rewrites, tested without a session. A reducer whose intent
// does not apply returns its input, so callers can skip an update by identity.
export function withActiveExperiment(workspace: MainWorkspace, active: 'painted' | 'living'): MainWorkspace {
  return {
    ...workspace,
    experiments: { ...workspace.experiments, active },
    selection: [],
    probes: { point: null, line: null, recording: false },
  };
}
export function withPlaying(workspace: MainWorkspace, playing: boolean): MainWorkspace {
  return { ...workspace, playback: { ...workspace.playback, playing } };
}
/** Playback Speed, in scene seconds per wall second; the frame loop reaches it up to its per-frame scene-time cap. */
export const speedRange = { min: 0.1, max: 100 } as const;
export function withSpeed(workspace: MainWorkspace, speed: number): MainWorkspace {
  return { ...workspace, playback: { ...workspace.playback, speed } };
}
/** A lap in scene seconds, 0 = off. */
export const loopRange = { min: 0, max: 3600 } as const;
export function withLoop(workspace: MainWorkspace, loop: number): MainWorkspace {
  return { ...workspace, playback: { ...workspace.playback, loop } };
}
export function withTool(workspace: MainWorkspace, tool: MainWorkspace['tool']): MainWorkspace {
  return { ...workspace, tool };
}
export function withZoom(workspace: MainWorkspace, zoom: number): MainWorkspace {
  return { ...workspace, camera: { ...workspace.camera, zoom } };
}
export function withFittedCamera(workspace: MainWorkspace): MainWorkspace {
  return { ...workspace, camera: { x: 0.5, y: 0.5, zoom: 1 } };
}
export function withKeepCurrentLook(workspace: MainWorkspace, keepCurrentLook: boolean): MainWorkspace {
  return { ...workspace, keepCurrentLook };
}
export function withEditHandles(workspace: MainWorkspace, editHandles: boolean): MainWorkspace {
  return { ...workspace, editHandles };
}
export function withDiagram(workspace: MainWorkspace, diagram: boolean): MainWorkspace {
  return { ...workspace, diagram };
}
export function withBrushValue(workspace: MainWorkspace, brushValue: number): MainWorkspace {
  return { ...workspace, modes: { ...workspace.modes, painted: { ...workspace.modes.painted, brushValue } } };
}
/** Rewrites the targeted views of the active mode; returns the input when nothing changed. */
function withViews(
  workspace: MainWorkspace,
  targets: readonly number[],
  edit: (view: WorkspaceView) => WorkspaceView,
): MainWorkspace {
  const active = workspace.experiments.active,
    mode = workspace.modes[active];
  let changed = false;
  const views = mode.views.map((view) => {
    if (!targets.includes(view.id)) {
      return view;
    }
    const next = edit(view);
    changed ||= next !== view;
    return next;
  });
  return changed ? { ...workspace, modes: { ...workspace.modes, [active]: { ...mode, views } } } : workspace;
}
/** A view's density edit also ends a scene's density for every view (fx-wlm0i). */
export function withViewSamples(
  workspace: MainWorkspace,
  targets: readonly number[],
  samples: number,
): MainWorkspace {
  sampleCount(samples);
  const { analysisPresetOverride: _override, ...retained } = workspace;
  return withViews(retained, targets, (view) => (view.samples === samples ? view : { ...view, samples }));
}
export function withViewFixedGrid(
  workspace: MainWorkspace,
  targets: readonly number[],
  fixed: boolean,
): MainWorkspace {
  return withViews(workspace, targets, (view) => {
    if ((view.fixedGrid === true) === fixed) {
      return view;
    }
    const { fixedGrid: _fixed, ...retained } = view;
    return fixed ? { ...retained, fixedGrid: true } : retained;
  });
}
export function withViewXray(
  workspace: MainWorkspace,
  targets: readonly number[],
  xray: boolean,
): MainWorkspace {
  return withViews(workspace, targets, (view) => {
    if ((view.xray === true) === xray) {
      return view;
    }
    const { xray: _xray, ...retained } = view;
    return xray ? { ...retained, xray: true } : retained;
  });
}
/**
 * Look keys an edit changes, applied to each view so views keep what they differ in; overlays carry only the toggled
 * flags. The Look becomes custom.
 */
export type LookChanges = Partial<Omit<LookSettings, 'overlays'>> & {
  overlays?: Partial<LookSettings['overlays']>;
};
export function withViewLookChanges(
  workspace: MainWorkspace,
  targets: readonly number[],
  changes: LookChanges,
): MainWorkspace {
  return withViews(workspace, targets, (view) => ({
    ...view,
    look: { ...copyLook(view.look), ...changes, overlays: { ...view.look.overlays, ...changes.overlays } },
    lookId: 'custom',
  }));
}
/** A preset pick replaces each targeted view's Look. */
export function withViewLook(
  workspace: MainWorkspace,
  targets: readonly number[],
  look: LookSettings,
  lookId: string,
): MainWorkspace {
  return withViews(workspace, targets, (view) => ({ ...view, look: copyLook(look), lookId }));
}
/** A non-scalar view has no contour mode. */
export function withArtContourMode(
  workspace: MainWorkspace,
  targets: readonly number[],
  contourMode: ArtContourMode,
): MainWorkspace {
  return withViews(workspace, targets, (view) =>
    view.binding.kind === 'scalar' && (view.binding.contourMode ?? 'field') !== contourMode
      ? { ...view, binding: { ...view.binding, contourMode } }
      : view,
  );
}
/** Each scalar view's policy becomes `edit` of the policy it shows; velocity and phase views have none. */
export function withViewPolicy(
  workspace: MainWorkspace,
  targets: readonly number[],
  edit: (view: WorkspaceView & { binding: { kind: 'scalar' } }) => ScalarPolicy,
): MainWorkspace {
  return withViews(workspace, targets, (view) =>
    view.binding.kind === 'scalar'
      ? {
          ...view,
          binding: { ...view.binding, policy: edit(view as WorkspaceView & { binding: { kind: 'scalar' } }) },
        }
      : view,
  );
}
/** Flow-arrow keys reach velocity views and density keys reach phase-density views; other keys stay per view. */
export type AppearanceChanges = Partial<FlowAppearance> & Partial<PhaseDensityAppearance>;
export function withViewAppearance(
  workspace: MainWorkspace,
  targets: readonly number[],
  changes: AppearanceChanges,
): MainWorkspace {
  const { densityBounds, densityFit, ...flow } = changes;
  return withViews(workspace, targets, (view) =>
    view.binding.kind === 'velocity'
      ? { ...view, binding: { ...view.binding, appearance: { ...view.binding.appearance, ...flow } } }
      : view.binding.kind === 'phase-density' && (densityBounds || densityFit !== undefined)
        ? {
            ...view,
            binding: {
              ...view.binding,
              ...(densityBounds ? { densityBounds: [densityBounds[0], densityBounds[1]] as const } : {}),
              ...(densityFit === undefined ? {} : { densityFit }),
            },
          }
        : view,
  );
}
/**
 * `view` shows `output` with that family's default binding, keeping its contour mode while it stays scalar; a new
 * output starts at Auto (fx-fztbj). The palette is kept; the Look panel offers Berlin on outputs that pivot at
 * zero (fx-cykp9).
 */
function withOutput(view: WorkspaceView, output: FieldRef): WorkspaceView {
  const binding = defaultViewBinding(
    output,
    view.binding.kind === 'scalar' ? view.binding.contourMode : undefined,
  );
  return { ...view, binding };
}
/** An inspected cell on a changed view goes. */
function withoutInspectedCell(next: MainWorkspace, previous: MainWorkspace, targets: readonly number[]) {
  if (next === previous) {
    return previous;
  }
  const active = next.experiments.active,
    mode = next.modes[active];
  return mode.inspectedCell && targets.includes(mode.inspectedCell.view)
    ? { ...next, modes: { ...next.modes, [active]: { ...mode, inspectedCell: null } } }
    : next;
}
/** Each targeted view shows `output` (`withOutput`). */
export function withSelectedOutput(
  workspace: MainWorkspace,
  targets: readonly number[],
  output: FieldRef,
): MainWorkspace {
  const next = withViews(workspace, targets, (view) =>
    fieldRefKey(view.binding.output) === fieldRefKey(output) && kindOf(view.binding.output) === kindOf(output)
      ? view
      : withOutput(view, output),
  );
  return withoutInspectedCell(next, workspace, targets);
}
/**
 * Each targeted view showing signed amplitude projects its own object at `referencePhase`. Only the output turns:
 * the threshold policy and an inspected cell stay, so a typed level follows the nodal lines (fx-p2s5n, fx-kad1u).
 */
export function withReferencePhase(
  workspace: MainWorkspace,
  targets: readonly number[],
  referencePhase: number,
): MainWorkspace {
  return withViews(workspace, targets, (view) => {
    const binding = view.binding,
      shown = referencePhaseOf(binding.output);
    return binding.kind === 'scalar' && shown !== undefined && shown !== referencePhase
      ? {
          ...view,
          binding: {
            ...binding,
            output: atReferencePhase(binding.output, referencePhase) as typeof binding.output,
          },
        }
      : view;
  });
}
/** A policy edit over what a view shows: Auto level and Auto range resume together; unticking freezes the range. */
export function editedScalarPolicy(shown: ScalarPolicy, changes: Partial<ScalarPolicy>): ScalarPolicy {
  const edited = { ...shown, ...changes };
  if (changes.autoThreshold !== undefined) {
    edited.rangeMode = changes.autoThreshold
      ? 'auto'
      : shown.rangeMode === 'auto'
        ? 'manual'
        : shown.rangeMode;
  } else if (changes.rangeMode === 'auto') {
    edited.autoThreshold = true;
  }
  return edited;
}
export function withFittedThreshold(workspace: MainWorkspace, targets: readonly number[]): MainWorkspace {
  return withViewPolicy(workspace, targets, (view) => ({
    ...view.binding.policy,
    rangeMode: 'auto',
    autoThreshold: true,
  }));
}
/**
 * Adds a copy of `source` with a fresh id and the other contour mode, so it differs at once; it keeps the
 * source's X-ray (fx-1js28). Returns the new view's id with the workspace.
 */
export function withAddedView(
  workspace: MainWorkspace,
  source: number,
): Readonly<{ workspace: MainWorkspace; id: number }> | undefined {
  const active = workspace.experiments.active,
    mode = workspace.modes[active],
    copied = mode.views.find((view) => view.id === source);
  if (!copied) {
    return undefined;
  }
  const id = Math.max(...mode.views.map((view) => view.id)) + 1,
    view = copyWorkspaceView(copied);
  const binding: ViewBinding =
    view.binding.kind === 'scalar'
      ? {
          ...view.binding,
          contourMode: (view.binding.contourMode ?? 'field') === 'field' ? 'marching-squares' : 'field',
        }
      : view.binding;
  return {
    id,
    workspace: {
      ...workspace,
      modes: { ...workspace.modes, [active]: { ...mode, views: [...mode.views, { ...view, id, binding }] } },
    },
  };
}
/** The view Remove discards: the one selected, only while another view exists (fx-5ahfn). */
export function removableView(
  views: readonly WorkspaceView[],
  selected: readonly number[],
): number | undefined {
  return selected.length === 1 && views.length > 1 && views.some((view) => view.id === selected[0])
    ? selected[0]
    : undefined;
}
/** Keeps only the views named, discarding the rest with the probes and inspected cell on them (fx-k1geg). */
export function withRetainedViews(workspace: MainWorkspace, kept: readonly number[]): MainWorkspace {
  const active = workspace.experiments.active,
    mode = workspace.modes[active],
    views = mode.views.filter((view) => kept.includes(view.id));
  if (views.length === mode.views.length || views.length === 0) {
    return workspace;
  }
  const { point, line } = workspace.probes,
    keptPoint = point !== null && kept.includes(point.view) ? point : null,
    keptLine = line !== null && kept.includes(line.view) ? line : null;
  return {
    ...workspace,
    modes: {
      ...workspace.modes,
      [active]: {
        ...mode,
        views,
        inspectedCell:
          mode.inspectedCell && kept.includes(mode.inspectedCell.view) ? mode.inspectedCell : null,
      },
    },
    probes: {
      point: keptPoint,
      line: keptLine,
      recording: keptPoint === null ? false : workspace.probes.recording,
    },
  };
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function requireRecord(value: unknown): void {
  if (!record(value)) {
    throw Error('Workspace requires an object');
  }
}
function id(value: unknown): void {
  if (typeof value !== 'string' || value.length === 0 || value.length > 128) {
    throw Error('Invalid workspace id');
  }
}
function finite(value: unknown): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw Error('Workspace value must be finite');
  }
}
function between(value: unknown, min: number, max: number): void {
  finite(value);
  if (value < min || value > max) {
    throw Error(`Workspace value must be in [${min}, ${max}]`);
  }
}
function boolean(value: unknown): void {
  if (typeof value !== 'boolean') {
    throw Error('Workspace flag must be boolean');
  }
}
function oneOf(value: unknown, values: readonly string[]): void {
  if (typeof value !== 'string' || !values.includes(value)) {
    throw Error('Unsupported workspace choice');
  }
}
function sampleCount(value: unknown): void {
  between(value, 2, 1024);
  if (!Number.isSafeInteger(value)) {
    throw Error('Analysis samples must be integral');
  }
}
function shading(value: unknown): void {
  oneOf(value, ['shadingNone', 'solid', 'heatmap', 'mix', 'phase', 'direction']);
}
function scalarRef(value: unknown): asserts value is FieldRef<ScalarSelection> {
  validateFieldRef(value);
  if (kindOf(value) !== 'scalar') {
    throw Error('Scalar output required');
  }
}
function bounds(value: { min: number; max: number }): void {
  requireRecord(value);
  paletteValidateRange(value.min, value.max);
}
export function validateWorkspaceLook(look: LookSettings): void {
  requireRecord(look);
  shading(look.shading);
  fieldPalette(look.palette);
  oneOf(look.colorRange, ['field', 'threshold', 'fixed']);
  if (look.cyclicIntensity !== undefined) {
    oneOf(look.cyclicIntensity, ['validity', 'magnitude']);
  }
  if (look.fixedColorBounds !== undefined) {
    bounds(look.fixedColorBounds);
  }
  if (look.colorRange === 'fixed' && look.fixedColorBounds === undefined) {
    throw Error('Fixed colors require bounds');
  }
  between(look.levelCount, 2, 16);
  if (!Number.isInteger(look.levelCount)) {
    throw Error('Level count must be integral');
  }
  between(look.arrowDensity, 1, 5);
  if (!Number.isInteger(look.arrowDensity)) {
    throw Error('Arrow density must be integral');
  }
  between(look.colorBoost, 0, 1);
  if (!isSourceColorMixMode(look.mixMode)) {
    throw Error('Invalid color mixing');
  }
  boolean(look.coloredLevels);
  if (look.levelSpacing !== undefined) {
    oneOf(
      look.levelSpacing,
      levelSpacings.map((spacing) => spacing.id),
    );
  }
  if (look.levelStyle !== undefined) {
    oneOf(
      look.levelStyle,
      levelStyles.map((style) => style.id),
    );
  }
  if (look.gridUpscale !== undefined) {
    oneOf(
      look.gridUpscale,
      gridUpscales.map((choice) => choice.id),
    );
  }
  for (const effect of [
    look.relief,
    look.caustics,
    look.bloom,
    look.colorScale,
    look.particles,
    look.fadeUnresolved,
    look.offsetRings,
  ]) {
    if (effect !== undefined) {
      boolean(effect);
    }
  }
  for (const [key, range] of [
    ['bloomLine', bloomSettings.line],
    ['bloomField', bloomSettings.field],
    ['bloomThreshold', bloomSettings.threshold],
    ['bloomSpread', bloomSettings.spread],
    ['bloomRings', bloomSettings.rings],
    ['brightness', bloomSettings.brightness],
    ['reliefStrength', bloomSettings.relief],
    ['causticDepth', causticSettings.depth],
    ['causticIndex', causticSettings.index],
    ['causticStrength', causticSettings.strength],
    ['ribbonSpeed', ribbonSettings.speed],
    ['ribbonCount', ribbonSettings.count],
    ['ribbonTail', ribbonSettings.tail],
    ['ribbonWidth', ribbonSettings.width],
    ['ribbonOpacity', ribbonSettings.opacity],
    ['ribbonLifetime', ribbonSettings.lifetime],
    ['ribbonGlow', ribbonSettings.glow],
    ['ribbonSwirl', ribbonSettings.swirl],
    ['ribbonStrength', ribbonSettings.strength],
    ['offsetRingSpacing', offsetRingSettings.spacing],
    ['offsetRingCount', offsetRingSettings.count],
    ['offsetRingWidth', offsetRingSettings.width],
    ['offsetRingGlow', offsetRingSettings.glow],
  ] as const) {
    if (look[key] !== undefined) {
      between(look[key], range.min, range.max);
    }
  }
  for (const count of [look.ribbonCount, look.ribbonTail]) {
    if (count !== undefined && !Number.isInteger(count)) {
      throw Error('Ribbon count and tail must be integral');
    }
  }
  if (look.offsetRingCount !== undefined && !Number.isInteger(look.offsetRingCount)) {
    throw Error('Offset ring count must be integral');
  }
  if (look.ribbonFollow !== undefined) {
    oneOf(
      look.ribbonFollow,
      ribbonFollows.map((follow) => follow.id),
    );
  }
  if (look.ribbonStart !== undefined) {
    oneOf(
      look.ribbonStart,
      ribbonStarts.map((start) => start.id),
    );
  }
  if (look.ribbonPoint !== undefined) {
    validateProbePoint(look.ribbonPoint);
  }
  if (look.ribbonLine !== undefined) {
    if (look.ribbonLine.length !== 2) {
      throw Error('A ribbon line has two points');
    }
    look.ribbonLine.forEach(validateProbePoint);
  }
  if (look.ribbonBirth !== undefined) {
    requireRecord(look.ribbonBirth);
    oneOf(
      look.ribbonBirth.kind,
      ribbonBirths.map((birth) => birth.id),
    );
    if (look.ribbonBirth.kind === 'beam') {
      finite(look.ribbonBirth.direction);
      between(look.ribbonBirth.speed, ribbonSettings.birthSpeed.min, ribbonSettings.birthSpeed.max);
    } else if (look.ribbonBirth.kind === 'orbit') {
      oneOf(String(look.ribbonBirth.sense), ['1', '-1']);
    }
  }
  if (look.ribbonColoring !== undefined) {
    oneOf(
      look.ribbonColoring,
      ribbonColorings.map((coloring) => coloring.id),
    );
  }
  if (look.ribbonColor !== undefined) {
    sourceColorHex({ id: 'ribbon-color', color: look.ribbonColor });
  }
  if (look.bloomTint !== undefined) {
    sourceColorHex({ id: 'bloom-tint', color: look.bloomTint });
  }
  if (look.contourColor !== undefined) {
    sourceColorHex({ id: 'contour-color', color: look.contourColor });
  }
  if (look.brightnessAt !== undefined) {
    oneOf(look.brightnessAt, ['before', 'after']);
  }
  boolean(look.levels);
  boolean(look.gradient);
  requireRecord(look.overlays);
  for (const key of ['contour', 'grid', 'points', 'values', 'markers', 'orbitPaths'] as const) {
    boolean(look.overlays[key]);
  }
  for (const key of ['criticalPoints', 'phaseSingularities', 'readout'] as const) {
    if (look.overlays[key] !== undefined) {
      boolean(look.overlays[key]);
    }
  }
}
function validateScalarPolicy(policy: ScalarPolicy): void {
  requireRecord(policy);
  finite(policy.threshold);
  bounds(policy.bounds);
  boolean(policy.autoThreshold);
  oneOf(policy.autoRule, ['otsu', 'relative', 'zero']);
  between(policy.autoFraction, 0, 1);
  oneOf(policy.ambiguity, ambiguityRules);
  oneOf(policy.rangeMode, ['auto', 'full', 'estimated', 'stress', 'manual']);
  between(policy.attackSeconds, 0, maxAttackSeconds);
  between(policy.holdSeconds, 0, maxHoldSeconds);
  between(policy.memorySeconds, 0, maxMemorySeconds);
  if (policy.breathe !== undefined) {
    requireRecord(policy.breathe);
    between(policy.breathe.amount, 0, 1);
    between(policy.breathe.period, breathePeriodRange.min, breathePeriodRange.max);
  }
}
export function validateViewBinding(view: ViewBinding): void {
  requireRecord(view);
  validateFieldRef(view.output);
  switch (view.kind) {
    case 'scalar':
      scalarRef(view.output);
      if (view.contourMode !== undefined && !artContourModes.includes(view.contourMode)) {
        throw Error('Unknown art contour mode');
      }
      validateScalarPolicy(view.policy);
      return;
    case 'velocity': {
      if (kindOf(view.output) !== 'vector') {
        throw Error('Velocity view requires velocity output');
      }
      const appearance = view.appearance;
      requireRecord(appearance);
      boolean(appearance.arrows);
      finite(appearance.arrowDensity);
      if (appearance.arrowDensity <= 0) {
        throw Error('Flow arrow density must be positive');
      }
      sourceColorHex({ id: 'flow-arrow', color: appearance.arrowColor });
      if (typeof appearance.arrowColor !== 'string') {
        throw Error('Flow arrow color required');
      }
      return;
    }
    case 'phase-density':
      if (kindOf(view.output) !== 'complex') {
        throw Error('Phase-density view requires amplitude output');
      }
      if (!Array.isArray(view.densityBounds) || view.densityBounds.length !== 2) {
        throw Error('Density bounds require two values');
      }
      paletteValidateRange(view.densityBounds[0], view.densityBounds[1]);
      if (view.densityBounds[0] < 0) {
        throw Error('Density bounds must be nonnegative');
      }
      if (view.densityFit !== undefined && typeof view.densityFit !== 'boolean') {
        throw Error('Density fit must be a boolean');
      }
      return;
    default:
      throw Error('Unsupported view binding');
  }
}
export function validateSceneProvenance(provenance: SceneProvenance): void {
  requireRecord(provenance);
  if (provenance.kind === 'preset') {
    id(provenance.id);
    between(provenance.seed, 0, 0xffffffff);
    if (!Number.isInteger(provenance.seed)) {
      throw Error('Preset seed must be an unsigned 32-bit integer');
    }
  } else if (provenance.kind === 'authored') {
    oneOf(provenance.origin, ['authored', 'imported']);
  } else {
    throw Error('Invalid scene provenance');
  }
}
function validateMode(mode: ModeWorkspace): void {
  requireRecord(mode);
  validateSceneProvenance(mode.provenance);
  if (!Array.isArray(mode.views) || mode.views.length === 0) {
    throw Error('A mode needs at least one view');
  }
  const ids = new Set<number>();
  for (const view of mode.views) {
    requireRecord(view);
    if (!Number.isSafeInteger(view.id) || view.id < 0 || ids.has(view.id)) {
      throw Error('View ids must be distinct whole numbers');
    }
    ids.add(view.id);
    validateViewBinding(view.binding);
    validateWorkspaceLook(view.look);
    id(view.lookId);
    sampleCount(view.samples);
    if (view.fixedGrid !== undefined && view.fixedGrid !== true) {
      throw Error('Fixed grid is either absent or true');
    }
    if (view.xray !== undefined && view.xray !== true) {
      throw Error('X-ray is either absent or true');
    }
  }
  if (mode.inspectedCell !== null) {
    requireRecord(mode.inspectedCell);
    const cell = mode.inspectedCell.cell;
    if (!Array.isArray(cell) || cell.length !== 2 || !Array.from(cell).every(Number.isSafeInteger)) {
      throw Error('Invalid inspected cell');
    }
    const view = mode.views.find((candidate) => candidate.id === mode.inspectedCell!.view);
    if (view?.binding.kind !== 'scalar') {
      throw Error('The inspected cell needs a scalar view');
    }
  }
}
/** Finite structure and port shapes only. Joint document validation resolves ids, branch membership,
 * output availability/units, selection ancestry and inspected-cell lattice bounds. */
export function validateMainWorkspace(workspace: MainWorkspace): void {
  requireRecord(workspace);
  requireRecord(workspace.experiments);
  const experiments = workspace.experiments;
  id(experiments.painted);
  id(experiments.living);
  if (experiments.scalarAggregate !== null) {
    id(experiments.scalarAggregate);
  }
  const experimentIds = [experiments.painted, experiments.living];
  if (experiments.scalarAggregate !== null) {
    experimentIds.push(experiments.scalarAggregate);
  }
  if (new Set(experimentIds).size !== experimentIds.length) {
    throw Error('Experiment references must be distinct');
  }
  oneOf(experiments.active, ['painted', 'living']);
  requireRecord(workspace.modes);
  validateMode(workspace.modes.painted);
  validateMode(workspace.modes.living);
  finite(workspace.modes.painted.brushValue);
  id(workspace.modes.painted.preset);
  if (workspace.analysisPresetOverride !== undefined) {
    requireRecord(workspace.analysisPresetOverride);
    if (workspace.analysisPresetOverride.preset !== 'contour-lab') {
      throw Error('Invalid analysis preset override');
    }
    sampleCount(workspace.analysisPresetOverride.samples);
  }
  boolean(workspace.keepCurrentLook);
  requireRecord(workspace.camera);
  between(workspace.camera.x, -viewCenterLimit, viewCenterLimit);
  between(workspace.camera.y, -viewCenterLimit, viewCenterLimit);
  between(workspace.camera.zoom, viewZoomRange.min, viewZoomRange.max);
  requireRecord(workspace.playback);
  boolean(workspace.playback.playing);
  between(workspace.playback.speed, speedRange.min, speedRange.max);
  if (workspace.playback.loop !== undefined) {
    between(workspace.playback.loop, loopRange.min, loopRange.max);
  }
  oneOf(workspace.tool, ['pan', 'edit', 'inspect', 'point', 'line', 'ribbon-point', 'ribbon-line']);
  boolean(workspace.editHandles);
  boolean(workspace.diagram);
  if (!Array.isArray(workspace.selection)) {
    throw Error('Selection must be an array');
  }
  for (const selected of workspace.selection) {
    id(selected);
  }
  if (new Set(workspace.selection).size !== workspace.selection.length) {
    throw Error('Duplicate selection');
  }
  const probes = workspace.probes;
  requireRecord(probes);
  boolean(probes.recording);
  const probeView = (view: number) => {
    if (!activeViews(workspace).some((candidate) => candidate.id === view)) {
      throw Error('A probe names a view the active mode lacks');
    }
  };
  if (probes.point !== null) {
    requireRecord(probes.point);
    probeView(probes.point.view);
    validateProbePoint(probes.point.position);
  }
  if (probes.line !== null) {
    requireRecord(probes.line);
    probeView(probes.line.view);
    validateProbePoint(probes.line.start);
    validateProbePoint(probes.line.end);
  }
}

/** Joint authored admission, without evaluating fields or inventing an effective runtime lattice. */
export function validateMainWorkspaceBindings(
  document: FieldDocument,
  workspace: MainWorkspace,
): ReadonlyMap<string, FieldObjectDefinition> {
  validateMainWorkspace(workspace);
  const index = validateFieldDocument(document, workspace.experiments);
  validateAdmittedWorkspaceBindings(document, workspace, index);
  return index;
}

/** Resolve small view intents against an already admitted tree, without rescanning authored samples. */
export function validateAdmittedWorkspaceBindings(
  document: FieldDocument,
  workspace: MainWorkspace,
  index: ReadonlyMap<string, FieldObjectDefinition>,
): void {
  validateMainWorkspace(workspace);
  const painted = index.get(workspace.experiments.painted)!;
  const living = index.get(workspace.experiments.living)!;
  const active = workspace.experiments.active === 'painted' ? painted : living;
  const contains = (branch: FieldObjectDefinition, id: string): boolean =>
    branch.id === id || (branch.kind === 'group' && branch.children.some((child) => contains(child, id)));
  const outputInBranch = (output: FieldRef, branch: FieldObjectDefinition): void => {
    fieldOutputUnits(index, output);
    if (!contains(branch, output.object)) {
      throw Error(`Output '${output.object}' is outside experiment '${branch.id}'`);
    }
  };
  for (const [mode, branch] of [
    ['painted', painted],
    ['living', living],
  ] as const) {
    const retained = workspace.modes[mode];
    for (const view of retained.views) {
      outputInBranch(view.binding.output, branch);
    }
  }
  const selected = new Set(workspace.selection);
  for (const id of selected) {
    if (id === document.root.id) {
      throw Error('The document root cannot be selected');
    }
    if (!index.has(id)) {
      throw Error(`Unknown selected object '${id}'`);
    }
    if (!contains(active, id)) {
      throw Error(`Selected object '${id}' is outside the active experiment`);
    }
  }
  const checkAntichain = (node: FieldObjectDefinition, selectedAncestor: boolean): void => {
    const isSelected = selected.has(node.id);
    if (isSelected && selectedAncestor) {
      throw Error('Selection must be an antichain');
    }
    if (node.kind === 'group') {
      for (const child of node.children) {
        checkAntichain(child, selectedAncestor || isSelected);
      }
    }
  };
  checkAntichain(active, false);
  // Paint addressing uses the admitted painted producer's data layout. Cell bounds depend on
  // each output's effective runtime lattice, not that data layout or the analysis preference.
}
