import { useSignal } from '@preact/signals';
import { h, type ComponentChildren } from 'preact';

import { sourceColorMixModes } from '../colors';
import { compositionMotionModes, type CompositionMotion } from '../composition';
import { motionSettingBounds, sourceFormulas, type CombineMethod, type MotionMode } from '../field';
import {
  copyLook,
  lookPresets,
  paletteDefaultBounds,
  particlesApply,
  reliefApplies,
  type FieldView,
  type LookSettings,
} from '../looks';
import type { FieldRef, ScalarSelection } from '../model/field-output';
import { fieldScenePresets } from '../model/field-scenes';
import {
  type ArtContourMode,
  requestedAnalysisSamples,
  type MainWorkspace,
  type ScalarOutputPolicy,
  type ViewBinding,
} from '../model/field-workspace';
import { viewZoomRange } from '../model/view-transform';
import { fieldPalettes } from '../palettes';
import type { FieldGpuScalarFrameObservation } from '../runtime/field-webgpu-queries';
import { scenePresets } from '../scenes';
import { formatSampleValue } from '../visuals';
import type { EffectiveScalarControls } from './main-controller';

import './main-controls.css';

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
  | { kind: 'paint-pattern'; id: string }
  | { kind: 'brush'; value: number }
  | { kind: 'analysis-samples'; samples: number }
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
export type SceneLookControlsProps = Readonly<{
  workspace: MainWorkspace;
  onIntent: MainControlsCallback;
  lookAvailability: MainControlsAvailability;
  paintPatterns: readonly Readonly<{ id: string; name: string }>[];
  busy?: boolean;
  canRemix?: boolean;
  remixStatus?: string | null;
}>;
export type ToolStripProps = Readonly<{
  workspace: MainWorkspace;
  onIntent: MainControlsCallback;
  busy?: boolean;
  toolAvailability?: (tool: MainWorkspace['tool']) => string | null;
  /** The history group, rendered last in the strip. */
  children?: ComponentChildren;
}>;
export type DiagnosticsProps = Readonly<{
  diagnostics: Readonly<{
    fps: number | null;
    timings?: string;
    status?: string;
  }>;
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
    'available' | 'min' | 'max' | 'validCount'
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

/** No rounded value is ever fed back into a numeric intent. */
export function parseControlNumber(
  text: string,
  min = -Infinity,
  max = Infinity,
  integer = false,
): number | null {
  if (text.trim() === '') {
    return null;
  }
  const value = Number(text);
  return Number.isFinite(value) && value >= min && value <= max && (!integer || Number.isSafeInteger(value))
    ? value
    : null;
}
export function focusedSelectValue(
  options: readonly Readonly<{ value: string; disabled: boolean }>[],
  value: string,
  key: string,
): string | null {
  const direction =
    key === 'ArrowDown' || key === 'ArrowRight' ? 1 : key === 'ArrowUp' || key === 'ArrowLeft' ? -1 : 0;
  if (!direction && key !== 'Home' && key !== 'End') {
    return null;
  }
  const enabled = options.filter((option) => !option.disabled);
  if (!enabled.length) {
    return null;
  }
  const current = enabled.findIndex((option) => option.value === value);
  const next =
    key === 'Home'
      ? 0
      : key === 'End'
        ? enabled.length - 1
        : current < 0
          ? direction > 0
            ? 0
            : enabled.length - 1
          : Math.max(0, Math.min(enabled.length - 1, current + direction));
  return enabled[next].value;
}
function selectKey(event: KeyboardEvent): void {
  const select = event.currentTarget as HTMLSelectElement;
  if (
    select.disabled ||
    select.multiple ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.isComposing
  ) {
    return;
  }
  const next = focusedSelectValue(
    Array.from(select.options, (option) => ({
      value: option.value,
      disabled:
        option.disabled ||
        (option.parentElement?.tagName === 'OPTGROUP' &&
          (option.parentElement as HTMLOptGroupElement).disabled),
    })),
    select.value,
    event.key,
  );
  if (next === null) {
    return;
  }
  event.preventDefault();
  if (next !== select.value) {
    select.value = next;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }
}
const option = (value: string, label: string, reason?: string | null) =>
  h('option', { value, key: value, disabled: !!reason, title: reason ?? undefined }, label);
function select(
  label: string,
  value: string,
  change: (value: string) => void,
  children: ComponentChildren,
  disabled = false,
) {
  return h(
    'label',
    { class: 'mc-control' },
    label,
    h(
      'select',
      {
        value,
        disabled,
        onKeyDown: selectKey,
        onChange: (event: Event) => change((event.currentTarget as HTMLSelectElement).value),
      },
      children,
    ),
  );
}
const check = (label: string, checked: boolean, change: (value: boolean) => void, disabled = false) =>
  h(
    'label',
    { class: 'mc-check' },
    h('input', {
      type: 'checkbox',
      checked,
      disabled,
      onChange: (event: Event) => change((event.currentTarget as HTMLInputElement).checked),
    }),
    label,
  );
const button = (label: string, click: () => void, disabled = false, pressed?: boolean) =>
  h(
    'button',
    {
      type: 'button',
      disabled,
      onClick: click,
      ...(pressed === undefined ? {} : { 'aria-pressed': pressed }),
    },
    label,
  );
export type NumericProps = Readonly<{
  label: string;
  value: number;
  change: (value: number) => void;
  min?: number;
  max?: number;
  integer?: boolean;
  disabled?: boolean;
  slider?: boolean;
}>;
export function Numeric({
  label,
  value,
  change,
  min,
  max,
  integer = false,
  disabled = false,
  slider = false,
}: NumericProps) {
  const activeDraft = useSignal<string | null>(null);
  const activeSliderDraft = useSignal<number | null>(null);
  const draft = activeDraft.value ?? (integer ? String(value) : formatSampleValue(value));
  const parsed = parseControlNumber(draft, min, max, integer);
  const showSlider = slider && !integer && Number.isFinite(min) && Number.isFinite(max) && max! > min!;
  return h(
    'div',
    { class: 'mc-control mc-number' },
    h(
      'label',
      { class: 'mc-number-label' },
      h('span', {}, label, ' ', h('output', {}, integer ? String(value) : formatSampleValue(value))),
      h('input', {
        class: 'mc-number-input',
        type: 'number',
        step: integer ? '1' : 'any',
        value: draft,
        min,
        max,
        disabled,
        'aria-invalid': parsed === null,
        onInput: (event: Event) => {
          const text = (event.currentTarget as HTMLInputElement).value;
          activeDraft.value = text;
          const next = parseControlNumber(text, min, max, integer);
          if (next !== null) {
            change(next);
          }
        },
        onFocus: (event: FocusEvent) => {
          if (activeDraft.value !== null) {
            return;
          }
          // The draft replaces the rounded display text; rewrite it before the re-render so the browser's
          // focus selection (Tab) survives instead of collapsing and appending typed text to the old value.
          const input = event.currentTarget as HTMLInputElement;
          const text = String(value);
          if (input.value !== text) {
            input.value = text;
            input.select();
          }
          activeDraft.value = text;
        },
        onBlur: () => {
          activeDraft.value = null;
        },
      }),
    ),
    showSlider &&
      h('input', {
        class: 'mc-range',
        type: 'range',
        'aria-label': `${label} slider`,
        min,
        max,
        step: 'any',
        value: activeSliderDraft.value ?? value,
        disabled,
        onFocus: () => {
          activeSliderDraft.value ??= value;
        },
        onInput: (event: Event) => {
          const text = (event.currentTarget as HTMLInputElement).value;
          const next = parseControlNumber(text, min, max);
          if (next !== null) {
            activeSliderDraft.value = next;
            change(next);
          }
        },
        onBlur: () => {
          activeSliderDraft.value = null;
        },
      }),
  );
}
function Bounds({
  label,
  value,
  change,
  disabled,
  nonnegative = false,
}: {
  label: string;
  value: Readonly<{ min: number; max: number }>;
  change: (value: { min: number; max: number }) => void;
  disabled?: boolean;
  nonnegative?: boolean;
}) {
  const activeDraft = useSignal<{ min: string; max: string } | null>(null);
  const accepted = { min: formatSampleValue(value.min), max: formatSampleValue(value.max) };
  const draft = activeDraft.value ?? accepted;
  const low = parseControlNumber(draft.min, nonnegative ? 0 : -Infinity),
    high = parseControlNumber(draft.max);
  const invalid = low === null || high === null || low >= high;
  return h(
    'div',
    {
      class: 'mc-bounds',
      role: 'group',
      'aria-label': label,
      onFocusOut: (event: FocusEvent) => {
        if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) {
          activeDraft.value = null;
        }
      },
    },
    ...(['min', 'max'] as const).map((key) =>
      h(
        'label',
        { class: 'mc-control', key },
        `${label} ${key === 'min' ? 'minimum' : 'maximum'}`,
        h('input', {
          type: 'number',
          step: 'any',
          value: draft[key],
          disabled,
          'aria-invalid': invalid,
          onFocus: () => {
            activeDraft.value ??= { min: String(value.min), max: String(value.max) };
          },
          onInput: (event: Event) => {
            const next = {
              ...(activeDraft.value ?? { min: String(value.min), max: String(value.max) }),
              [key]: (event.currentTarget as HTMLInputElement).value,
            };
            activeDraft.value = next;
            const min = parseControlNumber(next.min, nonnegative ? 0 : -Infinity),
              max = parseControlNumber(next.max);
            if (min !== null && max !== null && min < max) {
              change({ min, max });
            }
          },
        }),
      ),
    ),
    invalid && h('small', { role: 'status' }, 'Enter finite minimum < maximum.'),
  );
}
function grouped(
  catalog: readonly Readonly<{ id: string; name: string; group: string }>[],
  availability?: MainControlsAvailability,
) {
  return [...new Set(catalog.map((item) => item.group))].map((group) =>
    h(
      'optgroup',
      { label: group, key: group },
      catalog
        .filter((item) => item.group === group)
        .map((item) => option(item.id, item.name, availability?.(item.id))),
    ),
  );
}
export function SceneLookControls({
  workspace: w,
  onIntent: emit,
  lookAvailability,
  paintPatterns,
  busy = false,
  canRemix,
  remixStatus,
}: SceneLookControlsProps) {
  const mode = w.experiments.active,
    retained = w.modes[mode],
    provenance = retained.provenance;
  const sceneId = provenance.kind === 'preset' ? provenance.id : '';
  const selectedReason = lookAvailability(retained.lookId);
  return h(
    'div',
    { class: 'main-controls mc-scene-row' },
    select(
      'Field',
      mode,
      (value) => emit({ kind: 'experiment', mode: value as 'painted' | 'living' }),
      [option('living', 'Living'), option('painted', 'Painted')],
      busy,
    ),
    mode === 'living'
      ? select(
          'Scene',
          sceneId,
          (id) => emit({ kind: 'scene', id }),
          [
            provenance.kind === 'authored' &&
              option(
                '',
                provenance.origin === 'imported' ? 'Imported setup' : 'Authored setup',
                'Choose a catalog scene to replace this setup',
              ),
            ...grouped(mainSceneCatalog),
          ],
          busy,
        )
      : select(
          'Starting pattern',
          w.modes.painted.preset,
          (id) => emit({ kind: 'paint-pattern', id }),
          paintPatterns.map((item) => option(item.id, item.name)),
          busy,
        ),
    mode === 'living' &&
      provenance.kind === 'preset' &&
      h(Numeric, {
        key: provenance.id,
        label: 'Scene seed',
        value: provenance.seed,
        min: 0,
        max: 0xffffffff,
        integer: true,
        disabled: busy,
        change: (seed) => emit({ kind: 'scene-seed', seed }),
      }),
    mode === 'living' && button('Random scene', () => emit({ kind: 'random-scene' }), busy),
    mode === 'living' &&
      canRemix !== undefined &&
      button('Remix', () => emit({ kind: 'remix' }), busy || !canRemix),
    mode === 'living' && remixStatus && h('small', { class: 'mc-explanation', role: 'status' }, remixStatus),
    select(
      'Look',
      retained.lookId,
      (id) => emit({ kind: 'look', id }),
      [
        ...grouped(lookPresets, lookAvailability),
        !lookPresets.some((item) => item.id === retained.lookId) &&
          option(retained.lookId, 'Custom look', 'Current customized appearance'),
      ],
      busy,
    ),
    check('Keep current look', w.keepCurrentLook, (value) => emit({ kind: 'keep-look', value }), busy),
    selectedReason && h('small', { class: 'mc-explanation', role: 'status' }, selectedReason),
  );
}
export const toolLabels: Readonly<Record<MainWorkspace['tool'], string>> = {
  pan: 'Pan',
  edit: 'Edit',
  inspect: 'Inspect',
  point: 'Point probe',
  line: 'Line probe',
};
/** One owner for the tool hotkeys: the strip badges them and the shell listens for them. */
export const toolShortcuts: Readonly<Record<string, MainWorkspace['tool'] | 'flip'>> = {
  h: 'pan',
  e: 'edit',
  i: 'inspect',
  p: 'point',
  l: 'line',
  f: 'flip',
};
const toolKey = (tool: MainWorkspace['tool']) =>
  Object.entries(toolShortcuts)
    .find(([, candidate]) => candidate === tool)![0]
    .toUpperCase();

/** The one pill over the stage: tools, transport, view and history; edit-only settings sit under it. */
export function ToolStrip({
  workspace: w,
  onIntent: emit,
  busy = false,
  toolAvailability,
  children,
}: ToolStripProps) {
  const mode = w.experiments.active;
  const keyed = (label: string, key: string, click: () => void, disabled: boolean, pressed?: boolean) =>
    h(
      'button',
      {
        type: 'button',
        disabled,
        onClick: click,
        'data-key': key,
        'aria-label': label,
        'aria-keyshortcuts': key,
        ...(pressed === undefined ? {} : { 'aria-pressed': pressed }),
      },
      label,
    );
  return h(
    'section',
    { class: 'main-controls mc-strip', 'aria-label': 'Explorer controls' },
    h(
      'div',
      { class: 'mc-strip-bar' },
      h(
        'div',
        { class: 'mc-buttons', role: 'group', 'aria-label': 'Interaction' },
        ...(Object.keys(toolLabels) as MainWorkspace['tool'][]).map((tool) => {
          const reason = toolAvailability?.(tool) ?? null;
          return h(
            'button',
            {
              type: 'button',
              key: tool,
              disabled: busy || reason !== null,
              onClick: () => emit({ kind: 'tool', tool }),
              'aria-pressed': w.tool === tool,
              'data-key': toolKey(tool),
              'aria-keyshortcuts': toolKey(tool),
              // The badge is generated content, which would otherwise become part of the name.
              'aria-label': reason ? `${toolLabels[tool]}: ${reason}` : toolLabels[tool],
              ...(reason ? { title: reason } : {}),
            },
            toolLabels[tool],
          );
        }),
      ),
      h(
        'div',
        { class: 'mc-buttons', role: 'group', 'aria-label': 'Playback' },
        keyed(
          w.playback.playing ? 'Pause' : 'Play',
          'Space',
          () => emit({ kind: 'playing', value: !w.playback.playing }),
          busy || mode === 'painted',
        ),
        button('Step', () => emit({ kind: 'step' }), busy || mode === 'painted' || w.playback.playing),
        button(
          mode === 'painted' ? 'Reset pattern' : 'Reset scene',
          () => emit({ kind: 'reset', mode }),
          busy,
        ),
        h(Numeric, {
          label: 'Speed',
          value: w.playback.speed,
          min: 0.1,
          max: 3,
          disabled: busy || mode === 'painted',
          change: (value) => emit({ kind: 'speed', value }),
        }),
      ),
      h(
        'div',
        { class: 'mc-buttons', role: 'group', 'aria-label': 'View' },
        h(Numeric, {
          label: 'Zoom',
          value: w.camera.zoom,
          min: viewZoomRange.min,
          max: viewZoomRange.max,
          disabled: busy,
          change: (value) => emit({ kind: 'zoom', value }),
        }),
        button('Fit view', () => emit({ kind: 'fit-camera' }), busy),
      ),
      children,
    ),
    w.tool === 'edit' &&
      h(
        'div',
        { class: 'mc-edit-row', 'aria-label': 'Edit tools' },
        check('Edit handles', w.editHandles, (value) => emit({ kind: 'edit-handles', value }), busy),
        mode === 'painted' &&
          h(Numeric, {
            label: 'Brush value',
            value: w.modes.painted.brushValue,
            disabled: busy,
            change: (value) => emit({ kind: 'brush', value }),
          }),
      ),
  );
}
export function DiagnosticsReadout({ diagnostics }: Pick<DiagnosticsProps, 'diagnostics'>) {
  return h(
    'div',
    {
      class: 'main-controls mc-diagnostics',
      role: 'status',
      'aria-live': 'off',
      'aria-label': 'Diagnostics',
    },
    diagnostics.fps === null || !Number.isFinite(diagnostics.fps)
      ? 'FPS unavailable'
      : `${formatSampleValue(diagnostics.fps)} FPS`,
    diagnostics.timings && ` · ${diagnostics.timings}`,
    diagnostics.status && ` · ${diagnostics.status}`,
  );
}

function sameOutput(a: FieldRef, b: FieldRef): boolean {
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
const shadingChoices: readonly Readonly<{ id: FieldView; name: string }>[] = [
  { id: 'shadingNone', name: 'No shading' },
  { id: 'solid', name: 'Threshold fill' },
  { id: 'heatmap', name: 'Color heatmap' },
  { id: 'mix', name: 'Source colors' },
  { id: 'phase', name: 'Wave phase' },
  { id: 'direction', name: 'Field slope direction' },
];
function MotionControls({
  object,
  motion,
  emit,
  disabled,
}: {
  object: string;
  motion: CompositionMotion;
  emit: MainControlsCallback;
  disabled: boolean;
}) {
  const relevant: readonly string[] =
    motion.mode === 'attract'
      ? ['cohesion', 'spacing', 'activity']
      : motion.mode === 'vortex'
        ? ['swirl', 'vortexRadius']
        : motion.mode === 'wander'
          ? ['wanderSpeed', 'wanderTurning', 'wanderRadius']
          : ['flow', 'turbulent'].includes(motion.mode)
            ? ['flowScale', 'flowChange', 'flowStrength', 'flowInertia']
            : [];
  return h(
    'div',
    { class: 'mc-motion' },
    select(
      'Field member motion',
      motion.mode,
      (mode) =>
        emit({ kind: 'member-motion', object, motion: { ...motion, mode: mode as MotionMode | 'inherit' } }),
      [option('inherit', 'Inherit'), ...compositionMotionModes.map((mode) => option(mode, mode))],
      disabled,
    ),
    motion.settings &&
      h(
        'div',
        { class: 'mc-parameter-row' },
        ...motionSettingBounds
          .filter(([key]) => relevant.includes(key))
          .map(([key, min, max]) =>
            h(Numeric, {
              key,
              label: key.replace(/([A-Z])/g, ' $1'),
              value: motion.settings![key],
              min,
              max,
              disabled,
              change: (value) =>
                emit({
                  kind: 'member-motion',
                  object,
                  motion: { ...motion, settings: { ...motion.settings!, [key]: value } },
                }),
            }),
          ),
      ),
  );
}
/** Values every Field/Look piece derives from the same workspace, so the pieces cannot disagree. */
function panelModel(props: FieldLookPanelProps) {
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
        ? `Observed ${formatSampleValue(statistics.min)}–${formatSampleValue(statistics.max)} · ${statistics.validCount.toLocaleString()} samples · t=${formatSampleValue(matchingControls.identity.time)}`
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
    changePolicy: (changes: Partial<ScalarOutputPolicy>) => {
      if (policy) {
        props.onIntent({ kind: 'scalar-policy', policy: { ...policy, ...changes } });
      }
    },
  };
}
const group = (title: string, key: string, ...children: ComponentChildren[]) =>
  h('section', { class: 'mc-group', key, 'aria-label': title }, h('h3', {}, title), ...children);

/** Threshold and Auto level: the quick controls that live in the dock over the stage. */
export function ThresholdDock(props: FieldLookPanelProps) {
  const { onIntent: emit } = props;
  const m = panelModel(props);
  const { policy, effectivePolicy, busy } = m;
  if (m.view.kind !== 'scalar' || !policy) {
    return null;
  }
  return h(
    'section',
    { class: 'main-controls mc-dock-threshold', 'aria-label': 'Threshold', key: `dock:${m.draftContext}` },
    h(Numeric, {
      label: 'Threshold',
      value: effectivePolicy!.threshold,
      min: effectivePolicy!.bounds.min,
      max: effectivePolicy!.bounds.max,
      disabled: busy,
      slider: true,
      change: (threshold) => emit({ kind: 'scalar-threshold', output: policy.output, threshold }),
    }),
    check('Auto level', policy.autoThreshold, (autoThreshold) => m.changePolicy({ autoThreshold }), busy),
    h(
      'small',
      {
        class: 'mc-explanation',
        style: { minHeight: '1em' },
        'aria-label': m.capturedRange ? 'Captured scalar statistics' : undefined,
      },
      m.capturedRange || ' ',
    ),
  );
}

/** Field tab: the analysis grid, the combined output and the rest of the threshold policy. */
export function FieldPanel(props: FieldLookPanelProps) {
  const { workspace: w, onIntent: emit, outputs, rangeAvailability, aggregate, paintDataSamples } = props;
  const m = panelModel(props);
  const { mode, view, policy, effectivePolicy, busy } = m;
  const scalarAggregate = w.experiments.scalarAggregate;
  const selectedOutput = outputs.findIndex((choice) => sameOutput(choice.output, view.output));
  return h(
    'section',
    { class: 'main-controls mc-panel', 'aria-label': 'Field settings', key: `field:${m.draftContext}` },
    group(
      'Field',
      'field',
      h(
        'div',
        { class: 'mc-field-row' },
        h(Numeric, {
          label: 'Analysis samples',
          value: w.preferredAnalysisSamples,
          min: 2,
          max: 1024,
          integer: true,
          disabled: busy,
          change: (samples) => emit({ kind: 'analysis-samples', samples }),
        }),
        mode === 'living' &&
          aggregate &&
          scalarAggregate !== null &&
          select(
            'Combine',
            aggregate.method,
            (method) =>
              emit({
                kind: 'combine',
                object: scalarAggregate,
                method: method as CombineMethod,
              }),
            ['sum', 'mean', 'max', 'min', 'product', 'rss', 'subtract'].map((method) =>
              option(method, method),
            ),
            busy,
          ),
        select(
          'Preview output',
          String(selectedOutput),
          (index) => {
            const choice = outputs[Number(index)];
            if (choice) {
              emit({ kind: 'select-output', output: choice.output });
            }
          },
          [
            selectedOutput < 0 &&
              option('-1', 'Current output', 'Current output is not in the supplied choices'),
            ...outputs.map((choice, index) =>
              h(
                'option',
                {
                  value: String(index),
                  key: index,
                  disabled: !!choice.unavailableReason,
                  title:
                    choice.unavailableReason ??
                    sourceFormulas.find((formula) => formula.id === choice.formulaId)?.name,
                },
                choice.label,
              ),
            ),
          ],
          busy,
        ),
      ),
      w.analysisPresetOverride &&
        h(
          'small',
          {},
          `Scene analysis override: ${requestedAnalysisSamples(w)}. Editing Analysis samples clears it.`,
        ),
      selectedOutput >= 0 &&
        outputs[selectedOutput].unavailableReason &&
        h('small', { role: 'status' }, outputs[selectedOutput].unavailableReason),
      mode === 'painted' &&
        paintDataSamples !== undefined &&
        h(Numeric, {
          label: 'Paint grid size',
          value: paintDataSamples,
          min: 2,
          max: 1024,
          integer: true,
          disabled: busy,
          change: (samples) => emit({ kind: 'paint-grid-samples', samples }),
        }),
    ),
    view.kind === 'scalar' &&
      group(
        'Threshold policy',
        'policy',
        policy
          ? h(
              'div',
              { class: 'mc-threshold' },
              select(
                'Threshold range',
                policy.rangeMode,
                (rangeMode) => m.changePolicy({ rangeMode: rangeMode as ScalarOutputPolicy['rangeMode'] }),
                (
                  [
                    ['auto', 'Auto · useful range'],
                    ['full', 'Full source bounds'],
                    ['estimated', 'Estimated · typical motion'],
                    ['stress', 'Stress estimate'],
                    ['manual', 'Manual'],
                  ] as const
                ).map(([id, name]) => option(id, name, rangeAvailability(id, policy.output))),
                busy,
              ),
              rangeAvailability(policy.rangeMode, policy.output) &&
                h('small', { role: 'status' }, rangeAvailability(policy.rangeMode, policy.output)),
              select(
                'Auto rule',
                policy.autoRule,
                (autoRule) => m.changePolicy({ autoRule: autoRule as ScalarOutputPolicy['autoRule'] }),
                ['otsu', 'relative', 'zero'].map((rule) => option(rule, rule)),
                busy,
              ),
              policy.autoRule === 'relative' &&
                h(Numeric, {
                  label: 'Auto fraction',
                  value: policy.autoFraction,
                  min: 0,
                  max: 1,
                  disabled: busy,
                  change: (autoFraction) => m.changePolicy({ autoFraction }),
                }),
              h(Numeric, {
                label: 'Averaging seconds',
                value: policy.averagingSeconds,
                min: 0,
                max: 3,
                disabled: busy,
                change: (averagingSeconds) => m.changePolicy({ averagingSeconds }),
              }),
              h(Bounds, {
                label: 'Threshold bounds',
                value: effectivePolicy!.bounds,
                disabled: busy,
                change: (bounds) => emit({ kind: 'scalar-bounds', output: policy.output, bounds }),
              }),
              h(
                'div',
                { class: 'mc-buttons' },
                button(
                  'Fit current range',
                  () => emit({ kind: 'fit-threshold', output: policy.output }),
                  busy,
                ),
                (policy.rangeMode === 'estimated' || policy.rangeMode === 'stress') &&
                  button(
                    'Re-estimate range',
                    () => emit({ kind: 'estimate-range', output: policy.output }),
                    busy || !!rangeAvailability(policy.rangeMode, policy.output),
                  ),
              ),
              select(
                'Ambiguous cells (Marching squares only)',
                policy.ambiguity,
                (ambiguity) => m.changePolicy({ ambiguity: ambiguity as ScalarOutputPolicy['ambiguity'] }),
                [
                  option('center', 'Center value'),
                  option('high', 'Connect high corners'),
                  option('low', 'Connect low corners'),
                ],
                busy,
              ),
            )
          : h('p', { role: 'status' }, 'No accepted scalar policy for this output.'),
      ),
  );
}

/** Motion tab: how the members of the combined scene move. Engine-backed motion controls join it here. */
export function MotionPanel(props: FieldLookPanelProps) {
  const { workspace: w, onIntent: emit, aggregate } = props;
  const m = panelModel(props);
  const scalarAggregate = w.experiments.scalarAggregate;
  return h(
    'section',
    { class: 'main-controls mc-panel', 'aria-label': 'Motion settings', key: `motion:${m.draftContext}` },
    m.mode === 'living' && aggregate && scalarAggregate !== null
      ? group(
          'Members',
          'members',
          h(MotionControls, {
            object: scalarAggregate,
            motion: aggregate.memberMotion,
            emit,
            disabled: m.busy,
          }),
        )
      : h('p', { class: 'mc-explanation' }, 'This scene has no member motion to set.'),
  );
}

/** Look tab: how the field is drawn, grouped as in the prototype's Render / Palette / Contours. */
export function LookPanel(props: FieldLookPanelProps) {
  const { onIntent: emit, shadingAvailability } = props;
  const m = panelModel(props);
  const { look, view, retained, busy, scalarDisabled, changeLook } = m;
  const selectedShadingReason = shadingAvailability(look.shading, view.output);
  return h(
    'section',
    { class: 'main-controls mc-panel', 'aria-label': 'Look settings', key: `look:${m.draftContext}` },
    view.kind !== 'scalar' && h('p', {}, 'Scalar appearance is retained for scalar views.'),
    group(
      'Render',
      'render',
      select(
        'Shading',
        look.shading,
        (shading) => changeLook({ shading: shading as FieldView }),
        shadingChoices.map((choice) =>
          option(choice.id, choice.name, shadingAvailability(choice.id, view.output)),
        ),
        scalarDisabled,
      ),
      selectedShadingReason && h('p', { role: 'status' }, selectedShadingReason),
      check(
        'Compare',
        retained.comparison !== null,
        (enabled) => emit({ kind: 'comparison', enabled }),
        busy,
      ),
      retained.comparison?.kind === 'scalar' &&
        select(
          'Comparison shading',
          retained.comparison.shadingOverride ?? look.shading,
          (shading) => emit({ kind: 'comparison-shading', shading: shading as FieldView }),
          shadingChoices.map((choice) =>
            option(choice.id, choice.name, shadingAvailability(choice.id, retained.comparison!.output)),
          ),
          busy,
        ),
      select(
        'Cyclic shading',
        look.cyclicIntensity ?? 'magnitude',
        (cyclicIntensity) =>
          changeLook({ cyclicIntensity: cyclicIntensity as LookSettings['cyclicIntensity'] }),
        [option('validity', 'Color only'), option('magnitude', 'Color × magnitude')],
        scalarDisabled,
      ),
    ),
    group(
      'Palette',
      'palette',
      select(
        'Scalar palette',
        look.palette,
        (palette) => changeLook({ palette }),
        grouped(fieldPalettes.map((palette) => ({ ...palette, group: palette.kind }))),
        scalarDisabled,
      ),
      select(
        'Color mixing',
        look.mixMode,
        (mixMode) => changeLook({ mixMode: mixMode as LookSettings['mixMode'] }),
        sourceColorMixModes.map((mode) => option(mode, mode)),
        scalarDisabled,
      ),
      select(
        'Color range',
        look.colorRange,
        (colorRange) =>
          changeLook({
            colorRange: colorRange as LookSettings['colorRange'],
            ...(colorRange === 'fixed' && !look.fixedColorBounds
              ? { fixedColorBounds: paletteDefaultBounds(look.palette) }
              : {}),
          }),
        [
          option('field', 'Fit field'),
          option('threshold', 'Follow threshold'),
          option('fixed', 'Fixed bounds'),
        ],
        scalarDisabled,
      ),
      look.colorRange === 'fixed' &&
        look.fixedColorBounds &&
        h(Bounds, {
          label: 'Color bounds',
          value: look.fixedColorBounds,
          disabled: scalarDisabled,
          change: (fixedColorBounds) => changeLook({ fixedColorBounds }),
        }),
      h(
        'div',
        { class: 'mc-buttons' },
        button('Fit colors now', () => emit({ kind: 'fit-colors', output: view.output }), scalarDisabled),
        button(
          'Palette default',
          () => changeLook({ colorRange: 'fixed', fixedColorBounds: paletteDefaultBounds(look.palette) }),
          scalarDisabled,
        ),
      ),
      h(Numeric, {
        label: 'Color boost',
        value: look.colorBoost,
        min: 0,
        max: 1,
        disabled: scalarDisabled,
        change: (colorBoost) => changeLook({ colorBoost }),
      }),
    ),
    group(
      'Contours',
      'contours',
      h(Numeric, {
        label: 'Contour levels',
        value: look.levelCount,
        min: 2,
        max: 16,
        integer: true,
        disabled: scalarDisabled,
        change: (levelCount) => changeLook({ levelCount }),
      }),
    ),
    view.kind === 'velocity' &&
      group(
        'Velocity',
        'velocity',
        h(
          'div',
          { class: 'mc-family', 'aria-label': 'Velocity appearance' },
          check(
            'Velocity arrows',
            view.appearance.arrows,
            (arrows) =>
              emit({
                kind: 'view-appearance',
                binding: { ...view, appearance: { ...view.appearance, arrows } },
              }),
            busy,
          ),
          check(
            'Tracers',
            view.appearance.tracers,
            (tracers) =>
              emit({
                kind: 'view-appearance',
                binding: { ...view, appearance: { ...view.appearance, tracers } },
              }),
            busy,
          ),
          h(Numeric, {
            label: 'Velocity arrow density',
            value: view.appearance.arrowDensity,
            min: Number.MIN_VALUE,
            disabled: busy,
            change: (arrowDensity) =>
              emit({
                kind: 'view-appearance',
                binding: { ...view, appearance: { ...view.appearance, arrowDensity } },
              }),
          }),
          h(Numeric, {
            label: 'Tracer radius CSS pixels',
            value: view.appearance.tracerRadiusCss,
            min: Number.MIN_VALUE,
            disabled: busy,
            change: (tracerRadiusCss) =>
              emit({
                kind: 'view-appearance',
                binding: { ...view, appearance: { ...view.appearance, tracerRadiusCss } },
              }),
          }),
          ...(['arrowColor', 'tracerColor'] as const).map((key) =>
            h(
              'label',
              { class: 'mc-control', key },
              key === 'arrowColor' ? 'Arrow color' : 'Tracer color',
              h('input', {
                type: 'color',
                value: view.appearance[key],
                disabled: busy,
                onInput: (event: Event) =>
                  emit({
                    kind: 'view-appearance',
                    binding: {
                      ...view,
                      appearance: {
                        ...view.appearance,
                        [key]: (event.currentTarget as HTMLInputElement).value,
                      },
                    },
                  }),
              }),
            ),
          ),
        ),
      ),
    view.kind === 'phase-density' &&
      h(Bounds, {
        label: 'Density bounds',
        value: { min: view.densityBounds[0], max: view.densityBounds[1] },
        nonnegative: true,
        disabled: busy,
        change: (bounds) =>
          emit({ kind: 'view-appearance', binding: { ...view, densityBounds: [bounds.min, bounds.max] } }),
      }),
  );
}

/** Layers tab: what is drawn over or with the field, one switch row each. */
export function LayersPanel(props: FieldLookPanelProps) {
  const { workspace: w, onIntent: emit } = props;
  const m = panelModel(props);
  const { look, view, busy, scalarDisabled, changeLook } = m;
  return h(
    'section',
    { class: 'main-controls mc-panel', 'aria-label': 'Layers', key: `layers:${m.draftContext}` },
    h(
      'div',
      { class: 'mc-layer-grid' },
      check('Level contours', look.levels, (levels) => changeLook({ levels }), scalarDisabled),
      check(
        'Palette-colored levels',
        look.coloredLevels,
        (coloredLevels) => changeLook({ coloredLevels }),
        scalarDisabled,
      ),
      check(
        'Relief',
        look.relief === true,
        (relief) => changeLook({ relief }),
        busy || !reliefApplies(look.shading, view.output),
      ),
      check('Bloom', look.bloom === true, (bloom) => changeLook({ bloom }), busy),
      check(
        'Particles',
        look.particles === true,
        (particles) => changeLook({ particles }),
        busy || !particlesApply(view.output),
      ),
      check('Gradient arrows', look.gradient, (gradient) => changeLook({ gradient }), scalarDisabled),
      ...(
        [
          ['contour', 'Contour'],
          ['grid', 'Grid'],
          ['points', 'Point classes'],
          ['values', 'Sample values'],
          ['markers', 'Sources'],
          ['orbitPaths', 'Orbit paths'],
        ] as const
      ).map(([key, label]) =>
        check(
          label,
          look.overlays[key],
          (value) => changeLook({ overlays: { ...look.overlays, [key]: value } }),
          busy,
        ),
      ),
      check('Cell diagram', w.diagram, (value) => emit({ kind: 'diagram', value }), busy),
    ),
    h(Numeric, {
      label: 'Gradient arrow density',
      value: look.arrowDensity,
      min: 1,
      max: 5,
      integer: true,
      disabled: scalarDisabled,
      change: (arrowDensity) => changeLook({ arrowDensity }),
    }),
  );
}
