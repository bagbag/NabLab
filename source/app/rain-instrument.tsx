import type { CompositionFrame } from '../composition';
import { rainColours, rainMap, rainKm, rainReach, windColours, windward } from '../model/rain';
import { closeCell, closeNodes, closeWindow } from '../model/rain-close';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { RainSide } from './rain-side';

import './rain-instrument.css';

/** Words and key around the map that the radar draws of the rain (fields/field-rain.wgsl draws the map itself). */
export function RainInstrument({
  frame,
  params,
  view,
  heard,
  close,
  inside,
}: {
  frame: CompositionFrame;
  /** The radar's settings. */
  params: Readonly<Record<string, number>>;
  view: ViewTransform;
  /** Whether the beam has turned at all. */
  heard: boolean;
  /** Whether the window with single drops is open, and where the shower is that they are in. */
  close: boolean;
  inside?: ViewPoint;
}) {
  const map = rainMap(view, frame),
    x = map.middle.x - map.left,
    y = map.middle.y - map.top,
    wind = !!params.show,
    colours = wind ? windColours : rainColours,
    step = (2 * map.radius) / colours.length,
    low = y + map.radius + 24;
  return (
    <>
      {wind && params.wind! > 0 && <Wind frame={frame} view={view} speed={params.wind!} />}
      {close && <RainClose view={view} right={map.left} inside={inside} />}
      {!!params.side && !close && <RainSide view={view} right={map.left} params={params} />}
      <svg
        class='rain-screen'
        style={{ left: `${map.left}px`, top: `${map.top}px` }}
        width={map.width}
        height={map.height}
        role='img'
        aria-label={`${wind ? 'Wind' : 'Rain'} that the radar reads from its echoes`}
      >
        <text class='title' x={x} y={30} text-anchor='middle'>
          What the radar believes
        </text>
        {[20, 40].map((far) => (
          <text key={far} class='ring' x={x + 5} y={y - (map.radius * far) / rainReach - 5}>
            {far} km
          </text>
        ))}
        {!heard && (
          <text class='empty' x={x} y={y + map.radius / 2} text-anchor='middle'>
            Turn the beam to draw the map
          </text>
        )}
        {colours.map(([from, colour], k) => (
          <g key={from} transform={`translate(${x - map.radius + k * step} ${low})`}>
            <rect width={step + 0.5} height={12} fill={colour} />
            <text y={30} text-anchor='middle'>
              {k || !wind ? from : ''}
            </text>
          </g>
        ))}
        <text x={x} y={low + 52} text-anchor='middle'>
          {wind ? 'Wind in m/s: green comes, red goes' : 'Rain in mm an hour'}
        </text>
      </svg>
    </>
  );
}

/** An arrow over the land that says how the wind truly blows, the longer the stronger. */
function Wind({ frame, view, speed }: { frame: CompositionFrame; view: ViewTransform; speed: number }) {
  const km = frame.size / rainKm,
    from = viewWorldToCss(view, { x: frame.x - 46 * km, y: frame.y - 15 * km }),
    long = 26 + 3 * speed,
    turn = (Math.atan2(windward[1], windward[0]) * 180) / Math.PI;
  return (
    <svg class='rain-lines rain-wind' role='img' aria-label='The true wind'>
      <g transform={`translate(${from.x} ${from.y})`}>
        <path transform={`rotate(${turn})`} d={`M0 0H${long}m-10-7l10 7l-10 7`} />
        <text y={-12}>Wind</text>
      </g>
    </svg>
  );
}

/** Words around the window with single drops, and lines to the shower they are in (fields/field-rain-near.wgsl draws it). */
export function RainClose({
  view,
  right,
  inside,
}: {
  view: ViewTransform;
  /** Where the land ends, in CSS pixels. */
  right: number;
  inside: ViewPoint | undefined;
}) {
  const { left, top, width, height, picture, trace } = closeWindow(view, right),
    from = inside && viewWorldToCss(view, inside),
    long = (100 / (closeNodes[0] * closeCell)) * picture.width;
  return (
    <>
      {from && from.y < top && (
        <svg class='rain-lines' role='presentation'>
          <path
            d={`M${left + 0.6 * width} ${top}L${from.x - 5} ${from.y}M${left + width - 14} ${top}L${from.x + 5} ${from.y}`}
          />
          <rect x={from.x - 5} y={from.y - 5} width={10} height={10} />
        </svg>
      )}
      <svg
        class='rain-screen rain-close'
        style={{ left: `${left}px`, top: `${top}px` }}
        width={width}
        height={height}
        role='img'
        aria-label='Single drops in the beam'
      >
        <text class='title' x={12} y={26}>
          Drops in the beam
        </text>
        <path d={`M${width - 12 - long} 20v5h${long}v-5`} />
        <text x={width - 12 - long / 2} y={18} text-anchor='middle'>
          10 cm
        </text>
        <text x={12} y={trace.top - top - 11}>
          Rain read from their echo alone
        </text>
      </svg>
    </>
  );
}
