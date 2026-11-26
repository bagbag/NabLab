import { useSignal } from '@preact/signals';
import type { RefObject } from 'preact';
import { useEffect, useRef } from 'preact/hooks';

import { outputSliceCaption } from '../model/complex-field';
import { fieldRefKey, readsPhase, type FieldRef } from '../model/field-output';
import { activeView, drawnScalarReadings, policyOf } from '../model/field-workspace';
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
  labelOf,
}: {
  controller: MainController;
  surface: number;
  host: RefObject<HTMLDivElement | null>;
  view: ViewTransform | undefined;
  labelOf: (ref: FieldRef) => string;
}) {
  const pointer = useSignal<ViewPoint | null>(null);
  const shown = activeView(controller.displayWorkspace, surface);
  const tool = controller.workspace.value.tool;
  const choices = shown ? drawnScalarReadings(shown) : [];
  const outputs = controller.committed.value?.outputs;
  const phaseUnavailable = (quantity: FieldRef) =>
    readsPhase(quantity) && phaselessFieldSessionOutputFor(outputs, quantity) !== undefined;
  const enabled =
    !!view &&
    (tool === 'pan' || tool === 'inspect') &&
    shown?.look.frame?.readout === true &&
    choices.some((quantity) => !phaseUnavailable(quantity)) &&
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
  }, [camera, enabled, JSON.stringify(choices.map(fieldRefKey))]);

  const at = pointer.value;
  const reading = controller.cursorValue.value;
  if (!enabled || !at || !shown || reading?.view !== surface) {
    return null;
  }
  const rows = choices.map((quantity) => {
    const key = fieldRefKey(quantity);
    const value = phaseUnavailable(quantity) ? null : reading.values.get(key);
    const unit = controller.outputUnits(quantity);
    const threshold =
      controller.getQuantityControls(shown.id, quantity)?.level ?? policyOf(shown, quantity).threshold;
    return { key, quantity, unit, threshold, value };
  });
  const first = rows[0];
  const firstSide = first?.value != null ? (first.value >= first.threshold ? 'above' : 'below') : undefined;
  if (rows.length === 1 && first?.value == null) {
    return null;
  }
  const bounds = host.current!.getBoundingClientRect();
  const flipX = at.x > bounds.width - (rows.length > 1 ? 260 : 190);
  const flipY = at.y > bounds.height - (21 * rows.length + 32);
  return (
    <div
      class='cursor-readout'
      aria-hidden='true'
      data-side={firstSide}
      data-value={first?.value}
      style={{
        left: flipX ? undefined : at.x + offset,
        right: flipX ? bounds.width - at.x + offset : undefined,
        top: flipY ? undefined : at.y + offset,
        bottom: flipY ? bounds.height - at.y + offset : undefined,
      }}
    >
      {rows.map(({ key, quantity, value, unit, threshold }) => {
        const side = value == null ? undefined : value >= threshold ? 'above' : 'below';
        const caption =
          outputSliceCaption(controller.document.value.root, quantity.object) ??
          (unit && unit !== 'dimensionless' ? unit : undefined);
        return (
          <div key={key} data-side={side} data-reading={key} data-value={value}>
            {rows.length > 1 && <span>{labelOf(quantity)} · </span>}
            {value == null ? (
              'Unavailable'
            ) : (
              <>
                <strong>{formatSampleValue(value, unit)}</strong> {side} {formatSampleValue(threshold, unit)}
              </>
            )}
            {rows.length === 1 && caption && <small> {caption}</small>}
          </div>
        );
      })}
    </div>
  );
}
