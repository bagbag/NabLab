import { h, render } from 'preact';
import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { ExplorerShell } from '../../app/explorer-shell';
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

test('at 390 px the recipe review and link input stay inside the width', async () => {
  await page.viewport(390, 844);
  const initial = initialMainRecipe();
  const link = createFieldRecipeLink(window.location.href, initial.document, initial.workspace);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async () => {} },
  });
  host = document.createElement('div');
  host.style.cssText = 'position:fixed;inset:0;overflow:auto';
  document.body.append(host);
  const recipes = h(
    'section',
    { class: 'main-controls mc-group' },
    h(RecipeOpen, {
      getSnapshot: () => initial,
      onReplace() {},
      onError() {},
      locationHash: new URL(link).hash,
    }),
    h(RecipeActions, { getSnapshot: () => initial, onError() {} }),
  );
  render(
    h(ExplorerShell, {
      stage: h('div', { class: 'explorer-view-grid' }, h('div', { class: 'explorer-stage' })),
      strip: null,
      tabs: [{ id: 'scene', label: 'Scene', content: recipes }],
      tab: 'scene',
      onTab() {},
    }),
    host,
  );
  await expect.poll(() => host!.querySelector('.recipe-open-review')).not.toBeNull();
  Array.from(host.querySelectorAll('button'))
    .find((item) => item.textContent === 'Copy link')!
    .click();
  await expect.poll(() => host!.querySelector('input[aria-label="Recipe link"]')).not.toBeNull();

  const selectors = ['.recipe-open-review', 'input[aria-label="Recipe link"]'];
  for (const selector of selectors) {
    const rect = host.querySelector<HTMLElement>(selector)!.getBoundingClientRect();
    expect(rect.left, selector).toBeGreaterThanOrEqual(0);
    expect(rect.right, selector).toBeLessThanOrEqual(390);
  }
  for (const control of host.querySelectorAll<HTMLElement>('.recipe-open button, .recipe-actions button')) {
    expect(control.getBoundingClientRect().right, control.textContent!).toBeLessThanOrEqual(390);
  }
  expect(host.scrollWidth).toBeLessThanOrEqual(390);
});
