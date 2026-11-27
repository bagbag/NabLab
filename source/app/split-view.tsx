import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';

import { removableView, viewLetter, type ArtContourMode, type WorkspaceView } from '../model/field-workspace';
import { kindOf } from '../model/quantity';
import type { FieldSurfaceId } from '../runtime/field-session';
import type { MainController } from './main-controller';
import type { MainControlIntent } from './main-controls';

/** Every view in the grid, or one view (by id) full window. Explorer state, never saved. */
export type ViewLayout = 'grid' | number;

/**
 * The stage layout. F shows the first selected view full window (A under All), then cycles through the views,
 * and the selection follows; a layout naming a view that is gone falls back to the grid.
 */
export function useViewLayout(controller: MainController, views: readonly WorkspaceView[]) {
  // The layout belongs to the set of views it was chosen for: after an Add or Remove it starts from the grid.
  // A scene load that sets carried views is a whole-view replacement too and starts from the grid (#view-shape).
  const stored = useSignal<{ ids: string; loads: number; layout: ViewLayout }>({
    ids: '',
    loads: 0,
    layout: 'grid',
  });
  const ids = views.map((view) => view.id);
  const key = ids.join(',');
  const loads = controller.carriedViewLoads.value;
  const current = stored.value.ids === key && stored.value.loads === loads;
  const chosen = current ? stored.value.layout : 'grid';
  const layout: ViewLayout = typeof chosen === 'number' && ids.includes(chosen) ? chosen : 'grid';
  useEffect(() => {
    if (!current) {
      stored.value = { ids: key, loads, layout: 'grid' };
    }
  }, [stored, key, loads, current]);
  // A view the layout hides stops rendering; its stage keeps the full-window size (CSS), so showing it is a draw, not a resize.
  useEffect(() => {
    for (const id of key.split(',').map(Number)) {
      controller.setViewVisible(id, layout === 'grid' || layout === id);
    }
  }, [controller, layout, key]);
  return {
    layout,
    /** Returns the letter of the view now shown. */
    cycle(): string {
      const next =
        layout === 'grid' ? controller.viewSelection[0] : ids[(ids.indexOf(layout) + 1) % ids.length];
      stored.value = { ids: key, loads, layout: next };
      controller.selectViews([next]);
      return viewLetter(ids.indexOf(next));
    },
    show(next: ViewLayout) {
      stored.value = { ids: key, loads, layout: next };
    },
  };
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
        if (event.ctrlKey || event.metaKey || event.shiftKey) {
          const next = selected.includes(view.id)
            ? selected.filter((id) => id !== view.id)
            : [...selected, view.id];
          if (next.length) {
            onSelect(next);
          }
        } else {
          onSelect([view.id]);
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
  onIntent,
}: {
  views: readonly WorkspaceView[];
  selected: readonly number[];
  busy: boolean;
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
}: {
  controller: MainController;
  surface: FieldSurfaceId;
  letter: string;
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
    <div class='explorer-side-tag' data-side={letter}>
      {letter}
      {measured && <span class='explorer-side-timing'> · {total.toFixed(2)} ms GPU</span>}
    </div>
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
  const index = layout === 'grid' ? -1 : views.findIndex((view) => view.id === layout);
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
