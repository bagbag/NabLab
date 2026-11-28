import { useSignal } from '@preact/signals';
import { h } from 'preact';
import { useEffect, useRef } from 'preact/hooks';

import './custom-source-editor.css';
import { currentEditOrigin, withEditOrigin } from './edit-origin';

export type CustomSourceEditorProps = Readonly<{
  sourceId: string;
  acceptedCode: string;
  imported: boolean;
  activationRequired: boolean;
  error?: string | null;
  onCodeEdit: (code: string) => void;
  onActivate: (code: string) => void;
}>;

const editDelayMs = 350;

export function CustomSourceEditor({
  sourceId,
  acceptedCode,
  imported,
  activationRequired,
  error,
  onCodeEdit,
  onActivate,
}: CustomSourceEditorProps) {
  const draft = useSignal(acceptedCode);
  const dirty = useSignal(false);
  const focused = useSignal(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const identity = useRef({ sourceId, acceptedCode });

  if (identity.current.sourceId !== sourceId) {
    clearTimeout(timer.current);
    timer.current = undefined;
    identity.current = { sourceId, acceptedCode };
    draft.value = acceptedCode;
    dirty.value = false;
    focused.value = false;
  } else if (identity.current.acceptedCode !== acceptedCode) {
    identity.current.acceptedCode = acceptedCode;
    if (!dirty.value && !focused.value) {
      draft.value = acceptedCode;
    } else if (draft.value === acceptedCode) {
      dirty.value = false;
    }
  }

  useEffect(() => {
    return () => {
      clearTimeout(timer.current);
      timer.current = undefined;
    };
  }, [sourceId]);

  const edit = (code: string, origin: string | undefined) => {
    draft.value = code;
    dirty.value = true;
    clearTimeout(timer.current);
    timer.current = undefined;
    if (!activationRequired) {
      timer.current = setTimeout(() => {
        timer.current = undefined;
        withEditOrigin(origin, () => onCodeEdit(code));
      }, editDelayMs);
    }
  };

  return (
    <section class='custom-source-editor' aria-label='Custom JavaScript source editor'>
      <label class='cse-code-control'>
        <span>JavaScript source</span>
        <textarea
          aria-label='JavaScript source'
          spellcheck={false}
          value={draft.value}
          onInput={(event) => edit(event.currentTarget.value, currentEditOrigin())}
          onFocus={() => {
            focused.value = true;
          }}
          onBlur={() => {
            focused.value = false;
            if (draft.value === acceptedCode) {
              dirty.value = false;
            }
          }}
        />
      </label>
      {activationRequired && (
        <>
          <p>This code needs your approval before it can run.</p>
          <button type='button' onClick={() => onActivate(draft.value)}>
            {imported ? 'Activate imported source' : 'Activate source'}
          </button>
        </>
      )}
      {error && (
        <p class='cse-error' role='alert'>
          {error}
        </p>
      )}
      <details>
        <summary>Function help</summary>
        <p>
          Return a number from a function of <code>(x, y, t, softness)</code>.
        </p>
        <p>
          <code>x</code> and <code>y</code> are local coordinates, <code>t</code> is scene time, and{' '}
          <code>softness</code> controls edge blending.
        </p>
      </details>
    </section>
  );
}
