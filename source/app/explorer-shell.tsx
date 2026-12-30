import { useSignal, type Signal } from '@preact/signals';
import { createContext, type ComponentChildren, type RefObject } from 'preact';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef } from 'preact/hooks';

import { SceneContext } from './control-fields';
import { DrawerDisclosureContext, useDrawerDisclosure } from './drawer-block';
import { DrawerFind } from './drawer-find';
import { Icon, type IconName } from './icon';
import type { ViewOcclusion } from './observe-view-raster';

/** The floating controls a stage has to stay clear of, read once the shell is mounted. */
export const StageOcclusionContext = createContext<(() => ViewOcclusion) | undefined>(undefined);

/** Free stage between the scene and the controls around it, in CSS pixels. */
const coverGapCss = 12;

/** What the controls cover of the stage; a hidden one, or one beside the stage as in the stacked layout, covers nothing. */
export function stageOcclusion({
  card,
  toolbar,
  transport,
  strip,
  side,
  desk,
}: Readonly<
  Record<'card' | 'toolbar' | 'transport' | 'strip' | 'side' | 'desk', HTMLElement>
>): ViewOcclusion {
  return {
    elements: [card, toolbar, transport, strip, side, desk],
    cover: (stage) => {
      const covered = (element: HTMLElement, depth: (rect: DOMRect) => number) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 0 &&
          rect.height > 0 &&
          rect.left < stage.right &&
          rect.right > stage.left &&
          rect.top < stage.bottom &&
          rect.bottom > stage.top
          ? depth(rect) + coverGapCss
          : 0;
      };
      const bottom = (element: HTMLElement) => covered(element, ({ top }) => stage.bottom - top);
      // With a desk the other controls stand in the picture's corners, which its scene may fill.
      const underDesk = bottom(desk);
      if (underDesk) {
        return { left: 0, right: 0, top: 0, bottom: underDesk };
      }
      const left = covered(card, ({ right }) => right - stage.left);
      // Playback is taller than the strip; it counts where it reaches past the card.
      const beyondCard = covered(transport, ({ right }) => right - stage.left) > left;
      return {
        left,
        right: covered(side, ({ left }) => stage.right - left),
        top: covered(toolbar, ({ bottom }) => bottom - stage.top),
        bottom: Math.max(bottom(strip), beyondCard ? bottom(transport) : 0),
      };
    },
  };
}

export type DrawerTab = Readonly<{
  id: string;
  label: string;
  icon: IconName;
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

/** The scene's name and the way to the others. */
export function SceneTitle({
  scene,
  browseButton,
  onBrowse,
  onShare,
  shareDisabled,
}: {
  scene: string;
  browseButton: RefObject<HTMLButtonElement | null>;
  onBrowse: () => void;
  onShare: () => void;
  shareDisabled: boolean;
}) {
  return (
    <div class='explorer-title'>
      <h1>NabLab</h1>
      <p class='explorer-title-scene'>{scene}</p>
      <div class='explorer-title-actions'>
        <button
          ref={browseButton}
          class='explorer-title-browse'
          type='button'
          aria-keyshortcuts='O'
          aria-haspopup='dialog'
          title='All scenes (O)'
          onClick={onBrowse}
        >
          <Icon name='scenes' />
          All scenes
        </button>
        <button
          class='explorer-title-share'
          type='button'
          aria-label='Share'
          title='Share a link to this scene as it is set up'
          disabled={shareDisabled}
          onClick={onShare}
        >
          <Icon name='share' />
        </button>
      </div>
    </div>
  );
}

/**
 * The full-window stage with the controls floating around it: the scene's own card at the left, tools at the top,
 * playback at the bottom, and at the right a rail that opens one panel at a time.
 * Closing the panel hides its body instead of unmounting it, and so does every inactive tab: unmounting would end
 * property gestures and drop the panels' local drafts. The card folds the same way. Alerts sit on the stage, so no
 * fold can hide an error. Below 901 px the parts stack in normal flow.
 */
export function ExplorerShell({
  stage,
  stageRef,
  scene,
  title,
  card,
  cardOpen,
  cardRef,
  onToggleCard,
  toolbar,
  toolRows,
  alerts,
  transport,
  strip,
  aboveStrip,
  desk,
  deskHead,
  legend,
  tabs,
  tab,
  onTab,
  navigation,
  scope,
  toast,
  overlay,
  collapsed,
  zen,
  onToggleZen,
}: {
  stage: ComponentChildren;
  stageRef: RefObject<HTMLElement | null>;
  /** The open scene, for controls that keep something between renders. */
  scene: string;
  title: ComponentChildren;
  /** The scene's controls; none leaves no card. */
  card?: ComponentChildren;
  cardOpen: boolean;
  cardRef: (element: HTMLElement | null) => void;
  onToggleCard: () => void;
  toolbar: ComponentChildren;
  /** What the active tool or a split adds under the toolbar. */
  toolRows?: ComponentChildren;
  alerts?: ComponentChildren;
  transport: ComponentChildren;
  strip: ComponentChildren;
  aboveStrip?: ComponentChildren;
  /** Every control and instrument of a scene that one drives, along the bottom; the rest makes room for it. */
  desk?: ComponentChildren;
  /** What belongs to it over the picture. */
  deskHead?: ComponentChildren;
  legend?: ComponentChildren;
  tabs: readonly DrawerTab[];
  tab: string;
  onTab: (id: string, scrollTop?: number) => void;
  navigation: ReturnType<typeof useDrawerNavigation>['drawer'];
  scope?: ComponentChildren;
  toast?: string | null;
  /** Modal content over the whole window (the shortcut sheet). */
  overlay?: ComponentChildren;
  /** Whether the panel beside the rail is closed. */
  collapsed: Signal<boolean>;
  /** Local presentation state; the stage and editing state stay mounted. */
  zen: boolean;
  onToggleZen: () => void;
}) {
  const cardSlot = useRef<HTMLDivElement>(null);
  const toolbarSlot = useRef<HTMLDivElement>(null);
  const transportSlot = useRef<HTMLDivElement>(null);
  const stripSlot = useRef<HTMLDivElement>(null);
  const side = useRef<HTMLElement>(null);
  const deskSlot = useRef<HTMLDivElement>(null);
  const zenButton = useRef<HTMLButtonElement>(null);
  const wasZen = useRef(zen);
  const bodyId = useId();
  const cardId = useId();
  const disclosureFor = useDrawerDisclosure();
  const returnTo = navigation.returnTo;
  const returnLabel = tabs.find(({ id }) => id === returnTo)?.label;
  const open = !collapsed.value;
  const tabId = (id: string) => `${bodyId}-tab-${id}`;
  const panelId = (id: string) => `${bodyId}-panel-${id}`;
  const occlusion = useCallback(
    () =>
      stageOcclusion({
        card: cardSlot.current!,
        toolbar: toolbarSlot.current!,
        transport: transportSlot.current!,
        strip: stripSlot.current!,
        side: side.current!,
        desk: deskSlot.current!,
      }),
    [],
  );
  // A tab switch or a close from outside the panel (a hotkey) can hide the focused control; focus would fall to the
  // page, so it moves to the tab's button instead. Runs before the browser drops focus from hidden content.
  useLayoutEffect(() => {
    const focused = document.activeElement;
    if (focused?.closest('[role=tabpanel][hidden], .explorer-floating-panel[hidden]')) {
      document.getElementById(tabId(tab))?.focus();
    }
  }, [tab, open]);
  useLayoutEffect(() => {
    if (zen !== wasZen.current) {
      wasZen.current = zen;
      zenButton.current?.focus();
    }
  }, [zen]);
  const moveTab = (event: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key] ?? 0;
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
      data-drawer={open ? 'open' : 'collapsed'}
      data-card={card && cardOpen ? 'open' : undefined}
      data-zen={zen || undefined}
      data-desk={!!desk || undefined}
    >
      <div class='explorer-left'>
        {title}
        {card && (
          <button
            type='button'
            class='explorer-card-toggle'
            aria-label={cardOpen ? 'Fold scene card' : 'Unfold scene card'}
            title={cardOpen ? 'Fold' : 'Scene controls'}
            aria-expanded={cardOpen}
            aria-controls={cardId}
            onClick={onToggleCard}
          >
            <Icon name={cardOpen ? 'fold' : 'unfold'} />
          </button>
        )}
        <div id={cardId} ref={cardSlot} class='explorer-card' hidden={!card || !cardOpen}>
          <div ref={cardRef} class='explorer-card-body'>
            <SceneContext.Provider value={scene}>{card}</SceneContext.Provider>
          </div>
        </div>
      </div>
      <div class='explorer-top'>
        <div ref={toolbarSlot} class='explorer-toolbar'>
          {toolbar}
        </div>
        <div class='explorer-tool-rows'>{toolRows}</div>
        <div class='main-controls explorer-alerts'>{alerts}</div>
      </div>
      <section ref={stageRef} class='explorer-render-panel' aria-label='Field stage' tabIndex={-1}>
        <StageOcclusionContext.Provider value={occlusion}>{stage}</StageOcclusionContext.Provider>
      </section>
      {deskHead}
      <div ref={deskSlot} class='main-controls explorer-desk' hidden={!desk}>
        {desk}
      </div>
      <div ref={transportSlot} class='explorer-transport-slot'>
        {transport}
      </div>
      <div class='explorer-bottom'>
        {aboveStrip}
        <div ref={stripSlot} class='explorer-strip'>
          {strip}
        </div>
      </div>
      <aside ref={side} class='explorer-side' aria-label='NabLab panel'>
        {legend && <div class='explorer-legend'>{legend}</div>}
        <div class='main-controls explorer-rail'>
          <div role='tablist' aria-label='Panel sections' aria-orientation='vertical' onKeyDown={moveTab}>
            {tabs.map((item) => {
              const active = open && item.id === tab;
              return (
                <button
                  key={item.id}
                  type='button'
                  role='tab'
                  aria-label={item.label}
                  id={tabId(item.id)}
                  aria-selected={active}
                  aria-controls={panelId(item.id)}
                  tabIndex={item.id === tab ? 0 : -1}
                  data-count={item.count || undefined}
                  onClick={() => {
                    if (!active) {
                      onTab(item.id);
                    }
                    collapsed.value = active;
                  }}
                >
                  <Icon name={item.icon} />
                  <span class='explorer-tab-name'>{item.label}</span>
                </button>
              );
            })}
          </div>
          <DrawerFind
            body={navigation.body}
            tab={tab}
            names={new Map(tabs.map(({ id, label }) => [id, label]))}
            choose={onTab}
            collapsed={collapsed}
            zen={zen}
          />
        </div>
        <div class='explorer-floating-panel' hidden={!open}>
          <header class='main-controls explorer-floating-panel-header'>
            <h2>{tabs.find(({ id }) => id === tab)?.label}</h2>
            <div class='explorer-drawer-context'>
              {scope}
              {returnTo && (
                <button
                  type='button'
                  aria-label={`Return to ${returnLabel}`}
                  class='explorer-drawer-return'
                  onClick={() => {
                    navigation.restore();
                    requestAnimationFrame(() => document.getElementById(tabId(returnTo))?.focus());
                  }}
                >
                  ← {returnLabel}
                </button>
              )}
            </div>
            <button
              type='button'
              class='explorer-collapse'
              aria-label='Hide panel'
              title='Hide panel ([)'
              onClick={() => {
                collapsed.value = true;
              }}
            >
              <Icon name='close' />
            </button>
          </header>
          <div id={bodyId} ref={navigation.body} class='explorer-floating-panel-body'>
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
                  <SceneContext.Provider value={scene}>{item.content}</SceneContext.Provider>
                </DrawerDisclosureContext.Provider>
              </div>
            ))}
          </div>
        </div>
      </aside>
      <button
        ref={zenButton}
        type='button'
        class='explorer-zen'
        aria-label={zen ? 'Show controls' : 'Hide controls'}
        aria-keyshortcuts='Z'
        title={zen ? 'Show controls (Z)' : 'Hide controls (Z)'}
        onClick={onToggleZen}
      >
        <Icon name='zen' />
      </button>
      <div class='explorer-toast' aria-live='polite'>
        {toast}
      </div>
      {overlay}
    </main>
  );
}
