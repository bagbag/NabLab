import { useSignal } from '@preact/signals';
import type { RefObject } from 'preact';
import { useEffect, useRef } from 'preact/hooks';

import { outputSliceCaption } from '../model/complex-field';
import { fieldRefKey, readsPhase, type FieldRef } from '../model/field-output';
import { activeView, drawnNumericReadings, policyOf } from '../model/field-workspace';
import { typeOf } from '../model/quantity';
import { onSheet } from '../model/view-tilt';
import { viewCssToWorld, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { phaselessFieldSessionOutputFor } from '../runtime/field-session';
import { formatSampleUnit, formatSampleValue } from '../visuals';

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
  quiet,
  labelOf,
  wipe,
}: {
  controller: MainController;
  surface: number;
  host: RefObject<HTMLDivElement | null>;
  view: ViewTransform | undefined;
  /** Nothing shows while a slingshot is pulled, whose speeds stand where the chip would, or over a cut through water. */
  quiet: boolean;
  labelOf: (ref: FieldRef) => string;
  wipe?: Readonly<{ letter: string; minX: number; maxX: number }>;
}) {
  const pointer = useSignal<ViewPoint | null>(null);
  const shown = activeView(controller.displayWorkspace, surface);
  const tool = controller.workspace.value.tool;
  const choices = shown ? drawnNumericReadings(shown, controller.outputAvailable) : [];
  const outputs = controller.committed.value?.outputs;
  const phaseUnavailable = (quantity: FieldRef) =>
    readsPhase(quantity) && phaselessFieldSessionOutputFor(outputs, quantity) !== undefined;
  const enabled =
    !quiet &&
    !!view &&
    // In an electron cloud the pointer is over a skin, not over the plane that is read.
    !view.camera.tilt?.cloud &&
    (tool === 'pan' || tool === 'inspect') &&
    shown?.look.frame?.readout === true &&
    choices.some((quantity) => !phaseUnavailable(quantity)) &&
    !controller.replacementPending.value;
  const minX = wipe?.minX ?? 0;
  const maxX = wipe?.maxX;
  const inside = (p: ViewPoint) => maxX === undefined || (maxX > minX && p.x >= minX && p.x <= maxX);
  const sync = useRef<(css: ViewPoint | null) => void>(undefined);
  sync.current = (css) => {
    if (!css || !inside(css)) {
      pointer.value = null;
      controller.stopWatchingCursor(surface);
      return;
    }
    if (!enabled) {
      controller.stopWatchingCursor(surface);
      return;
    }
    const bounds = host.current!.getBoundingClientRect(),
      world = viewCssToWorld(view, {
        x: (css.x * view.raster.cssWidth) / bounds.width,
        y: (css.y * view.raster.cssHeight) / bounds.height,
      });
    if (view.tilt && !onSheet(view, world)) {
      // Beside the tilted picture there is nothing to read.
      controller.stopWatchingCursor(surface);
      return;
    }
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
  // A stationary cursor still follows a camera, floating panel, output, tool or Layers change.
  const camera =
    view &&
    `${view.camera.x},${view.camera.y},${view.pixelsPerWorld},${view.center.x},${view.center.y},${view.raster.cssWidth},${JSON.stringify(view.camera.tilt)}`;
  useEffect(() => {
    if (pointer.peek()) {
      sync.current!(pointer.peek());
    }
  }, [camera, enabled, minX, maxX, JSON.stringify(choices.map(fieldRefKey))]);

  const at = pointer.value;
  if (!at || !inside(at)) {
    return null;
  }
  const reading = controller.cursorValue.value;
  const rows =
    enabled && shown && reading?.view === surface
      ? choices.map((quantity) => {
          const key = fieldRefKey(quantity);
          const value = phaseUnavailable(quantity) ? null : reading.values.get(key);
          const unit = controller.outputUnits(quantity);
          const threshold =
            typeOf(quantity) === 'angle'
              ? undefined
              : (controller.getQuantityControls(shown.id, quantity)?.level ??
                policyOf(shown, quantity).threshold);
          return { key, quantity, unit, threshold, value };
        })
      : [];
  const first = rows[0];
  const bounds = host.current!.getBoundingClientRect();
  const endX = maxX ?? bounds.width;
  const widthHint = rows.length > 1 ? 260 : 190;
  const showRows =
    rows.length > 0 &&
    (rows.length > 1 || first?.value != null || (tool === 'inspect' && first?.value === null)) &&
    (!wipe || endX - minX >= widthHint);
  if (wipe ? endX - minX < 25 : !showRows) {
    return null;
  }
  const firstSide =
    showRows && first?.value != null && first.threshold !== undefined
      ? first.value >= first.threshold
        ? 'above'
        : 'below'
      : undefined;
  const chipWidth = showRows ? widthHint : 25;
  const flipX = endX - at.x < chipWidth;
  const flipY = at.y > bounds.height - (21 * (showRows ? rows.length : 0) + (wipe ? 48 : 32));
  const left = at.x + offset;
  const right = at.x - offset;
  return (
    <div
      class='cursor-readout'
      aria-hidden='true'
      data-side={firstSide}
      data-value={showRows ? first?.value : undefined}
      data-wipe-view={wipe?.letter}
      style={{
        left: flipX ? undefined : `${wipe ? Math.min(left, endX - chipWidth) : left}px`,
        right: flipX ? `${bounds.width - (wipe ? Math.max(right, minX + chipWidth) : right)}px` : undefined,
        maxWidth: wipe ? `${endX - minX}px` : undefined,
        top: flipY ? undefined : `${at.y + offset}px`,
        bottom: flipY ? `${bounds.height - at.y + offset}px` : undefined,
      }}
    >
      {wipe && <span class='cursor-readout-view'>{wipe.letter}</span>}
      {showRows &&
        rows.map(({ key, quantity, value, unit, threshold }) => {
          const angle = typeOf(quantity) === 'angle';
          const side =
            value == null || angle || threshold === undefined
              ? undefined
              : value >= threshold
                ? 'above'
                : 'below';
          const caption =
            outputSliceCaption(controller.document.value.root, quantity.object) ??
            (unit && unit !== 'dimensionless' && unit !== 'radian' ? unit : undefined);
          return (
            <div key={key} data-side={side} data-reading={key} data-value={value}>
              {rows.length > 1 && <span>{labelOf(quantity)} · </span>}
              {value == null ? (
                rows.length > 1 ? (
                  'Unavailable'
                ) : (
                  'No value here'
                )
              ) : (
                <>
                  <strong>
                    {formatSampleValue(value, unit)}
                    {rows.length > 1 ? formatSampleUnit(unit) : angle ? ' rad' : ''}
                  </strong>
                  {!angle && threshold !== undefined && ` ${side} ${formatSampleValue(threshold, unit)}`}
                </>
              )}
              {rows.length === 1 && caption && <small> {caption}</small>}
            </div>
          );
        })}
    </div>
  );
}
