import { useSignal } from '@preact/signals';

import type { RecipeOpenError } from './recipe-open';

export function RecipeRefusal({ error, browseScenes }: { error: RecipeOpenError; browseScenes: () => void }) {
  const copy = useSignal<'copied' | 'manual' | undefined>(undefined);
  const headline = error.outdated
    ? 'This recipe was saved in an older format'
    : error.address
      ? 'This link can’t be opened'
      : 'This recipe can’t be opened';
  const kept = error.address === 'start' ? 'The start scene is open.' : 'Nothing on your stage changed.';
  const explanation = error.outdated ? `NabLab opens recipes in the current format. ${kept}` : kept;
  const report = `${headline}\n${error.detail}`;
  const copyError = async () => {
    try {
      await navigator.clipboard.writeText(report);
      copy.value = 'copied';
    } catch {
      copy.value = 'manual';
    }
  };
  return (
    <div class='explorer-recipe-refusal main-controls'>
      <div role='alert'>
        <strong>{headline}</strong>
        <p>{explanation}</p>
        {!error.outdated && <p>{error.detail}</p>}
      </div>
      <div class='mc-buttons'>
        <button type='button' onClick={copyError}>
          Copy the error
        </button>
        <button type='button' onClick={browseScenes}>
          All scenes
        </button>
      </div>
      {copy.value && (
        <p role='status'>{copy.value === 'copied' ? 'Error copied.' : 'Copy the error below.'}</p>
      )}
      {copy.value === 'manual' && (
        <textarea
          aria-label='Error to copy'
          value={report}
          readOnly
          onFocus={(event) => event.currentTarget.select()}
        />
      )}
    </div>
  );
}
