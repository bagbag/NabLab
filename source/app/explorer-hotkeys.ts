import { useEffect, useRef } from 'preact/hooks';

import type { MainWorkspace } from '../model/field-workspace';

/** One owner for the tool hotkeys: the strip badges them and the shell listens for them. */
export const toolShortcuts: Readonly<Record<string, MainWorkspace['tool'] | 'flip'>> = {
  h: 'pan',
  e: 'edit',
  i: 'inspect',
  p: 'point',
  l: 'line',
  r: 'ribbon-point',
  n: 'ribbon-line',
  f: 'flip',
};

/** Fast-forward: tap for a burst, hold to boost (fx-2k31). The strip's Speed control shows it. */
export const boostKey = 'b';

export type HotkeyActions = Readonly<{
  busy: boolean;
  living: boolean;
  comparing: boolean;
  /** A reason string when the tool cannot be chosen now. */
  toolReason: (tool: MainWorkspace['tool']) => string | null;
  undo: () => void;
  redo: () => void;
  togglePlaying: () => void;
  flip: () => void;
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
    if (key === ' ') {
      // On a focused button, tab or checkbox, Space belongs to its own activation.
      if (!target?.closest('button, a[href], summary, [role=tab], input[type=checkbox], input[type=radio]')) {
        event.preventDefault();
        if (!actions.busy && actions.living) {
          actions.togglePlaying();
        }
      }
      return;
    }
    if (key === boostKey) {
      if (!actions.busy && actions.living) {
        actions.boostPress();
      }
      return;
    }
    const tool = toolShortcuts[key];
    if (tool === 'flip') {
      if (!actions.busy && actions.comparing) {
        actions.flip();
      }
    } else if (tool && !actions.busy && !actions.toolReason(tool)) {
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
    };
    const cancel = () => latest.current.boostCancel();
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
