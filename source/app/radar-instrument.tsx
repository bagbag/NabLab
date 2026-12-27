import type { CompositionFrame } from '../composition';
import type { GridFieldObject } from '../model/field-document';
import { antennaUp, radarReach } from '../model/radar';
import { clearEdges, viewWorldToCss, type ViewTransform } from '../model/view-transform';
import type { RadarReading } from '../runtime/radar-grid';

import './radar-instrument.css';

const floor = -60;
const tens = [10, 20, 30, 40, 50];

/** How far the rings in the picture are from the antenna, in waves, beside the way straight ahead. */
export function RadarRings({
  grid: { params, extent },
  frame,
  view,
}: {
  grid: GridFieldObject['grid'];
  frame: CompositionFrame;
  view: ViewTransform;
}) {
  const wave = params.wavelength * frame.size,
    turn = (33 * Math.PI) / 180;
  return (
    <>
      {tens
        .filter((far) => far * Math.sin(turn) * params.wavelength < extent.width / 2 - params.wavelength)
        .map((far) => {
          const { x, y } = viewWorldToCss(view, {
            x: frame.x + far * wave * Math.sin(turn),
            y: frame.y + (extent.height * frame.size) / 2 - (antennaUp + far * Math.cos(turn)) * wave,
          });
          return (
            <text key={far} class='radar-ring' x={x} y={y + 4} text-anchor='middle'>
              {far}
            </text>
          );
        })}
    </>
  );
}

/** The radar's screen: how strong what comes back is over how far it has been, and nothing else of the scene. */
export function RadarInstrument({
  reading,
  grid,
  frame,
  view,
}: {
  reading: RadarReading | 'silent';
  grid: GridFieldObject['grid'];
  frame: CompositionFrame;
  view: ViewTransform;
}) {
  const edge = viewWorldToCss(view, { x: frame.x + (grid.extent.width * frame.size) / 2, y: frame.y }).x,
    width = Math.max(250, clearEdges(view.raster).right - edge - 24),
    height = Math.min(0.8 * width, 520),
    chart = { left: 46, right: width - 34, top: 16, bottom: height - 40 },
    x = (far: number) => chart.left + ((chart.right - chart.left) * far) / radarReach,
    y = (level: number) =>
      chart.top + ((chart.bottom - chart.top) * Math.min(0, Math.max(floor, level))) / floor,
    { trace, done } = reading === 'silent' ? { trace: undefined, done: false } : reading,
    echo = trace?.echo,
    from = trace ? Math.ceil(trace.deafTo / trace.step) : 0,
    heard = trace && trace.levels.length > from ? trace.levels.length - 1 : undefined,
    said = echo
      ? `${echo.distance.toFixed(1)} waves away`
      : done
        ? 'No echo'
        : trace
          ? 'Listening'
          : 'No pulse sent yet';
  return (
    <figure class='radar-screen' style={`width: ${width}px`} data-echo={echo?.distance.toFixed(2)}>
      <figcaption>
        <span>What the antenna hears</span>
        <output>{said}</output>
      </figcaption>
      <svg width={width - 28} viewBox={`0 0 ${width} ${height}`} role='img' aria-label='Echo over distance'>
        {[0, -20, -40, floor].map((level) => (
          <g key={level}>
            <line x1={chart.left} x2={chart.right} y1={y(level)} y2={y(level)} />
            <text x={chart.left - 8} y={y(level) + 4} text-anchor='end'>
              {level ? `−${-level}` : '0 dB'}
            </text>
          </g>
        ))}
        {tens.map((far) => (
          <g key={far}>
            <line x1={x(far)} x2={x(far)} y1={chart.top} y2={chart.bottom} />
            <text x={x(far)} y={chart.bottom + 18} text-anchor='middle'>
              {far}
            </text>
          </g>
        ))}
        <text x={(chart.left + chart.right) / 2} y={chart.bottom + 35} text-anchor='middle'>
          Distance in waves
        </text>
        {trace && (
          <g class='deaf'>
            <rect
              x={chart.left}
              y={chart.top}
              width={x(trace.deafTo) - chart.left}
              height={chart.bottom - chart.top}
            />
            <text
              transform={`translate(${(chart.left + x(trace.deafTo)) / 2 + 4} ${(chart.top + chart.bottom) / 2}) rotate(-90)`}
              text-anchor='middle'
            >
              sending
            </text>
          </g>
        )}
        {trace && heard !== undefined && (
          <>
            <path
              d={`M${x(trace.deafTo)} ${chart.bottom}${Array.from(trace.levels.subarray(from), (level, k) => `L${x((from + k) * trace.step).toFixed(1)} ${y(level).toFixed(1)}`).join('')}L${x(heard * trace.step)} ${chart.bottom}`}
            />
            {!done && (
              <line
                class='now'
                x1={x(heard * trace.step)}
                x2={x(heard * trace.step)}
                y1={chart.top}
                y2={chart.bottom}
              />
            )}
          </>
        )}
        {echo && (
          <g class='echo'>
            <circle cx={x(echo.distance)} cy={y(echo.level)} r='5' />
            <text x={x(echo.distance) - 11} y={y(echo.level) + 5} text-anchor='end'>
              {echo.level.toFixed(0).replace('-', '−')} dB
            </text>
          </g>
        )}
      </svg>
    </figure>
  );
}
