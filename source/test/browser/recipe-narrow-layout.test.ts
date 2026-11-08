import { h, render } from 'preact';
import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { CustomSourceEditor } from '../../app/custom-source-editor';
import { ExplorerShell } from '../../app/explorer-shell';
import { initialMainRecipe } from '../../app/main-controller';
import { RecipeActions } from '../../app/recipe-actions';
import { RecipeOpen } from '../../app/recipe-open';
import type { FieldDocument, FieldObjectDefinition } from '../../model/field-document';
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

test('at 390 px the recipe review, link input and custom editor stay inside the width', async () => {
  await page.viewport(390, 844);
  const initial = initialMainRecipe();
  const longCode = `(x, y, t, softness) => ${'0 + '.repeat(5)}${'x'.repeat(200)}`;
  const link = createFieldRecipeLink(
    window.location.href,
    withCustomSource(initial.document, longCode),
    initial.workspace,
  );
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
    h(CustomSourceEditor, {
      sourceId: 'custom',
      acceptedCode: longCode,
      imported: true,
      activationRequired: true,
      onCodeEdit() {},
      onActivate() {},
    }),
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
  host.querySelector<HTMLDetailsElement>('.recipe-open-custom details')!.open = true;
  Array.from(host.querySelectorAll('button'))
    .find((item) => item.textContent === 'Copy link')!
    .click();
  await expect.poll(() => host!.querySelector('input[aria-label="Recipe link"]')).not.toBeNull();

  const selectors = [
    '.recipe-open-review',
    '.recipe-open-custom pre',
    'input[aria-label="Recipe link"]',
    '.custom-source-editor',
    'textarea[aria-label="JavaScript source"]',
    '.custom-source-editor button',
  ];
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

function withCustomSource(document: FieldDocument, code: string): FieldDocument {
  const rewrite = (node: FieldObjectDefinition): FieldObjectDefinition => {
    if (node.kind === 'field' && node.producer.kind === 'influence') {
      return { ...node, producer: { ...node.producer, formula: 'custom', code } };
    }
    return node.kind === 'group' ? { ...node, children: node.children.map(rewrite) } : node;
  };
  return { ...document, root: rewrite(document.root) as typeof document.root };
}
