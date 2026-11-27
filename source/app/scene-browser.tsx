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
  tryThis?: string;
  grid: boolean;
  views: number;
}>;

const shelves = [
  {
    name: 'Fields and sources',
    families: [
      'Sources & motion',
      'Signed fields',
      'Landscapes',
      'Shape fields',
      'Flow fields',
      'Illustrations',
      'Cell study',
    ],
  },
  {
    name: 'Waves and light',
    families: ['Waves', 'Wave patterns', 'Wi-Fi', 'Wave grid', 'Caustics', 'Complex fields'],
  },
  {
    name: 'Simulations',
    families: [
      'Quantum grid',
      'Fluid grid',
      'Water',
      'Reaction-diffusion grid',
      'Lattice Boltzmann grid',
      'Gas grid',
      'Gas dynamics grid',
      'Poisson grid',
      'Elastic grid',
      'Spin grid',
    ],
  },
  { name: 'Gravity', families: ['Gravity'] },
] as const;

function shelfOf(scene: SceneCard) {
  return shelves.findIndex(({ families }) => families.some((family) => family === scene.group));
}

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
  setups: (browseScenes: () => void) => ComponentChildren;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(active);
  const activeScene = scenes.find(({ id }) => id === active);
  const [shelf, setShelf] = useState(activeScene ? Math.max(0, shelfOf(activeScene)) : 0);
  const [family, setFamily] = useState<string>();
  const [showSetups, setShowSetups] = useState(false);
  const renderer = useRef<ReturnType<typeof createSceneThumbnailRenderer> | undefined>(undefined);
  const pending = useRef(new Set<string>());
  const queue = useRef(Promise.resolve());
  const shown = useRef(false);
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const searching = words.length > 0;
  const matches = showSetups
    ? []
    : scenes.filter((scene) => {
        if (!searching) {
          return Math.max(0, shelfOf(scene)) === shelf && (!family || scene.group === family);
        }
        const searchable = [
          scene.name,
          scene.group,
          scene.description,
          scene.tryThis,
          shelves[shelfOf(scene)]?.name,
        ]
          .join(' ')
          .toLowerCase();
        return words.every((word) => searchable.includes(word));
      });
  const picked = matches.find(({ id }) => id === selected) ?? matches[0];
  const chooseShelf = (index: number, group?: string) => {
    setQuery('');
    setShelf(index);
    setFamily(group);
    setShowSetups(false);
  };
  useLayoutEffect(() => {
    const sheet = dialog.current;
    shown.current = true;
    sheet?.showModal();
    search.current?.focus();
    sheet?.querySelector('[data-scene-card][aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
    return () => {
      shown.current = false;
      renderer.current?.dispose();
      sheet?.close();
    };
  }, []);
  useEffect(() => {
    const scrollport = dialog.current?.querySelector('.scene-browser-shelves');
    if (!scrollport) {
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
              const visible = scrollport.getBoundingClientRect();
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
      { root: scrollport },
    );
    scrollport.querySelectorAll('[data-scene-card]').forEach((card) => observer.observe(card));
    return () => observer.disconnect();
  }, [query, shelf, family, showSetups, thumbnails]);
  const updateQuery = (next: string) => {
    setShowSetups(false);
    setQuery(next);
    setSelected(picked?.id);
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
        const stride = onCard && (event.key === 'ArrowDown' || event.key === 'ArrowUp') ? 3 : 1;
        const next =
          matches[(at + ((forward ? stride : -stride) % matches.length) + matches.length) % matches.length];
        setSelected(next.id);
        dialog.current?.querySelector<HTMLElement>(`[data-scene-card="${CSS.escape(next.id)}"]`)?.focus();
      }}
    >
      <header>
        <h2>Scenes</h2>
        <span class='scene-browser-count'>
          {scenes.length} in {new Set(scenes.map(({ group }) => group)).size} groups
        </span>
        <input
          ref={search}
          type='search'
          aria-label='Search scenes'
          placeholder='Search scenes, families and ideas'
          value={query}
          onInput={(event) => updateQuery(event.currentTarget.value)}
        />
        <label class='scene-browser-keep'>
          <input
            type='checkbox'
            checked={keepLook}
            onChange={(event) => setKeepLook(event.currentTarget.checked)}
          />
          Keep current look
        </label>
        <button
          type='button'
          disabled={!scenes.length}
          onClick={() => {
            const next = scenes[Math.floor(Math.random() * scenes.length)];
            if (!next) {
              return;
            }
            chooseShelf(Math.max(0, shelfOf(next)));
            setSelected(next.id);
            requestAnimationFrame(() =>
              dialog.current
                ?.querySelector(`[data-scene-card="${CSS.escape(next.id)}"]`)
                ?.scrollIntoView({ block: 'nearest' }),
            );
          }}
        >
          Random
        </button>
        <button type='button' aria-label='Close scene browser' onClick={close}>
          ×
        </button>
      </header>
      <div class='scene-browser-layout'>
        <nav class='scene-browser-nav' aria-label='Scene shelves'>
          {shelves.map(({ name, families }, index) => {
            const expanded = !searching && !showSetups && shelf === index;
            const shelfScenes = scenes.filter((scene) => Math.max(0, shelfOf(scene)) === index);
            return (
              <div key={name}>
                <button type='button' aria-expanded={expanded} onClick={() => chooseShelf(index)}>
                  {name}
                  <span>{shelfScenes.length}</span>
                </button>
                {expanded && (
                  <div class='scene-browser-families'>
                    {families.map((group) => {
                      const inGroup = shelfScenes.filter((scene) => scene.group === group);
                      return (
                        inGroup.length > 0 && (
                          <button
                            key={group}
                            type='button'
                            aria-pressed={family === group}
                            onClick={() => chooseShelf(index, group)}
                          >
                            {group}
                            <span>{inGroup.length}</span>
                          </button>
                        )
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
          <button
            type='button'
            class='scene-browser-setups'
            aria-pressed={showSetups}
            onClick={() => {
              setQuery('');
              setShowSetups(true);
            }}
          >
            Your setups
          </button>
        </nav>
        <div class='scene-browser-shelves' aria-label={showSetups ? 'Your setups' : 'Scene cards'}>
          <h3>
            {showSetups ? 'Your setups' : searching ? 'Results' : (family ?? shelves[shelf].name)}
            {!showSetups && <span class='scene-browser-count'> {matches.length} scenes</span>}
          </h3>
          {showSetups ? (
            setups(() => {
              chooseShelf(shelf);
              search.current?.focus();
            })
          ) : (
            <div class='scene-browser-cards'>
              {matches.map((scene) => (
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
                    <span class='scene-browser-card-group'>
                      {scene.group}
                      {scene.grid && <small>SIM</small>}
                      {scene.views > 1 && <small class='scene-browser-view-badge'>{scene.views} VIEWS</small>}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}
          {!showSetups && !matches.length && (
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
              <div class='scene-browser-preview' aria-hidden='true'>
                {thumbnails.value.has(picked.id) && <img src={thumbnails.value.get(picked.id)} alt='' />}
              </div>
              <div>
                <h3>{picked.name}</h3>
                <span class='scene-browser-count'>
                  {shelves[Math.max(0, shelfOf(picked))].name} › {picked.group}
                </span>
              </div>
              {picked.description && <p>{picked.description}</p>}
              {picked.tryThis && (
                <p class='scene-browser-tip'>
                  <strong>Try this.</strong> {picked.tryThis}
                </p>
              )}
              {detail(picked.id)}
            </>
          )}
          {!showSetups && (
            <>
              <button type='button' class='scene-browser-open' disabled={!picked} onClick={open}>
                Open
              </button>
              {picked && (
                <small class='scene-browser-count'>The scene you leave goes to the back slot 0.</small>
              )}
            </>
          )}
        </aside>
      </div>
    </dialog>
  );
}
