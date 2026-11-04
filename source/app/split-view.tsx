import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';

import type { ArtContourMode, ViewBinding } from '../model/field-workspace';
import type { FieldSurfaceId } from '../runtime/field-session-protocol';
import type { MainController } from './main-controller';
import type { MainControlIntent } from './main-controls';

/** Which surfaces fill the stage: both side by side, or one of them full window. View state, never saved. */
export type SplitLayout = 'split' | 'a' | 'b';
export const sideLabels: Readonly<Record<FieldSurfaceId, 'A' | 'B'>> = { primary: 'A', comparison: 'B' };

/**
 * The layout while comparing; it returns to Split when the comparison goes away. F flips A and B in place
 * and takes Split to A.
 */
export function useSplitLayout(controller: MainController, comparing: boolean) {
  const stored = useSignal<SplitLayout>('split');
  useEffect(() => {
    if (!comparing) {
      stored.value = 'split';
    }
  }, [comparing, stored]);
  const layout: SplitLayout = comparing ? stored.value : 'split';
  // A side the layout hides stops rendering; its stage keeps the full-window size (CSS), so showing it is a draw, not a resize.
  useEffect(() => {
    controller.setViewVisible('primary', layout !== 'b');
    controller.setViewVisible('comparison', layout !== 'a');
  }, [controller, layout]);
  return {
    layout,
    /** Returns the side now shown. */
    flip(): 'A' | 'B' {
      stored.value = stored.peek() === 'a' ? 'b' : 'a';
      return stored.value === 'a' ? 'A' : 'B';
    },
    show(layout: SplitLayout) {
      stored.value = layout;
    },
  };
}

/** The A or B tag on a side, with that side's GPU total while profiling is on. */
export function SideTag({ controller, surface }: { controller: MainController; surface: FieldSurfaceId }) {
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
    <div class='explorer-side-tag' data-side={sideLabels[surface]}>
      {sideLabels[surface]}
      {measured && <span class='explorer-side-timing'> · {total.toFixed(2)} ms GPU</span>}
    </div>
  );
}

function ContourSelect({
  label,
  view,
  side,
  busy,
  onIntent,
}: {
  label: string;
  view: ViewBinding;
  side: FieldSurfaceId;
  busy: boolean;
  onIntent: (intent: MainControlIntent) => void;
}) {
  return (
    <label class='explorer-contour'>
      {label}
      <select
        value={view.kind === 'scalar' ? (view.contourMode ?? 'field') : 'field'}
        disabled={view.kind !== 'scalar' || busy}
        onChange={(event) =>
          onIntent({
            kind: 'art-contour-mode',
            mode: event.currentTarget.value as ArtContourMode,
            side,
          })
        }
      >
        <option value='field'>Field contours</option>
        <option value='marching-squares'>Marching squares</option>
      </select>
    </label>
  );
}

/**
 * The split view's X-ray controls: one contour mode per scalar side while comparing (a non-scalar side has
 * none), and the way back from a full-window side to Split.
 */
export function SplitViewControls({
  primary,
  comparison,
  layout,
  onLayout,
  busy,
  onIntent,
}: {
  primary: ViewBinding;
  comparison: ViewBinding | null;
  layout: SplitLayout;
  onLayout: (layout: SplitLayout) => void;
  busy: boolean;
  onIntent: (intent: MainControlIntent) => void;
}) {
  if (!comparison) {
    return <ContourSelect label='Contours' view={primary} side='primary' busy={busy} onIntent={onIntent} />;
  }
  return (
    <>
      {primary.kind === 'scalar' && (
        <ContourSelect label='Contours A' view={primary} side='primary' busy={busy} onIntent={onIntent} />
      )}
      {comparison.kind === 'scalar' && (
        <ContourSelect
          label='Contours B'
          view={comparison}
          side='comparison'
          busy={busy}
          onIntent={onIntent}
        />
      )}
      <div class='explorer-split-layout' role='group' aria-label='Split view'>
        <span role='status'>
          {layout === 'split' ? 'Showing A and B' : `Showing ${layout.toUpperCase()}`}
        </span>
        <button type='button' disabled={layout === 'split'} onClick={() => onLayout('split')}>
          Back to Split
        </button>
      </div>
    </>
  );
}
