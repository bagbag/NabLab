import { useSignal } from '@preact/signals';
import { h } from 'preact';
import { useEffect, useRef } from 'preact/hooks';

import type { FieldDocument } from '../model/field-document';
import { decodeExplorerRecipe, type DecodedExplorerRecipe } from '../model/field-recipe';
import { migrateScalarRecipe } from '../model/field-recipe-migration';
import type { MainWorkspace } from '../model/field-workspace';
import { decodeExplorerRecipeFragment } from '../model/recipe-link';

export type RecipeOpenSnapshot = Readonly<{ document: FieldDocument; workspace: MainWorkspace }>;
export type RecipeOpenProps = Readonly<{
  getSnapshot: () => RecipeOpenSnapshot | Promise<RecipeOpenSnapshot>;
  onReplace: (document: FieldDocument, workspace: MainWorkspace, activateCustomCode: boolean) => void;
  onError: (message: string | null) => void;
  locationHash?: string | null;
  locationRevision?: number;
  intentRevision?: number;
  disabled?: boolean;
}>;

export function RecipeOpen({
  getSnapshot,
  onReplace,
  onError,
  locationHash,
  locationRevision = 0,
  intentRevision = 0,
  disabled = false,
}: RecipeOpenProps) {
  const input = useRef<HTMLInputElement>(null);
  const staged = useSignal<DecodedExplorerRecipe | null>(null);
  const reviewed = useSignal(false);
  const opening = useSignal(false);
  const name = useSignal('');
  const importRevision = useRef(0);
  const mounted = useRef(true);
  const stagedOrigin = useRef<'file' | 'location' | null>(null);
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
      return;
    }
    try {
      const recipe = decodeExplorerRecipeFragment(locationHash);
      if (recipe) {
        staged.value = recipe;
        stagedOrigin.current = 'location';
        stagedLocationRevision.current = latestIntentRevision.current;
        name.value = 'Shared link';
        onError(null);
      }
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : String(cause));
    }
  }, [locationHash, locationRevision]);

  const readFile = async (file: File | undefined) => {
    const request = ++importRevision.current;
    if (!file) {
      return;
    }
    stagedOrigin.current = 'file';
    stagedLocationRevision.current = null;
    staged.value = null;
    reviewed.value = false;
    const current = () => mounted.current && request === importRevision.current;
    try {
      const text = await file.text();
      if (!current()) {
        return;
      }
      staged.value = decodeExplorerRecipe(text);
      name.value = file.name;
      onError(null);
    } catch (cause) {
      if (current()) {
        onError(cause instanceof Error ? cause.message : String(cause));
      }
    }
  };

  const open = async () => {
    const recipe = staged.value;
    if (!recipe || opening.value) {
      return;
    }
    if (stagedOrigin.current === 'location' && stagedLocationRevision.current !== intentRevision) {
      importRevision.current++;
      stagedOrigin.current = null;
      stagedLocationRevision.current = null;
      staged.value = null;
      reviewed.value = false;
      return;
    }
    const request = importRevision.current;
    opening.value = true;
    try {
      const current = await getSnapshot();
      if (!mounted.current || request !== importRevision.current || staged.value !== recipe) {
        return;
      }
      if (
        stagedOrigin.current === 'location' &&
        stagedLocationRevision.current !== latestIntentRevision.current
      ) {
        importRevision.current++;
        stagedOrigin.current = null;
        stagedLocationRevision.current = null;
        staged.value = null;
        reviewed.value = false;
        return;
      }
      const decoded =
        recipe.kind === 'scalar-v1'
          ? migrateScalarRecipe(recipe, current.document, current.workspace)
          : recipe;
      const activate = decoded.customCode.length > 0;
      if (activate && !reviewed.value) {
        return;
      }
      onReplace(decoded.document, decoded.workspace, activate);
      staged.value = null;
      stagedOrigin.current = null;
      stagedLocationRevision.current = null;
      reviewed.value = false;
      if (input.current) {
        input.current.value = '';
      }
      onError(null);
    } catch (cause) {
      if (request === importRevision.current && staged.value === recipe) {
        onError(cause instanceof Error ? cause.message : String(cause));
      }
    } finally {
      opening.value = false;
    }
  };

  const stagedCustom = staged.value?.customCode ?? [];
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
      {staged.value && (
        <div class='recipe-open-review'>
          <span>{name.value} ready to open</span>
          {stagedCustom.length > 0 && (
            <div class='recipe-open-custom' aria-label='Imported custom code review'>
              <p>Review this custom JavaScript. It will run only when you confirm opening.</p>
              {stagedCustom.map((item) => (
                <details key={item.id}>
                  <summary>{item.id}</summary>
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
          <button
            type='button'
            disabled={disabled || opening.value || (stagedCustom.length > 0 && !reviewed.value)}
            onClick={() => void open()}
          >
            {stagedCustom.length > 0 ? 'Activate and open' : 'Open recipe'}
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
