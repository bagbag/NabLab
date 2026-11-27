import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';

import { PreviewChoice } from './preview-choice';

export type PresetChoice = Readonly<{
  value: string;
  label: string;
  group?: string;
  title?: string;
  disabled?: boolean;
}>;

export function PresetChoices({
  label,
  choices,
  active,
  disabled,
  preview,
  pick,
  children,
}: Readonly<{
  label: string;
  choices: readonly PresetChoice[];
  active?: string;
  disabled?: boolean;
  preview?: (value?: string) => void;
  pick: (id: string) => void;
  children?: ComponentChildren;
}>) {
  const hovered = useRef<string | undefined>(undefined);
  const send = useRef(preview);
  send.current = preview;
  const cancel = () => {
    if (hovered.current !== undefined) {
      hovered.current = undefined;
      send.current?.();
    }
  };
  useLayoutEffect(() => cancel, []);
  useLayoutEffect(() => {
    if (disabled || !choices.some(({ value }) => value === hovered.current)) {
      cancel();
    }
  }, [disabled, choices]);
  return (
    <div class='explorer-scene-shows' role='group' aria-label={label}>
      {choices.length > 6 ? (
        <PreviewChoice
          label={label}
          value={active ?? ''}
          choices={choices}
          disabled={disabled}
          emptyLabel='Choose preset'
          preview={(value) => preview?.(value)}
          change={pick}
        />
      ) : (
        choices.map(({ value, label: name, title, disabled: unavailable }) => (
          <button
            key={value}
            type='button'
            disabled={disabled || unavailable}
            aria-pressed={active === value}
            title={title}
            onPointerEnter={() => {
              if (!unavailable && preview && value !== active) {
                hovered.current = value;
                preview(value);
              }
            }}
            onPointerLeave={cancel}
            onClick={() => {
              cancel();
              pick(value);
            }}
          >
            {name}
          </button>
        ))
      )}
      {children}
    </div>
  );
}
