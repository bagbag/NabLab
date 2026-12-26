import { createContext, type ComponentChildren } from 'preact';
import { useContext, useMemo, useRef, useState } from 'preact/hooks';

type TabBlocks = Readonly<{
  collapsedByDefault?: true;
  open?: Readonly<Record<string, boolean>>;
  more?: Readonly<Record<string, boolean>>;
}>;
type DrawerBlocks = Readonly<Record<string, TabBlocks>>;
type DrawerDisclosure = Readonly<{
  state: TabBlocks | undefined;
  change: (update: (state: TabBlocks) => TabBlocks) => void;
}>;

const storageKey = 'nablab:drawer-disclosure';
export const DrawerDisclosureContext = createContext<DrawerDisclosure | 'basic' | null>(null);

function readDrawerBlocks(): DrawerBlocks {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  } catch {
    return {};
  }
}

export function useDrawerDisclosure() {
  const [panels, setPanels] = useState(readDrawerBlocks);
  const current = useRef(panels);
  // One object per tab until a section opens or closes: a new one would render every block of a closed tab.
  const disclosures = useMemo(() => new Map<string, DrawerDisclosure>(), [panels]);
  return (tab: string): DrawerDisclosure => {
    const known = disclosures.get(tab);
    if (known) {
      return known;
    }
    const disclosure: DrawerDisclosure = {
      state: panels[tab],
      change(update) {
        const previous = current.current;
        const next = { ...previous, [tab]: update(previous[tab] ?? {}) };
        current.current = next;
        setPanels(next);
        try {
          localStorage.setItem(storageKey, JSON.stringify(next));
        } catch {
          // The current session can still change its disclosures.
        }
      },
    };
    disclosures.set(tab, disclosure);
    return disclosure;
  };
}

export function DrawerBlock({
  title,
  name,
  label = title,
  summary,
  onCollapse,
  switchControl,
  children,
}: {
  title: string;
  name: string;
  label?: string;
  summary?: ComponentChildren;
  onCollapse?: () => void;
  switchControl?: ComponentChildren;
  children: ComponentChildren;
}) {
  const disclosure = useContext(DrawerDisclosureContext);
  if (!disclosure || disclosure === 'basic') {
    return (
      <section class='mc-group' aria-label={label} data-switch={switchControl ? true : undefined}>
        <h3>{title}</h3>
        {switchControl}
        {children}
      </section>
    );
  }
  const open = disclosure.state?.open?.[name] ?? !disclosure.state?.collapsedByDefault;
  return (
    <section class='mc-group' aria-label={label} data-switch={switchControl ? true : undefined}>
      <details
        class='explorer-block'
        open={open}
        onToggle={(event) => {
          const block = event.currentTarget;
          const value = block.open;
          if (!value && onCollapse) {
            for (const popup of block.querySelectorAll<HTMLElement>('[popover]:popover-open')) {
              popup.hidePopover();
            }
            onCollapse();
          }
          if (value !== open) {
            disclosure.change((state) => ({ ...state, open: { ...state.open, [name]: value } }));
          }
        }}
      >
        <summary
          onClick={(event) => {
            event.preventDefault();
            if (event.altKey) {
              disclosure.change((state) => ({ ...state, collapsedByDefault: true, open: { [name]: true } }));
            } else {
              disclosure.change((state) => ({ ...state, open: { ...state.open, [name]: !open } }));
            }
          }}
        >
          {title}
          {summary && <span class='explorer-block-summary'>{summary}</span>}
        </summary>
        <div class='explorer-block-content'>{children}</div>
      </details>
      {switchControl && <div class='explorer-block-switch'>{switchControl}</div>}
    </section>
  );
}

export function DrawerMore({
  name,
  count,
  children,
}: {
  name: string;
  count: number;
  children: ComponentChildren;
}) {
  const disclosure = useContext(DrawerDisclosureContext);
  if (disclosure === 'basic') {
    return null;
  }
  if (!disclosure) {
    return <>{children}</>;
  }
  const open = disclosure.state?.more?.[name] === true;
  return (
    <details
      class='explorer-more-settings'
      open={open}
      onToggle={(event) => {
        const value = event.currentTarget.open;
        if (value !== open) {
          disclosure.change((state) => ({ ...state, more: { ...state.more, [name]: value } }));
        }
      }}
    >
      <summary
        onClick={(event) => {
          event.preventDefault();
          disclosure.change((state) => ({ ...state, more: { ...state.more, [name]: !open } }));
        }}
      >
        More settings · {count}
      </summary>
      <div class='explorer-block-content'>{children}</div>
    </details>
  );
}

export function DrawerHelp({ topic, children }: { topic: string; children: ComponentChildren }) {
  const [open, setOpen] = useState(false);
  return (
    <details class='explorer-inline-help' onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary aria-label={`Help with ${topic}`} title={`Help with ${topic}`}>
        ?
      </summary>
      {open && <div>{children}</div>}
    </details>
  );
}

export function openDrawerDisclosures(control: HTMLElement) {
  for (
    let disclosure = control.closest('details');
    disclosure;
    disclosure = disclosure.parentElement?.closest('details') ?? null
  ) {
    disclosure.open = true;
  }
}
