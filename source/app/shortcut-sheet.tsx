import { useEffect, useRef } from 'preact/hooks';

import { boostKey, generalShortcuts, toolShortcutLabel, toolShortcuts } from './explorer-hotkeys';
import { toolLabels } from './tool-strip';

const rows: readonly (readonly [string, string])[] = [
  ...Object.entries(toolShortcuts).map(
    ([key, tool]) =>
      [toolShortcutLabel(key), tool === 'flip' ? 'Full window, then next' : toolLabels[tool]] as const,
  ),
  [boostKey.toUpperCase(), 'Fast-forward (tap for a burst, hold to boost)'],
  ...generalShortcuts,
];

/** Every key the explorer listens for, generated from the hotkey table. */
export function ShortcutSheet({ onClose }: { onClose: () => void }) {
  const card = useRef<HTMLElement>(null);
  // Focus moves into the dialog and returns to where it was on close.
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    card.current?.focus();
    return () => previous?.focus();
  }, []);
  return (
    <div class='shortcut-sheet' onClick={onClose}>
      <section
        ref={card}
        tabIndex={-1}
        class='shortcut-sheet-card'
        role='dialog'
        aria-label='Keyboard shortcuts'
        onClick={(event) => event.stopPropagation()}
      >
        <h2>Keyboard shortcuts</h2>
        <dl>
          {rows.map(([keys, label]) => (
            <>
              <dt>{keys}</dt>
              <dd>{label}</dd>
            </>
          ))}
        </dl>
      </section>
    </div>
  );
}
