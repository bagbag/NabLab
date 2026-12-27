import type { ThunderTrace } from '../runtime/field-session';

import './push-instrument.css';

const chart = { width: 180, height: 62, seconds: 16 } as const;

/** What reaches the microphone, the last seconds of it: the fronts as bright as the picture draws them, under the flashes. */
export function ThunderInstrument({ now, flashes, points }: ThunderTrace) {
  const x = (time: number) => chart.width * (1 - (now - time) / chart.seconds),
    y = (push: number) => 4 + (chart.height - 6) * (1 - push ** 2 / (push ** 2 + 0.03)),
    shown = (time: number) => now - time < chart.seconds;
  return (
    <figure class='push-gauge'>
      <figcaption>
        <span>At the microphone</span>
        <output data-thunder-age>{Math.max(0, now - Math.max(...flashes)).toFixed(1)} s</output>
      </figcaption>
      <svg
        viewBox={`0 0 ${chart.width} ${chart.height}`}
        role='img'
        aria-label={`Fronts at the microphone in the last ${chart.seconds} seconds, with a line at every flash`}
      >
        {flashes.filter(shown).map((time) => (
          <line key={time} x1={x(time)} x2={x(time)} y2={chart.height} stroke='#8fa0ff' />
        ))}
        <polyline
          points={points
            .filter(({ time }) => shown(time))
            .map(({ time, push }) => `${x(time).toFixed(2)},${y(push).toFixed(1)}`)
            .join(' ')}
          fill='none'
          stroke='#ffb27a'
          stroke-width='1.5'
          stroke-linejoin='round'
        />
      </svg>
    </figure>
  );
}
