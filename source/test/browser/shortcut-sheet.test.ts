import { useSignal } from '@preact/signals';
import { h, render } from 'preact';
import { afterEach, expect, test } from 'vite-plus/test';

import { boostKey, generalShortcuts, toolShortcuts, useExplorerHotkeys } from '../../app/explorer-hotkeys';
import { SceneTitle } from '../../app/explorer-shell';
import { mainSceneCatalog } from '../../app/main-controls';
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

function Harness() {
  const open = useSignal(false);
  useExplorerHotkeys({
    busy: false,
    living: true,
    comparing: false,
    helpOpen: open.value,
    zenActive: false,
    exitZen() {},
    toggleHelp: () => (open.value = !open.value),
    closeHelp: () => (open.value = false),
    soloActive: false,
    toggleSolo() {},
    mutate() {},
    cancelPlacement: () => false,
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
    flip() {},
    selectTool: (tool) => void selected.push(tool),
    boostPress() {},
    boostRelease() {},
    boostCancel() {},
  });
  return h(
    'div',
    null,
    h('button', { type: 'button', id: 'before' }, 'Before'),
    h(SceneTitle, { scene: 'Droplets', tryThis: 'Try it.' }),
    open.value && h(ShortcutSheet, { onClose: () => (open.value = false) }),
  );
}

const press = (key: string) => window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
const tick = () => new Promise((resolve) => setTimeout(resolve, 50));

test('? opens the sheet listing every hotkey and ? or Escape closes it', async () => {
  host = document.createElement('div');
  document.body.append(host);
  render(h(Harness, null), host);
  await tick(); // effects install the listener after paint
  expect(host.querySelector('.explorer-title-try')?.textContent).toBe('Try it.');
  expect(host.querySelector('.shortcut-sheet')).toBeNull();

  press('?');
  await tick();
  const keys = [...host.querySelectorAll('.shortcut-sheet dt')].map((node) => node.textContent);
  for (const key of [...Object.keys(toolShortcuts), boostKey]) {
    expect(keys).toContain(key.toUpperCase());
  }
  for (const [shortcut] of generalShortcuts) {
    expect(keys).toContain(shortcut);
  }

  press('Escape');
  await tick();
  expect(host.querySelector('.shortcut-sheet')).toBeNull();

  press('?');
  await tick();
  press('?');
  await tick();
  expect(host.querySelector('.shortcut-sheet')).toBeNull();
});

test('every catalog scene has a try-this line', () => {
  for (const scene of mainSceneCatalog) {
    expect(scene.tryThis, scene.id).toBeTruthy();
  }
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
