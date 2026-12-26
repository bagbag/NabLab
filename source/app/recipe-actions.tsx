import { useSignal } from '@preact/signals';
import { h } from 'preact';
import { useEffect, useRef } from 'preact/hooks';

import type { FieldDocument } from '../model/field-document';
import { encodeFieldRecipe } from '../model/field-recipe';
import type { MainWorkspace } from '../model/field-workspace';

export type RecipeSnapshot = Readonly<{ document: FieldDocument; workspace: MainWorkspace }>;
export type RecipeActionsProps = Readonly<{
  getSnapshot: () => RecipeSnapshot;
  finishPaint?: () => Promise<boolean>;
  onError: (message: string | null) => void;
  disabled?: boolean;
}>;

type ActiveDownload = { url: string; timer: ReturnType<typeof setTimeout> };

export function RecipeActions({ getSnapshot, finishPaint, onError, disabled = false }: RecipeActionsProps) {
  const download = useRef<ActiveDownload | undefined>(undefined);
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
    return revokeDownload;
  }, []);

  const saveJson = async () => {
    if (preparing.value) {
      return;
    }
    preparing.value = true;
    try {
      if (finishPaint && !(await finishPaint())) {
        return;
      }
      const snapshot = getSnapshot();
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
      onError(null);
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      preparing.value = false;
    }
  };

  return (
    <div class='mc-buttons recipe-actions' role='group' aria-label='Recipe actions'>
      <button type='button' disabled={disabled || preparing.value} onClick={() => void saveJson()}>
        Save JSON
      </button>
    </div>
  );
}
