import { h, render } from 'preact';
import { afterEach, expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import { RecipeOpen, type RecipeOpenError } from '../../app/recipe-open';
import type { FieldDocument } from '../../model/field-document';
import { encodeFieldRecipe } from '../../model/field-recipe';
import { createFieldRecipeLink } from '../../model/recipe-link';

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

test('a recipe in a retired format is refused with an error and stages nothing', async () => {
  const errors: (RecipeOpenError | null)[] = [];
  host = documentHost();
  render(h(RecipeOpen, { onReplace: () => {}, onError: (message) => errors.push(message) }), host);
  const json = JSON.stringify({ format: 'nablab', version: 1, scene: {}, workspace: {} });
  dispatchFile(new File([json], 'old.json', { type: 'application/json' }));
  await expect
    .poll(() => errors.at(-1))
    .toMatchObject({
      detail: 'Unsupported field recipe format/version',
      outdated: true,
    });
  expect(host.textContent).not.toContain('ready to open');
});

test('Cancel drops a staged recipe without opening it', async () => {
  const initial = initialMainRecipe();
  const replacements: unknown[][] = [];
  host = documentHost();
  render(
    h(RecipeOpen, {
      onReplace: (...args) => replacements.push(args),
      onError: () => {},
    }),
    host,
  );
  const json = encodeFieldRecipe(initial.document, initial.workspace);
  await chooseFile(new File([json], 'recipe.json', { type: 'application/json' }));
  expect(button('Open recipe').disabled).toBe(false);
  button('Cancel').click();
  await expect
    .poll(() =>
      Array.from(host!.querySelectorAll('button')).some((item) => item.textContent === 'Open recipe'),
    )
    .toBe(false);
  expect(replacements).toHaveLength(0);
});

test('the latest file read wins when earlier recipe reads finish out of order', async () => {
  const initial = initialMainRecipe();
  const errors: (string | null)[] = [];
  const replacements: unknown[][] = [];
  host = documentHost();
  render(
    h(RecipeOpen, {
      onReplace: (...args) => replacements.push(args),
      onError: (error) => errors.push(error?.detail ?? null),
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
      onReplace: () => {},
      onError: (error) => errors.push(error?.detail ?? null),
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

test('a pasted recipe link or scene address is staged until it is opened', async () => {
  const initial = initialMainRecipe();
  const linked = { ...initial.document, root: { ...initial.document.root, name: 'URL recipe' } };
  const link = await createFieldRecipeLink(window.location.href, linked, initial.workspace);
  const replacements: [FieldDocument, unknown][] = [];
  const errors: (string | null)[] = [];
  host = documentHost();
  render(
    h(RecipeOpen, {
      allowPaste: true,
      onReplace: (document, workspace) => replacements.push([document, workspace]),
      onError: (error) => errors.push(error?.detail ?? null),
    }),
    host,
  );
  const open = async (text: string) => {
    const input = host!.querySelector<HTMLInputElement>('input[type="url"], .recipe-open label input')!;
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await expect.poll(() => button('Read link').disabled).toBe(false);
    button('Read link').click();
  };

  await open(link);
  await expect.poll(() => host!.textContent).toContain('Shared link ready to open');
  expect(replacements).toHaveLength(0);
  button('Open recipe').click();
  await expect.poll(() => replacements).toHaveLength(1);
  expect(replacements[0][0]).toEqual(linked);

  await open('https://example.test/NabLab/#city-collapse');
  await expect.poll(() => host!.textContent).toContain('Shared link ready to open');
  button('Open recipe').click();
  await expect.poll(() => replacements).toHaveLength(2);
  expect(replacements[1][1]).toMatchObject({ viewState: { provenance: { id: 'city-collapse' } } });

  await open('https://example.test/NabLab/#no-such-scene');
  await expect.poll(() => errors.at(-1)).toContain('There is no scene');
  expect(host.textContent).not.toContain('ready to open');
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
