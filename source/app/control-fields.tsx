import { useSignal } from '@preact/signals';
import { createContext, type ComponentChildren } from 'preact';
import { useContext, useRef } from 'preact/hooks';

import type { AmplitudeUnit, ScalarUnit } from '../model/field-output';
import { formatSampleValue } from '../visuals';
import { DrawerBlock } from './drawer-block';
import type { MainControlsAvailability } from './main-controls';
import { gainRange, typedStep, type GainRange } from './number-step';

import './main-controls.css';

/** A number box. A native one writes the system's decimal sign, which differs from the point of every other reading. */
export const numberBox = {
  type: 'text',
  inputMode: 'decimal',
  role: 'spinbutton',
  autoComplete: 'off',
} as const;
/** The neighbouring step of a number box's text, by the browser's own rule. */
function stepNumber({ value, step, min, max }: HTMLInputElement, up: boolean): string {
  const number = document.createElement('input');
  Object.assign(number, { type: 'number', step, min, max });
  number.value = value.replace(',', '.');
  if (up) {
    number.stepUp();
  } else {
    number.stepDown();
  }
  return number.value;
}
/** ArrowUp and ArrowDown step a plain number box, as typing the next number would. */
export function stepOnArrow(event: KeyboardEvent) {
  if (
    event.target instanceof HTMLInputElement &&
    (event.key === 'ArrowUp' || event.key === 'ArrowDown') &&
    !(event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
  ) {
    event.preventDefault();
    event.target.value = stepNumber(event.target, event.key === 'ArrowUp');
    event.target.dispatchEvent(new Event('input', { bubbles: true }));
  }
}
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
  const value = Number(text.replace(',', '.'));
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
/** The open scene. A control kept across a change of scene, focus and all, drops what it held for the one before. */
export const SceneContext = createContext('');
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
  /** Keep pointer drags local until release for controls that restart a simulation. */
  commitOnRelease?: boolean;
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
  /** A slider to play with: the label and this text for its value stand in place of the number box. */
  readout?: (value: number) => string;
  /** Formats the value shown beside the label. */
  unit?: ScalarUnit | AmplitudeUnit;
  /** The targets disagree: no value or slider is shown, and typing sets all of them. */
  mixed?: boolean;
  /** Typed text parses but the setting refuses it (a constraint with other settings). */
  valid?: (value: number) => boolean;
  /** Overrides the spinner's (and a linear slider's) step; see `numberStep` for the default. */
  step?: number;
  /** Numeric value supplied by the active preset or settings defaults. */
  baseline?: number;
  /** Restore each selected target's own preset value and authored representation. */
  presetReset?: () => void;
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
  commitOnRelease = false,
  sliderRange,
  powersOfTwo = false,
  logarithmic = false,
  note,
  readout,
  unit,
  mixed = false,
  valid,
  step,
  baseline,
  presetReset,
  begin,
  end,
}: NumericProps) {
  const activeDraft = useSignal<string | null>(null);
  const typed = useRef(false);
  const scrub = useRef<{ id: number; x: number; start: number; active: boolean } | null>(null);
  const scrubbing = useSignal(false);
  const pendingRestart = useRef<number | undefined>(undefined);
  const trackKeyDown = useRef(false);
  const numberKeyDown = useRef(false);
  const finishRestart = (commit: boolean) => {
    const next = pendingRestart.current;
    pendingRestart.current = undefined;
    if (commit && next !== undefined) {
      begin?.();
      change(next);
    }
  };
  const endScrub = (commit = true) => {
    scrub.current = null;
    if (scrubbing.value) {
      scrubbing.value = false;
      finishRestart(commit);
      if (!commit) {
        activeDraft.value = null;
      }
      end?.();
    }
  };
  const activeSliderDraft = useSignal<number | null>(null);
  const pointer = useSignal(false);
  const held = useRef<GainRange | null>(null);
  const scene = useContext(SceneContext);
  const heldScene = useRef(scene);
  if (heldScene.current !== scene) {
    heldScene.current = scene;
    typed.current = false;
    pendingRestart.current = undefined;
    activeDraft.value = null;
    activeSliderDraft.value = null;
    pointer.value = false;
  }
  const rounded = integer ? String(value) : formatSampleValue(value, unit);
  const compact = String(Number(value.toPrecision(4)));
  // The unfocused control must not show an invalid value when rounding a valid small parameter.
  const displayed = mixed
    ? ''
    : parseControlNumber(rounded, min, max, integer) !== null
      ? rounded
      : parseControlNumber(compact, min, max, integer) !== null
        ? compact
        : String(value);
  const draft = activeDraft.value ?? displayed;
  const commitText = (input: HTMLInputElement) => {
    if (!typed.current) {
      return;
    }
    const next = parseControlNumber(input.value, min, max, integer);
    if (next !== null && (valid?.(next) ?? true)) {
      typed.current = false;
      if (numberKeyDown.current) {
        pendingRestart.current = next;
      } else {
        begin?.();
        change(next);
      }
    }
  };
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
    const read = parseControlNumber(text);
    if (read !== null) {
      // The browser rounds a log end to fewer digits than the track has, which can land just past it.
      const onTrack = Math.min(track!.max, Math.max(track!.min, read));
      const raw = powersOfTwo ? 2 ** onTrack : unscale(onTrack),
        next = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, integer ? Math.round(raw) : raw));
      activeSliderDraft.value = next;
      if (commitOnRelease && (pointer.value || trackKeyDown.current)) {
        pendingRestart.current = next;
      } else {
        begin?.();
        change(next);
      }
    }
  };
  // A linear slider steps by an explicit step or by 1 for integers; otherwise it is continuous and arrow keys move it
  // 1/100 of the track below, since Firefox moves a step='any' range by 1 slider unit per arrow key.
  const nativeSliderStep = powersOfTwo ? 1 : logarithmic ? undefined : (step ?? (integer ? 1 : undefined));
  const sliderValue = scale(activeSliderDraft.value ?? value);
  const sliderProgress = showSlider
    ? Math.max(0, Math.min(100, (100 * (sliderValue - track!.min)) / (track!.max - track!.min)))
    : 0;
  const shownText = readout?.(activeSliderDraft.value ?? value);
  const spin = typedStep({ min, max, integer, logarithmic }, activeDraft.value ?? '', value);
  const textInput = useRef<HTMLInputElement>(null);
  const canReset = !!presetReset || (baseline !== undefined && (mixed || value !== baseline));
  const reset = () => {
    if (disabled) {
      return;
    }
    if (presetReset) {
      typed.current = false;
      activeDraft.value = null;
      presetReset();
      return;
    }
    if (baseline === undefined) {
      return;
    }
    textInput.current?.focus({ preventScroll: true });
    typed.current = false;
    activeDraft.value = String(baseline);
    begin?.();
    change(baseline);
    end?.();
  };
  return (
    <div class='mc-control mc-number'>
      {readout ? (
        <div class='mc-number-readout'>
          <span>{label}</span>
          <output>{shownText}</output>
        </div>
      ) : (
        <label class='mc-number-label'>
          <span>
            {label}{' '}
            <output id={id && `${id}-value`} for={id}>
              {mixed ? 'Mixed values' : displayed}
            </output>
            {note && <span class='mc-number-note'> {note}</span>}
          </span>
          <input
            class='mc-number-input'
            ref={textInput}
            id={id}
            {...numberBox}
            step={step ?? spin.step}
            value={draft}
            placeholder={mixed ? 'Mixed' : undefined}
            min={step === undefined ? spin.min : min}
            max={step === undefined ? spin.max : max}
            aria-valuenow={mixed ? undefined : value}
            aria-valuemin={min}
            aria-valuemax={max}
            disabled={disabled}
            aria-invalid={mixed && activeDraft.value === null ? false : !accepted}
            aria-label={label}
            data-scrubbing={scrubbing.value || undefined}
            data-from-baseline={canReset || undefined}
            onDblClick={() => {
              if (canReset) {
                reset();
              }
            }}
            onPointerDown={(event) => {
              const box = event.currentTarget.getBoundingClientRect();
              if (
                event.isPrimary &&
                event.button === 0 &&
                event.pointerType !== 'touch' &&
                !mixed &&
                event.clientX < box.right - 16
              ) {
                scrub.current = { id: event.pointerId, x: event.clientX, start: value, active: false };
              }
            }}
            onPointerMove={(event) => {
              const drag = scrub.current;
              if (!drag || drag.id !== event.pointerId) {
                return;
              }
              if (!(event.buttons & 1)) {
                endScrub();
                return;
              }
              const distance = event.clientX - drag.x;
              if (!drag.active) {
                if (Math.abs(distance) < 5) {
                  return;
                }
                drag.active = true;
                scrubbing.value = true;
                event.currentTarget.setPointerCapture(event.pointerId);
                begin?.();
              }
              event.preventDefault();
              const increment = step ?? typedStep({ min, max, integer, logarithmic }, '', drag.start).step;
              const delta = (distance / (event.shiftKey ? 60 : 6)) * increment;
              const wanted = drag.start + delta;
              const bounded = Math.min(
                max ?? Infinity,
                Math.max(min ?? -Infinity, integer ? Math.round(wanted) : wanted),
              );
              if (valid?.(bounded) ?? true) {
                typed.current = false;
                activeDraft.value = String(bounded);
                if (commitOnRelease) {
                  pendingRestart.current = bounded;
                } else {
                  change(bounded);
                }
              }
            }}
            onPointerUp={() => endScrub()}
            onPointerCancel={() => endScrub(false)}
            onLostPointerCapture={() => endScrub(false)}
            onInput={(event) => {
              typed.current = true;
              activeDraft.value = event.currentTarget.value;
            }}
            onChange={(event) => commitText(event.currentTarget)}
            onKeyDown={(event) => {
              const input = event.currentTarget;
              if (event.key === 'Escape') {
                event.preventDefault();
                typed.current = false;
                numberKeyDown.current = false;
                finishRestart(false);
                activeDraft.value = null;
                input.value = displayed;
                input.blur();
              } else if (event.key === 'Enter') {
                event.preventDefault();
                commitText(input);
                input.blur();
              } else if (
                (event.key === 'ArrowUp' || event.key === 'ArrowDown') &&
                !event.altKey &&
                !event.ctrlKey &&
                !event.metaKey &&
                !event.shiftKey
              ) {
                event.preventDefault();
                numberKeyDown.current = commitOnRelease;
                input.value = stepNumber(input, event.key === 'ArrowUp');
                activeDraft.value = input.value;
                typed.current = true;
                commitText(input);
              }
            }}
            onKeyUp={(event) => {
              if (numberKeyDown.current && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
                numberKeyDown.current = false;
                finishRestart(true);
                end?.();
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
            onBlur={(event) => {
              commitText(event.currentTarget);
              if (numberKeyDown.current) {
                numberKeyDown.current = false;
                finishRestart(true);
              }
              typed.current = false;
              activeDraft.value = null;
              end?.();
            }}
          />
        </label>
      )}
      {canReset && (
        <button
          type='button'
          class='mc-number-reset'
          aria-label={`Reset ${label}`}
          disabled={disabled}
          onClick={reset}
        >
          ↺
        </button>
      )}
      {showSlider && (
        <input
          class='mc-range'
          type='range'
          aria-label={readout ? label : `${label} slider`}
          aria-valuetext={shownText || undefined}
          min={track!.min}
          max={track!.max}
          step={nativeSliderStep ?? 'any'}
          value={sliderValue}
          style={{ '--mc-range-progress': `${sliderProgress}%` }}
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
            finishRestart(true);
            end?.();
          }}
          onPointerCancel={() => {
            pointer.value = false;
            finishRestart(false);
            activeSliderDraft.value = null;
            end?.();
          }}
          onKeyDown={(event) => {
            const direction = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[event.key];
            if (
              commitOnRelease &&
              !event.altKey &&
              !event.ctrlKey &&
              !event.metaKey &&
              (direction || ['Home', 'End', 'PageUp', 'PageDown'].includes(event.key))
            ) {
              trackKeyDown.current = true;
            }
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
          onKeyUp={() => {
            if (trackKeyDown.current) {
              trackKeyDown.current = false;
              finishRestart(true);
              end?.();
            }
          }}
          onInput={(event) => setFromTrack((event.currentTarget as HTMLInputElement).value)}
          onChange={() => {
            if (!commitOnRelease || (!pointer.value && !trackKeyDown.current)) {
              end?.();
            }
          }}
          onBlur={() => {
            if (trackKeyDown.current) {
              trackKeyDown.current = false;
              finishRestart(true);
            }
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
  const typed = useRef(false);
  const commitPair = () => {
    if (!typed.current || !activeDraft.value) {
      return;
    }
    const min = parseControlNumber(activeDraft.value.min, nonnegative ? 0 : -Infinity);
    const max = parseControlNumber(activeDraft.value.max);
    if (min !== null && max !== null && min < max) {
      typed.current = false;
      change({ min, max });
    }
  };
  const exact = { min: String(value.min), max: String(value.max) };
  const rounded = { min: formatSampleValue(value.min), max: formatSampleValue(value.max) };
  const accepted = value.min < value.max && Number(rounded.min) >= Number(rounded.max) ? exact : rounded;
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
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          commitPair();
          typed.current = false;
          activeDraft.value = null;
        }
      }}
      onKeyDown={(event) => {
        if (!(event.target instanceof HTMLInputElement)) {
          return;
        }
        stepOnArrow(event);
        if (event.key === 'Enter') {
          event.preventDefault();
          commitPair();
          event.target.blur();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          typed.current = false;
          activeDraft.value = null;
          event.target.blur();
        }
      }}
    >
      {(['min', 'max'] as const).map((key) => (
        <label class='mc-control' key={key}>
          {`${label} ${key === 'min' ? 'minimum' : 'maximum'}`}
          <input
            {...numberBox}
            aria-valuenow={value[key]}
            step={typedStep({}, activeDraft.value?.[key] ?? '', value[key]).step}
            value={draft[key]}
            disabled={disabled}
            aria-invalid={invalid}
            onFocus={() => {
              activeDraft.value ??= exact;
            }}
            onInput={(event) => {
              typed.current = true;
              activeDraft.value = {
                ...(activeDraft.value ?? exact),
                [key]: event.currentTarget.value,
              };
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
  <DrawerBlock title={title} name={key} key={key}>
    {children}
  </DrawerBlock>
);
