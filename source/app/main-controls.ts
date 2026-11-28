import type { CompositionMotion } from '../composition';
import type { CombineMethod } from '../field';
import {
  isViewRelative,
  passLook,
  resolve as resolveQuantity,
  type LookPatch,
  type OutputAvailable,
  type QuantityRef,
} from '../looks';
import type { DesktopShowPreset } from '../model/desktop-preset-catalogue';
import {
  atReferencePhase,
  fieldRefKey,
  type AmplitudeUnit,
  type FieldRef,
  type ScalarSelection,
  type ScalarUnit,
} from '../model/field-output';
import { fieldScenePresets } from '../model/field-scenes';
import {
  activeViews,
  policyOf,
  subjectPolicy,
  viewThresholdQuantity,
  type ArtContourMode,
  type MainWorkspace,
  type ScalarPolicy,
  type WorkspaceView,
} from '../model/field-workspace';
import { kindOf, type QuantityStep } from '../model/quantity';
import type { FieldSymmetry } from '../model/symmetry';
import type { FieldLookPreview } from '../runtime/field-session';
import type { FieldGpuScalarFrameObservation } from '../runtime/field-webgpu-queries';
import { scenePresets } from '../scenes';
import { formatSampleValue } from '../visuals';
import type { EffectiveScalarControls } from './main-controller';

export const mainSceneCatalog = [...scenePresets, ...fieldScenePresets] as const;

/** Intents with `views` edit those views of the active mode: the selection (docs/architecture.md#view-shape). */
type Views = Readonly<{ views: readonly number[] }>;
export type MainControlIntent =
  | { kind: 'experiment'; mode: 'painted' | 'living' }
  | { kind: 'scene'; id: string }
  | { kind: 'scene-seed'; seed: number }
  | { kind: 'random-scene' }
  | { kind: 'mutate' }
  | { kind: 'mutate-amount'; percent: number }
  | ({ kind: 'look'; id: string } & Views)
  | ({ kind: 'show-preset'; id: string } & Views)
  | ({ kind: 'restore-look' } & Views)
  | {
      kind: 'setup-preset';
      id: string;
      object: string;
      inspected?: Readonly<{ selected: string; emitter?: string }>;
      reset?: true;
    }
  | { kind: 'keep-look'; value: boolean }
  | { kind: 'tool'; tool: MainWorkspace['tool'] }
  | { kind: 'playing'; value: boolean }
  | { kind: 'step' }
  | { kind: 'reset'; mode: 'painted' | 'living' }
  | { kind: 'speed'; value: number }
  /** Restart time: the current setup from time 0, edits kept (not a history entry). */
  | { kind: 'restart-time' }
  /** A lap in scene seconds; 0 = off. */
  | { kind: 'loop'; value: number }
  | { kind: 'zoom'; value: number }
  | { kind: 'fit-camera' }
  | { kind: 'edit-handles'; value: boolean }
  | { kind: 'diagram'; value: boolean }
  | ({ kind: 'xray'; value: boolean } & Views)
  | { kind: 'paint-pattern'; id: string }
  | { kind: 'brush'; value: number }
  | ({ kind: 'analysis-samples'; samples: number } & Views)
  | ({ kind: 'fixed-grid'; value: boolean } & Views)
  | { kind: 'paint-grid-samples'; samples: number }
  | ({ kind: 'select-output'; output: FieldRef } & Views)
  | ({ kind: 'threshold-quantity'; quantity: FieldRef } & Views)
  | ({ kind: 'reference-phase'; referencePhase: number } & Views)
  | { kind: 'combine'; object: string; method: CombineMethod }
  /** Mirror lines of the scene; null removes them. */
  | { kind: 'symmetry'; symmetry: FieldSymmetry | null }
  | ({ kind: 'member-motion'; object: string } & ({ motion: CompositionMotion } | { activity: number }))
  | ({ kind: 'scalar-policy'; changes: Partial<ScalarPolicy>; quantity?: FieldRef } & Views)
  | ({ kind: 'scalar-threshold'; threshold: number; quantity?: FieldRef } & Views)
  | ({ kind: 'scalar-bounds'; bounds: Readonly<{ min: number; max: number }>; quantity?: FieldRef } & Views)
  | ({ kind: 'fit-threshold'; quantity?: FieldRef } & Views)
  | ({ kind: 'estimate-range' } & Views)
  | ({ kind: 'look-settings'; changes: LookPatch } & Views)
  | { kind: 'reset-look-setting'; byView: readonly Readonly<{ view: number; changes: LookPatch }>[] }
  /** Adds a copy of the first selected view with the other contour mode and selects it (fx-46o, fx-4ovlx). */
  | { kind: 'add-view' }
  /** Discards the selected view; does nothing unless exactly one is selected and more than one exists (fx-5ahfn). */
  | { kind: 'remove-view' }
  | ({ kind: 'art-contour-mode'; mode: ArtContourMode } & Views)
  | ({ kind: 'fit-colors'; quantity?: QuantityRef } & Views);
export type MainControlsCallback = (intent: MainControlIntent) => void;
export type MainControlsAvailability = (id: string) => string | null;
export type OutputChoice = Readonly<{
  label: string;
  output: FieldRef;
  formulaId?: string;
  unavailableReason?: string;
}>;
export type FieldLookPanelProps = Readonly<{
  showPresetsFor?: (view: WorkspaceView) => readonly DesktopShowPreset[];
  presetLookFor?: (view: WorkspaceView) => WorkspaceView['look'] | undefined;
  presetPending?: boolean;
  /** Current requested workspace; every emitted intent is based on this state. */
  workspace: MainWorkspace;
  /** The selected views of the active mode, in view order; edits reach these. */
  views: readonly number[];
  /** Display projection with captured effective numeric policy values. */
  displayWorkspace: MainWorkspace;
  /** Captured GPU controls/statistics of the first selected scalar view. */
  capturedControls?: EffectiveScalarControls;
  /** The unit of the captured output's values, for their labels. */
  capturedUnit?: ScalarUnit | AmplitudeUnit;
  capturedStatistics?: Pick<
    FieldGpuScalarFrameObservation['statistics'],
    'available' | 'min' | 'max' | 'validCount' | 'histogram'
  >;
  onIntent: MainControlsCallback;
  onLookPreview?: (preview?: FieldLookPreview) => void;
  /** The density each view's analysis grid is drawn at, which is below its Grid density when the budget coarsened it. */
  drawnSamples?: ReadonlyMap<number, number>;
  outputs: readonly OutputChoice[];
  outputAvailable?: OutputAvailable;
  hasWetShoreline?: OutputAvailable;
  hasGasInlet?: OutputAvailable;
  /** The active scene can produce object paths, or still has recorded ones. */
  trailsAvailable?: boolean;
  /** Why a view cannot show a drawing that needs a session capability (source colors, wave phase), or null. */
  appearanceAvailability: (draw: 'source-colors' | 'wave-phase', output: FieldRef) => string | null;
  /** Why a Look preset cannot be picked for the shown view, or null. */
  lookAvailability: MainControlsAvailability;
  /** What the shown output's view cannot draw right now, for the reason line when the Look has no reason of its own. */
  outputNote?: string | null;
  rangeAvailability: (
    rangeMode: ScalarPolicy['rangeMode'],
    output: FieldRef<ScalarSelection>,
  ) => string | null;
  fitCurrentRangeUnavailable?: (quantity?: FieldRef) => string | null;
  aggregate?: Readonly<{ method: CombineMethod; units: ScalarUnit; memberMotion: CompositionMotion }>;
  /** The accepted document's mirror lines; absent is None. */
  symmetry?: FieldSymmetry;
  paintDataSamples?: number;
  /** Enabled sources of the active scene; Sources ribbons start at random without any. */
  sourceCount?: number;
  busy?: boolean;
}>;

const stepNames: Readonly<Record<QuantityStep['op'], string>> = {
  magnitude: 'speed',
  divergence: 'divergence',
  curl: 'curl',
  density: 'density',
  phase: 'phase',
  'signed-amplitude': 'signed amplitude',
  gradient: 'gradient',
  direction: 'direction',
};
/** A quantity's name on its chip and legend bar: its output's Show label, then the steps a view-relative one adds. */
export function quantityLabel(
  outputs: readonly OutputChoice[],
  subject: FieldRef,
  quantity: QuantityRef | undefined,
): string {
  const label = (ref: FieldRef) =>
    outputs.find((choice) => sameOutput(choice.output, atReferencePhase(ref, 0)))?.label ?? 'Shown output';
  return isViewRelative(quantity)
    ? [label(subject), ...(quantity?.derive ?? []).map((step) => stepNames[step.op])].join(' · ')
    : label(resolveQuantity(subject, quantity)!.ref);
}
export function sameOutput(a: FieldRef, b: FieldRef): boolean {
  if (a.object !== b.object || kindOf(a) !== kindOf(b) || a.output !== b.output) {
    return false;
  }
  if (a.output === 'named' && b.output === 'named' && a.name !== b.name) {
    return false;
  }
  if (!a.derive) {
    return !b.derive;
  }
  if (!b.derive || a.derive[0].op !== b.derive[0].op) {
    return false;
  }
  return (
    a.derive[0].op !== 'signed-amplitude' ||
    (b.derive[0].op === 'signed-amplitude' && a.derive[0].referencePhase === b.derive[0].referencePhase)
  );
}
/** The selected views of the active mode, in view order. */
export function selectedViews(workspace: MainWorkspace, views: readonly number[]): readonly WorkspaceView[] {
  return activeViews(workspace).filter((view) => views.includes(view.id));
}
/** The view a scalar control shows: the first selected scalar view. */
export function shownScalarView(workspace: MainWorkspace, views: readonly number[]) {
  return selectedViews(workspace, views).find((view) => kindOf(view.subject) === 'scalar');
}

export function shownThresholdView(
  workspace: MainWorkspace,
  views: readonly number[],
  available?: OutputAvailable,
) {
  return selectedViews(workspace, views).find((view) => viewThresholdQuantity(view, available) !== undefined);
}

/**
 * Values every Field/Look piece derives from the same workspace, so the pieces cannot disagree. A control shows
 * the first selected view it applies to; every edit reaches all selected views.
 */
export function panelModel(props: FieldLookPanelProps) {
  const { workspace: w, displayWorkspace, capturedControls, capturedStatistics, views: targets } = props;
  const mode = w.experiments.active,
    retained = w.modes[mode],
    shown = selectedViews(w, targets)[0] ?? retained.views[0],
    subject = shown.subject,
    scalarShown = shownScalarView(w, targets);
  const policy = scalarShown && subjectPolicy(scalarShown);
  const policyView = shownThresholdView(w, targets, props.outputAvailable) ?? shown;
  const policyOutput = viewThresholdQuantity(policyView, props.outputAvailable);
  const policyExplicit = !!policyOutput && fieldRefKey(policyOutput) !== fieldRefKey(policyView.subject);
  const selectedPolicy = policyOutput && policyOf(policyView, policyOutput);
  const displayedPolicyView = selectedPolicy && selectedViews(displayWorkspace, [policyView.id])[0];
  const effectiveSelectedPolicy =
    selectedPolicy && displayedPolicyView && policyOf(displayedPolicyView, policyOutput!);
  const displayed = scalarShown && shownScalarView(displayWorkspace, [scalarShown.id]);
  const displayPolicy = displayed && subjectPolicy(displayed);
  const matchingControls =
    policyOutput && capturedControls && sameOutput(capturedControls.identity.output, policyOutput)
      ? capturedControls
      : undefined;
  const statistics = matchingControls ? capturedStatistics : undefined;
  const capturedRange =
    statistics && matchingControls
      ? statistics.available &&
        statistics.validCount > 0 &&
        statistics.min !== undefined &&
        statistics.max !== undefined &&
        Number.isFinite(statistics.min) &&
        Number.isFinite(statistics.max)
        ? `Observed ${formatSampleValue(statistics.min, props.capturedUnit)}–${formatSampleValue(statistics.max, props.capturedUnit)}\n${statistics.validCount.toLocaleString()} samples · t=${formatSampleValue(matchingControls.identity.time)}`
        : `No valid samples · t=${formatSampleValue(matchingControls.identity.time)}`
      : '';
  return {
    mode,
    retained,
    /** The edit targets. */
    targets,
    /** The view the controls show, its subject and Look, and what the Look draws there. */
    shown,
    subject,
    look: shown.look,
    pass: passLook(shown.look, subject, props.outputAvailable),
    scalarShown,
    policy,
    effectivePolicy: displayPolicy ?? policy,
    policyView,
    policyOutput,
    policyExplicit,
    controlPolicy: selectedPolicy,
    effectiveControlPolicy: effectiveSelectedPolicy ?? selectedPolicy,
    capturedRange,
    /** The level Breathe draws at, from the same capture as the picture. */
    capturedLevel: matchingControls?.level,
    statistics,
    /** The remembered field range Fit field colors use. */
    fieldRange: matchingControls?.fieldRange,
    busy: props.busy ?? false,
    scalarDisabled: (props.busy ?? false) || !policyOutput,
    // Numeric drafts belong to this mode, view and output, including when accepted values happen to match; the
    // reference phase stays out so its slider survives its own drag.
    draftContext: `${mode}:${shown.id}:${kindOf(subject)}:${JSON.stringify(atReferencePhase(subject, 0))}:${policyOutput ? fieldRefKey(atReferencePhase(policyOutput, 0)) : ''}`,
    changeLook: (changes: LookPatch) => props.onIntent({ kind: 'look-settings', views: targets, changes }),
    /** Edits what each selected view shows (`editedScalarPolicy`). */
    changePolicy: (changes: Partial<ScalarPolicy>) =>
      props.onIntent({
        kind: 'scalar-policy',
        views: targets,
        changes,
        ...(policyExplicit && policyOutput ? { quantity: policyOutput } : {}),
      }),
  };
}
