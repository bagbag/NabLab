import { useSignal } from '@preact/signals';

import type { HouseLosses } from '../model/blast-house';
import { pushTraceSeconds, type PushTrace } from '../runtime/push-gauge';

import './push-instrument.css';

const chart = { width: 180, height: 62 } as const;

/**
 * How many windows of a house a blast broke and the strongest pressure there of the last seconds; a click shows how it went,
 * a jump, a decay and a pull below the air at rest, and what broke on each side.
 */
export function PushInstrument({ trace, losses }: { trace: PushTrace; losses?: HouseLosses }) {
  const open = useSignal(false);
  const newest = trace.at(-1)?.time ?? 0,
    strongest = Math.max(1, ...trace.map(({ push }) => push)),
    high = Math.max(1.3, strongest * 1.05),
    low = 0.7,
    x = (time: number) => chart.width * (1 - (newest - time) / pushTraceSeconds),
    y = (push: number) => (chart.height * (high - push)) / (high - low);
  return (
    <figure class='push-gauge'>
      {losses && (
        <figcaption>
          <span>Windows broken</span>
          <output data-broken>
            {losses.broken} of {losses.of}
          </output>
        </figcaption>
      )}
      <button type='button' aria-expanded={open.value} onClick={() => (open.value = !open.value)}>
        <span>At the house {open.value ? '▾' : '▸'}</span>
        <output data-push>{strongest.toFixed(2)} × calm air</output>
      </button>
      {open.value && (
        <svg
          viewBox={`0 0 ${chart.width} ${chart.height}`}
          role='img'
          aria-label='Pressure at the house over time'
        >
          <line x2={chart.width} y1={y(1)} y2={y(1)} stroke='#5a6a80' stroke-dasharray='3 4' />
          <polyline
            points={trace.map(({ time, push }) => `${x(time).toFixed(1)},${y(push).toFixed(1)}`).join(' ')}
            fill='none'
            stroke='#ffb27a'
            stroke-width='2'
            stroke-linejoin='round'
          />
        </svg>
      )}
      {open.value && losses && (
        <dl>
          <dt>Left wall</dt>
          <dd>{losses.sides.left} of 8</dd>
          <dt>Front</dt>
          <dd>{losses.sides.front} of 6</dd>
          <dt>Right wall</dt>
          <dd>{losses.sides.right} of 8</dd>
          <dt>Tiles off</dt>
          <dd>{Math.round(100 * losses.tiles)} %</dd>
        </dl>
      )}
    </figure>
  );
}
