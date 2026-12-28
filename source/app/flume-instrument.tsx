import type { GridFieldObject } from '../model/field-document';
import { flumeGate, flumeMetres } from '../model/flume';
import { gridLattice } from '../model/grid-field';
import { viewWorldToCss, type ViewTransform } from '../model/view-transform';
import { levelInset, type FlumeReading } from '../runtime/flume-gauge';

import './flume-instrument.css';

/** Cells that a pressure of 1 kPa and a push of 1 kN on each metre of width are drawn long, and the longest arrow. */
const drawn = { pressure: 1.6, push: 5, most: 130 } as const;
/** Scene seconds in which the gate is up, and how far its lower edge comes, as a share of the flume's height. */
const gate = { seconds: 0.18, up: 0.93, wide: 6 } as const;

/** What a flume measures: the level at both ends, the water's pressure on the block and its push, and the gate. */
export function FlumeInstrument({
  grid,
  reading: { since, levels, load },
  view,
}: {
  grid: GridFieldObject;
  reading: FlumeReading;
  view: ViewTransform;
}) {
  const { nx, ny } = gridLattice(grid.grid, grid.frame),
    { size } = grid.grid,
    middle = viewWorldToCss(view, grid.frame),
    perCell = view.pixelsPerWorld / size,
    lift = gate.up * ny * Math.min(1, since / gate.seconds) ** 2,
    // Its left face is where the water ends.
    gateAt = nx / 2 + (flumeGate - grid.frame.x) * size,
    push = load && Math.hypot(load.push.x, load.push.y),
    long = push && Math.min(drawn.most, (drawn.push * push) / 1000);
  return (
    <svg
      class='flume-instrument'
      style={{
        left: `${middle.x - (nx / 2) * perCell}px`,
        top: `${middle.y - (ny / 2) * perCell}px`,
        width: `${nx * perCell}px`,
        height: `${ny * perCell}px`,
      }}
      viewBox={`0 0 ${nx} ${ny}`}
      role='img'
      aria-label='Water levels and the push on the block'
    >
      <defs>
        <linearGradient id='flume-gate'>
          <stop offset='0' stop-color='#dfe6e9' />
          <stop offset='0.4' stop-color='#9aa7ad' />
          <stop offset='1' stop-color='#5d6a71' />
        </linearGradient>
        <marker
          id='flume-arrow'
          viewBox='0 0 10 10'
          refX='7'
          refY='5'
          markerWidth='3.6'
          markerHeight='3.6'
          orient='auto'
        >
          <path d='M0 0L10 5L0 10z' />
        </marker>
      </defs>
      <g transform={`translate(${gateAt} ${-lift})`}>
        <rect class='gate' width={gate.wide} y='-10' height={ny + 10} />
        <path class='gate-edge' d={`M0 ${ny - 1.5}h${gate.wide}`} />
      </g>
      {levels.map((level, end) => {
        const side = end ? -1 : 1,
          x = end ? nx - 1 - levelInset : levelInset,
          y = ny - (level / flumeMetres) * size;
        return (
          <g key={end}>
            <path class='wire' d={`M${x} -6V${ny}`} />
            <path class='level' d={`M${x} ${y}l${7 * side} -4v8z`} />
            {/* The rule beside the right one has numbers. */}
            {!end && (
              <text x={x + 10} y={Math.min(y + 3, ny - 5)} data-flume-level={level.toFixed(2)}>
                {level.toFixed(2)} m
              </text>
            )}
          </g>
        );
      })}
      {load && push !== undefined && long !== undefined && (
        <g>
          {load.faces.map(({ at, out, pressure }, k) => {
            const far = Math.min(drawn.most / 2, (drawn.pressure * pressure) / 1000);
            return (
              far > 3 && (
                <path
                  key={k}
                  class='pressure'
                  d={`M${at.x + far * out.x} ${at.y + far * out.y}L${at.x + 1.5 * out.x} ${at.y + 1.5 * out.y}`}
                />
              )
            );
          })}
          {long > 6 && (
            <path
              class='push'
              d={`M${load.block.x} ${load.block.y}l${(long * load.push.x) / push} ${(long * load.push.y) / push}`}
            />
          )}
          <text
            class='load'
            x={load.block.x}
            y={load.block.y - Math.hypot(load.block.halfWidth, load.block.halfHeight) - 34}
            text-anchor='middle'
            data-flume-push={push.toFixed(0)}
            data-flume-peak={load.peak.toFixed(0)}
          >
            {(push / 1000).toFixed(1)} kN/m
            <tspan x={load.block.x} dy='10' class='peak'>
              peak {(load.peak / 1000).toFixed(1)}
            </tspan>
          </text>
        </g>
      )}
    </svg>
  );
}
