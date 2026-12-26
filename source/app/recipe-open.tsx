import { useSignal, useSignalEffect, type ReadonlySignal } from '@preact/signals';
import { h } from 'preact';
import { useEffect, useRef } from 'preact/hooks';

import type { FieldDocument } from '../model/field-document';
import { decodeFieldRecipe, OutdatedFieldRecipeError, type DecodedFieldRecipe } from '../model/field-recipe';
import type { MainWorkspace } from '../model/field-workspace';
import { openAddressHash } from './scene-address';

export type RecipeOpenError = Readonly<{
  detail: string;
  outdated: boolean;
  /** The page's address was refused: whether the start scene opened instead or the scene stayed. */
  address?: 'start' | 'kept';
}>;

export function openError(cause: unknown, address?: RecipeOpenError['address']): RecipeOpenError {
  return {
    detail: cause instanceof Error ? cause.message : String(cause),
    outdated: cause instanceof OutdatedFieldRecipeError,
    ...(address ? { address } : {}),
  };
}

export type RecipeOpenProps = Readonly<{
  onReplace: (document: FieldDocument, workspace: MainWorkspace) => void;
  onError: (error: RecipeOpenError | null) => void;
  replacementRevision?: ReadonlySignal<number>;
  disabled?: boolean;
  allowPaste?: boolean;
}>;

export function RecipeOpen({
  onReplace,
  onError,
  replacementRevision,
  disabled = false,
  allowPaste = false,
}: RecipeOpenProps) {
  const input = useRef<HTMLInputElement>(null);
  const staged = useSignal<{ recipe: DecodedFieldRecipe; replacement: number | undefined } | null>(null);
  const stage = (recipe: DecodedFieldRecipe) => {
    staged.value = { recipe, replacement: replacementRevision?.peek() };
  };
  useSignalEffect(() => {
    const replacement = replacementRevision?.value;
    const pending = staged.peek();
    if (pending && pending.replacement !== replacement) {
      staged.value = null;
    }
  });
  const name = useSignal('');
  const pastedLink = useSignal('');
  const importRevision = useRef(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      importRevision.current++;
    };
  }, []);

  const readFile = async (file: File | undefined) => {
    const request = ++importRevision.current;
    if (!file) {
      return;
    }
    staged.value = null;
    const replacement = replacementRevision?.peek();
    const current = () =>
      mounted.current && request === importRevision.current && replacement === replacementRevision?.peek();
    try {
      const text = await file.text();
      if (!current()) {
        return;
      }
      stage(decodeFieldRecipe(text));
      name.value = file.name;
      onError(null);
    } catch (cause) {
      if (current()) {
        onError(openError(cause));
      }
    }
  };

  const stagePastedLink = async () => {
    const request = ++importRevision.current;
    staged.value = null;
    const replacement = replacementRevision?.peek();
    const current = () =>
      mounted.current && request === importRevision.current && replacement === replacementRevision?.peek();
    try {
      const url = new URL(pastedLink.value.trim(), window.location.href);
      const recipe = await openAddressHash(url.hash);
      if (!current()) {
        return;
      }
      if (!recipe) {
        throw new Error('Paste a NabLab recipe link.');
      }
      stage(recipe);
      name.value = 'Shared link';
      onError(null);
    } catch (cause) {
      if (current()) {
        onError(openError(cause));
      }
    }
  };

  const open = () => {
    const pending = staged.peek();
    if (!pending || pending.replacement !== replacementRevision?.peek()) {
      return;
    }
    const { recipe } = pending;
    try {
      onReplace(recipe.document, recipe.workspace);
      staged.value = null;
      if (input.current) {
        input.current.value = '';
      }
      onError(null);
    } catch (cause) {
      onError(openError(cause));
    }
  };

  const pending = staged.value;
  const active = pending && pending.replacement === replacementRevision?.value ? pending.recipe : null;
  return (
    <div class='mc-buttons recipe-open' role='group' aria-label='Open recipe'>
      <input
        ref={input}
        aria-label='Recipe JSON file'
        type='file'
        accept='.json,application/json'
        disabled={disabled}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          void readFile(file);
        }}
      />
      <button type='button' disabled={disabled} onClick={() => input.current?.click()}>
        Choose recipe
      </button>
      {allowPaste && (
        <div class='recipe-link-paste'>
          <label>
            Paste recipe link
            <input
              type='text'
              value={pastedLink.value}
              disabled={disabled}
              onInput={(event) => (pastedLink.value = event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && pastedLink.value.trim()) {
                  event.preventDefault();
                  void stagePastedLink();
                }
              }}
            />
          </label>
          <button
            type='button'
            disabled={disabled || !pastedLink.value.trim()}
            onClick={() => void stagePastedLink()}
          >
            Read link
          </button>
        </div>
      )}
      {active && (
        <div class='recipe-open-review'>
          <span>{name.value} ready to open</span>
          <button type='button' disabled={disabled} onClick={open}>
            Open recipe
          </button>
          <button
            type='button'
            disabled={disabled}
            onClick={() => {
              importRevision.current++;
              staged.value = null;
              if (input.current) {
                input.current.value = '';
              }
            }}
          >
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}
