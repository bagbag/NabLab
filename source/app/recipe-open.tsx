import { useSignal, useSignalEffect, type ReadonlySignal } from '@preact/signals';
import { h } from 'preact';
import { useEffect, useRef } from 'preact/hooks';

import type { FieldDocument } from '../model/field-document';
import { applyFieldEdits } from '../model/field-edits';
import { decodeFieldRecipe, OutdatedFieldRecipeError, type DecodedFieldRecipe } from '../model/field-recipe';
import type { MainWorkspace } from '../model/field-workspace';
import { decodeExplorerRecipeFragment } from '../model/recipe-link';
import { descendants } from './output-choices';

export type RecipeOpenError = Readonly<{ detail: string; outdated: boolean }>;

function openError(cause: unknown): RecipeOpenError {
  return {
    detail: cause instanceof Error ? cause.message : String(cause),
    outdated: cause instanceof OutdatedFieldRecipeError,
  };
}

export type RecipeOpenProps = Readonly<{
  onReplace: (document: FieldDocument, workspace: MainWorkspace, activateCustomCode: boolean) => void;
  onError: (error: RecipeOpenError | null) => void;
  locationHash?: string | null;
  locationRevision?: number;
  intentRevision?: number;
  replacementRevision?: ReadonlySignal<number>;
  disabled?: boolean;
  allowPaste?: boolean;
}>;

export function RecipeOpen({
  onReplace,
  onError,
  locationHash,
  locationRevision = 0,
  intentRevision = 0,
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
  const reviewed = useSignal(false);
  const name = useSignal('');
  const pastedLink = useSignal('');
  const importRevision = useRef(0);
  const mounted = useRef(true);
  const stagedOrigin = useRef<'manual' | 'location' | null>(null);
  const stagedLocationRevision = useRef<number | null>(null);
  const previousIntentRevision = useRef(intentRevision);
  const latestIntentRevision = useRef(intentRevision);
  const locationRequest = useRef({
    revision: locationRevision,
    request: importRevision.current,
    intentRevision,
  });
  latestIntentRevision.current = intentRevision;
  if (locationRevision !== locationRequest.current.revision) {
    locationRequest.current = {
      revision: locationRevision,
      request: ++importRevision.current,
      intentRevision,
    };
  }

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      importRevision.current++;
    };
  }, []);

  useEffect(() => {
    if (previousIntentRevision.current !== intentRevision) {
      previousIntentRevision.current = intentRevision;
      if (stagedOrigin.current === 'location') {
        importRevision.current++;
        stagedOrigin.current = null;
        stagedLocationRevision.current = null;
        staged.value = null;
        reviewed.value = false;
      }
    }
  }, [intentRevision]);

  useEffect(() => {
    if (
      locationHash === undefined ||
      importRevision.current !== locationRequest.current.request ||
      locationRequest.current.intentRevision !== latestIntentRevision.current
    ) {
      return;
    }
    stagedOrigin.current = null;
    stagedLocationRevision.current = null;
    staged.value = null;
    reviewed.value = false;
    if (!locationHash) {
      onError(null);
      return;
    }
    try {
      const recipe = decodeExplorerRecipeFragment(locationHash);
      if (recipe) {
        stage(recipe);
        stagedOrigin.current = 'location';
        stagedLocationRevision.current = latestIntentRevision.current;
        name.value = 'Shared link';
      }
      onError(null);
    } catch (cause) {
      onError(openError(cause));
    }
  }, [locationHash, locationRevision]);

  const readFile = async (file: File | undefined) => {
    const request = ++importRevision.current;
    if (!file) {
      return;
    }
    stagedOrigin.current = 'manual';
    stagedLocationRevision.current = null;
    staged.value = null;
    reviewed.value = false;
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

  const stagePastedLink = () => {
    importRevision.current++;
    stagedOrigin.current = null;
    stagedLocationRevision.current = null;
    staged.value = null;
    reviewed.value = false;
    try {
      const url = new URL(pastedLink.value.trim(), window.location.href);
      const recipe = decodeExplorerRecipeFragment(url.hash);
      if (!recipe) {
        throw new Error('Paste a NabLab recipe link.');
      }
      stage(recipe);
      stagedOrigin.current = 'manual';
      name.value = 'Shared link';
      onError(null);
    } catch (cause) {
      onError(openError(cause));
    }
  };

  const open = (activate: boolean) => {
    const pending = staged.peek();
    if (!pending || pending.replacement !== replacementRevision?.peek()) {
      return;
    }
    const { recipe } = pending;
    if (stagedOrigin.current === 'location' && stagedLocationRevision.current !== intentRevision) {
      importRevision.current++;
      stagedOrigin.current = null;
      stagedLocationRevision.current = null;
      staged.value = null;
      reviewed.value = false;
      return;
    }
    try {
      if (activate && !reviewed.value) {
        return;
      }
      const document =
        !activate && recipe.customCode.length
          ? applyFieldEdits(recipe.document, [
              { kind: 'set-enabled', targets: recipe.customCode.map(({ id }) => id), enabled: false },
            ]).document
          : recipe.document;
      onReplace(document, recipe.workspace, activate);
      staged.value = null;
      stagedOrigin.current = null;
      stagedLocationRevision.current = null;
      reviewed.value = false;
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
  const stagedCustom = active?.customCode ?? [];
  const sourceNames =
    active && stagedCustom.length
      ? new Map(descendants(active.document.root).map(({ id, name }) => [id, name]))
      : undefined;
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
                  stagePastedLink();
                }
              }}
            />
          </label>
          <button type='button' disabled={disabled || !pastedLink.value.trim()} onClick={stagePastedLink}>
            Read link
          </button>
        </div>
      )}
      {active && (
        <div class='recipe-open-review'>
          <span>{name.value} ready to open</span>
          {stagedCustom.length > 0 && (
            <div class='recipe-open-custom' aria-label='Imported custom code review'>
              <strong>This recipe runs code</strong>
              <p>Only run code you trust.</p>
              {stagedCustom.map((item) => (
                <details key={item.id} open={stagedCustom.length === 1 || undefined}>
                  <summary>{sourceNames?.get(item.id) ?? item.id}</summary>
                  <pre>{item.code}</pre>
                </details>
              ))}
              <label>
                <input
                  type='checkbox'
                  checked={reviewed.value}
                  onChange={(event) => {
                    reviewed.value = event.currentTarget.checked;
                  }}
                />
                I reviewed this code and want to activate it
              </label>
            </div>
          )}
          {stagedCustom.length > 0 && (
            <button type='button' disabled={disabled} onClick={() => open(false)}>
              Open without code
            </button>
          )}
          <button
            type='button'
            disabled={disabled || (stagedCustom.length > 0 && !reviewed.value)}
            onClick={() => open(stagedCustom.length > 0)}
          >
            {stagedCustom.length > 0 ? 'Run it and open' : 'Open recipe'}
          </button>
          <button
            type='button'
            disabled={disabled}
            onClick={() => {
              importRevision.current++;
              staged.value = null;
              stagedOrigin.current = null;
              stagedLocationRevision.current = null;
              reviewed.value = false;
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
