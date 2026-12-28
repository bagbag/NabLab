import { useEffect, useRef } from 'preact/hooks';

import { chamberSources, photonSlow, photonTarget } from '../model/cloud-chamber-scene';
import { chamberSize } from '../model/cloud-chamber-vapour';
import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import { gridLattice } from '../model/grid-field';
import { viewCssToWorld, viewWorldToCss, type ViewTransform } from '../model/view-transform';
import type { CloudChamberReading } from '../runtime/cloud-chamber-grid';
import type { MainController } from './main-controller';

import './cloud-chamber-instrument.css';

export const shownCloudChamber = (object: FieldObjectDefinition | undefined): GridFieldObject | undefined =>
  object?.kind === 'grid' && object.grid.solver === 'cloud-chamber' && object.appearance === 'cloud-chamber'
    ? object
    : undefined;

/** Milliseconds a press lasts at least: a frame takes only the last of what the hand did, so a quick tap would be lost. */
const shortest = 150;
const names = { paper: 'Paper', aluminium: 'Aluminium 5 mm', lead: 'Lead 20 mm' } as const;

/** The hand that puts the source in and moves it, and the names of what stands in the chamber. */
export function CloudChamberInstrument({
  controller,
  grid,
  reading: { source, plates, slow, sky },
  hand,
  view,
}: {
  controller: MainController;
  grid: GridFieldObject;
  reading: CloudChamberReading;
  /** Only the Hand puts things in: the other tools act on the picture beneath. */
  hand: boolean;
  view: ViewTransform;
}) {
  const press = useRef({ at: 0, end: 0 }),
    { i0, j0, nx, h } = gridLattice(grid.grid, grid.frame),
    perCm = (nx * h) / chamberSize[0],
    toCss = (x: number, y: number) =>
      viewWorldToCss(view, { x: (i0 - 0.5) * h + x * perCm, y: (j0 - 0.5) * h + y * perCm }),
    first = toCss(0, 0),
    last = toCss(chamberSize[0], chamberSize[1]);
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
      <span key={text} class='chamber-label' style={{ left: `${at.x}px`, top: `${at.y}px` }}>
        {text}
      </span>
    );
  };
  return (
    <>
      {hand && !source && label(chamberSize[0] / 2, chamberSize[1] / 2, 'Put the source here')}
      {source && label(source.x, source.y + 0.7, chamberSources[grid.grid.params.source].name)}
      {/* Under every fifth mark of the ruler on the brass frame. */}
      {[5, 10, 15].map((cm) => label(cm, chamberSize[1] + 1.35, `${cm} cm`))}
      {sky && label(3.2, 0.6, `Muons from the sky: ${sky.muons} in ${Math.ceil(sky.seconds)} s`)}
      {slow && label(chamberSize[0] - 3, 0.6, `Slow motion, ${1 / photonSlow.share} times slower`)}
      {plates.map((plate) =>
        label(
          plate.x,
          Math.min(chamberSize[1] - 0.5, plate.y + plate.length / 2 + 0.5),
          plate === photonTarget ? 'Lead 5 mm' : names[plate.material],
        ),
      )}
      {hand && (
        <div
          class='chamber-reach'
          data-chamber-reach
          style={{
            left: `${first.x}px`,
            top: `${first.y}px`,
            width: `${last.x - first.x}px`,
            height: `${last.y - first.y}px`,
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
    </>
  );
}
