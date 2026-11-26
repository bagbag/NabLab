import { useSignal } from '@preact/signals';
import { h } from 'preact';
import { useId, useRef } from 'preact/hooks';

export type SourceNameProps = Readonly<{
  value: string;
  onRename: (name: string) => Promise<void>;
  disabled?: boolean;
}>;

export function SourceName({ value, onRename, disabled = false }: SourceNameProps) {
  const errorId = `source-name-error-${useId()}`;
  const draft = useSignal(value),
    focused = useSignal(false),
    dirty = useSignal(false),
    pending = useSignal(false),
    error = useSignal<string | null>(null),
    request = useRef<Promise<void> | undefined>(undefined),
    lastAcceptedName = useRef<string | undefined>(undefined),
    acceptedValue = useRef(value);

  if (acceptedValue.current !== value) {
    acceptedValue.current = value;
    if (focused.value) {
      lastAcceptedName.current = undefined;
    } else {
      draft.value = value;
      dirty.value = false;
      error.value = null;
    }
  }

  const submit = (): Promise<void> => {
    if (disabled) {
      return Promise.resolve();
    }
    if (request.current) {
      return request.current;
    }
    if (!dirty.value) {
      return Promise.resolve();
    }
    const name = draft.value.trim();
    if (!name) {
      error.value = 'Name cannot be empty.';
      dirty.value = true;
      return Promise.resolve();
    }
    if (name.length > 256) {
      error.value = 'Name must be 256 characters or fewer.';
      dirty.value = true;
      return Promise.resolve();
    }
    if (name === value || name === lastAcceptedName.current) {
      error.value = null;
      dirty.value = false;
      return Promise.resolve();
    }

    error.value = null;
    pending.value = true;
    const currentRequest = Promise.resolve()
      .then(() => onRename(name))
      .then(
        () => {
          lastAcceptedName.current = name;
          if (draft.value === name) {
            dirty.value = false;
          }
          error.value = null;
        },
        (reason: unknown) => {
          error.value = reason instanceof Error ? reason.message : String(reason);
          dirty.value = true;
        },
      )
      .finally(() => {
        if (request.current === currentRequest) {
          request.current = undefined;
          pending.value = false;
        }
      });
    request.current = currentRequest;
    return currentRequest;
  };

  const inputValue = focused.value || dirty.value ? draft.value : value;
  return (
    <label class='source-name'>
      <span>Name</span>
      <input
        type='text'
        aria-label='Source name'
        aria-invalid={error.value !== null}
        aria-describedby={error.value === null ? undefined : errorId}
        aria-busy={pending.value}
        maxLength={256}
        disabled={disabled}
        value={inputValue}
        onFocus={() => {
          focused.value = true;
          if (!dirty.value) {
            draft.value = value;
          }
        }}
        onInput={(event) => {
          draft.value = event.currentTarget.value;
          dirty.value = true;
          error.value = null;
          lastAcceptedName.current = undefined;
        }}
        onBlur={() => {
          focused.value = false;
          void submit();
        }}
        onKeyDown={(event: KeyboardEvent) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            void submit();
          } else if (event.key === 'Escape' && (dirty.value || error.value !== null)) {
            event.preventDefault();
            draft.value = value;
            dirty.value = false;
            error.value = null;
            lastAcceptedName.current = undefined;
          }
        }}
      />
      {error.value !== null && (
        <span id={errorId} role='alert'>
          {error.value}
        </span>
      )}
    </label>
  );
}
