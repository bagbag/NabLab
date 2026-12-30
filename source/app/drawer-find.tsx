import { useSignal, type Signal } from '@preact/signals';
import type { RefObject } from 'preact';
import { useEffect, useRef } from 'preact/hooks';

import { openDrawerDisclosures } from './drawer-block';
import { Icon } from './icon';

type Control = HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
type FindEntry = Readonly<{
  control: Control;
  tab: string;
  label: string;
  block: string;
  previous?: string;
  reason?: string;
}>;

function oldHome(control: Control): string | undefined {
  if (control.closest('[aria-label="Motion settings"]')) {
    return 'Motion tab';
  }
  if (
    control.closest(
      '[aria-label="Field settings"], [aria-label="Scene objects settings"], [aria-label="Quality settings"]',
    )
  ) {
    return 'Field tab';
  }
  if (control.closest('[aria-label="Display settings"], [aria-label="Fast-forward settings"]')) {
    return 'Look tab';
  }
  if (control.closest('[aria-label="Engine diagnostics"]')) {
    return 'X-ray tab';
  }
  return undefined;
}

function controlLabel(control: Control): string {
  const explicit = control.getAttribute('aria-label');
  if (explicit) {
    return explicit;
  }
  const label = control.labels?.[0];
  const number = label?.querySelector('.mc-number-label > span');
  return (number?.firstChild?.textContent ?? label?.textContent ?? control.textContent ?? '').trim();
}

function findEntries(panel: HTMLElement | null, query: string): FindEntry[] {
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length || !panel) {
    return [];
  }
  const results: FindEntry[] = [];
  for (const control of panel.querySelectorAll<Control>('button, input, select, textarea')) {
    if (control.matches('input[type="hidden"], input[type="file"], input[type="range"]')) {
      continue;
    }
    const tab = control.closest<HTMLElement>('[data-drawer-tab]')?.dataset.drawerTab;
    const label = controlLabel(control);
    if (!tab || !label) {
      continue;
    }
    const block = control.closest('section[aria-label]')?.getAttribute('aria-label') ?? tab;
    const previous = oldHome(control);
    const terms = [label, block, tab, previous].join(' ').toLocaleLowerCase();
    if (words.every((word) => terms.includes(word))) {
      results.push({
        control,
        tab,
        label,
        block,
        previous,
        reason: control.matches(':disabled')
          ? control.title || control.closest('label')?.title || 'Unavailable'
          : undefined,
      });
    }
  }
  return results;
}

export function DrawerFind({
  body,
  tab,
  names,
  choose,
  collapsed,
  zen,
}: {
  body: RefObject<HTMLDivElement | null>;
  tab: string;
  names: ReadonlyMap<string, string>;
  choose: (tab: string, scrollTop?: number) => void;
  collapsed: Signal<boolean>;
  zen: boolean;
}) {
  const open = useSignal(false);
  const query = useSignal('');
  const selected = useSignal(0);
  const input = useRef<HTMLInputElement>(null);
  const origin = useRef<{ tab: string; top: number; collapsed: boolean; element: HTMLElement | null } | null>(
    null,
  );
  const foundTab = useRef<string | undefined>(undefined);
  const entries = open.value ? findEntries(body.current, query.value) : [];
  useEffect(() => {
    if (foundTab.current && foundTab.current !== tab) {
      origin.current = null;
      foundTab.current = undefined;
    }
  }, [tab]);
  const restore = () => {
    const previous = origin.current;
    open.value = false;
    origin.current = null;
    foundTab.current = undefined;
    if (previous) {
      choose(previous.tab, previous.top);
      collapsed.value = previous.collapsed;
      requestAnimationFrame(() => previous.element?.focus({ preventScroll: true }));
    }
  };
  const openFind = () => {
    if (!open.value) {
      foundTab.current = undefined;
      origin.current = {
        tab,
        top: body.current?.scrollTop ?? 0,
        collapsed: collapsed.value,
        element: document.activeElement instanceof HTMLElement ? document.activeElement : null,
      };
      query.value = '';
      selected.value = 0;
      open.value = true;
    }
    requestAnimationFrame(() => input.current?.focus());
  };
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (
        zen ||
        event.defaultPrevented ||
        event.isComposing ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey
      ) {
        return;
      }
      const target = event.target instanceof Element ? event.target : null;
      if (event.key === '/' && !target?.closest('input, textarea, select, [contenteditable]')) {
        event.preventDefault();
        openFind();
      } else if (event.key === 'Escape' && origin.current) {
        event.preventDefault();
        restore();
      }
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  });
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open.value) {
      return;
    }
    // Whoever goes on elsewhere is done with it.
    const away = ({ target }: Event) => {
      if (target instanceof Node && !root.current?.contains(target)) {
        open.value = false;
        origin.current = null;
      }
    };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('focusin', away);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('focusin', away);
    };
  }, [open.value]);
  const reveal = (entry: FindEntry) => {
    foundTab.current = entry.tab;
    collapsed.value = false;
    choose(entry.tab);
    open.value = false;
    requestAnimationFrame(() => {
      const { control } = entry;
      if (!control.isConnected) {
        return;
      }
      openDrawerDisclosures(control);
      const row = control.closest<HTMLElement>('.mc-control') ?? control;
      row.scrollIntoView({ block: 'center' });
      row.classList.add('explorer-find-match');
      const target = control.matches(':disabled') ? row : control;
      if (target === row && row.tabIndex < 0) {
        row.tabIndex = -1;
      }
      target.focus({ preventScroll: true });
      setTimeout(() => row.classList.remove('explorer-find-match'), 1000);
    });
  };

  return (
    <div class='explorer-find' ref={root}>
      <button
        type='button'
        aria-label='Find settings'
        aria-keyshortcuts='/'
        aria-expanded={open.value}
        title='Find settings (/)'
        onClick={() => (open.value ? restore() : openFind())}
      >
        <Icon name='find' />
        <span class='explorer-tab-name'>Find</span>
      </button>
      {open.value && (
        <section class='explorer-find-panel' aria-label='Find settings'>
          <input
            ref={input}
            type='search'
            aria-label='Search settings'
            placeholder='Find settings'
            value={query.value}
            onInput={(event) => {
              query.value = event.currentTarget.value;
              selected.value = 0;
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.stopPropagation();
                restore();
              } else if (entries.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
                event.preventDefault();
                selected.value =
                  (selected.value + (event.key === 'ArrowDown' ? 1 : -1) + entries.length) % entries.length;
              } else if (event.key === 'Enter' && entries[selected.value]) {
                event.preventDefault();
                reveal(entries[selected.value]);
              }
            }}
          />
          {query.value && !entries.length && <p role='status'>No settings found.</p>}
          {entries.length > 0 && (
            <ul aria-label='Matching settings'>
              {entries.map((entry, index) => (
                <li key={index}>
                  <button
                    type='button'
                    aria-current={index === selected.value || undefined}
                    data-unavailable={entry.reason ? true : undefined}
                    onClick={() => reveal(entry)}
                  >
                    {entry.label}
                    <small>
                      {names.get(entry.tab)} · {entry.block}
                    </small>
                    {entry.previous && <small>was: {entry.previous}</small>}
                    {entry.reason && <small>{entry.reason}</small>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
