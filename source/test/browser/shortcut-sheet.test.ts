import { useSignal } from '@preact/signals';
import { createRef, h, render } from 'preact';
import { afterEach, expect, test } from 'vite-plus/test';

import {
  boostKey,
  generalShortcuts,
  toolShortcutLabel,
  toolShortcuts,
  useExplorerHotkeys,
} from '../../app/explorer-hotkeys';
import { SceneTitle } from '../../app/explorer-shell';
import { ShortcutSheet } from '../../app/shortcut-sheet';

let host: HTMLDivElement | undefined;
afterEach(() => {
  if (host) {
    render(null, host);
    host.remove();
    host = undefined;
  }
});

const selected: string[] = [];
const invoked: string[] = [];

function Harness() {
  const open = useSignal(false);
  useExplorerHotkeys({
    busy: false,
    comparing: false,
    helpOpen: open.value,
    sceneBrowserOpen: false,
    openSceneBrowser() {},
    zenActive: false,
    toggleZen() {},
    toggleHelp: () => (open.value = !open.value),
    closeHelp: () => (open.value = false),
    soloActive: false,
    toggleSolo() {},
    mutate() {},
    cancelPlacement: () => false,
    removeProbe: () => false,
    removeSelection() {},
    duplicateSelection() {},
    pinSlot() {},
    slotPress() {},
    slotRelease() {},
    slotCancel() {},
    endSolo() {},
    toolReason: () => null,
    toolFixable: () => false,
    undo() {},
    redo() {},
    togglePlaying() {},
    step: () => invoked.push('step'),
    restartTime: () => invoked.push('restart'),
    foldDrawer: () => invoked.push('fold'),
    flip() {},
    wipe: () => false,
    selectTool: (tool) => void selected.push(tool),
    boostPress() {},
    boostRelease() {},
    boostCancel() {},
  });
  return h(
    'div',
    null,
    h('button', { type: 'button', id: 'before' }, 'Before'),
    h(SceneTitle, {
      scene: 'Droplets',
      tryThis: 'Try it.',
      browseButton: createRef<HTMLButtonElement>(),
      onBrowse() {},
    }),
    open.value && h(ShortcutSheet, { onClose: () => (open.value = false) }),
  );
}

const press = (key: string, options: KeyboardEventInit = {}) =>
  window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...options }));
const tick = () => new Promise((resolve) => setTimeout(resolve, 50));

test('? opens the sheet listing every hotkey and ? or Escape closes it', async () => {
  host = document.createElement('div');
  document.body.append(host);
  render(h(Harness, null), host);
  await tick(); // effects install the listener after paint
  expect(host.querySelector('[aria-label="Browse scenes"]')?.getAttribute('title')).toContain('Try it.');
  expect(host.querySelector('.shortcut-sheet')).toBeNull();

  press('?');
  await tick();
  const keys = [...host.querySelectorAll('.shortcut-sheet dt')].map((node) => node.textContent);
  for (const key of [...Object.keys(toolShortcuts), boostKey]) {
    expect(keys).toContain(toolShortcutLabel(key));
  }
  for (const [shortcut] of generalShortcuts) {
    expect(keys).toContain(shortcut);
  }
  const sheet = host.querySelector('.shortcut-sheet')?.textContent ?? '';
  expect(sheet).toContain('Full window, then next');
  expect(sheet).toContain('Reserved for grouping');
  expect(sheet).toContain('Pan the view in any tool');

  press('Escape');
  await tick();
  expect(host.querySelector('.shortcut-sheet')).toBeNull();

  press('?');
  await tick();
  press('?');
  await tick();
  expect(host.querySelector('.shortcut-sheet')).toBeNull();
});

test('transport and drawer shortcuts act while typing keeps its own keys', async () => {
  host = document.createElement('div');
  document.body.append(host);
  render(h(Harness, null), host);
  await tick();
  invoked.length = 0;

  press(' ', { shiftKey: true });
  press('r', { shiftKey: true });
  press('[');
  expect(invoked).toEqual(['step', 'restart', 'fold']);

  const input = document.createElement('input');
  host.append(input);
  input.focus();
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', shiftKey: true, bubbles: true }));
  input.dispatchEvent(new KeyboardEvent('keydown', { key: '[', bubbles: true }));
  expect(invoked).toEqual(['step', 'restart', 'fold']);

  selected.length = 0;
  press('g'); // Reserved; no group operation is bound to G yet.
  expect(selected).toEqual([]);
});

test('while the sheet is open other hotkeys are inert, focus moves into it and returns on close', async () => {
  host = document.createElement('div');
  document.body.append(host);
  render(h(Harness, null), host);
  await tick();
  selected.length = 0;
  const before = host.querySelector<HTMLElement>('#before')!;
  before.focus();

  press('?');
  await tick();
  expect(host.querySelector('.shortcut-sheet-card')!.contains(document.activeElement)).toBe(true);
  press('e');
  expect(selected).toEqual([]);

  press('Escape');
  await tick();
  expect(document.activeElement).toBe(before);
  press('e');
  expect(selected).toEqual(['edit']);
});
