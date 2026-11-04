import { useSignal } from '@preact/signals';
import { createContext, type ComponentChildren, type RefObject } from 'preact';
import { useId, useRef } from 'preact/hooks';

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

/**
 * The full-window stage with one collapsible floating panel. Collapsing hides the body instead of unmounting
 * it: unmounting would end property gestures and drop the panels' local drafts. Alerts stay outside the body
 * so a collapsed panel cannot hide an error.
 */
export function ExplorerShell({
  stage,
  alerts,
  children,
}: {
  stage: ComponentChildren;
  alerts?: ComponentChildren;
  children: ComponentChildren;
}) {
  const collapsed = useSignal(false);
  const panel = useRef<HTMLElement>(null);
  const bodyId = useId();
  return (
    <main class='main-explorer'>
      <section class='explorer-render-panel'>
        <ExplorerPanelContext.Provider value={panel}>{stage}</ExplorerPanelContext.Provider>
      </section>
      <aside
        ref={panel}
        data-collapsed={collapsed.value}
        class={`explorer-floating-panel${collapsed.value ? ' explorer-floating-panel--collapsed' : ''}`}
        aria-label='Field Explorer panel'
      >
        <header class='main-controls explorer-floating-panel-header'>
          <h1>Field Explorer</h1>
          <button
            type='button'
            aria-expanded={!collapsed.value}
            aria-controls={bodyId}
            onClick={() => {
              collapsed.value = !collapsed.value;
            }}
          >
            {collapsed.value ? 'Show panel' : 'Hide panel'}
          </button>
        </header>
        <div class='explorer-floating-panel-alerts'>{alerts}</div>
        <div id={bodyId} class='explorer-floating-panel-body' hidden={collapsed.value}>
          {children}
        </div>
      </aside>
    </main>
  );
}

/**
 * The X-ray section's Engine part: engine internals, and where the fx-re4.9 Detail and fx-z8g contour controls
 * mount. The X-ray toggle itself belongs to the phase 2 shell.
 */
export function XRayEngineSection({ children }: { children: ComponentChildren }) {
  return (
    <section class='explorer-panel' aria-label='X-ray'>
      <h2>X-ray</h2>
      <section aria-label='Engine'>
        <h3>Engine</h3>
        {children}
      </section>
    </section>
  );
}
