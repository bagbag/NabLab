import { useEffect, useRef, useState } from 'preact/hooks';

import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import { stirlingSlowdown, stirlingView } from '../model/stirling-scene';
import { viewCssToWorld, viewWorldToCss, type ViewTransform } from '../model/view-transform';
import { crankMiddle, type StirlingReading } from '../runtime/stirling-grid';
import type { MainController } from './main-controller';

import './stirling-instrument.css';

export const shownStirling = (object: FieldObjectDefinition | undefined): GridFieldObject | undefined =>
  object?.kind === 'grid' && object.grid.solver === 'stirling' && object.appearance === 'stirling-engine'
    ? object
    : undefined;

const watts = (value: number) => `${(Math.abs(value) < 0.05 ? 0 : value).toFixed(1)} W`,
  celsius = (kelvin: number) => `${Math.round(kelvin - 273.15)} °C`.replace('-', '−'),
  percent = (share: number) => `${(100 * share).toFixed(0)} %`;

/** Pressure against the volume of the air over the last turn: the area inside is the work of that turn. */
function Loop({ reading }: { reading: StirlingReading }) {
  const { loop, volume, pressure } = reading,
    all = [...loop, [volume, pressure] as const],
    // The scale moves in steps, so that the loop and not the frame seems to change.
    top = Math.max(1.5, Math.ceil(Math.max(...all.map(([, p]) => p / 1e5)) * 2) / 2),
    low = 160,
    high = 310,
    x = (v: number) => 30 + (190 * (v * 1e6 - low)) / (high - low),
    y = (p: number) => 112 - (102 * p) / 1e5 / top;
  return (
    <svg viewBox='0 0 230 138' role='img' aria-label='Pressure against volume over the last turn'>
      <path class='axes' d='M30 8V112H222' />
      <path class='room' d={`M30 ${y(101325)}H222`} />
      {[0, 0.5, 1, 1.5, 2, 2.5].map(
        (bar) =>
          bar <= top && (
            <text key={bar} x={26} y={y(bar * 1e5) + 3} text-anchor='end'>
              {bar}
            </text>
          ),
      )}
      {[200, 250, 300].map((v) => (
        <text key={v} x={x(v / 1e6)} y={123} text-anchor='middle'>
          {v}
        </text>
      ))}
      <text x={34} y={14}>
        bar
      </text>
      <text x={222} y={135} text-anchor='end'>
        cm³ of air
      </text>
      {loop.length > 0 && (
        <polygon
          class={reading.gas < 0 ? 'taken' : undefined}
          points={loop.map(([v, p]) => `${x(v).toFixed(1)},${y(p).toFixed(1)}`).join(' ')}
        />
      )}
      <circle cx={x(volume)} cy={y(pressure)} r='2.6' />
    </svg>
  );
}

/** What the air did with its heat over the last turn, and the most that any engine or cooler could do between its ends. */
function Balance({ reading }: { reading: StirlingReading }) {
  const { gas, left, right, hot, cold, turn } = reading,
    engine = gas > 0,
    warm = Math.max(hot, cold),
    cool = Math.min(hot, cold),
    // Heat comes from the warm end into an engine, and from the cold end into a cooler.
    taken = hot > cold === engine ? left : right,
    best = engine ? 1 - cool / warm : cool / (warm - cool);
  return (
    <>
      <span>Work in a turn</span>
      <output>{`${turn.toFixed(2)} J`}</output>
      <span>{`Heat from the ${taken === left ? 'left' : 'right'} end`}</span>
      <output data-stirling-heat>{watts(taken)}</output>
      <span>{engine ? 'Turned into work' : 'Heat moved for each joule'}</span>
      <output data-stirling-share>
        {turn === 0 || taken <= 0 ? '–' : engine ? percent(gas / taken) : `${(taken / -gas).toFixed(1)} J`}
      </output>
      <span>At most (Carnot)</span>
      <output data-stirling-carnot>
        {warm - cool < 1 ? '–' : engine ? percent(best) : best > 99 ? '> 99 J' : `${best.toFixed(1)} J`}
      </output>
    </>
  );
}

/** The hand on the wheel of a Stirling engine, how warm its ends are, and what it gives or takes. */
export function StirlingInstrument({
  controller,
  grid,
  reading,
  hand,
  view,
}: {
  controller: MainController;
  grid: GridFieldObject;
  reading: StirlingReading;
  /** Only the Hand turns: the other tools act on the picture beneath. */
  hand: boolean;
  view: ViewTransform;
}) {
  const holding = useRef(false),
    [open, setOpen] = useState(false),
    /** CSS pixels a millimetre, and where a place of the engine is. */
    scale = (view.pixelsPerWorld * grid.frame.size) / stirlingView.unit,
    middle = viewWorldToCss(view, grid.frame),
    place = (x: number, y: number) => ({
      left: `${middle.x + scale * (x - stirlingView.x)}px`,
      top: `${middle.y + scale * (y - stirlingView.y)}px`,
    }),
    radius = 118 * scale,
    { hot, cold, rpm } = reading,
    handed = Math.abs(reading.hand) > 0.05,
    // Which way it would run by itself.
    way = Math.abs(hot - cold) > 25 && Math.abs(rpm) < 20 ? Math.sign(hot - cold) : 0;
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
          class='stirling-wheel'
          data-stirling-wheel
          style={{
            ...place(crankMiddle.x, crankMiddle.y),
            width: `${2 * radius}px`,
            height: `${2 * radius}px`,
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
      {way !== 0 && (
        <svg
          class='stirling-mark stirling-way'
          style={{
            ...place(crankMiddle.x, crankMiddle.y),
            width: `${2.4 * radius}px`,
            height: `${2.4 * radius}px`,
          }}
          viewBox='-120 -120 240 240'
          aria-hidden
        >
          <path
            transform={way > 0 ? undefined : 'scale(-1 1)'}
            d='M-64 -88A109 109 0 0 1 64 -88M54 -100L64 -88L49 -84'
          />
        </svg>
      )}
      <span class='stirling-mark stirling-warmth' style={place(-8, -66)} data-stirling-left>
        {celsius(hot)}
      </span>
      <span class='stirling-mark stirling-warmth' style={place(140, -66)} data-stirling-right>
        {celsius(cold)}
      </span>
      <div class='stirling-power'>
        <span>Turns a minute</span>
        <output data-stirling-rpm>{Math.abs(Math.round(rpm))}</output>
        <span>{handed ? 'Power of your hand' : 'Power at the brake'}</span>
        <output data-stirling-watts>{watts(handed ? reading.hand : reading.brake)}</output>
        <button
          type='button'
          aria-expanded={open}
          onPointerDown={(event) => event.stopPropagation()}
          onPointerUp={(event) => event.stopPropagation()}
          onClick={() => setOpen(!open)}
        >
          Pressure and heat
        </button>
        {open && (
          <div class='stirling-more'>
            <Loop reading={reading} />
            <div>
              <Balance reading={reading} />
            </div>
          </div>
        )}
        <small>{`shown ${stirlingSlowdown} times slower`}</small>
      </div>
    </>
  );
}
