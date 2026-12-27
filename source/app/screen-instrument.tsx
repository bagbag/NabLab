import { useMemo } from 'preact/hooks';

import type { Stripes } from '../runtime/grid-solvers/quantum-detector';
import type { QuantumSkin } from './quantum-skin';

import './screen-instrument.css';

const width = 104,
  foot = 22;

/**
 * An electron screen turned to face us, at its place beside the wave: a dot for each particle at the height where it hit,
 * or how much of one wave reached each height. The simulation is flat, so where a dot lies from left to right means nothing.
 */
export function ScreenInstrument({
  detector: { x, y, rotation, halfWidth, halfHeight },
  hits,
  stripes,
}: {
  detector: QuantumSkin['detector'];
  hits: readonly number[];
  stripes?: Stripes;
}) {
  const height = 2 * halfHeight,
    dots = useMemo(
      () =>
        hits
          .map(
            (hit, k) =>
              `M${(6 + ((k * 0.618034) % 1) * (width - 12)).toFixed(1)} ${(hit * height).toFixed(1)}h0`,
          )
          .join(''),
      [hits, height],
    ),
    { now, without } = stripes ?? {},
    lines = useMemo(() => {
      const most = Math.max(...(now ?? []), ...(without ?? []), 1e-30),
        line = (column: Float32Array) =>
          Array.from(
            column,
            (value, k) =>
              `${((Math.max(0, value) / most) * (width - 10)).toFixed(1)} ${(((k + 0.5) / column.length) * height).toFixed(1)}`,
          ).join('L');
      return { now: now && line(now), without: without && line(without) };
    }, [now, without, height]);
  return (
    <svg
      class='electron-screen'
      aria-hidden='true'
      data-hits={hits.length}
      data-without={!!without || undefined}
    >
      <g
        transform={`translate(${x} ${y}) rotate(${(rotation * 180) / Math.PI}) translate(${halfWidth + 3} ${-halfHeight})`}
      >
        <rect class='electron-back' width={width} height={height} rx='4' />
        <path class='electron-dots' d={dots} />
        {lines.now && <path class='electron-stripes' d={`M0 0L${lines.now}L0 ${height}Z`} />}
        {lines.without && <path class='electron-without' d={`M${lines.without}`} />}
        <rect class='electron-foot' y={height - foot} width={width} height={foot} />
        <text x={width / 2} y={height - 7}>
          {stripes
            ? without
              ? 'line: magnet off'
              : now
                ? 'what arrived'
                : 'no wave yet'
            : `${hits.length} ${hits.length === 1 ? 'particle' : 'particles'}`}
        </text>
      </g>
    </svg>
  );
}
