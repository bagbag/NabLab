import { useSignal, type Signal } from '@preact/signals';
import { createContext, type ComponentChildren, type RefObject } from 'preact';
import { useEffect, useId, useLayoutEffect, useMemo, useRef } from 'preact/hooks';

import { DrawerDisclosureContext, useDrawerDisclosure } from './drawer-block';
import { DrawerFind } from './drawer-find';
import type { ViewOcclusion } from './observe-view-raster';

/** The floating panel's element, for the stage to measure how much of its right edge the panel covers. */
export const ExplorerPanelContext = createContext<RefObject<HTMLElement | null> | undefined>(undefined);

/**
 * The stage area the open, floating panel covers. Zero while collapsed or not floating (the CSS owns that:
 * absolutely positioned from 901 px), so the scene returns to the window centre.
 */
export function floatingPanelOcclusion(panel: HTMLElement): ViewOcclusion {
  return {
    element: panel,
    insetRight: (stage) => {
      if (panel.dataset.collapsed === 'true' || getComputedStyle(panel).position !== 'absolute') {
        return 0;
      }
      return Math.max(0, stage.right - panel.getBoundingClientRect().left);
    },
  };
}

const drawerIcons: Readonly<Record<string, string>> = {
  scene: '◉',
  objects: '◇',
  look: '◐',
  xray: '⌗',
  engine: '⚙',
};

export type DrawerTab = Readonly<{
  id: string;
  label: string;
  count?: number;
  content: ComponentChildren;
}>;

export function useDrawerNavigation(initialTab: string) {
  const tab = useSignal(initialTab);
  const origin = useSignal<{ tab: string; scrollTop: number } | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const nextScroll = useRef(0);

  useLayoutEffect(() => {
    if (body.current) {
      body.current.scrollTop = nextScroll.current;
    }
  }, [tab.value]);

  const show = (id: string, scrollTop = 0) => {
    if (id !== tab.value) {
      nextScroll.current = scrollTop;
      tab.value = id;
    }
  };
  const restore = () => {
    if (origin.value) {
      show(origin.value.tab, origin.value.scrollTop);
      origin.value = null;
    }
  };
  return {
    tab,
    choose(id: string, scrollTop?: number) {
      origin.value = null;
      if (id === tab.value) {
        if (body.current && scrollTop !== undefined) {
          body.current.scrollTop = scrollTop;
        }
      } else {
        show(id, scrollTop);
      }
    },
    follow(destination: string | null) {
      if (!destination || destination === origin.value?.tab) {
        restore();
      } else if (destination !== tab.value) {
        origin.value ??= { tab: tab.value, scrollTop: body.current?.scrollTop ?? 0 };
        show(destination);
      }
    },
    drawer: { body, returnTo: origin.value?.tab, restore },
  };
}

/** A short-lived message over the stage; `flash` replaces the current one and restarts the timer. */
export function useToast(milliseconds = 1600) {
  const message = useSignal<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flash = useMemo(
    () => (text: string) => {
      clearTimeout(timer.current);
      message.value = text;
      timer.current = setTimeout(() => {
        message.value = null;
      }, milliseconds);
    },
    [message, milliseconds],
  );
  useEffect(() => () => clearTimeout(timer.current), []);
  return { message: message.value, flash };
}

/** Title card: product name, scene and seed, as in the prototype, with the scene cue in its tooltip. */
export function SceneTitle({
  scene,
  seed,
  tryThis,
  browseButton,
  onBrowse,
  overview,
  children,
}: {
  scene: string;
  seed?: number;
  tryThis?: string;
  browseButton: RefObject<HTMLButtonElement | null>;
  onBrowse: () => void;
  overview?: Readonly<{ open: boolean; toggle: () => void }>;
  children?: ComponentChildren;
}) {
  return (
    <div
      class='explorer-title'
      data-overview-toggle={overview ? '' : undefined}
      data-overview-open={overview?.open ? '' : undefined}
    >
      <div class='explorer-title-kicker'>
        <h1>NabLab</h1>
        {seed !== undefined && <span class='explorer-title-seed'>· Seed {seed}</span>}
      </div>
      <div class='explorer-title-scene' title={scene}>
        <span>{scene}</span>
        <span aria-hidden='true'>▾</span>
      </div>
      <button
        ref={browseButton}
        class='explorer-title-browse'
        type='button'
        aria-label='Browse scenes'
        aria-keyshortcuts='O'
        aria-haspopup='dialog'
        title={tryThis ? `${scene}\n${tryThis}` : scene}
        onClick={onBrowse}
      />
      {overview && (
        <button
          class='explorer-overview-toggle'
          type='button'
          aria-label={overview.open ? 'Collapse scene overview' : 'Expand scene overview'}
          aria-expanded={overview.open}
          onClick={overview.toggle}
        >
          {overview.open ? '−' : '+'}
        </button>
      )}
      {children}
    </div>
  );
}

/**
 * The full-window stage with the tool strip and dock floating over it and one collapsible tabbed drawer.
 * Collapsing hides the body instead of unmounting it, and so does every inactive tab: unmounting would end
 * property gestures and drop the panels' local drafts. Alerts stay outside the body so a collapsed drawer
 * cannot hide an error. Below 901 px the parts stack in normal flow (strip, stage, dock, drawer).
 */
export function ExplorerShell({
  stage,
  stageRef,
  alerts,
  strip,
  subbar,
  stageNotice,
  dock,
  playback,
  lookStrip,
  legend,
  zoom,
  tabs,
  tab,
  selector,
  onTab,
  navigation,
  scope,
  toast,
  overlay,
  collapsed: shared,
  zen = false,
  onToggleZen,
}: {
  stage: ComponentChildren;
  stageRef?: RefObject<HTMLElement | null>;
  alerts?: ComponentChildren;
  strip: ComponentChildren;
  subbar?: ComponentChildren;
  stageNotice?: ComponentChildren;
  dock?: ComponentChildren;
  playback?: ComponentChildren;
  lookStrip?: ComponentChildren;
  legend?: ComponentChildren;
  zoom?: ComponentChildren;
  tabs: readonly DrawerTab[];
  tab: string;
  /** Selects the views that receive edits from the drawer and dock. */
  selector?: ComponentChildren;
  onTab: (id: string, scrollTop?: number) => void;
  navigation?: ReturnType<typeof useDrawerNavigation>['drawer'];
  scope?: ComponentChildren;
  toast?: string | null;
  /** Modal content over the whole window (the shortcut sheet). */
  overlay?: ComponentChildren;
  /** The drawer's collapsed state, when the owner needs to know what is on screen. */
  collapsed?: Signal<boolean>;
  /** Local presentation state; the stage and editing state stay mounted. */
  zen?: boolean;
  onToggleZen?: () => void;
}) {
  const own = useSignal(false),
    collapsed = shared ?? own;
  const panel = useRef<HTMLElement>(null);
  const header = useRef<HTMLDivElement>(null);
  const enterZen = useRef<HTMLButtonElement>(null);
  const exitZen = useRef<HTMLButtonElement>(null);
  const wasZen = useRef(false);
  const bodyId = useId();
  const disclosureFor = useDrawerDisclosure();
  const returnTo = navigation?.returnTo;
  const returnLabel = tabs.find(({ id }) => id === returnTo)?.label;
  const tabId = (id: string) => `${bodyId}-tab-${id}`;
  const panelId = (id: string) => `${bodyId}-panel-${id}`;
  useLayoutEffect(() => {
    const strip = header.current!;
    const shell = strip.parentElement!;
    const update = () => {
      shell.style.setProperty('--stage-header-bottom', `${strip.offsetTop + strip.offsetHeight}px`);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(strip);
    return () => observer.disconnect();
  }, []);
  // A tab switch from outside the drawer (a hotkey) can hide the focused control; focus would fall to the
  // page, so it moves to the new tab's button instead. Runs before the browser drops focus from hidden content.
  useLayoutEffect(() => {
    const focused = document.activeElement;
    if (focused?.closest('[role=tabpanel][hidden]')) {
      document.getElementById(tabId(tab))?.focus();
    }
  }, [tab]);
  useLayoutEffect(() => {
    if (zen) {
      exitZen.current?.focus();
    } else if (wasZen.current) {
      enterZen.current?.focus();
    }
    wasZen.current = zen;
  }, [zen]);
  const moveTab = (event: KeyboardEvent) => {
    const forward = collapsed.value ? 'ArrowDown' : 'ArrowRight';
    const back = collapsed.value ? 'ArrowUp' : 'ArrowLeft';
    const step = event.key === forward ? 1 : event.key === back ? -1 : 0;
    if (!step && event.key !== 'Home' && event.key !== 'End') {
      return;
    }
    event.preventDefault();
    const at = tabs.findIndex((item) => item.id === tab);
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? tabs.length - 1
          : (at + step + tabs.length) % tabs.length;
    onTab(tabs[next].id);
    document.getElementById(tabId(tabs[next].id))?.focus();
  };
  return (
    <main
      class='main-explorer'
      data-drawer={collapsed.value ? 'collapsed' : 'open'}
      data-zen={zen || undefined}
    >
      <div ref={header} class='explorer-strip-slot' data-stage-notice={stageNotice ? '' : undefined}>
        <div class='explorer-top-row'>{strip}</div>
        {(selector || subbar) && (
          <div class='explorer-subbar'>
            {selector}
            {subbar}
          </div>
        )}
        {stageNotice}
      </div>
      <section ref={stageRef} class='explorer-render-panel' aria-label='Field stage' tabIndex={-1}>
        <ExplorerPanelContext.Provider value={panel}>{stage}</ExplorerPanelContext.Provider>
      </section>
      {(dock || playback || lookStrip || legend || zoom) && (
        <div class='explorer-bottom'>
          {dock && <div class='explorer-dock-slot'>{dock}</div>}
          {lookStrip && <div class='explorer-look-strip-slot'>{lookStrip}</div>}
          {playback && <div class='explorer-playback-slot'>{playback}</div>}
          {(legend || zoom) && (
            <div class='explorer-legend-slot'>
              {zoom}
              {legend && <div class='explorer-legend-card'>{legend}</div>}
            </div>
          )}
        </div>
      )}
      <aside
        ref={panel}
        data-collapsed={collapsed.value || zen}
        class={`explorer-floating-panel${collapsed.value ? ' explorer-floating-panel--collapsed' : ''}`}
        aria-label='NabLab panel'
      >
        <header class='main-controls explorer-floating-panel-header'>
          <div
            role='tablist'
            aria-label='Panel sections'
            aria-orientation={collapsed.value ? 'vertical' : 'horizontal'}
            onKeyDown={moveTab}
          >
            {tabs.map((item) => (
              <button
                key={item.id}
                type='button'
                role='tab'
                aria-label={item.label}
                id={tabId(item.id)}
                aria-selected={item.id === tab}
                aria-controls={panelId(item.id)}
                tabIndex={item.id === tab ? 0 : -1}
                data-icon={drawerIcons[item.id] ?? item.label[0]}
                data-count={item.count || undefined}
                data-section={item.id === 'look' || item.id === 'engine' ? 'start' : undefined}
                onClick={() => {
                  onTab(item.id);
                  collapsed.value = false;
                }}
              >
                <span class='explorer-tab-name'>{item.label}</span>
              </button>
            ))}
          </div>
          {navigation && (
            <DrawerFind
              body={navigation.body}
              tab={tab}
              names={new Map(tabs.map(({ id, label }) => [id, label]))}
              choose={onTab}
              collapsed={collapsed}
              zen={zen}
            />
          )}
          {onToggleZen && (
            <button
              ref={enterZen}
              type='button'
              class='explorer-zen-entry'
              aria-label='Zen'
              aria-keyshortcuts='Z'
              title='Zen (Z)'
              onClick={onToggleZen}
            >
              Zen
            </button>
          )}
          <button
            type='button'
            class='explorer-collapse'
            aria-expanded={!collapsed.value}
            aria-controls={bodyId}
            onClick={() => {
              collapsed.value = !collapsed.value;
            }}
          >
            {collapsed.value ? 'Show panel' : 'Hide panel'}
          </button>
        </header>
        {((scope && !collapsed.value) || returnTo) && (
          <div class='main-controls explorer-drawer-context'>
            {!collapsed.value && scope}
            {returnTo && navigation && (
              <button
                type='button'
                aria-label={`Return to ${returnLabel}`}
                class='explorer-drawer-return'
                onClick={() => {
                  navigation.restore();
                  requestAnimationFrame(() => document.getElementById(tabId(returnTo))?.focus());
                }}
              >
                ← {!collapsed.value && returnLabel}
              </button>
            )}
          </div>
        )}
        <div class='explorer-floating-panel-alerts'>{alerts}</div>
        <div id={bodyId} ref={navigation?.body} class='explorer-floating-panel-body' hidden={collapsed.value}>
          {tabs.map((item) => (
            <div
              key={item.id}
              role='tabpanel'
              id={panelId(item.id)}
              aria-labelledby={tabId(item.id)}
              class='explorer-tab-panel'
              data-drawer-tab={item.id}
              hidden={item.id !== tab}
            >
              <DrawerDisclosureContext.Provider value={disclosureFor(item.id)}>
                {item.content}
              </DrawerDisclosureContext.Provider>
            </div>
          ))}
        </div>
      </aside>
      {zen && (
        <button
          ref={exitZen}
          type='button'
          class='explorer-zen-exit'
          onClick={onToggleZen}
          aria-label='Exit Zen mode'
        >
          Exit Zen
        </button>
      )}
      <div class='explorer-toast' aria-live='polite'>
        {toast}
      </div>
      {overlay}
    </main>
  );
}
