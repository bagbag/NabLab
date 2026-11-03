import { h, render } from 'preact';
import { afterEach, expect, test, vi } from 'vite-plus/test';

import { CustomSourceEditor } from '../../app/custom-source-editor';

let host: HTMLDivElement | undefined;
afterEach(() => {
  if (host) {
    render(null, host);
    host.remove();
    host = undefined;
  }
  vi.useRealTimers();
});

function mount(props: Parameters<typeof CustomSourceEditor>[0]) {
  host = document.createElement('div');
  document.body.append(host);
  render(h(CustomSourceEditor, props), host);
  return host;
}

function textarea(): HTMLTextAreaElement {
  return host!.querySelector('textarea')!;
}

function type(value: string) {
  textarea().value = value;
  textarea().dispatchEvent(new Event('input', { bubbles: true }));
}

const base = {
  sourceId: 'source-a',
  acceptedCode: '(x, y) => x + y',
  imported: false,
  activationRequired: false,
  onCodeEdit: vi.fn(),
  onActivate: vi.fn(),
};

test('editing updates the visible draft and debounces trusted code edits by 350 ms', () => {
  vi.useFakeTimers();
  const onCodeEdit = vi.fn();
  mount({ ...base, onCodeEdit });
  type('(x, y) => x - y');
  expect(textarea().value).toBe('(x, y) => x - y');
  expect(onCodeEdit).not.toHaveBeenCalled();
  vi.advanceTimersByTime(349);
  expect(onCodeEdit).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(onCodeEdit).toHaveBeenCalledTimes(1);
  expect(onCodeEdit).toHaveBeenCalledWith('(x, y) => x - y');
});

test('switching source resets the draft and cancels a pending edit', () => {
  vi.useFakeTimers();
  const onCodeEdit = vi.fn();
  const root = mount({ ...base, onCodeEdit });
  type('draft for source a');
  render(h(CustomSourceEditor, { ...base, sourceId: 'source-b', acceptedCode: 'code b', onCodeEdit }), root);
  expect(textarea().value).toBe('code b');
  vi.advanceTimersByTime(350);
  expect(onCodeEdit).not.toHaveBeenCalled();
});

test('imported code remains a draft until explicit activation', () => {
  vi.useFakeTimers();
  const onCodeEdit = vi.fn();
  const onActivate = vi.fn();
  mount({ ...base, imported: true, activationRequired: true, onCodeEdit, onActivate });
  type('() => 1');
  vi.advanceTimersByTime(1000);
  expect(onCodeEdit).not.toHaveBeenCalled();
  expect(onActivate).not.toHaveBeenCalled();
  Array.from(host!.querySelectorAll('button'))
    .find((button) => button.textContent === 'Activate imported source')!
    .click();
  expect(onActivate).toHaveBeenCalledTimes(1);
  expect(onActivate).toHaveBeenCalledWith('() => 1');
});

test('runtime errors preserve the edited draft and accepted code', () => {
  const root = mount({ ...base, error: 'Source returned a non-finite value.' });
  type('invalid or hanging code');
  expect(textarea().value).toBe('invalid or hanging code');
  expect(root.querySelector('[role="alert"]')?.textContent).toBe('Source returned a non-finite value.');
  render(h(CustomSourceEditor, { ...base, error: 'Still invalid.' }), root);
  expect(textarea().value).toBe('invalid or hanging code');
});
