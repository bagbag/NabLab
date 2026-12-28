import { useEffect, useRef } from 'preact/hooks';

import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import { gridLattice } from '../model/grid-field';
import { plasticView } from '../model/plastic';
import { hangingWeights } from '../model/plastic-load';
import { viewCssToWorld, viewWorldToCss, type ViewTransform } from '../model/view-transform';
import type { PlasticReading } from '../runtime/plastic-grid';
import type { MainController } from './main-controller';

import './plastic-instrument.css';
import './sand-instrument.css';

export const shownPlastic = (object: FieldObjectDefinition | undefined): GridFieldObject | undefined =>
  object?.kind === 'grid' && object.grid.solver === 'plastic' && object.appearance === 'stressed-plastic'
    ? object
    : undefined;

/** The hand on a shape of clear plastic, and how hard it pulls. */
export function PlasticInstrument({
  controller,
  grid,
  reading: { force, most, waits, spare, presses, torn },
  hand,
  alone,
  view,
}: {
  controller: MainController;
  grid: GridFieldObject;
  reading: PlasticReading;
  /** Only the Hand pulls: the other tools act on the picture beneath. */
  hand: boolean;
  /** Without the workshop, where no weights are seen. */
  alone: boolean;
  view: ViewTransform;
}) {
  const holding = useRef(false),
    { i0, j0, nx, ny, h } = gridLattice(grid.grid, grid.frame),
    toCss = (x: number, y: number) =>
      viewWorldToCss(view, { x: (i0 - 0.5 + x * nx) * h, y: (j0 + ny - 0.5 - y * nx) * h }),
    low = toCss(0, 0),
    high = toCss(1, plasticView.ny / plasticView.nx),
    at = waits && toCss(waits.x, waits.y),
    cell = 1 / plasticView.nx,
    { bench, disc, high: tall, waits: stack } = { ...hangingWeights, ...hangingWeights.hanger },
    [from, to] = [
      toCss((stack - disc) * cell, bench * cell),
      toCss((stack + disc) * cell, (bench + tall * (spare ?? 0)) * cell),
    ];
  const hangOne = () => {
    controller.beginPropertyGesture('plastic-weights', 'Load');
    void controller
      .edit(
        [
          {
            kind: 'patch-grid-parameter',
            target: grid.id,
            parameter: 'weights',
            value: grid.grid.params.weights + 1,
          },
        ],
        `plastic-${grid.id}-weights`,
      )
      .catch(() => {
        // The controller reports edit refusal with the rest of the scene's errors.
      });
    controller.endPropertyGesture();
  };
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
      {/* The numbers of the steel rule up the frame's left side (fields/field-plastic-room.wgsl). */}
      {!alone &&
        [2, 4, 6, 8, 10, 12, 14].map((cm) => {
          const mark = toCss(17 * cell, (30 + cm * 10 * (plasticView.nx / plasticView.width)) * cell);
          return (
            <span key={cm} class='plastic-cm' style={{ left: `${mark.x}px`, top: `${mark.y}px` }}>
              {cm} cm
            </span>
          );
        })}
      {hand && !alone && !!spare && (
        <button
          type='button'
          class='plastic-weights'
          aria-label='Hang 50 g more on the hook'
          style={{
            left: `${from.x}px`,
            top: `${to.y}px`,
            width: `${to.x - from.x}px`,
            height: `${from.y - to.y}px`,
          }}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={hangOne}
        >
          <span>+ 50 g</span>
        </button>
      )}
      <div class='sand-load'>
        <span>
          {torn === 'weights'
            ? 'Torn: take less load, or thicker'
            : torn
              ? 'Torn off'
              : most
                ? 'The most it takes'
                : presses
                  ? 'Push'
                  : 'Pull'}
        </span>
        <output data-plastic-force>
          {force < 0.005 ? 0 : force.toFixed(force < 1 ? 2 : force < 10 ? 1 : 0)} N
        </output>
      </div>
    </>
  );
}
