import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks';

import { placeControlPopover } from './context-popover';
import { focusedSelectValue } from './control-fields';

type Choice = Readonly<{ value: string; label: string; group?: string; disabled?: boolean; title?: string }>;

export function PreviewChoice({
  label,
  value,
  choices,
  disabled,
  emptyLabel,
  preview,
  change,
}: {
  label: string;
  value: string;
  choices: readonly Choice[];
  disabled?: boolean;
  emptyLabel?: string;
  preview: (value?: string) => void;
  change: (value: string) => void;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const hovered = useRef<string | undefined>(undefined);
  const send = useRef(preview);
  send.current = preview;
  const [open, setOpen] = useState(false);
  const groups = new Map<string | undefined, Choice[]>();
  for (const choice of choices) {
    let group = groups.get(choice.group);
    if (!group) {
      group = [];
      groups.set(choice.group, group);
    }
    group.push(choice);
  }
  const cancel = () => {
    if (hovered.current !== undefined) {
      hovered.current = undefined;
      send.current();
    }
  };
  useLayoutEffect(() => cancel, []);
  useLayoutEffect(() => {
    if (disabled && list.current?.matches(':popover-open')) {
      cancel();
      list.current.hidePopover();
    }
  }, [disabled]);
  useLayoutEffect(() => {
    if (
      hovered.current !== undefined &&
      !choices.some(
        (choice) => !choice.disabled && choice.value === hovered.current && choice.value !== value,
      )
    ) {
      cancel();
    }
  }, [choices, value]);
  const focus = (target: string | undefined) => {
    const buttons = list.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)');
    (Array.from(buttons ?? []).find((item) => item.value === target) ?? buttons?.[0])?.focus();
  };
  const show = () => {
    const popup = list.current;
    const anchor = trigger.current;
    if (!popup || !anchor || popup.matches(':popover-open')) {
      return;
    }
    popup.showPopover({ source: anchor });
    placeControlPopover(popup, anchor);
    setOpen(true);
    focus(value);
  };
  const close = () => {
    cancel();
    list.current?.hidePopover();
    trigger.current?.focus({ preventScroll: true });
  };
  const renderOption = (choice: Choice) => (
    <button
      key={choice.value}
      type='button'
      role='option'
      value={choice.value}
      tabIndex={-1}
      title={choice.title}
      aria-selected={choice.value === value}
      disabled={choice.disabled}
      onPointerEnter={() => {
        if (!choice.disabled && choice.value !== value) {
          hovered.current = choice.value;
          send.current(choice.value);
        }
      }}
      onPointerLeave={() => {
        if (hovered.current === choice.value) {
          cancel();
        }
      }}
      onClick={() => {
        close();
        if (choice.value !== value) {
          change(choice.value);
        }
      }}
    >
      {choice.label}
    </button>
  );
  return (
    <>
      <label class='mc-control'>
        {label}
        <button
          ref={trigger}
          type='button'
          class='mc-preview-choice'
          role='combobox'
          aria-label={label}
          aria-haspopup='listbox'
          aria-controls={id}
          aria-expanded={open}
          disabled={disabled}
          popovertarget={id}
          onClick={(event) => {
            event.preventDefault();
            if (list.current?.matches(':popover-open')) {
              close();
            } else {
              show();
            }
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              show();
            }
          }}
        >
          <span>{choices.find((choice) => choice.value === value)?.label ?? emptyLabel}</span>
        </button>
      </label>
      <div
        ref={list}
        id={id}
        popover='auto'
        class='main-controls explorer-context-popover mc-preview-list'
        role='listbox'
        aria-label={label}
        onBeforeToggle={() => {
          if (list.current?.matches(':popover-open')) {
            cancel();
          }
        }}
        onToggle={() => {
          setOpen(!!list.current?.matches(':popover-open'));
        }}
        onFocusOut={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            cancel();
          }
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            close();
            return;
          }
          if (event.key === 'Tab') {
            close();
            return;
          }
          const next = focusedSelectValue(
            [...groups.values()]
              .flat()
              .map((choice) => ({ value: choice.value, disabled: !!choice.disabled })),
            (event.target as HTMLButtonElement).value,
            event.key,
          );
          if (next !== null) {
            event.preventDefault();
            cancel();
            focus(next);
          }
        }}
      >
        {[...groups].map(([group, items]) =>
          group ? (
            <div key={group} role='group' aria-label={group}>
              <div class='mc-preview-group' aria-hidden='true'>
                {group}
              </div>
              {items.map(renderOption)}
            </div>
          ) : (
            items.map(renderOption)
          ),
        )}
      </div>
    </>
  );
}
