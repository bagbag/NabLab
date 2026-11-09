import { useSignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';

import { formatSampleValue } from '../visuals';
import type { MainControlsAvailability } from './main-controls';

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
  min?: number;
  max?: number;
  integer?: boolean;
  disabled?: boolean;
  slider?: boolean;
  /** The slider steps through powers of two (min and max are powers of two); typing still takes any value. */
  powersOfTwo?: boolean;
  /** The slider is continuous on a log scale (min above 0), so a small default does not crowd one end of the track. */
  logarithmic?: boolean;
  /** Text after the value, for what the control's setting did not reach. */
  note?: string;
  /**
   * When typed text reaches `change`: 'input' on every keystroke that parses (default), 'change' only on Enter, blur or
   * a spinner click, for settings where each intermediate value costs something (a grid's resample).
   */
  commit?: 'input' | 'change';
  /** The spinner's step; 1 for integers and any otherwise by default. */
  step?: number;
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
  powersOfTwo = false,
  logarithmic = false,
  note,
  commit = 'input',
  step,
}: NumericProps) {
  const activeDraft = useSignal<string | null>(null);
  const activeSliderDraft = useSignal<number | null>(null);
  const draft = activeDraft.value ?? (integer ? String(value) : formatSampleValue(value));
  const parsed = parseControlNumber(draft, min, max, integer);
  const scale = powersOfTwo ? Math.log2 : logarithmic ? Math.log : (x: number) => x;
  const showSlider = slider && !integer && Number.isFinite(min) && Number.isFinite(max) && max! > min!;
  const setFromTrack = (text: string) => {
    const parsed = parseControlNumber(text, scale(min!), scale(max!));
    if (parsed !== null) {
      const next = powersOfTwo
        ? 2 ** parsed
        : logarithmic
          ? Math.min(max!, Math.max(min!, Math.exp(parsed)))
          : parsed;
      activeSliderDraft.value = next;
      change(next);
    }
  };
  return (
    <div class='mc-control mc-number'>
      <label class='mc-number-label'>
        <span>
          {label} <output>{integer ? String(value) : formatSampleValue(value)}</output>
          {note && ` ${note}`}
        </span>
        <input
          class='mc-number-input'
          type='number'
          step={step ?? (integer ? '1' : 'any')}
          value={draft}
          min={min}
          max={max}
          disabled={disabled}
          aria-invalid={parsed === null}
          onInput={(event) => {
            const text = (event.currentTarget as HTMLInputElement).value;
            activeDraft.value = text;
            const next = parseControlNumber(text, min, max, integer);
            if (next !== null && commit === 'input') {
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
            if (next !== null && commit === 'change') {
              change(next);
            }
          }}
          onFocus={(event) => {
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
          }}
          onBlur={() => {
            activeDraft.value = null;
          }}
        />
      </label>
      {showSlider && (
        <input
          class='mc-range'
          type='range'
          aria-label={`${label} slider`}
          min={scale(min!)}
          max={scale(max!)}
          step={powersOfTwo ? '1' : 'any'}
          value={scale(activeSliderDraft.value ?? value)}
          disabled={disabled}
          onFocus={() => {
            activeSliderDraft.value ??= value;
          }}
          onKeyDown={(event) => {
            // Firefox moves a step='any' range by 1 slider unit per arrow key (a jump to the end on 0-1), and a finite
            // step would snap the value and cap drag precision; so arrows step 1/100 of the track here.
            const direction = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[event.key];
            if (powersOfTwo || !direction || event.altKey || event.ctrlKey || event.metaKey) {
              return;
            }
            event.preventDefault();
            const track = Number((event.currentTarget as HTMLInputElement).value),
              low = scale(min!),
              high = scale(max!);
            setFromTrack(String(Math.min(high, Math.max(low, track + (direction * (high - low)) / 100))));
          }}
          onInput={(event) => setFromTrack((event.currentTarget as HTMLInputElement).value)}
          onBlur={() => {
            activeSliderDraft.value = null;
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
            step='any'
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
