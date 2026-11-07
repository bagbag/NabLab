import type { CompositionMotion } from '../composition';
import type { CombineMethod } from '../field';
import { copyLook, type FieldView, type LookSettings } from '../looks';
import type { FieldRef, ScalarSelection } from '../model/field-output';
import { fieldScenePresets } from '../model/field-scenes';
import type {
  ArtContourMode,
  MainWorkspace,
  ScalarOutputPolicy,
  ViewBinding,
} from '../model/field-workspace';
import type { FieldGpuScalarFrameObservation } from '../runtime/field-webgpu-queries';
import { scenePresets } from '../scenes';
import { formatSampleValue } from '../visuals';
import type { EffectiveScalarControls } from './main-controller';

export const mainSceneCatalog = [...scenePresets, ...fieldScenePresets] as const;

export type MainControlIntent =
  | { kind: 'experiment'; mode: 'painted' | 'living' }
  | { kind: 'scene'; id: string }
  | { kind: 'scene-seed'; seed: number }
  | { kind: 'random-scene' }
  | { kind: 'remix' }
  | { kind: 'look'; id: string }
  | { kind: 'keep-look'; value: boolean }
  | { kind: 'tool'; tool: MainWorkspace['tool'] }
  | { kind: 'playing'; value: boolean }
  | { kind: 'step' }
  | { kind: 'reset'; mode: 'painted' | 'living' }
  | { kind: 'speed'; value: number }
  | { kind: 'zoom'; value: number }
  | { kind: 'fit-camera' }
  | { kind: 'edit-handles'; value: boolean }
  | { kind: 'diagram'; value: boolean }
  | { kind: 'xray'; value: boolean }
  | { kind: 'paint-pattern'; id: string }
  | { kind: 'brush'; value: number }
  | { kind: 'analysis-samples'; samples: number }
  | { kind: 'fixed-grid'; value: boolean }
  | { kind: 'paint-grid-samples'; samples: number }
  | { kind: 'select-output'; output: FieldRef }
  | { kind: 'combine'; object: string; method: CombineMethod }
  | { kind: 'member-motion'; object: string; motion: CompositionMotion }
  | { kind: 'scalar-policy'; policy: ScalarOutputPolicy }
  | { kind: 'scalar-threshold'; output: FieldRef<ScalarSelection>; threshold: number }
  | {
      kind: 'scalar-bounds';
      output: FieldRef<ScalarSelection>;
      bounds: Readonly<{ min: number; max: number }>;
    }
  | { kind: 'fit-threshold'; output: FieldRef<ScalarSelection> }
  | { kind: 'estimate-range'; output: FieldRef<ScalarSelection> }
  | { kind: 'look-settings'; mode: 'painted' | 'living'; look: LookSettings }
  | { kind: 'comparison'; enabled: boolean }
  | { kind: 'comparison-shading'; shading: FieldView }
  | { kind: 'art-contour-mode'; mode: ArtContourMode; side: 'primary' | 'comparison' }
  | { kind: 'view-appearance'; binding: ViewBinding }
  | { kind: 'fit-colors'; output: FieldRef };
export type MainControlsCallback = (intent: MainControlIntent) => void;
export type MainControlsAvailability = (id: string) => string | null;
export type OutputChoice = Readonly<{
  label: string;
  output: FieldRef;
  formulaId?: string;
  unavailableReason?: string;
}>;
export type FieldLookPanelProps = Readonly<{
  /** Current requested workspace; every emitted intent is based on this state. */
  workspace: MainWorkspace;
  /** Display projection with captured effective numeric policy values. */
  displayWorkspace: MainWorkspace;
  /** Captured GPU controls/statistics; consumers match them by output identity. */
  capturedControls?: EffectiveScalarControls;
  capturedStatistics?: Pick<
    FieldGpuScalarFrameObservation['statistics'],
    'available' | 'min' | 'max' | 'validCount' | 'histogram'
  >;
  onIntent: MainControlsCallback;
  outputs: readonly OutputChoice[];
  shadingAvailability: (shading: FieldView, output: FieldRef) => string | null;
  rangeAvailability: (
    rangeMode: ScalarOutputPolicy['rangeMode'],
    output: FieldRef<ScalarSelection>,
  ) => string | null;
  aggregate?: Readonly<{ method: CombineMethod; memberMotion: CompositionMotion }>;
  paintDataSamples?: number;
  busy?: boolean;
}>;

export function sameOutput(a: FieldRef, b: FieldRef): boolean {
  if (a.object !== b.object || a.kind !== b.kind || a.output !== b.output) {
    return false;
  }
  if (!('projection' in a)) {
    return !('projection' in b);
  }
  if (!('projection' in b) || a.projection.kind !== b.projection.kind) {
    return false;
  }
  return (
    a.projection.kind !== 'signed-amplitude' ||
    (b.projection.kind === 'signed-amplitude' && a.projection.referencePhase === b.projection.referencePhase)
  );
}
export function activeScalarPolicy(workspace: MainWorkspace): ScalarOutputPolicy | undefined {
  const primary = workspace.modes[workspace.experiments.active].primary;
  return primary.kind === 'scalar'
    ? workspace.scalarPolicies.find((policy) => sameOutput(policy.output, primary.output))
    : undefined;
}

/** Values every Field/Look piece derives from the same workspace, so the pieces cannot disagree. */
export function panelModel(props: FieldLookPanelProps) {
  const { workspace: w, displayWorkspace, capturedControls, capturedStatistics } = props;
  const mode = w.experiments.active,
    retained = w.modes[mode],
    view = retained.primary;
  const policy = activeScalarPolicy(w);
  const displayPolicy = policy
    ? displayWorkspace.scalarPolicies.find((candidate) => sameOutput(candidate.output, policy.output))
    : undefined;
  const matchingControls =
    policy && capturedControls && sameOutput(capturedControls.identity.output, policy.output)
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
        ? `Observed ${formatSampleValue(statistics.min)}–${formatSampleValue(statistics.max)}\n${statistics.validCount.toLocaleString()} samples · t=${formatSampleValue(matchingControls.identity.time)}`
        : `No valid samples · t=${formatSampleValue(matchingControls.identity.time)}`
      : '';
  return {
    mode,
    retained,
    look: retained.look,
    view,
    policy,
    effectivePolicy: displayPolicy ?? policy,
    capturedRange,
    statistics,
    /** The remembered field range Fit field colors use. */
    fieldRange: matchingControls?.fieldRange,
    busy: props.busy ?? false,
    scalarDisabled: (props.busy ?? false) || view.kind !== 'scalar',
    // Numeric drafts belong to this mode/output, including when accepted values happen to match.
    draftContext: `${mode}:${view.kind}:${JSON.stringify(view.output)}`,
    changeLook: (changes: Partial<LookSettings>) =>
      props.onIntent({
        kind: 'look-settings',
        mode,
        look: { ...copyLook(retained.look), ...changes },
      }),
    /** Edits what's shown. Auto level and Auto range resume together; unticking freezes the range as shown. */
    changePolicy: (changes: Partial<ScalarOutputPolicy>) => {
      const shown = displayPolicy ?? policy;
      if (!shown) {
        return;
      }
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
      props.onIntent({ kind: 'scalar-policy', policy: edited });
    },
  };
}
