import { h, render } from 'preact';
import { afterEach, expect, test, vi } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import { RecipeActions, type RecipeSnapshot } from '../../app/recipe-actions';
import type { FieldObjectDefinition } from '../../model/field-document';
import { encodeFieldRecipe } from '../../model/field-recipe';
import { createFieldRecipeLink, decodeExplorerRecipeFragment } from '../../model/recipe-link';

let host: HTMLDivElement | undefined;
let clipboardDescriptor: PropertyDescriptor | undefined;
afterEach(() => {
  if (host) {
    render(null, host);
    host.remove();
    host = undefined;
  }
  if (clipboardDescriptor) {
    Object.defineProperty(navigator, 'clipboard', clipboardDescriptor);
    clipboardDescriptor = undefined;
  } else {
    Reflect.deleteProperty(navigator, 'clipboard');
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

function largeRecipe(snapshot: RecipeSnapshot): RecipeSnapshot {
  let replaced = false;
  const visit = (node: FieldObjectDefinition): FieldObjectDefinition => {
    if (!replaced && node.kind === 'field' && node.producer.kind === 'influence') {
      replaced = true;
      return {
        ...node,
        producer: {
          kind: 'influence',
          formula: 'custom',
          softness: node.producer.softness,
          code: `() => 0${' '.repeat(70_000)}`,
        },
      };
    }
    return node.kind === 'group' ? { ...node, children: node.children.map(visit) } : node;
  };
  return {
    ...snapshot,
    document: {
      ...snapshot.document,
      root: visit(snapshot.document.root) as Extract<FieldObjectDefinition, { kind: 'group' }>,
    },
  };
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

test('Copy link uses the canonical field recipe link and confirms clipboard success', async () => {
  const snapshot = initialMainRecipe();
  const writeText = vi.fn(async (_text: string) => {});
  clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  const getSnapshot = vi.fn(() => snapshot);
  const onError = vi.fn();
  mount({ getSnapshot, onError });

  button('Copy link').click();

  await expect.poll(() => writeText).toHaveBeenCalledTimes(1);
  const expected = createFieldRecipeLink(window.location.href, snapshot.document, snapshot.workspace);
  const link = writeText.mock.calls[0][0];
  expect(link).toBe(expected);
  expect(decodeExplorerRecipeFragment(new URL(link).hash)?.document.version).toBe(2);
  expect(host!.querySelector('[role="status"]')?.textContent).toBe('Link copied.');
  expect(getSnapshot).toHaveBeenCalledTimes(1);
  expect(onError).toHaveBeenCalledWith(null);
});

test('oversized share links report the canonical size error to the parent', async () => {
  const snapshot = largeRecipe(initialMainRecipe());
  const writeText = vi.fn(async (_text: string) => {});
  clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  const onError = vi.fn();
  mount({ getSnapshot: () => snapshot, onError });

  button('Copy link').click();

  await expect
    .poll(() => onError)
    .toHaveBeenCalledWith('Recipe is too large for a share link; use Save JSON instead.');
  expect(writeText).not.toHaveBeenCalled();
});
