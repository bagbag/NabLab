import { useSignal } from '@preact/signals';
import { h } from 'preact';
import { useEffect, useRef } from 'preact/hooks';

import type { FieldDocument } from '../model/field-document';
import { encodeFieldRecipe } from '../model/field-recipe';
import type { MainWorkspace } from '../model/field-workspace';
import { createFieldRecipeLink } from '../model/recipe-link';

export type RecipeSnapshot = Readonly<{ document: FieldDocument; workspace: MainWorkspace }>;
export type RecipeActionsProps = Readonly<{
  getSnapshot: () => RecipeSnapshot | Promise<RecipeSnapshot>;
  onError: (message: string | null) => void;
  disabled?: boolean;
}>;

type ActiveDownload = { url: string; timer: ReturnType<typeof setTimeout> };

export function RecipeActions({ getSnapshot, onError, disabled = false }: RecipeActionsProps) {
  const download = useRef<ActiveDownload | undefined>(undefined);
  const mounted = useRef(true);
  const shareLink = useSignal('');
  const shareStatus = useSignal('');
  const preparing = useSignal(false);

  const revokeDownload = () => {
    const current = download.current;
    if (current) {
      clearTimeout(current.timer);
      URL.revokeObjectURL(current.url);
      download.current = undefined;
    }
  };

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      revokeDownload();
    };
  }, []);

  const saveJson = async () => {
    if (preparing.value) {
      return;
    }
    preparing.value = true;
    shareStatus.value = 'Preparing recipe…';
    try {
      const snapshot = await getSnapshot();
      if (!mounted.current) {
        return;
      }
      const json = encodeFieldRecipe(snapshot.document, snapshot.workspace);
      revokeDownload();
      const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
      const timer = setTimeout(() => {
        if (download.current?.url === url) {
          URL.revokeObjectURL(url);
          download.current = undefined;
        }
      }, 1000);
      download.current = { url, timer };
      const anchor = window.document.createElement('a');
      anchor.href = url;
      anchor.download = 'marching-squares-recipe.json';
      window.document.body.append(anchor);
      try {
        anchor.click();
      } finally {
        anchor.remove();
      }
      shareStatus.value = '';
      onError(null);
    } catch (cause) {
      if (!mounted.current) {
        return;
      }
      shareStatus.value = '';
      onError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (mounted.current) {
        preparing.value = false;
      }
    }
  };

  const copyLink = async () => {
    if (preparing.value) {
      return;
    }
    preparing.value = true;
    shareLink.value = '';
    shareStatus.value = 'Preparing recipe…';
    try {
      const snapshot = await getSnapshot();
      if (!mounted.current) {
        return;
      }
      const link = createFieldRecipeLink(window.location.href, snapshot.document, snapshot.workspace);
      shareLink.value = link;
      await navigator.clipboard.writeText(link);
      if (!mounted.current) {
        return;
      }
      shareStatus.value = 'Link copied.';
      onError(null);
    } catch (cause) {
      if (!mounted.current) {
        return;
      }
      shareStatus.value = shareLink.value ? 'Copy the link below.' : '';
      onError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (mounted.current) {
        preparing.value = false;
      }
    }
  };

  return (
    <div class='mc-buttons recipe-actions' role='group' aria-label='Recipe actions'>
      <button type='button' disabled={disabled || preparing.value} onClick={() => void saveJson()}>
        Save JSON
      </button>
      <button type='button' disabled={disabled || preparing.value} onClick={() => void copyLink()}>
        Copy link
      </button>
      {shareStatus.value && <span role='status'>{shareStatus.value}</span>}
      {shareLink.value && (
        <input
          aria-label='Recipe link'
          type='text'
          readOnly
          value={shareLink.value}
          onFocus={(event) => event.currentTarget.select()}
          style={{ width: 'min(24rem, 60vw)', minWidth: 0 }}
        />
      )}
    </div>
  );
}
