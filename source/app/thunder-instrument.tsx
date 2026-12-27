import { thunderSoundSpeed } from '../model/thunder-scene';
import type { ThunderTrace } from '../runtime/field-session';

import './push-instrument.css';

const chart = { width: 180, height: 62, seconds: 16 } as const;

/**
 * What reaches the microphone, the last seconds of it, under the flashes: weak fronts count for more than they would. The
 * seconds since the flash that was asked for run until its thunder is there; then it says how far that was.
 */
export function ThunderInstrument({ now, flashes, counted, points }: ThunderTrace) {
  const x = (time: number) => chart.width * (1 - (now - time) / chart.seconds),
    y = (push: number) => 4 + (chart.height - 6) * (1 - push ** 2 / (push ** 2 + 0.03)),
    shown = (time: number) => now - time < chart.seconds;
  const age = Math.max(0, now - counted.at),
    there = age >= counted.metres / thunderSoundSpeed;
  return (
    <figure class='push-gauge'>
      <figcaption>
        <span>At the microphone</span>
        <output data-thunder-age>
          {there ? `${(counted.metres / 1000).toFixed(1)} km` : `${age.toFixed(1)} s`}
        </output>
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
