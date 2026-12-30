import { useEffect, useRef } from 'preact/hooks';

import type { MainWorkspace } from '../model/field-workspace';

/** One owner for the tool hotkeys: the strip badges them and the shell listens for them. */
export const toolShortcuts: Readonly<Record<string, MainWorkspace['tool'] | 'flip'>> = {
  h: 'pan',
  e: 'edit',
  k: 'paint',
  i: 'inspect',
  p: 'point',
  l: 'line',
  'shift+l': 'loop',
  r: 'ribbon-point',
  n: 'ribbon-line',
  t: 'touch',
  f: 'flip',
};

export const toolShortcutLabel = (key: string) =>
  key.startsWith('shift+') ? `Shift+${key.at(-1)!.toUpperCase()}` : key.toUpperCase();

/** Fast-forward: tap for a burst, hold to boost (fx-2k31). The strip's Speed control shows it. */
export const boostKey = 'b';

/** The remaining keys the listener below handles, for the shortcut sheet (`?`). */
export const helpKey = '?';
const wipeKey = 'w';
/** Solo: show only the selected source's field until pressed again or Escape (fx-7pag4). */
export const soloKey = 's';
/** Mutate: vary the selection, else the whole scene, by the Amount (fx-tlz3j). */
export const mutateKey = 'm';
/** Duplicate the selection; the one place to rebind it (fx-oz2v9). Ctrl/Cmd+D stays the browser's. */
export const duplicateKey = 'd';
/** Remove the selection. */
export const removeKeys: readonly string[] = ['delete', 'backspace'];
/** Snapshot slots 0-9 by `event.code`, so Shift+digit pins on layouts where Shift+1 is not `!` (fx-yimly). */
export function slotOfCode(code: string): number | null {
  const match = /^Digit([0-9])$/.exec(code);
  return match ? Number(match[1]) : null;
}
export const generalShortcuts: readonly (readonly [keys: string, label: string])[] = [
  ['Enter', 'Drop at the focused pane center (Drop)'],
  ['Space', 'Play / pause'],
  ['Shift+Space', 'Step one slice'],
  ['Shift+R', 'Replay from time zero'],
  ['[', 'Close the panel (rotates on a focused Edit canvas)'],
  ['Arrow keys', 'Nudge the selection on a focused Edit canvas'],
  ['[ / ]', 'Rotate a selected object or group on a focused Edit canvas'],
  ['Wheel', 'Zoom at the pointer in any tool'],
  ['Alt-drag', 'Change Strength over a selected scalar'],
  ['G', 'Reserved for grouping'],
  ['/', 'Find a setting'],
  ['Ctrl-click', 'Add a view to the selection'],
  ['Shift-drag', 'Pan the view in any tool, as the middle button does with Hand'],
  ['Ctrl/Cmd+Z', 'Undo'],
  ['Shift+Ctrl/Cmd+Z', 'Redo'],
  ['S', 'Solo the selected source in Edit; S or Esc returns'],
  ['M', 'Mutate the selection, or the whole scene, by the Amount'],
  ['Delete', 'Remove the selected probe or sources'],
  ['Backspace', 'Remove the selected sources'],
  [duplicateKey.toUpperCase(), 'Duplicate the selected sources'],
  ['Esc', 'Show the controls, cancel a placement or end Solo'],
  ['Shift+1-9', 'Pin the setup to a slot'],
  ['1-9', 'Tap recalls the slot, hold peeks at it'],
  ['0', 'Back to the setup a recall or scene change left; again swaps back'],
  ['Alt+click', 'Set the pane’s threshold to the value at the clicked point'],
  ['O', 'All scenes'],
  ['Z', 'Hide or show the controls'],
  [wipeKey.toUpperCase(), 'Toggle Wipe with two views'],
  ['W S A D Q E F H', 'At the locomotive’s desk: steam, valve lever, brake, Boost, whistle'],
  [helpKey, 'Show / hide this sheet'],
];

export type HotkeyActions = Readonly<{
  busy: boolean;
  comparing: boolean;
  /** The shortcut sheet is open: Escape closes it. */
  helpOpen: boolean;
  sceneBrowserOpen: boolean;
  openSceneBrowser: () => void;
  /** Escape exits this local presentation mode before acting on an armed tool or Solo. */
  zenActive: boolean;
  toggleZen: () => void;
  toggleHelp: () => void;
  closeHelp: () => void;
  soloActive: boolean;
  toggleSolo: () => void;
  mutate: () => void;
  /** Disarms an armed Add (the next click would have placed a source); whether one was armed. */
  cancelPlacement: () => boolean;
  removeProbe: () => boolean;
  removeSelection: () => void;
  duplicateSelection: () => void;
  pinSlot: (slot: number) => void;
  slotPress: (slot: number) => void;
  slotRelease: (slot: number) => void;
  /** The window lost focus, so the key-up may never come. */
  slotCancel: () => void;
  endSolo: () => void;
  /** A reason string when the tool cannot be chosen now. */
  toolReason: (tool: MainWorkspace['tool']) => string | null;
  /** Whether a greyed tool has a one-click fix; selectTool applies it. */
  toolFixable: (tool: MainWorkspace['tool']) => boolean;
  undo: () => void;
  redo: () => void;
  togglePlaying: () => void;
  step: () => void;
  restartTime: () => void;
  foldDrawer: () => void;
  flip: () => void;
  wipe: () => boolean;
  selectTool: (tool: MainWorkspace['tool']) => void;
  boostPress: () => void;
  boostRelease: () => void;
  /** The window lost focus, so the key-up may never come. */
  boostCancel: () => void;
}>;

/** Installs the window listener once; it reads the latest render's actions through a ref. */
export function useExplorerHotkeys(actions: HotkeyActions): void {
  const latest = useRef(actions);
  latest.current = actions;
  const keydown = useRef<(event: KeyboardEvent) => void>(() => {});
  keydown.current = (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.repeat ||
      target?.closest(
        'input:not([type=range]):not([type=checkbox]):not([type=radio]), textarea, select, [contenteditable]:not([contenteditable=false])',
      )
    ) {
      return;
    }
    const key = event.key.toLowerCase();
    if (actions.sceneBrowserOpen) {
      return;
    }
    if (actions.helpOpen) {
      // The sheet is modal: only its own keys act.
      if (key === helpKey) {
        actions.toggleHelp();
      } else if (key === 'escape') {
        actions.closeHelp();
      }
      return;
    }
    if (key === 'escape' && actions.zenActive) {
      actions.toggleZen();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && !event.altKey && key === 'z') {
      event.preventDefault();
      if (event.shiftKey) {
        actions.redo();
      } else {
        actions.undo();
      }
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) {
      return;
    }
    if (event.shiftKey && key === ' ') {
      event.preventDefault();
      if (!actions.busy) {
        actions.step();
      }
      return;
    }
    if (event.shiftKey && key === 'r') {
      event.preventDefault();
      if (!actions.busy) {
        actions.restartTime();
      }
      return;
    }
    if (key === '[') {
      event.preventDefault();
      actions.foldDrawer();
      return;
    }
    if (key === 'o') {
      event.preventDefault();
      actions.openSceneBrowser();
      return;
    }
    if (key === 'z') {
      event.preventDefault();
      actions.toggleZen();
      return;
    }
    if (key === duplicateKey) {
      if (!actions.busy) {
        actions.duplicateSelection();
      }
      return;
    }
    if (removeKeys.includes(key)) {
      if (!actions.busy && key === 'delete' && actions.removeProbe()) {
        event.preventDefault();
        return;
      }
      if (!actions.busy) {
        event.preventDefault();
        actions.removeSelection();
      }
      return;
    }
    const slot = slotOfCode(event.code);
    if (slot !== null) {
      if (event.shiftKey) {
        actions.pinSlot(slot);
      } else {
        actions.slotPress(slot);
      }
      return;
    }
    if (key === ' ') {
      // On a focused button, tab or checkbox, Space belongs to its own activation.
      if (!target?.closest('button, a[href], summary, [role=tab], input[type=checkbox], input[type=radio]')) {
        event.preventDefault();
        if (!actions.busy) {
          actions.togglePlaying();
        }
      }
      return;
    }
    if (key === helpKey) {
      actions.toggleHelp();
      return;
    }
    if (key === soloKey) {
      actions.toggleSolo();
      return;
    }
    if (key === mutateKey) {
      if (!actions.busy) {
        actions.mutate();
      }
      return;
    }
    if (key === 'escape') {
      if (!actions.cancelPlacement() && actions.soloActive) {
        actions.endSolo();
      }
      return;
    }
    if (key === boostKey) {
      if (!actions.busy) {
        actions.boostPress();
      }
      return;
    }
    if (key === wipeKey) {
      if (!actions.busy && actions.wipe()) {
        event.preventDefault();
      }
      return;
    }
    const tool = (event.shiftKey ? toolShortcuts['shift+' + key] : undefined) ?? toolShortcuts[key];
    if (tool === 'flip') {
      if (!actions.busy && actions.comparing) {
        actions.flip();
      }
    } else if (tool && !actions.busy && (!actions.toolReason(tool) || actions.toolFixable(tool))) {
      actions.selectTool(tool);
    }
  };
  useEffect(() => {
    const listen = (event: KeyboardEvent) => keydown.current(event);
    // Release is heard wherever focus went since the press; the controller ignores one with no press.
    const release = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === boostKey) {
        latest.current.boostRelease();
      }
      const slot = slotOfCode(event.code);
      if (slot !== null) {
        latest.current.slotRelease(slot);
      }
    };
    const cancel = () => {
      latest.current.boostCancel();
      latest.current.slotCancel();
    };
    window.addEventListener('keydown', listen);
    window.addEventListener('keyup', release);
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('keydown', listen);
      window.removeEventListener('keyup', release);
      window.removeEventListener('blur', cancel);
    };
  }, []);
}
