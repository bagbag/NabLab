import { useEffect, useRef } from 'preact/hooks';

import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import { gridLattice } from '../model/grid-field';
import { plasticView } from '../model/plastic';
import { viewCssToWorld, viewWorldToCss, type ViewTransform } from '../model/view-transform';
import type { PlasticReading } from '../runtime/plastic-grid';
import type { MainController } from './main-controller';

import './sand-instrument.css';

export const shownPlastic = (object: FieldObjectDefinition | undefined): GridFieldObject | undefined =>
  object?.kind === 'grid' && object.grid.solver === 'plastic' && object.appearance === 'stressed-plastic'
    ? object
    : undefined;

/** The hand on a shape of clear plastic, and how hard it pulls. */
export function PlasticInstrument({
  controller,
  grid,
  reading: { force, most, waits, presses, torn },
  hand,
  view,
}: {
  controller: MainController;
  grid: GridFieldObject;
  reading: PlasticReading;
  /** Only the Hand pulls: the other tools act on the picture beneath. */
  hand: boolean;
  view: ViewTransform;
}) {
  const holding = useRef(false),
    { i0, j0, nx, ny, h } = gridLattice(grid.grid, grid.frame),
    toCss = (x: number, y: number) =>
      viewWorldToCss(view, { x: (i0 - 0.5 + x * nx) * h, y: (j0 + ny - 0.5 - y * nx) * h }),
    low = toCss(0, 0),
    high = toCss(1, plasticView.ny / plasticView.nx),
    at = waits && toCss(waits.x, waits.y);
  const hold = (event: PointerEvent & { currentTarget: HTMLElement }, holds: boolean) => {
    const box = event.currentTarget.parentElement!.getBoundingClientRect(),
      { x, y } = viewCssToWorld(view, { x: event.clientX - box.left, y: event.clientY - box.top });
    controller.holdBall(grid.id, [x, y], holds);
    holding.current = holds;
  };
  useEffect(
    () => () => {
      if (holding.current) {
        controller.holdBall(grid.id, [0, 0], false);
      }
    },
    [controller, grid.id],
  );
  return (
    <>
      {hand && (
        <div
          class='sand-reach'
          data-plastic-reach
          style={{
            left: `${low.x}px`,
            top: `${high.y}px`,
            width: `${high.x - low.x}px`,
            height: `${low.y - high.y}px`,
          }}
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
            hold(event, true);
          }}
          onPointerMove={(event) => {
            if (event.currentTarget.hasPointerCapture(event.pointerId)) {
              event.stopPropagation();
              hold(event, true);
            }
          }}
          onLostPointerCapture={(event) => hold(event, false)}
        />
      )}
      {hand && at && (
        <span class='sand-grip' style={{ left: `${at.x}px`, top: `${at.y}px` }}>
          {waits.way[1] < -0.5 ? '↓' : '↑'} {presses ? 'Push' : 'Pull'}
        </span>
      )}
      <div class='sand-load'>
        <span>{torn ? 'Torn off' : most ? 'The most it takes' : presses ? 'Push' : 'Pull'}</span>
        <output data-plastic-force>
          {force < 0.005 ? 0 : force.toFixed(force < 1 ? 2 : force < 10 ? 1 : 0)} N
        </output>
      </div>
    </>
  );
}
