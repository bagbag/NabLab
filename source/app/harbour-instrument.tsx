import { useSignal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';

import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import { waveMetres, wavePeriod } from '../model/harbour';
import { brightestEcho } from '../model/harbour-glow';
import { bayPlace } from '../model/harbour-scene';
import { farthestAim, radarReach } from '../model/radar';
import { viewCssToWorld, viewWorldToCss, type ViewTransform } from '../model/view-transform';
import type { HarbourReading } from '../runtime/harbour-grid';
import type { RadarFelt } from '../runtime/radar-grid';
import type { MainController } from './main-controller';

import './harbour-instrument.css';

export const shownHarbour = (object: FieldObjectDefinition | undefined): GridFieldObject | undefined =>
  object?.kind === 'grid' && object.grid.solver === 'radar' && object.appearance === 'harbour'
    ? object
    : undefined;

const degree = Math.PI / 180,
  /** Waves from the antenna to each ring, and degrees between two marks on the outer one. */
  rings = [10, 20, 30, 40, 50],
  outer = rings.at(-1)!,
  marks = Array.from({ length: 13 }, (_, k) => (k - 6) * 10),
  /** Straight ahead is north. */
  bearing = (degrees: number) => `${String((Math.round(degrees) + 360) % 360).padStart(3, '0')}°`,
  metres = (waves: number) => `${(waves * waveMetres).toFixed(0)} m`;

/** Rings of equal distance and bearings over the bay, the last pulse's way, and where its brightest echo came from. */
function RangeRings({
  middle: { x, y },
  wave,
  radar,
}: {
  middle: Readonly<{ x: number; y: number }>;
  /** Pixels a wave. */
  wave: number;
  radar: HarbourReading['radar'];
}) {
  const at = (far: number, aim: number) =>
      `${(x + far * wave * Math.sin(aim)).toFixed(1)} ${(y - far * wave * Math.cos(aim)).toFixed(1)}`,
    arc = (far: number) =>
      `M${at(far, -farthestAim)}A${far * wave} ${far * wave} 0 0 1 ${at(far, farthestAim)}`,
    aim = radar?.pulse.aim ?? 0,
    echo = radar && !radar.sweeping ? brightestEcho(radar.trace, radar.pulse) : undefined;
  return (
    <svg class='harbour-rings' aria-hidden='true'>
      <path
        d={`${rings.map(arc).join('')}${marks.map((k) => `M${at(outer - (k % 30 ? 0.6 : 1.4), k * degree)}L${at(outer, k * degree)}`).join('')}`}
      />
      {rings.map((far) => (
        <text key={far} x={x + 6} y={y - far * wave - 5}>
          {metres(far)}
        </text>
      ))}
      {marks
        .filter((k) => k % 30 === 0 && k)
        .map((k) => (
          <text
            key={k}
            x={x + (outer + 1.4) * wave * Math.sin(k * degree)}
            y={y - (outer + 1.4) * wave * Math.cos(k * degree)}
            text-anchor='middle'
          >
            {bearing(k)}
          </text>
        ))}
      {radar && !radar.sweeping && <path class='beam' d={`M${at(3, aim)}L${at(outer, aim)}`} />}
      {echo && (
        <path
          class='echo'
          transform={`translate(${at(echo.distance, aim)})`}
          d='M-13 -6v-7h7M6 -13h7v7M13 6v7h-7M-6 13h-7v-7'
        />
      )}
    </svg>
  );
}

const plot = { width: 392, height: 236, left: 30, right: 384, top: 24, bottom: 204 },
  /** Periods of the wave until an echo from the farthest place is in. */
  span = 2 * radarReach;
/** The voltage at every antenna of the row since the pulse began, one line each. A slanted front came from the side. */
function RawEchoes({ felt, deafTo }: { felt: RadarFelt; deafTo: number }) {
  const canvas = useRef<HTMLCanvasElement>(null),
    { voltages, heard, room, slice, number, pulse } = felt,
    count = pulse.emitters.length,
    from = Math.ceil((2 * deafTo) / slice);
  let most = 0;
  for (let k = 0; k < count; k++) {
    for (let s = from; s < heard; s++) {
      most = Math.max(most, Math.abs(voltages[k * room + s]));
    }
  }
  // Until the first echo there is nothing to stretch the lines to.
  const full = Math.max(most, 1e-3),
    x = (periods: number) => plot.left + ((plot.right - plot.left) * periods) / span,
    high = (plot.bottom - plot.top) / count;
  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context) {
      return;
    }
    const dpr = devicePixelRatio;
    context.canvas.width = Math.round(plot.width * dpr);
    context.canvas.height = Math.round(plot.height * dpr);
    context.scale(dpr, dpr);
    context.lineWidth = 1 / dpr;
    context.strokeStyle = '#ffb066';
    const each = span / slice / (plot.right - plot.left) / dpr;
    for (let k = 0; k < count; k++) {
      const middle = plot.top + (k + 0.5) * high,
        y = (voltage: number) => middle - 0.75 * high * Math.max(-1, Math.min(1, voltage / full));
      context.beginPath();
      // The least and the most in every column of pixels.
      for (let column = 0; (column + 1) * each < heard; column++) {
        let low = Infinity,
          top = -Infinity;
        for (let s = Math.floor(column * each); s <= (column + 1) * each; s++) {
          const voltage = voltages[k * room + s];
          low = Math.min(low, voltage);
          top = Math.max(top, voltage);
        }
        context.lineTo(plot.left + column / dpr, y(low));
        context.lineTo(plot.left + column / dpr, y(top));
      }
      context.stroke();
    }
  }, [number, heard, full]);
  const micro = [0.2, 0.4, 0.6],
    // The row's middle starts half its delay after the first antenna.
    late = Math.max(...pulse.emitters.map(({ delay }) => delay)) / 2,
    ranges = rings.map((far) => ({ far, at: x(late + 2 * far) }));
  return (
    <figure class='harbour-raw'>
      <canvas
        ref={canvas}
        style={{ width: `${plot.width}px`, height: `${plot.height}px` }}
        role='img'
        aria-label='Voltage at each antenna over time'
      />
      <svg viewBox={`0 0 ${plot.width} ${plot.height}`} aria-hidden='true'>
        <rect x={plot.left} y={plot.top} width={x(2 * deafTo) - plot.left} height={plot.bottom - plot.top} />
        {ranges.map(({ far, at }) => (
          <g key={far}>
            <line x1={at} x2={at} y1={plot.top} y2={plot.bottom} />
            <text x={at} y={plot.top - 8} text-anchor='middle'>
              {metres(far)}
            </text>
          </g>
        ))}
        {[1, count].map((k) => (
          <text key={k} x={plot.left - 7} y={plot.top + (k - 0.5) * high + 4} text-anchor='end'>
            {k}
          </text>
        ))}
        {micro.map((time) => (
          <text key={time} x={x(time / wavePeriod)} y={plot.bottom + 15} text-anchor='middle'>
            {time} µs
          </text>
        ))}
        <text x={plot.left} y={plot.height - 2}>
          Voltage at each antenna, {most > 0 ? `${(1 / full).toFixed(0)}× enlarged` : 'no echo yet'}
        </text>
      </svg>
    </figure>
  );
}

/** Bearing, distance and strength of the last pulse's brightest echo, and on a click the voltages it was found in. */
function RadarReadout({ radar, felt }: Pick<HarbourReading, 'radar' | 'felt'>) {
  const raw = useSignal(false),
    echo = radar && brightestEcho(radar.trace, radar.pulse),
    state = !radar
      ? 'No pulse sent'
      : radar.sweeping
        ? 'Sweeping'
        : echo
          ? 'Brightest echo'
          : radar.done
            ? 'No echo'
            : 'Listening';
  return (
    <div
      class='harbour-readout'
      data-bearing={radar && bearing(radar.pulse.aim / degree)}
      data-range={echo && metres(echo.distance)}
      onPointerDown={(event) => event.stopPropagation()}
      onPointerUp={(event) => event.stopPropagation()}
    >
      {raw.value && felt && radar && <RawEchoes felt={felt} deafTo={radar.trace.deafTo} />}
      <dl>
        <dt>Bearing</dt>
        <dd>{radar ? bearing(radar.pulse.aim / degree) : '–'}</dd>
        <dt>Distance</dt>
        <dd>{echo ? metres(echo.distance) : '–'}</dd>
        <dt>Raw level</dt>
        <dd>{echo ? `${echo.level.toFixed(0).replace('-', '−')} dB` : '–'}</dd>
      </dl>
      <p>
        <span>{state}</span>
        <button
          type='button'
          aria-expanded={raw.value}
          disabled={!felt}
          onClick={() => (raw.value = !raw.value)}
        >
          Raw echo
        </button>
      </p>
    </div>
  );
}

/** The radar's plot and readings over the bay, the hand on one's own boat, and a line on how its way ended. */
export function HarbourInstrument({
  controller,
  grid,
  reading: { boat, end, pulses, radar, felt },
  hand,
  view,
}: {
  controller: MainController;
  grid: GridFieldObject;
  reading: HarbourReading;
  /** Only the Hand pulls: the other tools act on the picture beneath. */
  hand: boolean;
  view: ViewTransform;
}) {
  const used = useSignal(false),
    { origin, wave } = bayPlace(grid.frame, grid.grid),
    at = viewWorldToCss(view, { x: origin.x + boat.x * wave, y: origin.y - (boat.y + 0.5) * wave }),
    // Never smaller than a fingertip.
    reach = Math.max(22, (boat.half + 0.6) * wave * view.pixelsPerWorld),
    pull = (event: PointerEvent & { currentTarget: HTMLElement }) => {
      const box = event.currentTarget.parentElement!.getBoundingClientRect(),
        { x, y } = viewCssToWorld(view, { x: event.clientX - box.left, y: event.clientY - box.top });
      controller.holdBall(grid.id, [x, y], true);
    };
  useEffect(() => () => controller.holdBall(grid.id, [0, 0], false), [controller, grid.id]);
  return (
    <>
      <RangeRings middle={viewWorldToCss(view, origin)} wave={wave * view.pixelsPerWorld} radar={radar} />
      <RadarReadout radar={radar} felt={felt} />
      {hand && !end && (
        <div
          class='harbour-reach'
          data-harbour-reach
          style={{
            left: `${at.x - reach}px`,
            top: `${at.y - reach}px`,
            width: `${2 * reach}px`,
            height: `${2 * reach}px`,
          }}
          onPointerDown={(event) => {
            if (event.button || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
              return;
            }
            event.stopPropagation();
            if (event.isPrimary) {
              event.preventDefault();
              event.currentTarget.setPointerCapture(event.pointerId);
            }
          }}
          onPointerMove={(event) => {
            if (event.currentTarget.hasPointerCapture(event.pointerId)) {
              event.stopPropagation();
              used.value = true;
              pull(event);
            }
          }}
        />
      )}
      {hand && !used.value && !end && (
        <span class='harbour-line' style={{ left: `${at.x}px`, top: `${at.y + reach + 14}px` }}>
          Survey boat: drag to steer
        </span>
      )}
      {end && (
        <span
          class='harbour-line'
          role='status'
          data-harbour-end={end}
          style={{ left: `${at.x}px`, top: `${at.y - reach - 18}px` }}
        >
          {end === 'bump'
            ? 'Hull contact. The run starts again at sea.'
            : pulses
              ? `In harbour after ${pulses} pulse${pulses === 1 ? '' : 's'}.`
              : 'In harbour without a pulse.'}
        </span>
      )}
    </>
  );
}
