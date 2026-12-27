import { useSignal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';

import type { SkinView } from '../looks';
import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import { gridLattice } from '../model/grid-field';
import { sandView } from '../model/sand';
import { viewCssToWorld, viewWorldToCss, type ViewTransform } from '../model/view-transform';
import type { SandReading } from '../runtime/sand-grid';
import type { MainController } from './main-controller';

import './sand-instrument.css';

export const shownSand = (object: FieldObjectDefinition | undefined): GridFieldObject | undefined =>
  object?.kind === 'grid' && object.grid.solver === 'sand' && object.appearance === 'sand'
    ? object
    : undefined;

/** What the colours of a view say, from one end of its bar to the other. */
const legends: Readonly<Partial<Record<SkinView, readonly [name: string, from: string, to: string]>>> = {
  forces: ['Load', 'none', 'high'],
  movement: ['Speed', 'rests', 'fast'],
};
/** Milliseconds a press lasts at least: a frame takes only the last of what the hand did, so a quick tap would be lost. */
const shortest = 150;
const percent = (share: number) => `${Math.max(0, Math.round(100 * share))} %`;

/** The hand in the sand, on its plate or on its wall, and what the floor carries. */
export function SandInstrument({
  controller,
  grid,
  reading,
  shown,
  hand,
  view,
}: {
  controller: MainController;
  grid: GridFieldObject;
  reading: SandReading;
  shown: SkinView | undefined;
  /** Only the Hand pushes: the other tools act on the picture beneath. */
  hand: boolean;
  view: ViewTransform;
}) {
  const used = useSignal(false),
    press = useRef({ at: 0, end: 0 }),
    { place, floor, sides, plate, slide, waiting } = reading,
    pours = grid.grid.params.tool === 1,
    { i0, j0, nx, ny, h } = gridLattice(grid.grid, grid.frame),
    perMetre = (nx * h) / sandView.width,
    toCss = (x: number, y: number) =>
      viewWorldToCss(view, {
        x: (i0 - 0.5) * h + x * perMetre,
        y: (j0 + ny - 0.5) * h - (y + sandView.ground) * perMetre,
      }),
    low = toCss(0, -sandView.ground),
    high = toCss(sandView.width, sandView.height - sandView.ground),
    legend = shown && legends[shown];
  const hold = (event: PointerEvent & { currentTarget: HTMLElement }, holds: boolean) => {
    const box = event.currentTarget.parentElement!.getBoundingClientRect(),
      { x, y } = viewCssToWorld(view, { x: event.clientX - box.left, y: event.clientY - box.top });
    clearTimeout(press.current.end);
    if (holds) {
      controller.holdBall(grid.id, [x, y], true);
    } else {
      press.current.end = window.setTimeout(
        () => controller.holdBall(grid.id, [x, y], false),
        press.current.at + shortest - performance.now(),
      );
    }
  };
  useEffect(
    () => () => {
      clearTimeout(press.current.end);
      controller.holdBall(grid.id, [0, 0], false);
    },
    [controller, grid.id],
  );
  const label = (x: number, y: number, text: string) => {
    const at = toCss(x, y);
    return (
      <span class='sand-grip' style={{ left: `${at.x}px`, top: `${at.y}px` }}>
        {text}
      </span>
    );
  };
  return (
    <>
      {hand && place === 'box' && !pours && !used.value && (
        <>
          {label((5 + slide) / 2, plate + 1.2, 'Pull down')}
          {label(slide, 13.4, 'Push')}
        </>
      )}
      {hand && (
        <div
          class='sand-reach'
          data-sand-reach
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
            used.value = true;
            press.current.at = performance.now();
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
      <div class='sand-load'>
        {place !== 'heap' && (
          <>
            <span>Load on the floor</span>
            <output data-sand-floor>{percent(floor)}</output>
            <span>Load on the walls</span>
            <output data-sand-sides>{percent(sides)}</output>
          </>
        )}
        {pours && (
          <>
            <span>{waiting ? 'Grains to pour' : 'All poured. Refill for more.'}</span>
            <output data-sand-waiting>{waiting || ''}</output>
          </>
        )}
        {legend && (
          <div class='sand-legend' data-shown={shown}>
            <strong>{legend[0]}</strong>
            <span>{legend[1]}</span>
            <i />
            <span>{legend[2]}</span>
          </div>
        )}
      </div>
    </>
  );
}
