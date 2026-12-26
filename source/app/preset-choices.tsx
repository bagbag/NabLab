import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';

import { PreviewChoice } from './preview-choice';

export type PresetChoice = Readonly<{
  value: string;
  label: string;
  group?: string;
  title?: string;
  description?: string;
  disabled?: boolean;
}>;

export function PresetChoices({
  label,
  choices,
  active,
  disabled,
  preview,
  expanded,
  list = choices.length > 6,
  pick,
  children,
}: Readonly<{
  label: string;
  choices: readonly PresetChoice[];
  active?: string;
  disabled?: boolean;
  preview?: (value?: string) => void;
  expanded?: boolean;
  list?: boolean;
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
    <div
      class={list && expanded ? 'explorer-preset-list' : 'explorer-scene-shows'}
      role='group'
      aria-label={label}
    >
      {list && !expanded ? (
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
        choices.map(({ value, label: name, title, description, disabled: unavailable }) => (
          <button
            key={value}
            type='button'
            value={value}
            disabled={disabled || unavailable}
            aria-label={description ? name : undefined}
            aria-description={description}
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
            {description && <small>{description}</small>}
          </button>
        ))
      )}
      {children}
    </div>
  );
}
