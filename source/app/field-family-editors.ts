import { useSignal } from '@preact/signals';
import { h } from 'preact';

import { vectorVelocityKernels, type VectorVelocityDefinition } from '../fields/vector-field';
import {
  normalizeOrbitalProducer,
  orbitalNormalizationStatus,
  orientationAngles,
  retiltOrbital,
  type OrbitalAngles,
  approximateEmitterDetail,
  validateEmitterProducer,
  type ComplexProducer,
  type EmitterProducer,
  type OrbitalProducer,
  type OrbitalSlice,
  type OrbitalTerm,
  type Vec3,
} from '../model/complex-field';
import type { FieldEditOperation } from '../model/field-edits';
import { formatSampleValue } from '../visuals';
import { focusedSelectValue, parseControlNumber } from './control-fields';

import './field-family-editors.css';

export type FlowFieldEditorProps = Readonly<{
  selected: Readonly<{ target: string; producer: VectorVelocityDefinition }>;
  onEdit: (intent: FieldEditOperation) => void;
  /** Hold one Undo step open from a control's focus to its blur, so a typed value is one step. */
  beginGesture?: () => void;
  endGesture?: () => void;
  disabled?: boolean;
}>;
export type ComplexFieldEditorProps = Readonly<{
  /** `frameRotation` is the object's canvas rotation, which an orbital's in-plane spin moves into. */
  selected: Readonly<{ target: string; producer: ComplexProducer; frameRotation: number }>;
  /** An edit that must stay one Undo step may be several operations. */
  onEdit: (intent: FieldEditOperation | readonly FieldEditOperation[]) => void;
  beginGesture?: () => void;
  endGesture?: () => void;
  disabled?: boolean;
}>;
type NumberInputProps = Readonly<{
  label: string;
  value: number;
  min?: number;
  max?: number;
  integer?: boolean;
  slider?: boolean;
  disabled?: boolean;
  valid?: (value: number) => boolean;
  change: (value: number) => void;
}>;
function NumberInput({
  label,
  value,
  min,
  max,
  integer = false,
  slider = false,
  disabled = false,
  valid,
  change,
}: NumberInputProps) {
  const activeDraft = useSignal<string | null>(null);
  const draft = activeDraft.value ?? (integer ? String(value) : formatSampleValue(value));
  const parsed = parseControlNumber(draft, min, max, integer);
  const isValid = parsed !== null && (valid?.(parsed) ?? true);
  const activeSliderDraft = useSignal<number | null>(null);
  const showSlider = slider && !integer && Number.isFinite(min) && Number.isFinite(max) && max! > min!;
  return h(
    'div',
    { class: 'ffe-control' },
    h(
      'label',
      { class: 'ffe-number-label' },
      h(
        'span',
        {},
        label,
        ' ',
        h(
          'output',
          { 'aria-label': `${label} rounded display` },
          integer ? String(value) : formatSampleValue(value),
        ),
      ),
      h('input', {
        type: 'number',
        step: integer ? '1' : 'any',
        value: draft,
        min,
        max,
        disabled,
        'aria-invalid': !isValid,
        onInput: (event: Event) => {
          const text = (event.currentTarget as HTMLInputElement).value;
          activeDraft.value = text;
          const next = parseControlNumber(text, min, max, integer);
          if (next !== null && (valid?.(next) ?? true)) {
            change(next);
          }
        },
        onFocus: () => {
          activeDraft.value ??= String(value);
        },
        onBlur: () => {
          activeDraft.value = null;
        },
      }),
    ),
    showSlider &&
      h('input', {
        class: 'ffe-range',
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
          const next = parseControlNumber((event.currentTarget as HTMLInputElement).value, min, max);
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

function Select({
  label,
  value,
  disabled,
  choices,
  change,
}: Readonly<{
  label: string;
  value: string;
  disabled?: boolean;
  choices: readonly Readonly<{ value: string; label: string }>[];
  change: (value: string) => void;
}>) {
  return h(
    'label',
    { class: 'ffe-control' },
    label,
    h(
      'select',
      {
        value,
        disabled,
        onKeyDown: (event: KeyboardEvent) => {
          const select = event.currentTarget as HTMLSelectElement;
          if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) {
            return;
          }
          const next = focusedSelectValue(
            Array.from(select.options, (option) => ({ value: option.value, disabled: option.disabled })),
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
        },
        onChange: (event: Event) => change((event.currentTarget as HTMLSelectElement).value),
      },
      choices.map((choice) => h('option', { key: choice.value, value: choice.value }, choice.label)),
    ),
  );
}

/** Only a value control opens the gesture: a focused button would keep it open across presses. */
const beginOnValueControl = (begin?: () => void) => (event: FocusEvent) => {
  if ((event.target as Element).matches('input, select')) {
    begin?.();
  }
};

export function FlowFieldEditor({
  selected,
  onEdit,
  beginGesture,
  endGesture,
  disabled = false,
}: FlowFieldEditorProps) {
  const { target, producer } = selected;
  const producerEdit = (next: VectorVelocityDefinition) =>
    onEdit({ kind: 'replace-vector-producer', target, producer: next });
  return h(
    'section',
    {
      class: 'field-family-editors',
      'aria-label': 'Flow producer editor',
      onFocusIn: beginOnValueControl(beginGesture),
      onFocusOut: endGesture,
    },
    h(
      'fieldset',
      {},
      h('legend', {}, 'Flow field'),
      h(Select, {
        label: 'Velocity family',
        value: producer.kernel,
        disabled,
        choices: vectorVelocityKernels.map((value) => ({ value, label: value })),
        change: (kernel) =>
          producerEdit({ ...producer, kernel: kernel as VectorVelocityDefinition['kernel'] }),
      }),
      h(
        'div',
        { class: 'ffe-grid' },
        h(NumberInput, {
          label: 'Strength',
          value: producer.strength,
          min: 0,
          max: 3,
          slider: true,
          disabled,
          change: (strength) => producerEdit({ ...producer, strength }),
        }),
        h(NumberInput, {
          label: 'Scale',
          value: producer.scale,
          min: 0.25,
          max: 2.5,
          slider: true,
          disabled,
          change: (scale) => producerEdit({ ...producer, scale }),
        }),
        h(NumberInput, {
          label: 'Seed',
          value: producer.seed,
          min: 0,
          max: 0xffffffff,
          integer: true,
          disabled,
          change: (seed) => producerEdit({ ...producer, seed }),
        }),
      ),
    ),
  );
}

const degrees = (radians: number) => (radians * 180) / Math.PI;
/** Quick picks for the screen's cut of the atom: [tilt, turn] in degrees (the atom's xy, xz and yz planes). */
export const planePicks: readonly Readonly<{ label: string; tilt: number; turn: number }>[] = [
  { label: 'XY', tilt: 0, turn: 0 },
  { label: 'XZ', tilt: 90, turn: 0 },
  { label: 'YZ', tilt: 90, turn: 90 },
];
const radians = (angle: number) => (angle * Math.PI) / 180;
function tupleText(value: readonly number[]): string {
  return value.map((item) => String(item)).join(', ');
}
function vectorEditor(label: string, value: Vec3, change: (next: Vec3) => void, disabled: boolean) {
  return h(
    'div',
    { class: 'ffe-grid', role: 'group', 'aria-label': label },
    ...(['X', 'Y', 'Z'] as const).map((axis, index) =>
      h(NumberInput, {
        key: axis,
        label: `${label} ${axis}`,
        value: value[index],
        disabled,
        change: (next) => {
          const copy = [...value] as [number, number, number];
          copy[index] = next;
          change(copy);
        },
      }),
    ),
  );
}
/**
 * The one 3D turn as Tilt and Turn in degrees. Spin is the canvas rotate handle: an in-plane part saved in the
 * orientation (a later tumble) moves into the canvas rotation by the first edit, in the same Undo step (`retiltOrbital`).
 */
function orientationControls(
  producer: OrbitalProducer,
  frameRotation: number,
  target: string,
  onEdit: ComplexFieldEditorProps['onEdit'],
  disabled: boolean,
) {
  const angles = orientationAngles(producer.orientation),
    set = (next: Partial<Pick<OrbitalAngles, 'tilt' | 'turn'>>) => {
      const turned = retiltOrbital(producer, frameRotation, next),
        edit = { kind: 'replace-complex-producer', target, producer: turned.producer } as const;
      onEdit(
        turned.rotation === frameRotation
          ? edit
          : [
              edit,
              {
                kind: 'patch-spatial-transform',
                target,
                patch: { frame: { rotation: turned.rotation } },
              },
            ],
      );
    };
  return h(
    'fieldset',
    {},
    h('legend', {}, 'Orbital orientation'),
    h(
      'div',
      { class: 'ffe-grid' },
      h(NumberInput, {
        label: 'Tilt',
        value: degrees(angles.tilt),
        min: 0,
        max: 180,
        slider: true,
        disabled,
        change: (tilt) => set({ tilt: radians(tilt) }),
      }),
      h(NumberInput, {
        label: 'Turn',
        value: degrees(angles.turn),
        min: -180,
        max: 180,
        slider: true,
        disabled,
        change: (turn) => set({ turn: radians(turn) }),
      }),
    ),
    h(
      'div',
      { class: 'ffe-picks', role: 'group', 'aria-label': 'Slice plane' },
      ...planePicks.map((pick) =>
        h(
          'button',
          {
            type: 'button',
            key: pick.label,
            disabled,
            'aria-pressed':
              Math.abs(degrees(angles.tilt) - pick.tilt) < 1e-6 &&
              Math.abs(degrees(angles.turn) - pick.turn) < 1e-6,
            onClick: () => set({ tilt: radians(pick.tilt), turn: radians(pick.turn) }),
          },
          pick.label,
        ),
      ),
    ),
    h(
      'small',
      { class: 'ffe-exact', 'aria-label': 'Current orbital orientation' },
      `Current axes: ${producer.orientation.map((axis) => `[${tupleText(axis)}]`).join(' ')}`,
    ),
  );
}
function sliceControls(slice: OrbitalSlice, change: (next: OrbitalSlice) => void, disabled: boolean) {
  return h(
    'fieldset',
    {},
    h('legend', {}, 'Orbital slice'),
    vectorEditor(
      'Origin in Bohr',
      slice.originBohr,
      (originBohr) => change({ ...slice, originBohr }),
      disabled,
    ),
    h(NumberInput, {
      label: 'Bohr per local unit',
      value: slice.bohrPerLocalUnit,
      min: Number.MIN_VALUE,
      disabled,
      change: (bohrPerLocalUnit) => change({ ...slice, bohrPerLocalUnit }),
    }),
  );
}
function addOrbitalTerm(terms: readonly OrbitalTerm[]): OrbitalTerm[] {
  if (terms.length >= 30) {
    return [...terms];
  }
  for (let n = 1; n <= 4; n++) {
    for (let l = 0; l < n; l++) {
      for (let m = -l; m <= l; m++) {
        if (!terms.some((term) => term.n === n && term.l === l && term.m === m)) {
          return [...terms, { n, l, m, coefficient: [0, 0] }];
        }
      }
    }
  }
  return [...terms];
}

function OrbitalControls({
  producer,
  frameRotation,
  target,
  onEdit,
  disabled,
}: {
  producer: OrbitalProducer;
  frameRotation: number;
  target: string;
  onEdit: ComplexFieldEditorProps['onEdit'];
  disabled: boolean;
}) {
  const emit = (next: OrbitalProducer) =>
    onEdit({ kind: 'replace-complex-producer', target, producer: next });
  const normalization = orbitalNormalizationStatus(producer);
  return h(
    'fieldset',
    {},
    h('legend', {}, 'Orbital producer'),
    h(
      'output',
      { class: 'ffe-status', 'aria-label': 'Computed orbital normalization status' },
      `Coefficient status: ${normalization}`,
    ),
    h(
      'div',
      { class: 'ffe-grid' },
      h(NumberInput, {
        label: 'Model-time rate',
        value: producer.modelTimeRate,
        min: 0,
        disabled,
        change: (modelTimeRate) => emit({ ...producer, modelTimeRate }),
      }),
    ),
    orientationControls(producer, frameRotation, target, onEdit, disabled),
    sliceControls(producer.slice, (slice) => emit({ ...producer, slice }), disabled),
    h(
      'div',
      { class: 'ffe-term-heading' },
      h('strong', {}, 'Orbital terms'),
      h(
        'button',
        {
          type: 'button',
          disabled: disabled || producer.terms.length >= 30,
          onClick: () => emit({ ...producer, terms: addOrbitalTerm(producer.terms) }),
        },
        'Add term',
      ),
    ),
    ...producer.terms.map((term, index) =>
      h(
        'section',
        {
          class: 'ffe-term',
          // Positional terms keep drafts through value edits, but not across row insertion/removal.
          key: `${producer.terms.length}:${index}`,
          'aria-label': `Orbital term ${index + 1}`,
        },
        h(
          'div',
          { class: 'ffe-grid' },
          h(NumberInput, {
            label: `Term ${index + 1} n`,
            value: term.n,
            min: 1,
            max: 4,
            integer: true,
            disabled,
            valid: (n) => term.l < n && Math.abs(term.m) <= term.l,
            change: (n) =>
              emit({
                ...producer,
                terms: producer.terms.map((item, i) => (i === index ? { ...item, n } : item)),
              }),
          }),
          h(NumberInput, {
            label: `Term ${index + 1} l`,
            value: term.l,
            min: 0,
            max: 3,
            integer: true,
            disabled,
            valid: (l) => l < term.n && Math.abs(term.m) <= l,
            change: (l) =>
              emit({
                ...producer,
                terms: producer.terms.map((item, i) => (i === index ? { ...item, l } : item)),
              }),
          }),
          h(NumberInput, {
            label: `Term ${index + 1} m`,
            value: term.m,
            min: -3,
            max: 3,
            integer: true,
            disabled,
            valid: (m) => Math.abs(m) <= term.l,
            change: (m) =>
              emit({
                ...producer,
                terms: producer.terms.map((item, i) => (i === index ? { ...item, m } : item)),
              }),
          }),
          h(NumberInput, {
            label: `Term ${index + 1} coefficient real`,
            value: term.coefficient[0],
            disabled,
            change: (real) =>
              emit({
                ...producer,
                terms: producer.terms.map((item, i) =>
                  i === index ? { ...item, coefficient: [real, item.coefficient[1]] } : item,
                ),
              }),
          }),
          h(NumberInput, {
            label: `Term ${index + 1} coefficient imaginary`,
            value: term.coefficient[1],
            disabled,
            change: (imaginary) =>
              emit({
                ...producer,
                terms: producer.terms.map((item, i) =>
                  i === index ? { ...item, coefficient: [item.coefficient[0], imaginary] } : item,
                ),
              }),
          }),
        ),
        producer.terms.length > 1 &&
          h(
            'button',
            {
              type: 'button',
              disabled,
              onClick: () => emit({ ...producer, terms: producer.terms.filter((_, i) => i !== index) }),
            },
            `Remove term ${index + 1}`,
          ),
      ),
    ),
    h(
      'button',
      {
        type: 'button',
        disabled: disabled || normalization === 'zero' || normalization === 'uncertified',
        onClick: () => emit(normalizeOrbitalProducer(producer)),
      },
      'Normalize coefficients',
    ),
  );
}

function WaveControls({
  producer,
  target,
  onEdit,
  disabled,
}: {
  producer: Extract<ComplexProducer, { kind: 'complex-wave' }>;
  target: string;
  onEdit: ComplexFieldEditorProps['onEdit'];
  disabled: boolean;
}) {
  const emit = (next: typeof producer) =>
    onEdit({ kind: 'replace-complex-producer', target, producer: next });
  return h(
    'fieldset',
    {},
    h('legend', {}, 'Ideal wave (no decay)'),
    h(
      'div',
      { class: 'ffe-grid' },
      h(Select, {
        label: 'Wave geometry',
        value: producer.geometry,
        disabled,
        choices: [
          { value: 'plane', label: 'Ideal plane wave' },
          { value: 'radial', label: 'Ideal ring wave' },
        ],
        change: (geometry) => emit({ ...producer, geometry: geometry as typeof producer.geometry }),
      }),
      h(NumberInput, {
        label: 'Coefficient real',
        value: producer.coefficient[0],
        disabled,
        change: (real) => emit({ ...producer, coefficient: [real, producer.coefficient[1]] }),
      }),
      h(NumberInput, {
        label: 'Coefficient imaginary',
        value: producer.coefficient[1],
        disabled,
        change: (imaginary) => emit({ ...producer, coefficient: [producer.coefficient[0], imaginary] }),
      }),
      h(NumberInput, {
        label: 'Wavenumber',
        value: producer.wavenumber,
        min: 0,
        disabled,
        change: (wavenumber) => emit({ ...producer, wavenumber }),
      }),
      h(NumberInput, {
        label: 'Angular frequency radians per scene second',
        value: producer.angularFrequency,
        disabled,
        change: (angularFrequency) => emit({ ...producer, angularFrequency }),
      }),
    ),
  );
}

const emitterWaveforms: Readonly<Record<EmitterProducer['waveform']['kind'], EmitterProducer['waveform']>> = {
  steady: { kind: 'steady' },
  pulse: { kind: 'pulse' },
  burst: { kind: 'burst', cycles: 3 },
  chirp: { kind: 'chirp', endFrequency: 2, duration: 4 },
};
const admitsEmitter = (producer: EmitterProducer): boolean => {
  try {
    validateEmitterProducer(producer);
    return true;
  } catch {
    return false;
  }
};

function EmitterControls({
  producer,
  target,
  onEdit,
  disabled,
}: {
  producer: EmitterProducer;
  target: string;
  onEdit: ComplexFieldEditorProps['onEdit'];
  disabled: boolean;
}) {
  const emit = (next: EmitterProducer) =>
    onEdit({ kind: 'replace-complex-producer', target, producer: next });
  // A field takes a value only when the whole emitter stays admissible (a chirp's length, a reversed carrier).
  const field = (label: string, value: number, patch: (value: number) => EmitterProducer, integer = false) =>
    h(NumberInput, {
      label,
      value,
      integer,
      disabled,
      valid: (next) => admitsEmitter(patch(next)),
      change: (next) => emit(patch(next)),
    });
  const { waveform } = producer;
  return h(
    'fieldset',
    {},
    h('legend', {}, 'Emitter'),
    h(
      'div',
      { class: 'ffe-grid' },
      h(Select, {
        label: 'Waveform',
        value: waveform.kind,
        disabled,
        choices: [
          { value: 'steady', label: 'Steady' },
          { value: 'pulse', label: 'Smooth pulse' },
          { value: 'burst', label: 'Burst' },
          { value: 'chirp', label: 'Chirp' },
        ],
        change: (kind) => {
          const next = {
            ...producer,
            waveform: emitterWaveforms[kind as EmitterProducer['waveform']['kind']],
          };
          emit(admitsEmitter(next) ? next : { ...next, phaseRate: 0 });
        },
      }),
      field('Frequency cycles per scene second', producer.frequency, (frequency) => ({
        ...producer,
        frequency,
      })),
      waveform.kind === 'burst' &&
        field(
          'Burst cycles',
          waveform.cycles,
          (cycles) => ({ ...producer, waveform: { ...waveform, cycles } }),
          true,
        ),
      waveform.kind === 'chirp' &&
        field('Chirp end frequency', waveform.endFrequency, (endFrequency) => ({
          ...producer,
          waveform: { ...waveform, endFrequency },
        })),
      waveform.kind === 'chirp' &&
        field('Chirp duration scene seconds', waveform.duration, (duration) => ({
          ...producer,
          waveform: { ...waveform, duration },
        })),
      field('Amplitude real', producer.amplitude[0], (real) => ({
        ...producer,
        amplitude: [real, producer.amplitude[1]],
      })),
      field('Amplitude imaginary', producer.amplitude[1], (imaginary) => ({
        ...producer,
        amplitude: [producer.amplitude[0], imaginary],
      })),
      field('Phase rate radians per scene second', producer.phaseRate, (phaseRate) => ({
        ...producer,
        phaseRate,
      })),
      field('Start scene second', producer.start, (start) => ({ ...producer, start })),
      field('Detail', producer.detail, (detail) => ({ ...producer, detail }), true),
      producer.detail < approximateEmitterDetail &&
        h('p', { class: 'ffe-status', 'aria-label': 'Emitter detail note' }, 'Approximate below Detail 8'),
    ),
  );
}

export function ComplexFieldEditor({
  selected,
  onEdit,
  beginGesture,
  endGesture,
  disabled = false,
}: ComplexFieldEditorProps) {
  const producer = selected.producer;
  return h(
    'section',
    {
      class: 'field-family-editors',
      'aria-label': 'Complex producer editor',
      onFocusIn: beginOnValueControl(beginGesture),
      onFocusOut: endGesture,
    },
    producer.kind === 'orbital'
      ? h(OrbitalControls, {
          producer,
          frameRotation: selected.frameRotation,
          target: selected.target,
          onEdit,
          disabled,
        })
      : producer.kind === 'emitter'
        ? h(EmitterControls, { producer, target: selected.target, onEdit, disabled })
        : h(WaveControls, { producer, target: selected.target, onEdit, disabled }),
  );
}
