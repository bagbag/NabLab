import { kmPerSecond, type Flyby, type FlybyPoint } from '../model/flyby';

import './flyby-instrument.css';

const chart = { width: 260, height: 96 } as const;
const km = (speed: number) => Math.round(speed * kmPerSecond);

/** The probe's speed over the lap, in the picture and as the planet sees it: only the first is higher afterwards. */
export function FlybyInstrument({
  flyby: { points, after, crashes },
  time,
  aiming,
}: Readonly<{ flyby: Flyby; time: number; aiming: boolean }>) {
  const last = points.at(-1)!,
    [first] = points,
    top = Math.max(...points.map(({ speed, relative }) => Math.max(speed, relative))) * 1.06,
    x = (at: number) => (chart.width * at) / last.time,
    y = (speed: number) => chart.height * (1 - speed / top),
    now = aiming ? last.time : time;
  const line = (of: 'speed' | 'relative') =>
    points.map((point) => `${x(point.time).toFixed(1)},${y(point[of]).toFixed(1)}`).join(' ');
  const row = (label: string, of: 'speed' | 'relative') => {
    const reached = after && (aiming || time >= after.time);
    return (
      <div class={`flyby-speed flyby-speed--${of}`}>
        <span>{label}</span>
        <output data-flyby={of}>
          {km(first[of])} → {reached ? km(after[of]) : '…'} km/s
        </output>
      </div>
    );
  };
  const ends = (of: 'speed' | 'relative') =>
    [first, ...(after ? [after] : [])].map((point: FlybyPoint) => (
      <circle key={point.time} cx={x(point.time)} cy={y(point[of])} r='3.5' />
    ));
  return (
    <figure class='flyby-instrument'>
      <figcaption>Speed before → after</figcaption>
      {row('In the picture', 'speed')}
      {row('Seen from the planet', 'relative')}
      <svg
        viewBox={`-5 -4 ${chart.width + 10} ${chart.height + 8}`}
        role='img'
        aria-label='Speed over the flight'
      >
        <clipPath id='flyby-flown'>
          <rect x='-5' y='-4' width={x(now) + 5} height={chart.height + 8} />
        </clipPath>
        <line x2={chart.width} y1={chart.height} y2={chart.height} class='flyby-axis' />
        {(['relative', 'speed'] as const).map((of) => (
          <g key={of} class={`flyby-line flyby-line--${of}`}>
            <polyline points={line(of)} class='flyby-ahead' />
            <polyline points={line(of)} clip-path='url(#flyby-flown)' />
            {ends(of)}
          </g>
        ))}
        {!aiming && <line x1={x(now)} x2={x(now)} y1='0' y2={chart.height} class='flyby-now' />}
      </svg>
      <p>
        {crashes
          ? 'This aim runs into the planet.'
          : after
            ? 'Dots: equally far from the planet.'
            : 'The probe does not get away in this lap.'}
      </p>
    </figure>
  );
}
