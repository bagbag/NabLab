import { h, render } from 'preact';
import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { RecipeOpen } from '../../app/recipe-open';
import type { FieldDocument, FieldObjectDefinition } from '../../model/field-document';
import { encodeFieldRecipe } from '../../model/field-recipe';
import { createFieldRecipeLink } from '../../model/recipe-link';
import {
  createGaussianDocument,
  defaultScalarWorkspace,
  encodeScalarRecipe,
} from '../../model/scalar-document';

let host: HTMLDivElement | undefined;
afterEach(() => {
  if (host) {
    render(null, host);
    host.remove();
  }
  host = undefined;
});

function button(label: string) {
  const found = Array.from(host!.querySelectorAll('button')).find((item) => item.textContent === label);
  if (!found) {
    throw Error(`Missing button ${label}`);
  }
  return found;
}

test('V2 custom recipe stays inert until explicit review and activation', async () => {
  const initial = initialMainRecipe();
  const sourceDocument = structuredClone(initial.document);
  const target = allNodes(sourceDocument.root).find(
    (node) => node.kind === 'field' && node.producer.kind === 'influence',
  );
  if (target?.kind !== 'field' || target.producer.kind !== 'influence') {
    throw Error('Missing scalar influence fixture');
  }
  const document = withCustomSource(sourceDocument, target.id);
  const json = encodeFieldRecipe(document, initial.workspace);
  const replacements: unknown[][] = [];
  host = documentHost();
  render(
    h(RecipeOpen, {
      getSnapshot: () => initial,
      onReplace: (...args) => replacements.push(args),
      onError: () => {},
    }),
    host,
  );
  await chooseFile(new File([json], 'custom.json', { type: 'application/json' }));
  expect(host.textContent).toContain('(x, y, t, softness) => 7');
  expect(button('Activate and open').disabled).toBe(true);
  expect(replacements).toHaveLength(0);
  const review = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  review.click();
  await expect.poll(() => button('Activate and open').disabled).toBe(false);
  button('Activate and open').click();
  await expect.poll(() => replacements).toHaveLength(1);
  expect(replacements[0][2]).toBe(true);
});

test('V1 recipes are decoded and migrated as an inert staged document', async () => {
  const initial = initialMainRecipe();
  const json = encodeScalarRecipe(createGaussianDocument(), defaultScalarWorkspace());
  const replacements: unknown[][] = [];
  host = documentHost();
  render(
    h(RecipeOpen, {
      getSnapshot: () => initial,
      onReplace: (...args) => replacements.push(args),
      onError: () => {},
    }),
    host,
  );
  await chooseFile(new File([json], 'legacy.json', { type: 'application/json' }));
  expect(button('Open recipe').disabled).toBe(false);
  expect(replacements).toHaveLength(0);
  button('Open recipe').click();
  await expect.poll(() => replacements).toHaveLength(1);
  expect(replacements[0][2]).toBe(false);
  expect((replacements[0][0] as { version: number }).version).toBe(2);
});

test('the latest file read wins when earlier recipe reads finish out of order', async () => {
  const initial = initialMainRecipe();
  const errors: (string | null)[] = [];
  const replacements: unknown[][] = [];
  host = documentHost();
  render(
    h(RecipeOpen, {
      getSnapshot: () => initial,
      onReplace: (...args) => replacements.push(args),
      onError: (message) => errors.push(message),
    }),
    host,
  );
  const first = delayedFile('first.json');
  const second = delayedFile('second.json');
  dispatchFile(first.file);
  await expect.poll(() => first.reads).toBe(1);
  dispatchFile(second.file);
  await expect.poll(() => second.reads).toBe(1);
  second.resolve(recipeNamed(initial, 'Second recipe'));
  await expect.poll(() => host!.textContent).toContain('second.json ready to open');
  first.resolve(recipeNamed(initial, 'First recipe'));
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  expect(host.textContent).toContain('second.json ready to open');
  expect(errors).toEqual([null]);
  button('Open recipe').click();
  await expect.poll(() => replacements).toHaveLength(1);
  expect((replacements[0][0] as FieldDocument).root.name).toBe('Second recipe');
});

test('a stale read error leaves the newer staged recipe intact', async () => {
  const initial = initialMainRecipe();
  const errors: (string | null)[] = [];
  host = documentHost();
  render(
    h(RecipeOpen, {
      getSnapshot: () => initial,
      onReplace: () => {},
      onError: (message) => errors.push(message),
    }),
    host,
  );
  const first = delayedFile('failed-old.json');
  const second = delayedFile('current.json');
  dispatchFile(first.file);
  await expect.poll(() => first.reads).toBe(1);
  dispatchFile(second.file);
  await expect.poll(() => second.reads).toBe(1);
  second.resolve(recipeNamed(initial, 'Current recipe'));
  await expect.poll(() => host!.textContent).toContain('current.json ready to open');
  first.reject(new Error('old read failed'));
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  expect(host.textContent).toContain('current.json ready to open');
  expect(errors).toEqual([null]);
});

test('a shared V2 fragment is staged for explicit review and replacement', async () => {
  const initial = initialMainRecipe();
  const sourceDocument = structuredClone(initial.document);
  const target = allNodes(sourceDocument.root).find(
    (node) => node.kind === 'field' && node.producer.kind === 'influence',
  );
  if (target?.kind !== 'field' || target.producer.kind !== 'influence') {
    throw Error('Missing scalar influence fixture');
  }
  const document = withCustomSource(sourceDocument, target.id);
  const link = createFieldRecipeLink(window.location.href, document, initial.workspace);
  const replacements: unknown[][] = [];
  host = documentHost();
  render(
    h(RecipeOpen, {
      getSnapshot: () => initial,
      onReplace: (...args) => replacements.push(args),
      onError: () => {},
      locationHash: new URL(link).hash,
    }),
    host,
  );
  await expect.poll(() => host!.textContent).toContain('Shared link ready to open');
  expect(host.textContent).toContain('(x, y, t, softness) => 7');
  expect(button('Activate and open').disabled).toBe(true);
  expect(replacements).toHaveLength(0);
  host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
  await expect.poll(() => button('Activate and open').disabled).toBe(false);
  button('Activate and open').click();
  await expect.poll(() => replacements).toHaveLength(1);
  expect(replacements[0][2]).toBe(true);
});

test('a newer document edit invalidates a staged URL recipe', async () => {
  const initial = initialMainRecipe();
  const linkDocument = {
    ...initial.document,
    root: { ...initial.document.root, name: 'URL recipe' },
  };
  const link = createFieldRecipeLink(window.location.href, linkDocument, initial.workspace);
  const replacements: unknown[][] = [];
  host = documentHost();
  const renderOpen = (intentRevision = 0) =>
    render(
      h(RecipeOpen, {
        getSnapshot: () => initial,
        onReplace: (...args) => replacements.push(args),
        onError: () => {},
        locationHash: new URL(link).hash,
        intentRevision,
      }),
      host!,
    );
  renderOpen();
  await expect.poll(() => host!.textContent).toContain('Shared link ready to open');
  renderOpen(1);
  await expect.poll(() => host!.textContent).not.toContain('Shared link ready to open');
  expect(replacements).toHaveLength(0);
});

test('cancel invalidates an asynchronous snapshot before it can replace the document', async () => {
  const initial = initialMainRecipe();
  const document = { ...initial.document, root: { ...initial.document.root, name: 'Deferred recipe' } };
  const json = encodeFieldRecipe(document, initial.workspace);
  let resolveSnapshot!: (snapshot: typeof initial) => void;
  const replacements: unknown[][] = [];
  host = documentHost();
  render(
    h(RecipeOpen, {
      getSnapshot: () => new Promise<typeof initial>((resolve) => (resolveSnapshot = resolve)),
      onReplace: (...args) => replacements.push(args),
      onError: () => {},
    }),
    host,
  );
  await chooseFile(new File([json], 'deferred.json', { type: 'application/json' }));
  button('Open recipe').click();
  await expect.poll(() => button('Open recipe').disabled).toBe(true);
  button('Cancel').click();
  resolveSnapshot(initial);
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  expect(replacements).toHaveLength(0);
  expect(host.querySelector('.recipe-open-review')).toBeNull();
});

function documentHost() {
  const element = document.createElement('div');
  document.body.append(element);
  return element;
}

async function chooseFile(file: File) {
  dispatchFile(file);
  await expect.poll(() => host!.querySelector('.recipe-open-review')).not.toBeNull();
}

function dispatchFile(file: File) {
  const input = host!.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, 'files', { configurable: true, value: [file] });
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function delayedFile(name: string) {
  let resolve!: (text: string) => void;
  let reject!: (reason: Error) => void;
  let reads = 0;
  const text = new Promise<string>((resolveText, rejectText) => {
    resolve = resolveText;
    reject = rejectText;
  });
  const file = new File(['pending'], name, { type: 'application/json' });
  Object.defineProperty(file, 'text', {
    configurable: true,
    value: () => {
      reads++;
      return text;
    },
  });
  return {
    file,
    resolve,
    reject,
    get reads() {
      return reads;
    },
  };
}

function recipeNamed(initial: ReturnType<typeof initialMainRecipe>, name: string): string {
  const document: FieldDocument = {
    ...initial.document,
    root: { ...initial.document.root, name },
  };
  return encodeFieldRecipe(document, initial.workspace);
}

function allNodes(node: FieldObjectDefinition): FieldObjectDefinition[] {
  return [node, ...(node.kind === 'group' ? node.children.flatMap(allNodes) : [])];
}

function withCustomSource(document: FieldDocument, targetId: string): FieldDocument {
  const rewrite = (node: FieldObjectDefinition): FieldObjectDefinition => {
    if (node.id === targetId) {
      if (node.kind !== 'field' || node.producer.kind !== 'influence') {
        throw Error('Fixture target is not a scalar influence');
      }
      return {
        ...node,
        producer: { ...node.producer, formula: 'custom', code: '(x, y, t, softness) => 7' },
      };
    }
    return node.kind === 'group' ? { ...node, children: node.children.map(rewrite) } : node;
  };
  return { ...document, root: { ...document.root, children: document.root.children.map(rewrite) } };
}
