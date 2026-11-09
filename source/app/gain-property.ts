import { h } from 'preact';
import { useRef, useState } from 'preact/hooks';

import type { AmplitudeUnit, ScalarUnit } from '../model/field-output';
import { formatSampleValue } from '../visuals';

type GainRange = Readonly<{ min: number; max: number }>;

// Hold an editing window; otherwise fit from typical bounds, never domain limits.
export function gainRange(value: number, typical: GainRange, held?: GainRange): GainRange {
  const range = held ?? typical;
  if (value >= range.min && value <= range.max) {
    return range;
  }
  const low = Math.min(range.min, value),
    high = Math.max(range.max, value),
    padding = (high - low) * 0.1;
  return {
    min: value < range.min ? low - padding : range.min,
    max: value > range.max ? high + padding : range.max,
  };
}

export function GainProperty({
  id,
  label,
  value,
  change,
  begin,
  end,
  typicalMin,
  typicalMax,
  unit,
}: {
  id: string;
  label: string;
  value: number;
  change: (value: number) => void;
  begin: () => void;
  end: () => void;
  typicalMin: number;
  typicalMax: number;
  unit?: ScalarUnit | AmplitudeUnit;
}) {
  const [editing, setEditing] = useState({ focused: false, pointer: false });
  const range = useRef<GainRange>({ min: typicalMin, max: typicalMax });
  range.current = gainRange(
    value,
    { min: typicalMin, max: typicalMax },
    editing.focused || editing.pointer ? range.current : undefined,
  );
  const releasePointer = () => {
    setEditing((previous) => ({ ...previous, pointer: false }));
    end();
  };
  return h(
    'label',
    {},
    label,
    h('output', { id: `${id}-value`, for: id }, formatSampleValue(value, unit)),
    h('input', {
      id,
      type: 'range',
      step: 'any',
      min: range.current.min,
      max: range.current.max,
      value,
      onFocus: () => {
        setEditing((previous) => ({ ...previous, focused: true }));
        begin();
      },
      onPointerDown: () => {
        setEditing((previous) => ({ ...previous, pointer: true }));
        begin();
      },
      onPointerUp: releasePointer,
      onPointerCancel: releasePointer,
      onInput: (event: Event) => {
        const raw = (event.currentTarget as HTMLInputElement).value,
          next = Number(raw);
        if (raw !== '' && Number.isFinite(next)) {
          begin();
          change(next);
        }
      },
      onChange: end,
      onBlur: () => {
        setEditing({ focused: false, pointer: false });
        end();
      },
    }),
  );
}
