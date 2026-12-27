import { useEffect } from 'preact/hooks';

import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import { gridLattice } from '../model/grid-field';
import { stringsSite } from '../model/strings-scene';
import { viewCssToWorld, viewWorldToCss, type ViewTransform } from '../model/view-transform';
import type { StringsReading } from '../runtime/strings-grid';
import type { MainController } from './main-controller';

import './strings-instrument.css';

export const shownStrings = (object: FieldObjectDefinition | undefined): GridFieldObject | undefined =>
  object?.kind === 'grid' && object.grid.solver === 'strings' && object.appearance === 'strings'
    ? object
    : undefined;

/** Metres of swinging that fill the bar. */
const full = 0.0025;
const names = ['Lower', 'Upper'] as const;

/** The hand on strings and bow, and how much each string swings. */
export function StringsInstrument({
  controller,
  grid,
  reading: { hertz, swings, lamp },
  hand,
  view,
}: {
  controller: MainController;
  grid: GridFieldObject;
  reading: StringsReading;
  /** Only the Hand plays: the other tools act on the picture beneath. */
  hand: boolean;
  view: ViewTransform;
}) {
  const { i0, j0, nx, ny, h } = gridLattice(grid.grid, grid.frame),
    perMetre = (nx * h) / stringsSite.width,
    toCss = (x: number, y: number) =>
      viewWorldToCss(view, {
        x: (i0 - 0.5 + nx / 2) * h + x * perMetre,
        y: (j0 - 0.5 + ny / 2) * h - y * perMetre,
      }),
    low = toCss(stringsSite.nut, -stringsSite.height / 2),
    high = toCss(stringsSite.bridge, stringsSite.height / 2);
  const hold = (event: PointerEvent & { currentTarget: HTMLElement }, holds: boolean) => {
    const box = event.currentTarget.parentElement!.getBoundingClientRect(),
      { x, y } = viewCssToWorld(view, { x: event.clientX - box.left, y: event.clientY - box.top });
    controller.holdBall(grid.id, [x, y], holds);
  };
  useEffect(() => () => controller.holdBall(grid.id, [0, 0], false), [controller, grid.id]);
  const beats = Math.abs(hertz[1] - hertz[0]);
  return (
    <>
      {hand && (
        <div
          class='strings-reach'
          data-strings-reach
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
      <div class='strings-state' data-strings-state>
        <dl>
          {([1, 0] as const).map((k) => (
            <div key={k} data-string={k} data-swings={swings[k] > 4e-5 || undefined}>
              <dt>
                {names[k]} <output>{hertz[k].toFixed(k ? 1 : 0)} Hz</output>
              </dt>
              <dd>
                <i style={{ width: `${Math.min(100, (100 * swings[k]) / full)}%` }} />
              </dd>
            </div>
          ))}
        </dl>
        <small>
          {beats < 0.05
            ? 'Same pitch: one wakes the other'
            : beats < 8
              ? `Together they beat ${beats.toFixed(1)} times a second`
              : lamp
                ? 'Seen as under a flashing lamp'
                : 'Seen as it swings, slowed'}
        </small>
      </div>
    </>
  );
}
