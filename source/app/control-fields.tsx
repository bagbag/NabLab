import { useSignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useRef } from 'preact/hooks';

import type { AmplitudeUnit, ScalarUnit } from '../model/field-output';
import { formatSampleValue } from '../visuals';
import type { MainControlsAvailability } from './main-controls';
import { gainRange, typedStep, type GainRange } from './number-step';

import './main-controls.css';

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
  const target = event.currentTarget as HTMLSelectElement;
  if (
    target.disabled ||
    target.multiple ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.isComposing
  ) {
    return;
  }
  const next = focusedSelectValue(
    Array.from(target.options, (option) => ({
      value: option.value,
      disabled:
        option.disabled ||
        (option.parentElement?.tagName === 'OPTGROUP' &&
          (option.parentElement as HTMLOptGroupElement).disabled),
    })),
    target.value,
    event.key,
  );
  if (next === null) {
    return;
  }
  event.preventDefault();
  if (next !== target.value) {
    target.value = next;
    target.dispatchEvent(new Event('change', { bubbles: true }));
  }
}
export const option = (value: string, label: string, reason?: string | null) => (
  <option value={value} key={value} disabled={!!reason} title={reason ?? undefined}>
    {label}
  </option>
);
export function select(
  label: string,
  value: string,
  change: (value: string) => void,
  children: ComponentChildren,
  disabled = false,
  note?: string,
) {
  return (
    <label class='mc-control'>
      {label}
      {note && ` ${note}`}
      <select
        value={value}
        disabled={disabled}
        onKeyDown={selectKey}
        onChange={(event) => change((event.currentTarget as HTMLSelectElement).value)}
      >
        {children}
      </select>
    </label>
  );
}
export const check = (
  label: string,
  checked: boolean,
  change: (value: boolean) => void,
  disabled = false,
  title?: string,
  describedBy?: string,
) => (
  <label class='mc-check' title={title}>
    <input
      type='checkbox'
      checked={checked}
      disabled={disabled}
      aria-describedby={describedBy}
      onChange={(event) => change((event.currentTarget as HTMLInputElement).checked)}
    />
    {label}
  </label>
);
export const button = (label: string, click: () => void, disabled = false, pressed?: boolean) => (
  <button type='button' disabled={disabled} onClick={click} aria-pressed={pressed}>
    {label}
  </button>
);
export type NumericProps = Readonly<{
  label: string;
  value: number;
  change: (value: number) => void;
  /** The box's id; the rounded value shown beside the label gets `${id}-value`. */
  id?: string;
  /** The accepted values: typed text outside is invalid. The slider's track is this range unless `sliderRange` says otherwise. */
  min?: number;
  max?: number;
  /** Whole numbers: the box rejects fractions and steps by 1; a slider rounds. */
  integer?: boolean;
  disabled?: boolean;
  slider?: boolean;
  /**
   * The slider's typical track, for a setting with no natural bounds: it widens (10% headroom, on the slider's scale) to hold
   * a value outside it and stays put while the setting is being edited. `min` and `max` still decide what is accepted.
   */
  sliderRange?: Readonly<{ min: number; max: number }>;
  /** The slider steps through powers of two (min and max are powers of two); typing still takes any value. */
  powersOfTwo?: boolean;
  /** The slider is continuous on a log scale (its range above 0), so a small default does not crowd one end of the track. */
  logarithmic?: boolean;
  /** Text after the value, for what the control's setting did not reach. */
  note?: string;
  /** Formats the value shown beside the label. */
  unit?: ScalarUnit | AmplitudeUnit;
  /** The targets disagree: no value or slider is shown, and typing sets all of them. */
  mixed?: boolean;
  /** Typed text parses but the setting refuses it (a constraint with other settings). */
  valid?: (value: number) => boolean;
  /**
   * When typed text reaches `change`: 'input' on every keystroke that parses (default), 'change' only on Enter, blur or
   * a spinner click, for settings where each intermediate value costs something (a grid's resample).
   */
  commit?: 'input' | 'change';
  /** Overrides the spinner's (and a linear slider's) step; see `numberStep` for the default. */
  step?: number;
  /** A gesture opens on focus, a slider press or a change, and closes on blur, release or the end of a slider move. */
  begin?: () => void;
  end?: () => void;
}>;
export function Numeric({
  label,
  value,
  change,
  id,
  min,
  max,
  integer = false,
  disabled = false,
  slider = false,
  sliderRange,
  powersOfTwo = false,
  logarithmic = false,
  note,
  unit,
  mixed = false,
  valid,
  commit = 'input',
  step,
  begin,
  end,
}: NumericProps) {
  const activeDraft = useSignal<string | null>(null);
  const activeSliderDraft = useSignal<number | null>(null);
  const pointer = useSignal(false);
  const held = useRef<GainRange | null>(null);
  const draft = activeDraft.value ?? (mixed ? '' : integer ? String(value) : formatSampleValue(value, unit));
  const parsed = parseControlNumber(draft, min, max, integer);
  const accepted = parsed !== null && (valid?.(parsed) ?? true);
  const scale = powersOfTwo ? Math.log2 : logarithmic ? Math.log : (x: number) => x;
  const unscale = powersOfTwo ? (x: number) => 2 ** x : logarithmic ? Math.exp : (x: number) => x;
  const typical =
    sliderRange ?? (Number.isFinite(min) && Number.isFinite(max) ? { min: min!, max: max! } : null);
  const scaledTypical = typical && { min: scale(typical.min), max: scale(typical.max) };
  const showSlider = slider && !mixed && !!scaledTypical && scaledTypical.max > scaledTypical.min;
  let track = scaledTypical;
  if (sliderRange && scaledTypical && Number.isFinite(scale(value))) {
    const editing = activeDraft.value !== null || activeSliderDraft.value !== null || pointer.value;
    track = gainRange(scale(value), scaledTypical, editing ? (held.current ?? undefined) : undefined);
    held.current = track;
  }
  const setFromTrack = (text: string) => {
    const onTrack = parseControlNumber(text, track!.min, track!.max);
    if (onTrack !== null) {
      const raw = powersOfTwo ? 2 ** onTrack : unscale(onTrack),
        next = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, integer ? Math.round(raw) : raw));
      activeSliderDraft.value = next;
      begin?.();
      change(next);
    }
  };
  // A linear slider steps by an explicit step or by 1 for integers; otherwise it is continuous and arrow keys move it
  // 1/100 of the track below, since Firefox moves a step='any' range by 1 slider unit per arrow key.
  const nativeSliderStep = powersOfTwo ? 1 : logarithmic ? undefined : (step ?? (integer ? 1 : undefined));
  const spin = typedStep({ min, max, integer, logarithmic }, activeDraft.value ?? '', value);
  return (
    <div class='mc-control mc-number'>
      <label class='mc-number-label'>
        <span>
          {label}{' '}
          <output id={id && `${id}-value`} for={id}>
            {mixed ? 'Mixed values' : integer ? String(value) : formatSampleValue(value, unit)}
          </output>
          {note && ` ${note}`}
        </span>
        <input
          class='mc-number-input'
          id={id}
          type='number'
          step={step ?? spin.step}
          value={draft}
          placeholder={mixed ? 'Mixed' : undefined}
          min={step === undefined ? spin.min : min}
          max={step === undefined ? spin.max : max}
          disabled={disabled}
          aria-invalid={mixed && activeDraft.value === null ? false : !accepted}
          onInput={(event) => {
            const text = (event.currentTarget as HTMLInputElement).value;
            activeDraft.value = text;
            const next = parseControlNumber(text, min, max, integer);
            if (next !== null && (valid?.(next) ?? true) && commit === 'input') {
              begin?.();
              change(next);
            }
          }}
          onChange={(event) => {
            const next = parseControlNumber(
              (event.currentTarget as HTMLInputElement).value,
              min,
              max,
              integer,
            );
            if (next !== null && (valid?.(next) ?? true) && commit === 'change') {
              change(next);
            }
          }}
          onFocus={(event) => {
            begin?.();
            if (activeDraft.value !== null) {
              return;
            }
            // The draft replaces the rounded display text; rewrite it before the re-render so the browser's
            // focus selection (Tab) survives instead of collapsing and appending typed text to the old value.
            const input = event.currentTarget as HTMLInputElement;
            const text = mixed ? '' : String(value);
            if (input.value !== text) {
              input.value = text;
              input.select();
            }
            activeDraft.value = text;
          }}
          onBlur={() => {
            activeDraft.value = null;
            end?.();
          }}
        />
      </label>
      {showSlider && (
        <input
          class='mc-range'
          type='range'
          aria-label={`${label} slider`}
          min={track!.min}
          max={track!.max}
          step={nativeSliderStep ?? 'any'}
          value={scale(activeSliderDraft.value ?? value)}
          disabled={disabled}
          onFocus={() => {
            activeSliderDraft.value ??= value;
            begin?.();
          }}
          onPointerDown={() => {
            pointer.value = true;
            begin?.();
          }}
          onPointerUp={() => {
            pointer.value = false;
            end?.();
          }}
          onPointerCancel={() => {
            pointer.value = false;
            end?.();
          }}
          onKeyDown={(event) => {
            const direction = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[event.key];
            if (
              powersOfTwo ||
              (step !== undefined && !logarithmic) ||
              !direction ||
              event.altKey ||
              event.ctrlKey ||
              event.metaKey
            ) {
              return;
            }
            event.preventDefault();
            const at = Number((event.currentTarget as HTMLInputElement).value);
            let next = Math.min(
              track!.max,
              Math.max(track!.min, at + (direction * (track!.max - track!.min)) / 100),
            );
            if (integer && Math.round(unscale(next)) === Math.round(unscale(at))) {
              next = scale(Math.round(unscale(at)) + direction);
            }
            setFromTrack(String(next));
          }}
          onInput={(event) => setFromTrack((event.currentTarget as HTMLInputElement).value)}
          onChange={() => end?.()}
          onBlur={() => {
            activeSliderDraft.value = null;
            end?.();
          }}
        />
      )}
    </div>
  );
}
export function Bounds({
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
  return (
    <div
      class='mc-bounds'
      role='group'
      aria-label={label}
      onFocusOut={(event) => {
        if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) {
          activeDraft.value = null;
        }
      }}
    >
      {(['min', 'max'] as const).map((key) => (
        <label class='mc-control' key={key}>
          {`${label} ${key === 'min' ? 'minimum' : 'maximum'}`}
          <input
            type='number'
            step={typedStep({}, activeDraft.value?.[key] ?? '', value[key]).step}
            value={draft[key]}
            disabled={disabled}
            aria-invalid={invalid}
            onFocus={() => {
              activeDraft.value ??= { min: String(value.min), max: String(value.max) };
            }}
            onInput={(event) => {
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
            }}
          />
        </label>
      ))}
      {invalid && <small role='status'>Enter finite minimum &lt; maximum.</small>}
    </div>
  );
}
export function grouped(
  catalog: readonly Readonly<{ id: string; name: string; group: string }>[],
  availability?: MainControlsAvailability,
) {
  return [...new Set(catalog.map((item) => item.group))].map((group) => (
    <optgroup label={group} key={group}>
      {catalog
        .filter((item) => item.group === group)
        .map((item) => option(item.id, item.name, availability?.(item.id)))}
    </optgroup>
  ));
}
export const group = (title: string, key: string, ...children: ComponentChildren[]) => (
  <section class='mc-group' key={key} aria-label={title}>
    <h3>{title}</h3>
    {children}
  </section>
);
