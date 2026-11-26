// Working UI draft for fx-ew02c. Source checkout: /Users/patrick/projects/fun/marchin-sqaures.
import type { Signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';

import { createSceneThumbnailRenderer } from './scene-thumbnail';

import './scene-browser.css';

export type SceneCard = Readonly<{
  id: string;
  name: string;
  group: string;
  description: string;
  grid: boolean;
}>;

export function SceneBrowser({
  scenes,
  active,
  keepLook,
  setKeepLook,
  close,
  openScene,
  thumbnails,
  detail,
  setups,
}: {
  scenes: readonly SceneCard[];
  active: string | undefined;
  keepLook: boolean;
  setKeepLook: (enabled: boolean) => void;
  close: () => void;
  openScene: (id: string) => void;
  thumbnails: Signal<ReadonlyMap<string, string>>;
  detail: (id: string) => ComponentChildren;
  setups: ComponentChildren;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(active);
  const renderer = useRef<ReturnType<typeof createSceneThumbnailRenderer> | undefined>(undefined);
  const pending = useRef(new Set<string>());
  const queue = useRef(Promise.resolve());
  const shown = useRef(false);
  const matchingScenes = (query: string) => {
    const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
    return scenes.filter(({ name, group, description }) => {
      const searchable = `${name} ${group} ${description}`.toLowerCase();
      return words.every((word) => searchable.includes(word));
    });
  };
  const matches = matchingScenes(query);
  const picked = matches.find(({ id }) => id === selected) ?? matches[0];
  const groups = new Map<string, SceneCard[]>();
  for (const scene of matches) {
    const shelf = groups.get(scene.group);
    if (shelf) {
      shelf.push(scene);
    } else {
      groups.set(scene.group, [scene]);
    }
  }
  useLayoutEffect(() => {
    const sheet = dialog.current;
    shown.current = true;
    sheet?.showModal();
    search.current?.focus();
    return () => {
      shown.current = false;
      renderer.current?.dispose();
      sheet?.close();
    };
  }, []);
  useEffect(() => {
    const shelf = dialog.current?.querySelector('.scene-browser-shelves');
    if (!shelf) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const { target, isIntersecting } of entries) {
          const id = target.getAttribute('data-scene-card');
          if (!isIntersecting || !id) {
            continue;
          }
          if (thumbnails.peek().has(id)) {
            observer.unobserve(target);
            continue;
          }
          if (pending.current.has(id)) {
            continue;
          }
          pending.current.add(id);
          queue.current = queue.current
            .then(async () => {
              if (!shown.current || !target.isConnected) {
                return;
              }
              const bounds = target.getBoundingClientRect();
              const visible = shelf.getBoundingClientRect();
              if (bounds.bottom < visible.top || bounds.top > visible.bottom) {
                return;
              }
              observer.unobserve(target);
              renderer.current ??= createSceneThumbnailRenderer();
              const url = await renderer.current.capture(id);
              if (shown.current && url) {
                thumbnails.value = new Map(thumbnails.peek()).set(id, url);
              }
            })
            .catch(() => {
              // A missing still does not prevent browsing or opening the scene.
            })
            .finally(() => {
              pending.current.delete(id);
            });
        }
      },
      { root: shelf },
    );
    shelf.querySelectorAll('[data-scene-card]').forEach((card) => observer.observe(card));
    return () => observer.disconnect();
  }, [query, thumbnails]);
  const updateQuery = (next: string) => {
    const nextMatches = matchingScenes(next);
    setQuery(next);
    setSelected(nextMatches.find(({ id }) => id === picked?.id)?.id ?? nextMatches[0]?.id);
  };
  const open = () => {
    if (picked) {
      openScene(picked.id);
    }
  };
  return (
    <dialog
      class='explorer-scene-browser'
      aria-label='Scene browser'
      ref={dialog}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.defaultPrevented || event.isComposing) {
          return;
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          close();
          return;
        }
        const target = event.target instanceof HTMLElement ? event.target : null;
        const inSearch = target === search.current;
        const onCard = Boolean(target?.closest('[data-scene-card]'));
        if (!inSearch && !onCard) {
          return;
        }
        if (event.key === 'Enter') {
          event.preventDefault();
          open();
          return;
        }
        const forward = event.key === 'ArrowDown' || (onCard && event.key === 'ArrowRight');
        const back = event.key === 'ArrowUp' || (onCard && event.key === 'ArrowLeft');
        if (!picked || (!forward && !back)) {
          return;
        }
        event.preventDefault();
        const at = matches.indexOf(picked);
        const next = matches[(at + (forward ? 1 : -1) + matches.length) % matches.length];
        setSelected(next.id);
        dialog.current?.querySelector<HTMLElement>(`[data-scene-card="${CSS.escape(next.id)}"]`)?.focus();
      }}
    >
      <header>
        <h2>Browse scenes</h2>
        <button type='button' aria-label='Close scene browser' onClick={close}>
          ×
        </button>
      </header>
      <div class='scene-browser-actions'>
        <input
          ref={search}
          type='search'
          aria-label='Search scenes'
          placeholder='Search scenes'
          value={query}
          onInput={(event) => updateQuery(event.currentTarget.value)}
        />
        <button
          type='button'
          disabled={!scenes.length}
          onClick={() => {
            const next = scenes[Math.floor(Math.random() * scenes.length)];
            setQuery('');
            setSelected(next?.id);
            if (next) {
              requestAnimationFrame(() =>
                dialog.current
                  ?.querySelector(`[data-scene-card="${CSS.escape(next.id)}"]`)
                  ?.scrollIntoView({ block: 'nearest' }),
              );
            }
          }}
        >
          Random
        </button>
      </div>
      <div class='scene-browser-layout'>
        <div class='scene-browser-shelves'>
          {Array.from(groups, ([group, cards]) => (
            <section aria-label={group} key={group}>
              <h3>{group}</h3>
              <div class='scene-browser-cards'>
                {cards.map((scene) => (
                  <button
                    type='button'
                    data-scene-card={scene.id}
                    key={scene.id}
                    tabIndex={picked?.id === scene.id ? 0 : -1}
                    aria-pressed={picked?.id === scene.id}
                    onClick={() => setSelected(scene.id)}
                  >
                    <span class='scene-browser-thumb' aria-hidden='true'>
                      {thumbnails.value.has(scene.id) && <img src={thumbnails.value.get(scene.id)} alt='' />}
                    </span>
                    <span class='scene-browser-card-name'>
                      {scene.name}
                      {scene.grid && <small>SIM</small>}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          ))}
          {!matches.length && (
            <div role='status'>
              <p>No scenes match the search.</p>
              <button
                type='button'
                onClick={() => {
                  updateQuery('');
                  search.current?.focus();
                }}
              >
                Clear search
              </button>
            </div>
          )}
        </div>
        <aside aria-label='Selected scene'>
          {picked && (
            <>
              <h3>{picked.name}</h3>
              <p>{picked.description}</p>
              {detail(picked.id)}
            </>
          )}
          <label>
            <input
              type='checkbox'
              checked={keepLook}
              onChange={(event) => setKeepLook(event.currentTarget.checked)}
            />
            Keep current look
          </label>
          <button type='button' class='scene-browser-open' disabled={!picked} onClick={open}>
            Open
          </button>
          <section aria-label='Your setups'>
            <h3>Your setups</h3>
            {setups}
          </section>
        </aside>
      </div>
    </dialog>
  );
}
