import type { CompositionFrame } from '../composition';
import { rainColours, rainMap, rainReach } from '../model/rain';
import type { ViewTransform } from '../model/view-transform';

import './rain-instrument.css';

/** Words and key around the map that the radar draws of the rain (fields/field-rain.wgsl draws the map itself). */
export function RainInstrument({
  frame,
  view,
  heard,
}: {
  frame: CompositionFrame;
  view: ViewTransform;
  /** Whether the beam has turned at all. */
  heard: boolean;
}) {
  const map = rainMap(view, frame),
    x = map.middle.x - map.left,
    y = map.middle.y - map.top,
    step = (2 * map.radius) / rainColours.length,
    low = y + map.radius + 24;
  return (
    <svg
      class='rain-screen'
      style={{ left: `${map.left}px`, top: `${map.top}px` }}
      width={map.width}
      height={map.height}
      role='img'
      aria-label='Rain that the radar reads from its echoes'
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
      {rainColours.map(([from, colour], k) => (
        <g key={from} transform={`translate(${x - map.radius + k * step} ${low})`}>
          <rect width={step + 0.5} height={12} fill={colour} />
          <text y={30} text-anchor='middle'>
            {from}
          </text>
        </g>
      ))}
      <text x={x} y={low + 52} text-anchor='middle'>
        Rain in mm an hour
      </text>
    </svg>
  );
}
