import { h, render } from 'preact';
import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { RecipeActions } from '../../app/recipe-actions';
import { RecipeOpen } from '../../app/recipe-open';
import { createFieldRecipeLink } from '../../model/recipe-link';

import '../../app/main-explorer.css';

let host: HTMLDivElement | undefined;
afterEach(() => {
  if (host) {
    render(null, host);
    host.remove();
    host = undefined;
  }
});

test('at 390 px the recipe review stays inside the width', async () => {
  await page.viewport(390, 844);
  const initial = initialMainRecipe();
  const link = await createFieldRecipeLink(window.location.href, initial.document, initial.workspace);
  host = document.createElement('div');
  host.style.cssText = 'position:fixed;inset:0;overflow:auto';
  document.body.append(host);
  const recipes = h(
    'section',
    { class: 'main-controls mc-group' },
    h(RecipeOpen, {
      allowPaste: true,
      onReplace() {},
      onError() {},
    }),
    h(RecipeActions, { getSnapshot: () => initial, onError() {} }),
  );
  render(
    h(
      'main',
      { class: 'main-explorer' },
      h(
        'aside',
        { class: 'explorer-side' },
        h(
          'div',
          { class: 'explorer-floating-panel' },
          h('div', { class: 'explorer-floating-panel-body' }, recipes),
        ),
      ),
    ),
    host,
  );
  const input = host.querySelector<HTMLInputElement>('.recipe-open label input')!;
  input.value = link;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  const button = () =>
    Array.from(host!.querySelectorAll('button')).find((item) => item.textContent === 'Read link')!;
  await expect.poll(() => button().disabled).toBe(false);
  button().click();
  await expect.poll(() => host!.querySelector('.recipe-open-review')).not.toBeNull();

  const rect = host.querySelector<HTMLElement>('.recipe-open-review')!.getBoundingClientRect();
  expect(rect.left).toBeGreaterThanOrEqual(0);
  expect(rect.right).toBeLessThanOrEqual(390);
  for (const control of host.querySelectorAll<HTMLElement>('.recipe-open button, .recipe-actions button')) {
    expect(control.getBoundingClientRect().right, control.textContent!).toBeLessThanOrEqual(390);
  }
  expect(host.scrollWidth).toBeLessThanOrEqual(390);
});
