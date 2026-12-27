import { useEffect, useRef } from 'preact/hooks';

import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import { landToWorld, tornadoDrag, tornadoGround } from '../model/tornado';
import type { ViewPoint, ViewTransform } from '../model/view-transform';
import type { TornadoReading } from '../runtime/tornado-grid';
import type { MainController } from './main-controller';

import './tornado-instrument.css';
import './tree-instrument.css';

export const shownTornado = (object: FieldObjectDefinition | undefined): GridFieldObject | undefined =>
  object?.kind === 'grid' && object.grid.solver === 'tornado' && object.appearance === 'tornado'
    ? object
    : undefined;

/** Pointers that move less are a click, in CSS pixels. */
const clickReach = 4;

const where = (event: PointerEvent & { currentTarget: HTMLElement }): ViewPoint => {
  const box = event.currentTarget.getBoundingClientRect();
  return { x: event.clientX - box.left, y: event.clientY - box.top };
};

/** The hand that takes the storm along or lays something down, and how strong the wind is. */
export function TornadoInstrument({
  controller,
  grid,
  reading: { wind, foot, rises, place },
  surface,
  hand,
  view,
}: {
  controller: MainController;
  grid: GridFieldObject;
  reading: TornadoReading;
  surface: number;
  hand: boolean;
  view: ViewTransform;
}) {
  const from = useRef<{ css: ViewPoint; place: ViewPoint; moved: boolean } | undefined>(undefined),
    reaches = foot < 30;
  useEffect(() => () => controller.holdBall(grid.id, [0, 0], false), [controller, grid.id]);
  return (
    <>
      {hand && (
        <div
          class='tornado-reach'
          data-tornado-reach
          onPointerDown={(event) => {
            if (event.button || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
              return;
            }
            event.stopPropagation();
            if (!event.isPrimary) {
              return;
            }
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            from.current = { css: where(event), place, moved: false };
          }}
          onPointerMove={(event) => {
            const start = from.current;
            if (!start || !event.currentTarget.hasPointerCapture(event.pointerId)) {
              return;
            }
            event.stopPropagation();
            const css = where(event),
              moved = { x: css.x - start.css.x, y: css.y - start.css.y };
            start.moved ||= Math.hypot(moved.x, moved.y) >= clickReach;
            if (start.moved) {
              const { x, y } = landToWorld(tornadoDrag(view, start.place, moved));
              controller.holdBall(grid.id, [x, y], true);
            }
          }}
          onPointerUp={() => {
            const start = from.current;
            from.current = undefined;
            if (start && !start.moved) {
              const { x, y } = landToWorld(tornadoGround(view, start.css, place));
              controller.dropByClick(surface, [x, y]);
            }
          }}
          onPointerCancel={() => (from.current = undefined)}
        />
      )}
      {rises && (
        <div class='tree-state' data-tornado-state={reaches ? 'ground' : 'rises'}>
          <strong>{reaches ? 'Down on the ground' : 'Warm air rises'}</strong>
          <span>
            Strongest wind <output data-tornado-wind>{Math.round(3.6 * wind)} km/h</output>
          </span>
        </div>
      )}
    </>
  );
}
