import { useSignal } from '@preact/signals';

import { boomSlowdown } from '../model/gas-boom-scene';
import type { BoomReading } from '../runtime/boom-gauge';

import './boom-instrument.css';

const chart = { left: 42, right: 296, top: 24, bottom: 118 } as const;

/** What the microphone hears as the jet passes: the bang from its nose, a fall, and the bang from its tail. */
export function BoomInstrument({
  reading: { heard, bangs, covers, slow, coming, raised },
}: {
  reading: BoomReading;
}) {
  const open = useSignal(false),
    most = Math.max(...heard.map(({ push }) => Math.abs(push - 1)), 0),
    scale = [0.02, 0.05, 0.1, 0.2, 0.3, 0.5].find((step) => most <= 1.15 * step) ?? 1,
    x = (time: number) => chart.left + ((chart.right - chart.left) * time) / covers,
    middle = (chart.top + chart.bottom) / 2,
    y = (push: number) => middle - ((push - 1) / (1.2 * scale)) * (middle - chart.top),
    // Milliseconds in life.
    milliseconds = (time: number) => (1000 * time) / boomSlowdown,
    over = (heard.at(-1)?.time ?? 0) > (slow ? 0.4 : 0.8) * covers,
    tick = milliseconds(covers) > 350 ? 100 : 50,
    said =
      slow && bangs.length
        ? coming
          ? 'The last bang, run on ahead'
          : 'That was the last bang'
        : bangs.length > 1 && raised
          ? `${bangs.length} bangs`
          : bangs.length > 1
            ? `Bang, bang: ${milliseconds(bangs[1] - bangs[0]).toFixed(0)} ms apart`
            : bangs.length
              ? 'Bang!'
              : over
                ? 'No bang'
                : 'Listening';
  return (
    <figure class='boom-gauge'>
      <figcaption>
        <span>At the microphone</span>
        <output data-bangs={bangs.length}>{said}</output>
      </figcaption>
      <button
        type='button'
        aria-expanded={open.value}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={() => (open.value = !open.value)}
      >
        Pressure trace
      </button>
      {open.value && <small>{boomSlowdown.toFixed(0)} times slowed, and far harder than a real bang</small>}
      {open.value && (
        <svg viewBox='0 0 304 140' role='img' aria-label='Pressure at the microphone over time'>
          {[1, 0, -1].map((side) => (
            <g key={side}>
              <line x1={chart.left} x2={chart.right} y1={y(1 + side * scale)} y2={y(1 + side * scale)} />
              <text x={chart.left - 6} y={y(1 + side * scale) + 4} text-anchor='end'>
                {side ? `${side > 0 ? '+' : '−'}${100 * scale}%` : '0'}
              </text>
            </g>
          ))}
          {Array.from({ length: Math.floor(milliseconds(covers) / tick) }, (_, k) => {
            const at = x(((k + 1) * tick * boomSlowdown) / 1000);
            return (
              <g key={k}>
                <line x1={at} x2={at} y1={chart.bottom - 4} y2={chart.bottom} />
                <text x={at} y={chart.bottom + 15} text-anchor='middle'>
                  {(k + 1) * tick}
                  {k ? '' : ' ms'}
                </text>
              </g>
            );
          })}
          {bangs.map((time, k) => (
            <g key={k} class='bang'>
              <line x1={x(time)} x2={x(time)} y1={chart.top - 6} y2={chart.bottom} />
              {!slow && !raised && (
                <text x={x(time)} y={chart.top - 10} text-anchor='middle'>
                  {k ? 'tail' : 'nose'}
                </text>
              )}
            </g>
          ))}
          <polyline
            points={heard.map(({ time, push }) => `${x(time).toFixed(1)},${y(push).toFixed(1)}`).join(' ')}
          />
        </svg>
      )}
    </figure>
  );
}
