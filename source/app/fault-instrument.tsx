import type { SkinView } from '../looks';
import { faultFullLoad, type FaultReading, type Quake } from '../model/fault-scene';

import './fault-instrument.css';

const chart = { width: 236, height: 92, years: 200, from: 4, to: 8 } as const,
  up = (magnitude: number) =>
    chart.height *
    (1 - (Math.max(chart.from, Math.min(chart.to, magnitude)) - chart.from) / (chart.to - chart.from));
const told = ({ magnitude, length, slip }: Quake) =>
  `M ${magnitude.toFixed(1)}: ${length < 10 ? length.toFixed(1) : length.toFixed(0)} km slipped ${slip < 1 ? `${Math.round(100 * slip)} cm` : `${slip.toFixed(1)} m`}`;

/** The year, the quakes so far by year and magnitude, and what the colours of the picture say. */
export function FaultInstrument({
  reading: { year, shaking, pushed, mending, quakes },
  shown,
}: {
  reading: FaultReading;
  shown: SkinView | undefined;
}) {
  const first = Math.max(0, year - chart.years),
    across = (at: number) => (chart.width * (at - first)) / chart.years,
    last = quakes.at(-1),
    waves = shown === 'movement';
  return (
    <div class='fault-side'>
      <p class='fault-year'>
        <span>Year</span>
        <output data-fault-year>{Math.floor(year)}</output>
        <em data-fault-shaking={shaking || undefined}>
          {mending
            ? 'New roads and fields'
            : shaking
              ? 'Quake: years stand still'
              : pushed
                ? '10 years a second'
                : 'Not pushed'}
        </em>
      </p>
      <figure>
        <figcaption>Quakes by magnitude</figcaption>
        <svg viewBox={`-22 -6 ${chart.width + 36} ${chart.height + 24}`} aria-hidden='true'>
          {[4, 5, 6, 7, 8].map((magnitude) => (
            <g key={magnitude}>
              <line x1='0' x2={chart.width} y1={up(magnitude)} y2={up(magnitude)} />
              <text class='fault-size' x='-7' y={up(magnitude) + 4}>
                {magnitude}
              </text>
            </g>
          ))}
          {Array.from({ length: 5 }, (_, k) => 50 * (Math.ceil(first / 50) + k))
            .filter((at) => at <= first + chart.years)
            .map((at) => (
              <text key={at} x={across(at)} y={chart.height + 15}>
                {at}
              </text>
            ))}
          {quakes.map(
            (quake, k) =>
              quake.year >= first && (
                <g key={k} data-quake={quake.magnitude.toFixed(1)}>
                  <path d={`M${across(quake.year)} ${chart.height}V${up(quake.magnitude)}`} />
                  <circle
                    cx={across(quake.year)}
                    cy={up(quake.magnitude)}
                    r={quake.magnitude < 6 ? 2 : quake.magnitude < 7 ? 3 : 4}
                  />
                </g>
              ),
          )}
          <line class='fault-now' x1={across(year)} x2={across(year)} y1='0' y2={chart.height} />
        </svg>
        <p data-fault-last>{last ? told(last) : 'None yet'}</p>
      </figure>
      <div class='fault-scale' data-waves={waves || undefined}>
        <strong>{waves ? 'The ground moves' : 'Load in the ground'}</strong>
        <span>{waves ? 'left' : 'none'}</span>
        <i />
        <span>{waves ? 'right' : `${faultFullLoad} MPa`}</span>
      </div>
    </div>
  );
}
