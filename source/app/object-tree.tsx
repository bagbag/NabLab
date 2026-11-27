import { useEffect, useRef, useState } from 'preact/hooks';

export type ObjectTreeEntry = Readonly<{
  id: string;
  name: string;
  kind: string;
  glyph: string;
  summary?: string;
  children?: readonly ObjectTreeEntry[];
  selected?: boolean;
  select?: (extend: boolean, fromTreeKeyboard?: boolean) => void;
  enabled?: boolean;
  toggleEnabled?: () => void;
  solo?: boolean;
  toggleSolo?: () => void;
}>;

function visibleEntries(root: ObjectTreeEntry, collapsed: ReadonlySet<string>) {
  const entries: {
    row: ObjectTreeEntry;
    level: number;
    index: number;
    parent?: ObjectTreeEntry;
    dimmed: boolean;
  }[] = [];
  const visit = (
    row: ObjectTreeEntry,
    level: number,
    dimmed: boolean,
    index: number,
    parent?: ObjectTreeEntry,
  ) => {
    const inactive = dimmed || row.enabled === false;
    entries.push({ row, level, index, dimmed: inactive, parent });
    if (!collapsed.has(row.id)) {
      row.children?.forEach((child, index) => visit(child, level + 1, inactive, index, row));
    }
  };
  visit(root, 1, false, 0);
  return entries;
}

export function ObjectTree({
  root,
  disabled,
  enterInspector,
}: {
  root: ObjectTreeEntry;
  disabled: boolean;
  enterInspector: () => void;
}) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const [focused, setFocused] = useState(root.id);
  const tree = useRef<HTMLDivElement>(null);
  const items = visibleEntries(root, collapsed);
  const focusId = items.some(({ row }) => row.id === focused) ? focused : root.id;

  // External selection (stage, Find, Undo) reveals the path. A manual collapse leaves its inspector selected.
  const selectionKey = visibleEntries(root, new Set())
    .filter(({ row }) => row.selected)
    .map(({ row }) => row.id)
    .join('\u0000');
  useEffect(() => {
    const paths = new Set<string>();
    const visit = (row: ObjectTreeEntry, parents: readonly string[]) => {
      if (row.selected) {
        parents.forEach((parent) => paths.add(parent));
      }
      row.children?.forEach((child) => visit(child, [...parents, row.id]));
    };
    visit(root, []);
    setCollapsed((previous) =>
      [...paths].some((id) => previous.has(id))
        ? new Set([...previous].filter((id) => !paths.has(id)))
        : previous,
    );
  }, [root.id, selectionKey]);

  const focus = (id: string) => {
    setFocused(id);
    tree.current?.querySelector<HTMLElement>(`[data-object-row="${CSS.escape(id)}"]`)?.focus();
  };
  const toggle = (id: string) => {
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (previous.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  return (
    <div
      ref={tree}
      class='explorer-object-tree'
      role='tree'
      aria-label='Scene objects'
      aria-multiselectable='true'
    >
      {items.map(({ row, level, dimmed, index: sibling, parent }, index) => {
        const expandable = Boolean(row.children?.length);
        const expanded = expandable ? !collapsed.has(row.id) : undefined;
        const active = row.id === focusId;
        return (
          <div
            key={row.id}
            role='treeitem'
            aria-label={row.name}
            aria-level={level}
            aria-posinset={sibling + 1}
            aria-setsize={parent?.children?.length ?? 1}
            aria-selected={row.select ? Boolean(row.selected) : undefined}
            aria-expanded={expanded}
            aria-disabled={disabled || undefined}
            data-object-row={row.id}
            data-dimmed={dimmed || undefined}
            data-kind={row.kind}
            tabIndex={disabled ? -1 : active ? 0 : -1}
            class='explorer-object-row'
            style={{ '--object-indent': `${Math.min(level - 1, 8) * 12}px` }}
            onFocus={() => setFocused(row.id)}
            onClick={(event) => {
              if (!disabled) {
                focus(row.id);
                if (row.select) {
                  row.select(event.shiftKey || event.ctrlKey || event.metaKey);
                } else if (expandable) {
                  toggle(row.id);
                }
              }
            }}
            onKeyDown={(event) => {
              if (disabled || event.target !== event.currentTarget) {
                return;
              }
              let next: ObjectTreeEntry | undefined;
              switch (event.key) {
                case 'ArrowDown':
                  next = items[index + 1]?.row;
                  break;
                case 'ArrowUp':
                  next = items[index - 1]?.row;
                  break;
                case 'Home':
                  next = root;
                  break;
                case 'End':
                  next = items.at(-1)?.row;
                  break;
                case 'ArrowRight':
                  if (expanded) {
                    next = row.children?.[0];
                  } else if (expandable) {
                    toggle(row.id);
                  }
                  break;
                case 'ArrowLeft':
                  if (expanded) {
                    toggle(row.id);
                  } else {
                    next = parent;
                  }
                  break;
                case 'Enter':
                  if (row.select) {
                    if (!row.selected) {
                      row.select(false, true);
                    }
                    enterInspector();
                  } else if (expandable) {
                    toggle(row.id);
                  }
                  break;
                case ' ':
                  if (!event.repeat) {
                    row.toggleEnabled?.();
                  }
                  break;
                default:
                  return;
              }
              event.preventDefault();
              event.stopPropagation();
              if (next) {
                focus(next.id);
                if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') {
                  next.select?.(event.shiftKey, true);
                }
              }
            }}
          >
            {expandable ? (
              <button
                class='explorer-object-fold'
                type='button'
                aria-label={`${expanded ? 'Collapse' : 'Expand'} ${row.name}`}
                tabIndex={-1}
                onClick={(event) => {
                  event.stopPropagation();
                  focus(row.id);
                  toggle(row.id);
                }}
              >
                <span aria-hidden='true'>{expanded ? '▾' : '▸'}</span>
              </button>
            ) : (
              <span class='explorer-object-fold' />
            )}
            <span class='explorer-object-glyph' aria-hidden='true'>
              {row.glyph}
            </span>
            <span class='explorer-object-name' title={row.name}>
              {row.name}
            </span>
            <span class='explorer-object-summary' title={row.summary}>
              {row.summary}
            </span>
            {row.toggleSolo && (
              <button
                class='explorer-object-solo'
                type='button'
                title={`Solo ${row.name}`}
                aria-label={`Solo ${row.name}`}
                aria-pressed={Boolean(row.solo)}
                tabIndex={active ? 0 : -1}
                onClick={(event) => {
                  event.stopPropagation();
                  row.toggleSolo?.();
                }}
              >
                <span aria-hidden='true'>◉</span>
              </button>
            )}
            {row.toggleEnabled && (
              <button
                class='explorer-object-enable'
                type='button'
                role='switch'
                title={`Enable ${row.name}`}
                aria-label={`Enable ${row.name}`}
                aria-checked={Boolean(row.enabled)}
                tabIndex={active ? 0 : -1}
                onClick={(event) => {
                  event.stopPropagation();
                  row.toggleEnabled?.();
                }}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
