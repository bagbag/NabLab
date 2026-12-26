import { h, render } from 'preact';
import { afterEach, expect, test, vi } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import { RecipeActions } from '../../app/recipe-actions';
import { encodeFieldRecipe } from '../../model/field-recipe';

let host: HTMLDivElement | undefined;
afterEach(() => {
  if (host) {
    render(null, host);
    host.remove();
    host = undefined;
  }
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function mount(props: Parameters<typeof RecipeActions>[0]) {
  host = document.createElement('div');
  document.body.append(host);
  render(h(RecipeActions, props), host);
  return host;
}

function button(name: string): HTMLButtonElement {
  const found = Array.from(host!.querySelectorAll('button')).find((item) => item.textContent === name);
  if (!found) {
    throw Error(`Missing button '${name}'`);
  }
  return found;
}

test('Save JSON snapshots accepted state on click, uses the canonical encoder, and revokes its URL', async () => {
  vi.useFakeTimers();
  let snapshot = initialMainRecipe();
  const getSnapshot = vi.fn(() => snapshot);
  const onError = vi.fn();
  const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:recipe-snapshot');
  const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  let filename = '';
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    filename = this.download;
  });
  mount({ getSnapshot, onError });
  expect(getSnapshot).not.toHaveBeenCalled();
  snapshot = initialMainRecipe('droplets', 29);

  button('Save JSON').click();

  await expect.poll(() => createUrl).toHaveBeenCalledTimes(1);
  expect(getSnapshot).toHaveBeenCalledTimes(1);
  expect(createUrl).toHaveBeenCalledTimes(1);
  expect(filename).toBe('marching-squares-recipe.json');
  expect(await (createUrl.mock.calls[0][0] as Blob).text()).toBe(
    encodeFieldRecipe(snapshot.document, snapshot.workspace),
  );
  expect(onError).toHaveBeenCalledWith(null);
  await vi.advanceTimersByTimeAsync(1000);
  expect(revokeUrl).toHaveBeenCalledTimes(1);
  expect(revokeUrl).toHaveBeenCalledWith('blob:recipe-snapshot');
});

test('unmounting revokes a pending download URL', async () => {
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:pending-recipe');
  const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const root = mount({ getSnapshot: () => initialMainRecipe(), onError: () => {} });
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

  button('Save JSON').click();
  render(null, root);

  await expect.poll(() => revokeUrl).toHaveBeenCalledWith('blob:pending-recipe');
});
