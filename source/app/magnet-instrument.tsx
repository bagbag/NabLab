import { useMemo } from 'preact/hooks';

import { isingCriticalTemperature } from '../model/grid-field';
import type { MagnetPoint, MagnetReading } from '../runtime/magnet-gauge';

import './magnet-instrument.css';

const chart = { width: 236, height: 128 } as const,
  up = (pull: number) => (chart.height * (1 - pull)) / 2,
  kinds = {
    temperature: { title: 'Pull of the magnet by temperature', from: 1, to: 4, ends: ['cold', 'hot'] },
    push: { title: 'Pull of the magnet by push', from: -1, to: 1, ends: ['pushed down', 'pushed up'] },
  } as const;

/** The pull of a whole magnet against what it is under, as measured since the start: its loop, or where its pull ends. */
export function MagnetInstrument({
  reading: { trail, ...now },
  against,
}: {
  reading: MagnetReading;
  against: keyof typeof kinds;
}) {
  const { title, ends, ...kind } = kinds[against],
    { from, to, line } = useMemo(() => {
      const values = trail.map((point) => point[against]),
        from = Math.min(kind.from, ...values),
        to = Math.max(kind.to, ...values);
      return {
        from,
        to,
        line: trail
          .map(
            (point, k) =>
              `${k ? 'L' : 'M'}${((chart.width * (point[against] - from)) / (to - from)).toFixed(1)} ${up(point.pull).toFixed(1)}`,
          )
          .join(''),
      };
    }, [trail, against]),
    across = (value: number) => (chart.width * (value - from)) / (to - from),
    at = (point: MagnetPoint) => across(point[against]),
    zero = against === 'push' ? 0 : isingCriticalTemperature;
  return (
    <figure class='magnet-chart' data-magnet-chart={against} data-pull={now.pull.toFixed(3)}>
      <figcaption>{title}</figcaption>
      <svg viewBox={`-54 -8 ${chart.width + 66} ${chart.height + 28}`} aria-hidden='true'>
        {(
          [
            [1, 'all up'],
            [0, 'no pull'],
            [-1, 'all down'],
          ] as const
        ).map(([pull, name]) => (
          <g key={pull}>
            <line x1='0' x2={chart.width} y1={up(pull)} y2={up(pull)} />
            <text data-side x='-6' y={up(pull) + 4}>
              {name}
            </text>
          </g>
        ))}
        <line class='magnet-mark' x1={across(zero)} x2={across(zero)} y1='0' y2={chart.height} />
        <text x={across(zero)} y={chart.height + 15}>
          {zero}
        </text>
        <text x='14' y={chart.height + 15}>
          {ends[0]}
        </text>
        <text data-side x={chart.width} y={chart.height + 15}>
          {ends[1]}
        </text>
        <path d={line} />
        <circle cx={at(now)} cy={up(now.pull)} r='4.5' />
      </svg>
      <p>
        {against === 'push'
          ? `Now: push ${now.push.toFixed(2)}, pull ${now.pull.toFixed(2)}`
          : `Now: temperature ${now.temperature.toFixed(2)}, pull ${now.pull.toFixed(2)}. Known end of the pull: ${zero}`}
      </p>
    </figure>
  );
}
