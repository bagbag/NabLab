import { useSignal } from '@preact/signals';

import { pushTraceSeconds, type PushTrace } from '../runtime/push-gauge';

import './push-instrument.css';

const chart = { width: 180, height: 62 } as const;

/**
 * The strongest pressure at a sheltered house of the last seconds; a click shows how it went: a jump, a decay and a pull
 * below the air at rest.
 */
export function PushInstrument({ trace }: { trace: PushTrace }) {
  const open = useSignal(false);
  const newest = trace.at(-1)?.time ?? 0,
    strongest = Math.max(1, ...trace.map(({ push }) => push)),
    high = Math.max(1.3, strongest * 1.05),
    low = 0.7,
    x = (time: number) => chart.width * (1 - (newest - time) / pushTraceSeconds),
    y = (push: number) => (chart.height * (high - push)) / (high - low);
  return (
    <figure class='push-gauge'>
      <figcaption>
        <button type='button' aria-expanded={open.value} onClick={() => (open.value = !open.value)}>
          <span>At the house {open.value ? '▾' : '▸'}</span>
          <output data-push>{strongest.toFixed(2)} × calm air</output>
        </button>
      </figcaption>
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
    </figure>
  );
}
