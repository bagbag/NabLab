import { h, render } from 'preact';
import { afterEach, expect, test, vi } from 'vite-plus/test';

import { SourceName, type SourceNameProps } from '../../app/source-name';

let host: HTMLDivElement | undefined;
afterEach(() => {
  if (host) {
    render(null, host);
    host.remove();
    host = undefined;
  }
});

function mount(props: SourceNameProps) {
  host = document.createElement('div');
  document.body.append(host);
  render(h(SourceName, props), host);
  return host;
}

function input(): HTMLInputElement {
  return host!.querySelector('input[aria-label="Source name"]')!;
}

function type(value: string) {
  input().value = value;
  input().dispatchEvent(new Event('input', { bubbles: true }));
}

function key(key: string) {
  input().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

const initial = { value: 'Original', onRename: vi.fn(async () => {}) } satisfies SourceNameProps;

test('Enter submits the trimmed name and accepted prop changes render after blur', async () => {
  const onRename = vi.fn(async (_name: string) => {}),
    root = mount({ ...initial, onRename });
  input().focus();
  type('  New name  ');
  key('Enter');
  await expect.poll(() => onRename).toHaveBeenCalledWith('New name');
  render(h(SourceName, { value: 'New name', onRename }), root);
  input().blur();
  expect(onRename).toHaveBeenCalledTimes(1);
  await expect.poll(() => input().value).toBe('New name');
});

test('blur submits, while empty and overlong names stay local with an accessible error', async () => {
  const onRename = vi.fn(async (_name: string) => {});
  mount({ ...initial, onRename });
  input().focus();
  type('   ');
  input().blur();
  expect(onRename).not.toHaveBeenCalled();
  await expect.poll(() => host!.querySelector('[role="alert"]')?.textContent).toMatch(/cannot be empty/i);

  input().focus();
  type('x'.repeat(257));
  input().blur();
  expect(onRename).not.toHaveBeenCalled();
  await expect.poll(() => host!.querySelector('[role="alert"]')?.textContent).toMatch(/256 characters/i);
  expect(input().getAttribute('aria-invalid')).toBe('true');
});

test('Escape discards the local draft without submitting', async () => {
  const onRename = vi.fn(async (_name: string) => {});
  mount({ ...initial, onRename });
  input().focus();
  type('Unaccepted');
  key('Escape');
  await expect.poll(() => input().value).toBe('Original');
  expect(host!.querySelector('[role="alert"]')).toBeNull();
  expect(onRename).not.toHaveBeenCalled();
});

test('external accepted rename while focused preserves and later submits the local draft', async () => {
  const onRename = vi.fn(async (_name: string) => {}),
    root = mount({ ...initial, onRename });
  input().focus();
  type('My draft');
  render(h(SourceName, { value: 'External rename', onRename }), root);
  expect(input().value).toBe('My draft');
  input().blur();
  await expect.poll(() => onRename).toHaveBeenCalledWith('My draft');
});

test('external accepted rename while focused does not turn an untouched draft into a rename request', async () => {
  const onRename = vi.fn(async (_name: string) => {}),
    root = mount({ ...initial, onRename });
  input().focus();
  render(h(SourceName, { value: 'External rename', onRename }), root);
  await expect.poll(() => input().value).toBe('Original');
  input().blur();
  expect(onRename).not.toHaveBeenCalled();
  await expect.poll(() => input().value).toBe('External rename');
});

test('asynchronous failure preserves the draft and reports the local error', async () => {
  const onRename = vi.fn(async (_name: string) => {
    throw new Error('Rename was rejected');
  });
  mount({ ...initial, onRename });
  input().focus();
  type('Keep this draft');
  input().blur();
  await expect.poll(() => host!.querySelector('[role="alert"]')?.textContent).toBe('Rename was rejected');
  expect(input().value).toBe('Keep this draft');
  expect(input().getAttribute('aria-invalid')).toBe('true');
});

test('Enter followed by blur shares one in-flight rename', async () => {
  let resolve!: () => void;
  const onRename = vi.fn(
      (_name: string) =>
        new Promise<void>((done) => {
          resolve = done;
        }),
    ),
    root = mount({ ...initial, onRename });
  input().focus();
  type('Once');
  key('Enter');
  input().blur();
  await expect.poll(() => onRename).toHaveBeenCalledTimes(1);
  expect(input().getAttribute('aria-busy')).toBe('true');
  resolve();
  await expect.poll(() => input().getAttribute('aria-busy')).toBe('false');
  render(h(SourceName, { value: 'Once', onRename }), root);
  expect(onRename).toHaveBeenCalledTimes(1);
});

test('disabled source names do not accept input or submit', () => {
  const onRename = vi.fn(async (_name: string) => {});
  mount({ ...initial, onRename, disabled: true });
  expect(input().disabled).toBe(true);
  key('Enter');
  expect(onRename).not.toHaveBeenCalled();
});
