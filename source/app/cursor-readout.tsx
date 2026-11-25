import { useSignal } from '@preact/signals';
import type { RefObject } from 'preact';
import { useEffect, useRef } from 'preact/hooks';

import { outputSliceCaption } from '../model/complex-field';
import { readsPhase } from '../model/field-output';
import { activeView, subjectPolicy } from '../model/field-workspace';
import { kindOf } from '../model/quantity';
import { viewCssToWorld, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { phaselessFieldSessionOutputFor } from '../runtime/field-session';
import { formatSampleValue } from '../visuals';

import './cursor-readout.css';
import type { MainController } from './main-controller';

/** The chip sits this far right of and below the cursor, flipping to the other side near the stage edge. */
const offset = 14;

/**
 * Momentary chip beside the cursor in Pan or Inspect: the shown output's value there, its side of the threshold
 * and its unit or slice (fx-n3qsh). It owns the pointer listeners, since the stage's own handlers only run
 * during a gesture; the read is the coordinator's `watchCursor`. Nothing here is saved or undoable.
 */
export function CursorReadout({
  controller,
  surface,
  host,
  view,
}: {
  controller: MainController;
  surface: number;
  host: RefObject<HTMLDivElement | null>;
  view: ViewTransform | undefined;
}) {
  const pointer = useSignal<ViewPoint | null>(null);
  const shown = activeView(controller.displayWorkspace, surface);
  const tool = controller.workspace.value.tool;
  const policy = shown && subjectPolicy(shown);
  const phaseUnavailable =
    shown !== undefined &&
    readsPhase(shown.subject) &&
    phaselessFieldSessionOutputFor(controller.committed.value?.outputs, shown.subject) !== undefined;
  const enabled =
    !!view &&
    (tool === 'pan' || tool === 'inspect') &&
    shown?.look.frame?.readout === true &&
    policy !== undefined &&
    !phaseUnavailable &&
    !controller.replacementPending.value;
  const sync = useRef<(css: ViewPoint | null) => void>(undefined);
  sync.current = (css) => {
    if (!css || !enabled) {
      controller.watchCursor(null);
      return;
    }
    const bounds = host.current!.getBoundingClientRect(),
      world = viewCssToWorld(view, {
        x: (css.x * view.raster.cssWidth) / bounds.width,
        y: (css.y * view.raster.cssHeight) / bounds.height,
      });
    controller.watchCursor({ view: surface, position: [world.x, world.y] });
  };
  useEffect(() => {
    const element = host.current!;
    const move = (event: PointerEvent) => {
      const bounds = element.getBoundingClientRect();
      pointer.value = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
      sync.current!(pointer.value);
    };
    const leave = () => {
      if (pointer.peek()) {
        pointer.value = null;
        sync.current!(null);
      }
    };
    element.addEventListener('pointermove', move);
    element.addEventListener('pointerleave', leave);
    return () => {
      element.removeEventListener('pointermove', move);
      element.removeEventListener('pointerleave', leave);
      leave();
    };
  }, [host, pointer]);
  // A stationary cursor still follows a camera, output, tool or Layers change.
  const camera = view && `${view.camera.x},${view.camera.y},${view.camera.zoom},${view.raster.cssWidth}`;
  useEffect(() => {
    if (pointer.peek()) {
      sync.current!(pointer.peek());
    }
  }, [camera, enabled, shown && kindOf(shown.subject) === 'scalar' && JSON.stringify(shown.subject)]);

  const at = pointer.value,
    reading = controller.cursorValue.value;
  if (
    !enabled ||
    !at ||
    reading?.view !== surface ||
    reading.value === null ||
    !Number.isFinite(reading.value)
  ) {
    return null;
  }
  const unit = controller.outputUnits(shown!.subject),
    caption =
      outputSliceCaption(controller.document.value.root, shown!.subject.object) ??
      (unit && unit !== 'dimensionless' ? unit : undefined),
    // The level the picture draws at (Breathe, Auto), else the stored threshold before the first capture.
    threshold = controller.getDisplayControls(shown!.id)?.level ?? policy!.threshold,
    side = reading.value >= threshold ? 'above' : 'below',
    bounds = host.current!.getBoundingClientRect(),
    flipX = at.x > bounds.width - 190,
    flipY = at.y > bounds.height - 56;
  return (
    <div
      class='cursor-readout'
      aria-hidden='true'
      data-side={side}
      data-value={reading.value}
      style={{
        left: flipX ? undefined : at.x + offset,
        right: flipX ? bounds.width - at.x + offset : undefined,
        top: flipY ? undefined : at.y + offset,
        bottom: flipY ? bounds.height - at.y + offset : undefined,
      }}
    >
      <strong>{formatSampleValue(reading.value, unit)}</strong> {side} {formatSampleValue(threshold, unit)}
      {caption && <small>{caption}</small>}
    </div>
  );
}
