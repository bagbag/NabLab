import type { ThunderTrace } from '../runtime/field-session';

import './push-instrument.css';

const chart = { width: 180, height: 62, seconds: 16 } as const;

/** What reaches the listener after the flash: the fronts as bright as the picture draws them. */
export function ThunderInstrument({ age, points }: ThunderTrace) {
  const x = (time: number) => (chart.width * time) / chart.seconds,
    y = (push: number) => 4 + (chart.height - 6) * (1 - push ** 2 / (push ** 2 + 0.03));
  return (
    <figure class='push-gauge'>
      <figcaption>
        <span>At the listener</span>
        <output data-thunder-age>{Math.max(0, age).toFixed(1)} s</output>
      </figcaption>
      <svg
        viewBox={`0 0 ${chart.width} ${chart.height}`}
        role='img'
        aria-label='Fronts at the listener against seconds since the flash'
      >
        {[5, 10, 15].map((time) => (
          <line
            key={time}
            x1={x(time)}
            x2={x(time)}
            y2={chart.height}
            stroke='#5a6a80'
            stroke-dasharray='2 4'
          />
        ))}
        <polyline
          points={points.map(({ time, push }) => `${x(time).toFixed(2)},${y(push).toFixed(1)}`).join(' ')}
          fill='none'
          stroke='#ffb27a'
          stroke-width='1.5'
          stroke-linejoin='round'
        />
      </svg>
    </figure>
  );
}
