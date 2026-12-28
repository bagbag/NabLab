import type { ComponentChildren } from 'preact';

import type { WindReading } from '../runtime/wind-gauge';
import { arrowHead, arrowLabelAt, windArrowColor, type WindArrow } from './wind-skin';

/** A force on a body, drawn to scale. */
export function Arrow({ arrow }: { arrow: WindArrow }) {
  const { from, to, kind, label } = arrow;
  const color = windArrowColor[kind];
  const at = arrowLabelAt(arrow);
  const head = arrowHead(arrow)
    .map(({ x, y }) => `${x},${y}`)
    .join(' ');
  return (
    <g data-wind-arrow={kind}>
      <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke='#0b1018d0' stroke-width='8' />
      <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke={color} stroke-width='4' />
      <polygon points={head} fill={color} />
      <text x={at.x} y={at.y} fill={color}>
        {label}
      </text>
    </g>
  );
}

const chart = { width: 236, height: 128, left: 26, right: 8, top: 10, bottom: 20 } as const;
export type ChartRange = Readonly<{ min: number; max: number }>;
/** Axes with their numbers, and what `children` draws between them from places in the axes' own units. */
export function WindChart({
  label,
  across,
  up,
  marksAcross,
  marksUp,
  name,
  children,
}: {
  label: string;
  across: ChartRange;
  up: ChartRange;
  marksAcross: readonly number[];
  marksUp: readonly number[];
  name: (value: number) => string;
  children: (x: (value: number) => number, y: (value: number) => number) => ComponentChildren;
}) {
  const share = (value: number, { min, max }: ChartRange) =>
      (Math.max(min, Math.min(max, value)) - min) / (max - min),
    x = (value: number) => chart.left + share(value, across) * (chart.width - chart.left - chart.right),
    y = (value: number) =>
      chart.height - chart.bottom - share(value, up) * (chart.height - chart.top - chart.bottom);
  return (
    <figure class='wind-curve'>
      <svg viewBox={`0 0 ${chart.width} ${chart.height}`} role='img' aria-label={label}>
        <line x1={chart.left} x2={chart.width - chart.right} y1={y(0)} y2={y(0)} stroke='#5a6a80' />
        <line x1={x(0)} x2={x(0)} y1={chart.top} y2={chart.height - chart.bottom} stroke='#5a6a8070' />
        {marksUp.map((value) => (
          <text key={value} x={chart.left - 5} y={y(value) + 3.5} text-anchor='end'>
            {value}
          </text>
        ))}
        {marksAcross.map((value) => (
          <text
            key={value}
            x={x(value)}
            y={chart.height - 5}
            text-anchor={value === across.max ? 'end' : 'middle'}
          >
            {name(value)}
          </text>
        ))}
        {children(x, y)}
      </svg>
      <figcaption>{label}</figcaption>
    </figure>
  );
}

/** The points measured so far, joined, and as an open ring what the balance reads now, which is no point of the curve. */
export function LiftCurve({
  reading,
  range,
  up,
  marksUp,
  label,
  mark,
}: {
  reading: WindReading;
  range: ChartRange;
  up: ChartRange;
  marksUp: readonly number[];
  label: string;
  mark: (setting: number) => string;
}) {
  return (
    <WindChart
      label={label}
      across={range}
      up={up}
      marksAcross={[range.min, (range.min + range.max) / 2, range.max]}
      marksUp={marksUp}
      name={mark}
    >
      {(x, y) =>
        (['drag', 'lift'] as const).map((kind) => (
          <g key={kind} stroke={windArrowColor[kind]} fill={windArrowColor[kind]}>
            <polyline
              points={reading.curve.map((point) => `${x(point.setting)},${y(point[kind])}`).join(' ')}
              fill='none'
              stroke-width='1.6'
              stroke-linejoin='round'
            />
            {reading.curve.map((point) => (
              <circle
                key={point.setting}
                data-wind-point={kind}
                cx={x(point.setting)}
                cy={y(point[kind])}
                r='2.4'
                stroke='none'
              />
            ))}
            <circle
              data-wind-now={kind}
              cx={x(reading.setting)}
              cy={y(reading[kind])}
              r='4.5'
              fill='none'
              stroke-width='1.6'
            />
          </g>
        ))
      }
    </WindChart>
  );
}
