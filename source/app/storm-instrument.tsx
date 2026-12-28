import { useSignal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';

import type { GridFieldObject } from '../model/field-document';
import {
  beamHeight,
  rainColours,
  rainDbz,
  rainHeard,
  rainKm,
  rainReach,
  rainRead,
  slantedKm,
  slantedPlace,
  windColours,
  windward,
} from '../model/rain';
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

/** Echoes below this are the receiver's noise and what is next to nothing, in dBZ. */
const faintest = 5;
/** Km from the storm's foot to both sides where the hand takes hold of it. */
const reach = 9;
const keyStep = 26;

/** The hand on the storm, what became of the town, and the key to the map (fields/field-storm.wgsl draws all else). */
export function StormInstrument({
  controller,
  grid,
  reading: { foot, note, outcome, echo },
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
    key = useRef<SVGSVGElement>(null),
    pointer = useSignal<ViewPoint | undefined>(undefined),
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
  useEffect(() => {
    // Whatever tool is on, and also while the hand holds the storm.
    const stage = key.current!.parentElement!,
      follow = (event: PointerEvent) => {
        const box = stage.getBoundingClientRect();
        pointer.value = { x: event.clientX - box.left, y: event.clientY - box.top };
      };
    stage.addEventListener('pointermove', follow, true);
    return () => stage.removeEventListener('pointermove', follow, true);
  }, [pointer]);
  return (
    <>
      <svg class='storm-rings' aria-hidden='true'>
        {[20, 40, rainReach].map((km) => {
          const { x, y } = toCss(km, 0);
          return (
            <text key={km} x={x} y={y - 6} text-anchor='middle'>
              {km} km
            </text>
          );
        })}
        {(
          [
            ['N', 0, -1],
            ['S', 0, 1],
            ['W', -1, 0],
          ] as const
        ).map(([name, east, south]) => {
          const { x, y } = toCss(east * (rainReach + 2.5), south * (rainReach + 2.5));
          return (
            <text key={name} x={x} y={y + 4} text-anchor='middle'>
              {name}
            </text>
          );
        })}
      </svg>
      {pointer.value && (
        <StormProbe
          at={pointer.value}
          km={slantedKm(frame, viewCssToWorld(view, pointer.value))}
          echo={echo}
          wind={wind}
          tilt={params.tilt}
          right={clear.right}
        />
      )}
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
        ref={key}
        class='storm-key'
        style={{
          left: `${clear.right - 12 - keyStep * colours.length}px`,
          top: `${clear.bottom - 82}px`,
        }}
        width={keyStep * colours.length}
        height={74}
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
        {!wind &&
          colours.map(([from], k) => (
            <text key={from} class='small' x={k * keyStep + 1} y={51}>
              {rainDbz(from).toFixed(0)}
            </text>
          ))}
        <text y={wind ? 37 : 36}>
          {wind ? 'Wind in m/s: green comes, red goes' : 'Rain in mm/h, from an echo in dBZ of'}
        </text>
        <text class='small' y={67}>
          Heights and town too large, 1 s is 1½ min
        </text>
      </svg>
    </>
  );
}

/** What the radar measured under the pointer, and where its beam is there. */
function StormProbe({
  at,
  km,
  echo,
  wind,
  tilt,
  right,
}: {
  at: ViewPoint;
  km: ViewPoint;
  echo?: Float32Array;
  wind: boolean;
  tilt: number;
  /** Where the land ends, in CSS pixels. */
  right: number;
}) {
  const far = Math.hypot(km.x, km.y);
  if (far > rainReach) {
    return null;
  }
  const heard = echo && rainHeard(echo, km),
    azimuth = (Math.round((Math.atan2(km.x, -km.y) * 180) / Math.PI) + 360) % 360,
    clear = heard && heard.dbz >= faintest;
  return (
    <div
      class='storm-probe'
      data-storm-probe={clear ? (wind ? heard.speed : heard.dbz).toFixed(1) : ''}
      style={{
        left: `${at.x}px`,
        top: `${at.y}px`,
        translate: at.x > right - 260 ? 'calc(-100% - 14px) 16px' : '16px 16px',
      }}
    >
      <strong>
        {!heard
          ? 'Not scanned yet'
          : !clear
            ? 'No echo'
            : wind
              ? `${heard.speed < 0 ? '−' : '+'}${Math.abs(heard.speed).toFixed(1)} m/s`
              : `${heard.dbz.toFixed(0)} dBZ`}
      </strong>
      {clear && !wind && <span>{rainRead(10 ** (heard.dbz / 10)).toPrecision(2)} mm/h</span>}
      <small>
        {far.toFixed(0)} km, {String(azimuth).padStart(3, '0')}°, beam{' '}
        {(beamHeight(far, tilt) / 1e3).toFixed(2)} km up
      </small>
    </div>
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
