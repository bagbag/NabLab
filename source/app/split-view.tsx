import { useSignal } from '@preact/signals';
import type { RefObject } from 'preact';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';

import type { DesktopComparePair } from '../model/desktop-preset-catalogue';
import { removableView, viewLetter, type ArtContourMode, type WorkspaceView } from '../model/field-workspace';
import { kindOf } from '../model/quantity';
import type { FieldSurfaceId } from '../runtime/field-session';
import { ContextPopover } from './context-popover';
import type { MainController } from './main-controller';
import type { MainControlIntent } from './main-controls';

/** Stage presentation. The layout and its divider are explorer state, never saved. */
export type ViewLayout = 'grid' | 'wipe' | number;

export function useViewLayout(controller: MainController, views: readonly WorkspaceView[]) {
  // A changed set of views starts in Grid. A carried scene also starts in Grid even if its IDs match.
  const stored = useSignal<{ ids: string; loads: number; layout: ViewLayout; divider: number }>({
    ids: '',
    loads: 0,
    layout: 'grid',
    divider: 0.5,
  });
  const ids = views.map((view) => view.id);
  const key = ids.join(',');
  const loads = controller.carriedViewLoads.value;
  const current = stored.value.ids === key && stored.value.loads === loads;
  const chosen = current ? stored.value.layout : 'grid';
  const requestedDivider = current ? stored.value.divider : 0.5;
  const requestedLayout: ViewLayout =
    (chosen === 'wipe' && ids.length === 2) || (typeof chosen === 'number' && ids.includes(chosen))
      ? chosen
      : 'grid';
  const displayed = useSignal<
    { ids: string; loads: number; layout: ViewLayout; divider: number } | undefined
  >(undefined);
  const pending = useSignal<
    | {
        ids: string;
        loads: number;
        layout: ViewLayout;
        divider: number;
        revisions: readonly (readonly [number, number])[];
        conceal: boolean;
      }
    | undefined
  >(undefined);
  const shown = displayed.value?.ids === key && displayed.value.loads === loads ? displayed.value : undefined;
  const waiting = pending.value;
  // Every drawn frame replaces this map, so follow it only while a layout waits for its panes to draw.
  const presented = waiting && controller.presentedScenes.value;
  const holdWipe = requestedLayout === 'wipe' && shown?.layout === 'wipe';
  const divider = holdWipe ? shown.divider : requestedDivider;
  const layout: ViewLayout = holdWipe ? shown.layout : requestedLayout;
  const covered = (target: ViewLayout, targetDivider: number, id: number) =>
    target === 'wipe' &&
    ids.length === 2 &&
    ((targetDivider === 0 && id === ids[0]) || (targetDivider === 1 && id === ids[1]));
  const visible = (target: ViewLayout, id: number) => typeof target !== 'number' || target === id;
  const show = (next: ViewLayout) => {
    if (next !== 'wipe' || ids.length === 2) {
      stored.value = { ids: key, loads, layout: next, divider: requestedDivider };
    }
  };
  useEffect(() => {
    if (!current) {
      stored.value = { ids: key, loads, layout: 'grid', divider: 0.5 };
    }
  }, [stored, key, loads, current]);
  useLayoutEffect(() => {
    const next = { ids: key, loads, layout: requestedLayout, divider: requestedDivider };
    const old = shown ?? next;
    const prior = pending.value;
    if (
      prior &&
      prior.ids === key &&
      prior.loads === loads &&
      prior.layout === next.layout &&
      prior.divider === next.divider
    ) {
      const effective = next.layout === 'wipe' ? old : next;
      for (const id of ids) {
        controller.setViewVisible(id, visible(effective.layout, id) || visible(next.layout, id));
        controller.setViewCoverage(
          id,
          covered(next.layout, next.divider, id),
          covered(effective.layout, effective.divider, id),
        );
      }
      return;
    }
    const revisions: [number, number][] = [];
    for (const id of ids) {
      const pendingExposure = prior?.conceal && prior.revisions.some(([pendingId]) => pendingId === id);
      const newlyExposed =
        (covered(old.layout, old.divider, id) &&
          !covered(next.layout, next.divider, id) &&
          visible(next.layout, id)) ||
        (pendingExposure && visible(next.layout, id) && !covered(next.layout, next.divider, id));
      const rasterLayout = next.layout === 'wipe' ? old : next;
      controller.setViewVisible(id, visible(rasterLayout.layout, id) || visible(next.layout, id));
      controller.setViewCoverage(
        id,
        covered(next.layout, next.divider, id),
        covered(old.layout, old.divider, id),
      );
      if (newlyExposed) {
        revisions.push([id, controller.synchronizeViewRaster(id)]);
      }
    }
    const waiting = revisions.filter(([id, revision]) => !submittedCurrent(id, revision));
    const conceal = (old.layout === 'wipe' && next.layout !== 'wipe') || !!prior?.conceal;
    if (waiting.length) {
      pending.value = { ...next, revisions: waiting, conceal };
      if (conceal) {
        displayed.value = next;
      }
    } else {
      pending.value = undefined;
      displayed.value = next;
    }
  }, [
    controller,
    key,
    loads,
    requestedLayout,
    requestedDivider,
    shown?.layout,
    shown?.divider,
    pending.value,
  ]);
  function submittedCurrent(id: number, revision: number) {
    return (controller.presentedScenes.peek().get(id)?.submitted.revision ?? -1) >= revision;
  }
  useEffect(() => {
    const candidate = pending.value;
    if (!candidate || candidate.ids !== key || candidate.loads !== loads) {
      return;
    }
    const revisions = candidate.revisions.map(
      ([id, revision]) => [id, Math.max(revision, controller.synchronizeViewRaster(id))] as const,
    );
    if (revisions.some(([, revision], index) => revision !== candidate.revisions[index][1])) {
      pending.value = { ...candidate, revisions };
      return;
    }
    if (revisions.every(([id, revision]) => submittedCurrent(id, revision))) {
      displayed.value = {
        ids: candidate.ids,
        loads: candidate.loads,
        layout: candidate.layout,
        divider: candidate.divider,
      };
      pending.value = undefined;
    }
  }, [controller, key, loads, presented, pending.value]);
  return {
    layout,
    divider,
    awaiting: waiting?.conceal ? new Set(waiting.revisions.map(([id]) => id)) : new Set<number>(),
    setDivider(next: number) {
      stored.value = { ids: key, loads, layout: requestedLayout, divider: Math.max(0, Math.min(next, 1)) };
    },
    toggleWipe(): boolean {
      if (ids.length !== 2) {
        return false;
      }
      show(layout === 'wipe' ? 'grid' : 'wipe');
      return true;
    },
    cycle(): string {
      const next =
        typeof layout === 'number'
          ? ids[(ids.indexOf(layout) + 1) % ids.length]
          : controller.viewSelection[0];
      show(next);
      controller.selectViews([next]);
      return viewLetter(ids.indexOf(next));
    },
    show,
  };
}

export function WipeDivider({
  divider,
  change,
  button,
  onTrackResize,
}: {
  divider: number;
  change: (value: number) => void;
  button: RefObject<HTMLButtonElement | null>;
  onTrackResize: (width: number) => void;
}) {
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointer: number; clientX: number; divider: number } | undefined>(undefined);
  useLayoutEffect(() => {
    const element = track.current!;
    const update = () => onTrackResize(element.getBoundingClientRect().width);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [onTrackResize]);
  const percent = Math.round(divider * 100);
  return (
    <div ref={track} class='explorer-wipe-track'>
      <button
        type='button'
        role='slider'
        ref={button}
        class='explorer-wipe-divider'
        aria-label='Wipe divider'
        aria-orientation='horizontal'
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={`${percent}% View A`}
        onPointerDown={(event) => {
          if (event.button === 0 && event.isPrimary) {
            event.currentTarget.focus({ preventScroll: true });
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { pointer: event.pointerId, clientX: event.clientX, divider };
          }
        }}
        onPointerMove={(event) => {
          const start = drag.current;
          const width = track.current?.getBoundingClientRect().width;
          if (start && width && start.pointer === event.pointerId) {
            change(start.divider + (event.clientX - start.clientX) / width);
          }
        }}
        onLostPointerCapture={() => (drag.current = undefined)}
        onKeyDown={(event) => {
          let next: number;
          switch (event.key) {
            case 'ArrowLeft':
            case 'ArrowDown':
              next = divider - 0.01;
              break;
            case 'ArrowRight':
            case 'ArrowUp':
              next = divider + 0.01;
              break;
            case 'Home':
              next = 0;
              break;
            case 'End':
              next = 1;
              break;
            default:
              return;
          }
          event.preventDefault();
          change(next);
        }}
      >
        <span aria-hidden='true'>⇔</span>
      </button>
    </div>
  );
}

function pickView(
  id: number,
  selected: readonly number[],
  extend: boolean,
  onSelect: (views: readonly number[]) => void,
) {
  const next = !extend
    ? [id]
    : selected.includes(id)
      ? selected.filter((candidate) => candidate !== id)
      : [...selected, id];
  if (next.length) {
    onSelect(next);
  }
}

/** One entry per view plus All (fx-7h8); Ctrl- or Shift-click adds or removes a view (fx-2i5be). Hidden with one view. */
export function ViewSelector({
  views,
  selected,
  onSelect,
}: {
  views: readonly WorkspaceView[];
  selected: readonly number[];
  onSelect: (views: readonly number[]) => void;
}) {
  if (views.length < 2) {
    return null;
  }
  const all = views.every((view) => selected.includes(view.id));
  const chips = views.map((view, index) => (
    <button
      key={view.id}
      type='button'
      aria-pressed={selected.includes(view.id) && !all}
      onClick={(event) => {
        const extend = event.ctrlKey || event.metaKey || event.shiftKey;
        pickView(view.id, selected, extend, onSelect);
        if (!extend) {
          const more = event.currentTarget.closest('details');
          if (more) {
            more.open = false;
            more.querySelector('summary')?.focus();
          }
        }
      }}
    >
      {viewLetter(index)}
    </button>
  ));
  const overflow = views.length > 4;
  return (
    <div class='main-controls explorer-view-selector' role='group' aria-label='Edit views'>
      {overflow ? chips.slice(0, 3) : chips}
      {overflow && (
        <details
          class='explorer-more-views'
          onToggle={(event) => {
            if (event.currentTarget.open) {
              event.currentTarget.querySelector('button')?.focus();
            }
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && event.currentTarget.open) {
              event.stopPropagation();
              event.currentTarget.open = false;
              event.currentTarget.querySelector('summary')?.focus();
            }
          }}
        >
          <summary aria-label={`Show ${views.length - 3} more views`}>+{views.length - 3} ▾</summary>
          <div class='mc-buttons'>{chips.slice(3)}</div>
        </details>
      )}
      <button type='button' aria-pressed={all} onClick={() => onSelect(views.map((view) => view.id))}>
        All
      </button>
    </div>
  );
}

/** Add and Remove, shown with any number of views (the selector beside them hides with one). */
export function ViewActions({
  views,
  selected,
  busy,
  tool,
  comparePairs,
  onCompare,
  onIntent,
}: {
  views: readonly WorkspaceView[];
  selected: readonly number[];
  busy: boolean;
  tool: string;
  comparePairs?: () => readonly DesktopComparePair[];
  onCompare: (id: string) => boolean;
  onIntent: (intent: MainControlIntent) => void;
}) {
  const removable = removableView(views, selected) !== undefined;
  return (
    <div class='main-controls explorer-view-actions' role='group' aria-label='Views'>
      {views.length === 1 && (
        <span class='explorer-only-view' title='View A'>
          A
        </span>
      )}
      <button
        type='button'
        aria-label='Add view'
        data-view-command='+ View'
        disabled={busy}
        onClick={() => onIntent({ kind: 'add-view' })}
      >
        <span>Add view</span>
      </button>
      {comparePairs && (
        <ContextPopover label='Compare views' anchor='▾' tool={tool} mountOnOpen>
          <CompareChoices choices={comparePairs} onCompare={onCompare} busy={busy} />
        </ContextPopover>
      )}
      <button
        type='button'
        aria-label='Remove view'
        data-view-command='−'
        disabled={busy || !removable}
        title={removable ? undefined : 'Select one view; the last view stays.'}
        onClick={() => onIntent({ kind: 'remove-view' })}
      >
        <span>Remove view</span>
      </button>
    </div>
  );
}

function CompareChoices({
  choices,
  onCompare,
  busy,
}: {
  choices: () => readonly DesktopComparePair[];
  onCompare: (id: string) => boolean;
  busy: boolean;
}) {
  const pairs = choices();
  return pairs.length ? (
    <div class='explorer-compare-choices'>
      {pairs.map(({ id, label, why }) => (
        <button
          type='button'
          key={id}
          disabled={busy}
          onClick={(event) => {
            if (onCompare(id)) {
              event.currentTarget.closest<HTMLElement>('[popover]')?.hidePopover();
            }
          }}
        >
          <strong>{label}</strong>
          <span>{why}</span>
        </button>
      ))}
    </div>
  ) : (
    <span>No compare pair is available for the current view selection.</span>
  );
}

export function StageLayoutActions({
  count,
  layout,
  show,
  full,
  busy,
}: {
  count: number;
  layout: ViewLayout;
  show: (layout: ViewLayout) => void;
  full: () => void;
  busy: boolean;
}) {
  return count > 1 ? (
    <div class='main-controls explorer-stage-layout' role='group' aria-label='Stage layout'>
      <button type='button' aria-pressed={layout === 'grid'} disabled={busy} onClick={() => show('grid')}>
        Grid
      </button>
      <button
        type='button'
        aria-pressed={layout === 'wipe'}
        aria-keyshortcuts='W'
        title={count === 2 ? 'Compare two views (W)' : 'Wipe needs exactly two views'}
        disabled={busy || count !== 2}
        onClick={() => show('wipe')}
      >
        Wipe
      </button>
      <button
        type='button'
        aria-pressed={typeof layout === 'number'}
        aria-keyshortcuts='F'
        disabled={busy}
        onClick={full}
      >
        Full
      </button>
    </div>
  ) : null;
}

/** Columns and rows of the near-square grid that holds `count` views (fx-46o). */
export function viewGridShape(count: number): Readonly<{ columns: number; rows: number }> {
  const columns = Math.ceil(Math.sqrt(count));
  return { columns, rows: Math.ceil(count / columns) };
}

/** The letter tag on a view, with that view's GPU total while profiling is on. */
export function SideTag({
  controller,
  surface,
  letter,
  selection,
  onSelect,
}: {
  controller: MainController;
  surface: FieldSurfaceId;
  letter: string;
  selection: readonly number[];
  onSelect: (views: readonly number[]) => void;
}) {
  const profiling = controller.gpuProfiling.value;
  let total = 0,
    measured = false;
  if (profiling) {
    for (const [label, pass] of controller.gpuPassTimings.value) {
      if (label.startsWith('view.') && label.endsWith(`.${surface}`)) {
        total += pass.milliseconds;
        measured = true;
      }
    }
  }
  return (
    <button
      class='explorer-side-tag'
      type='button'
      data-side={letter}
      aria-label={`Select view ${letter}`}
      aria-pressed={selection.includes(surface)}
      onPointerDown={(event) => event.stopPropagation()}
      onDblClick={(event) => event.stopPropagation()}
      onClick={(event) => {
        pickView(surface, selection, event.ctrlKey || event.metaKey || event.shiftKey, onSelect);
      }}
    >
      {letter}
      {measured && <span class='explorer-side-timing'> · {total.toFixed(2)} ms GPU</span>}
    </button>
  );
}

/**
 * The X-ray tab's view controls: the selected views' contour mode (the first selected scalar view shows it),
 * and the way back from a full-window view to the grid.
 */
export function SplitViewControls({
  views,
  selected,
  layout,
  onLayout,
  busy,
  onIntent,
}: {
  views: readonly WorkspaceView[];
  selected: readonly number[];
  layout: ViewLayout;
  onLayout: (layout: ViewLayout) => void;
  busy: boolean;
  onIntent: (intent: MainControlIntent) => void;
}) {
  const shown = views.find((view) => selected.includes(view.id) && kindOf(view.subject) === 'scalar');
  const index = typeof layout === 'number' ? views.findIndex((view) => view.id === layout) : -1;
  return (
    <>
      <label class='explorer-contour'>
        Contours
        <select
          value={shown?.contourMode ?? 'field'}
          disabled={!shown || busy}
          onChange={(event) =>
            onIntent({
              kind: 'art-contour-mode',
              views: selected,
              mode: event.currentTarget.value as ArtContourMode,
            })
          }
        >
          <option value='field'>Field contours</option>
          <option value='marching-squares'>Marching squares</option>
        </select>
      </label>
      {views.length > 1 && (
        <div class='explorer-split-layout' role='group' aria-label='View layout'>
          <span role='status'>
            {index >= 0
              ? `Showing ${viewLetter(index)}`
              : layout === 'wipe'
                ? 'Comparing A and B with Wipe'
                : views.length === 2
                  ? 'Showing A and B'
                  : `Showing all ${views.length} views`}
          </span>
          <button type='button' disabled={layout === 'grid'} onClick={() => onLayout('grid')}>
            Back to grid
          </button>
        </div>
      )}
    </>
  );
}
