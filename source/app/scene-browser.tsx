import type { Signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';

import { isBadScene, mainSceneId, sceneVersions } from '../model/scene-catalog';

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

const groupShelves: readonly Readonly<{ name: string; families: readonly string[] }>[] = [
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
      'Paint patterns',
    ],
  },
  {
    name: 'Waves and light',
    families: ['Light', 'Waves', 'Wave patterns', 'Wi-Fi', 'Wave grid', 'Caustics', 'Complex fields'],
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
      'Crystals',
      'Gas dynamics grid',
      'Poisson grid',
      'Growth',
      'Elastic grid',
      'Spin grid',
      'Magnets',
      'Nuclei',
      'Buildings',
      'Machines',
    ],
  },
  { name: 'Gravity', families: ['Gravity'] },
];
const badShelf = groupShelves.length;
const shelves = [
  ...groupShelves,
  { name: 'Bad', families: groupShelves.flatMap(({ families }) => families) },
];

const groupShelf = (scene: SceneCard) =>
  Math.max(
    0,
    groupShelves.findIndex(({ families }) => families.includes(scene.group)),
  );
const shelfOf = (scene: SceneCard) => (isBadScene(scene.id) ? badShelf : groupShelf(scene));

export function SceneBrowser({
  scenes,
  active,
  keepLook,
  setKeepLook,
  close,
  openScene,
  thumbnails,
  captureThumbnail,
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
  captureThumbnail: (id: string) => Promise<void>;
  detail: (id: string) => ComponentChildren;
  setups: (browseScenes: () => void) => ComponentChildren;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const activeCard = active === undefined ? undefined : scenes.find(({ id }) => id === mainSceneId(active));
  const [selected, setSelected] = useState(activeCard?.id);
  const [shelf, setShelf] = useState(activeCard ? shelfOf(activeCard) : 0);
  const [family, setFamily] = useState<string>();
  const [showSetups, setShowSetups] = useState(false);
  const pending = useRef(new Set<string>());
  const queue = useRef(Promise.resolve());
  const shown = useRef(false);
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const searching = words.length > 0;
  const cards = scenes.filter(({ id }) => mainSceneId(id) === id);
  const normalCards = cards.filter(({ id }) => !isBadScene(id));
  const matches = showSetups
    ? []
    : (searching ? scenes : cards).filter((scene) => {
        if (!searching) {
          return shelfOf(scene) === shelf && (!family || scene.group === family);
        }
        const searchable = [
          scene.name,
          scene.group,
          scene.description,
          scene.tryThis,
          groupShelves[groupShelf(scene)].name,
          isBadScene(scene.id) && 'Bad',
        ]
          .join(' ')
          .toLowerCase();
        return words.every((word) => searchable.includes(word));
      });
  const picked = matches.find(({ id }) => id === selected) ?? matches[0];
  const pickedMain = picked && scenes.find(({ id }) => id === mainSceneId(picked.id));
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
              await captureThumbnail(id);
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
  }, [query, shelf, family, showSetups, thumbnails, captureThumbnail]);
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
        const at = matches.indexOf(picked),
          vertical = onCard && (event.key === 'ArrowDown' || event.key === 'ArrowUp'),
          stride = vertical ? 3 : 1,
          targetIndex = at + (forward ? stride : -stride),
          next = vertical ? matches[targetIndex] : matches[(targetIndex + matches.length) % matches.length];
        if (!next) {
          return;
        }
        setSelected(next.id);
        dialog.current?.querySelector<HTMLElement>(`[data-scene-card="${CSS.escape(next.id)}"]`)?.focus();
      }}
    >
      <header>
        <h2>Scenes</h2>
        <span class='scene-browser-count'>
          {normalCards.length} scenes · {scenes.length - cards.length} more versions ·{' '}
          {cards.length - normalCards.length} bad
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
          disabled={!normalCards.length}
          onClick={() => {
            const next = normalCards[Math.floor(Math.random() * normalCards.length)];
            if (!next) {
              return;
            }
            chooseShelf(shelfOf(next));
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
            const shelfScenes = cards.filter((scene) => shelfOf(scene) === index);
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
              {matches.map((scene) => {
                const versions = sceneVersions(scene.id);
                return (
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
                        {scene.views > 1 && (
                          <small class='scene-browser-view-badge'>{scene.views} VIEWS</small>
                        )}
                        {versions[0]?.value === scene.id && (
                          <small class='scene-browser-view-badge'>{versions.length} VERSIONS</small>
                        )}
                        {isBadScene(scene.id) && <small class='scene-browser-bad-badge'>BAD</small>}
                      </span>
                    </span>
                  </button>
                );
              })}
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
                  {pickedMain && pickedMain !== picked
                    ? `Version of ${pickedMain.name}`
                    : `${shelves[shelfOf(picked)].name} › ${picked.group}`}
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
