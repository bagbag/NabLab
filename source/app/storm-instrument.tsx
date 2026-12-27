import { useEffect, useRef } from 'preact/hooks';

import type { GridFieldObject } from '../model/field-document';
import { rainColours, rainKm, slantedPlace, windColours, windward } from '../model/rain';
import { stormTown } from '../model/rain-storm';
import {
  clearEdges,
  viewCssToWorld,
  viewWorldToCss,
  type ViewPoint,
  type ViewTransform,
} from '../model/view-transform';
import type { StormReading } from '../runtime/rain-storm';
import type { MainController } from './main-controller';
import { RainClose } from './rain-instrument';
import { RainSide } from './rain-side';

import './sand-instrument.css';
import './storm-instrument.css';

/** Km from the storm's foot to both sides where the hand takes hold of it. */
const reach = 9;
const keyStep = 26;

/** The hand on the storm, what became of the town, and the key to the map (fields/field-storm.wgsl draws all else). */
export function StormInstrument({
  controller,
  grid,
  reading: { foot, note, outcome },
  close,
  inside,
  hand,
  view,
}: {
  controller: MainController;
  grid: GridFieldObject;
  reading: StormReading;
  /** Whether the window with single drops is open, and where the rain is that they are in. */
  close: boolean;
  inside?: ViewPoint;
  /** Only the Hand takes hold: the other tools act on the picture beneath. */
  hand: boolean;
  view: ViewTransform;
}) {
  const holding = useRef(false),
    { frame } = grid,
    { params } = grid.grid,
    clear = clearEdges(view.raster),
    wind = !!params.show,
    colours = wind ? windColours : rainColours,
    toCss = (east: number, south: number) => viewWorldToCss(view, slantedPlace(frame, { x: east, y: south })),
    // East is towards us and south is left.
    [low, high] = [toCss(foot.x + reach, foot.y + reach), toCss(foot.x - reach, foot.y - reach)],
    town = toCss(stormTown.east + 11, stormTown.south),
    words = outcome ?? note;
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
          data-storm-reach
          style={{
            left: `${low.x}px`,
            top: `${high.y}px`,
            width: `${high.x - low.x}px`,
            height: `${low.y - high.y}px`,
            borderRadius: '50%',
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
      {close && <RainClose view={view} right={clear.right} inside={inside} />}
      {!!params.side && !close && <RainSide view={view} right={clear.right} params={params} />}
      {wind && params.wind > 0 && <StormWind from={toCss(-30, 40)} speed={params.wind} to={toCss} />}
      {words && (
        <div
          class='storm-words'
          style={{ left: `${town.x}px`, top: `${town.y}px` }}
          role='status'
          // The view would take the press for a drag.
          onPointerDown={(event) => event.stopPropagation()}
        >
          <span>{words}</span>
          {outcome && (
            <button type='button' onClick={() => controller.triggerGrid(grid.id, 'next')}>
              Next storm
            </button>
          )}
        </div>
      )}
      <svg
        class='storm-key'
        style={{
          left: `${clear.right - 12 - keyStep * colours.length}px`,
          top: `${clear.bottom - 66}px`,
        }}
        width={keyStep * colours.length}
        height={58}
        role='img'
        aria-label={wind ? 'Colours of the wind' : 'Colours of the rain'}
      >
        {colours.map(([from, colour], k) => (
          <g key={from} transform={`translate(${k * keyStep} 0)`}>
            <rect width={keyStep + 0.5} height={7} fill={colour} />
            <text x={k || !wind ? 1 : 0} y={21}>
              {k || !wind ? from : ''}
            </text>
          </g>
        ))}
        <text y={37}>{wind ? 'Wind in m/s: green comes, red goes' : 'Rain in mm an hour'}</text>
        <text class='small' y={52}>
          Heights and town too large, 1 s is 1½ min
        </text>
      </svg>
    </>
  );
}

/** An arrow on the land that says how the wind truly blows, the longer the stronger. */
function StormWind({
  from,
  speed,
  to,
}: {
  from: ViewPoint;
  speed: number;
  to: (east: number, south: number) => ViewPoint;
}) {
  const start = to(0, 0),
    ahead = to(windward[0] * rainKm, windward[1] * rainKm),
    turn = (Math.atan2(ahead.y - start.y, ahead.x - start.x) * 180) / Math.PI,
    long = 26 + 3 * speed;
  return (
    <svg class='rain-lines rain-wind' role='img' aria-label='The true wind'>
      <g transform={`translate(${from.x} ${from.y})`}>
        <path transform={`rotate(${turn})`} d={`M0 0H${long}m-10-7l10 7l-10 7`} />
        <text y={-12} text-anchor='middle'>
          Wind
        </text>
      </g>
    </svg>
  );
}
