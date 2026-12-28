import type { FieldDocument } from '../model/field-document';
import { houseLayout, houseMetres, houseOpenings, houseSpot, openIn } from '../model/house-scene';
import { viewWorldToCss, type ViewTransform } from '../model/view-transform';
import type { HouseReading } from '../runtime/house-gauge';
import { wordSize } from './skin-pens';

const { chimney, width } = houseLayout,
  /** m³/h under which an opening passes nothing worth an arrow, and those of the longest one. */
  shown = { least: 50, most: 20_000 } as const,
  colors = { inward: '#1c63a8', outward: '#a8481f' } as const;

/** What passes the open windows and the chimney: an arrow each way where that air goes, with its m³/h. */
export function HouseFlows({
  document,
  view,
  flows,
}: Readonly<{ document: FieldDocument; view: ViewTransform; flows: HouseReading['flows'] }>) {
  const open = openIn(document),
    { cssWidth, cssHeight } = view.raster,
    metre = view.pixelsPerWorld / houseMetres,
    size = wordSize(0.17 * metre);
  return (
    <svg
      class='explorer-probe-overlay'
      style={{ zIndex: 2 }}
      width={cssWidth}
      height={cssHeight}
      data-house-flows={flows
        .filter(({ id }) => open.has(id))
        .map(({ id, inward, outward }) => `${id} ${inward.flow.toFixed(0)} ${outward.flow.toFixed(0)}`)
        .join(', ')}
    >
      {flows
        .filter(({ id }) => open.has(id))
        .flatMap(({ id, ...ways }) => {
          const [left, , low, high] = houseOpenings.find((opening) => opening.id === id)!.gap,
            up = id === 'chimney-flap',
            // The way out of the house: left, right, or up.
            out = up ? { x: 0, y: -1 } : { x: left === 0 ? -1 : 1, y: 0 };
          return (['inward', 'outward'] as const).map((way) => {
            const { flow, at } = ways[way];
            if (flow < shown.least) {
              return null;
            }
            // The chimney stands a metre from the right-hand wall.
            const long = (0.3 + (out.x > 0 ? 0.42 : 0.8) * Math.sqrt(Math.min(1, flow / shown.most))) * metre,
              // Just outside the wall, or over the flue.
              from = viewWorldToCss(
                view,
                up
                  ? houseSpot((chimney.flue[0] + chimney.flue[1]) / 2, at + 0.2)
                  : houseSpot(left === 0 ? -0.12 : width + 0.12, at),
              ),
              far = { x: from.x + long * out.x, y: from.y + long * out.y },
              [tail, tip] = way === 'outward' ? [from, far] : [far, from],
              turn = (Math.atan2(tip.y - tail.y, tip.x - tail.x) * 180) / Math.PI,
              head = 0.17 * metre,
              label = `${(10 * Math.round(flow / 10)).toLocaleString('en')} m³/h`,
              wide = 0.56 * size * label.length + 0.9 * size,
              // Left of the chimney's arrow, at the end of one on the left, and beside one that has the chimney before it.
              x = up
                ? far.x - 0.25 * metre - wide / 2
                : out.x < 0
                  ? far.x - wide / 2 - 0.08 * metre
                  : from.x + wide / 2,
              y = up
                ? (from.y + far.y) / 2
                : out.x < 0
                  ? far.y
                  : far.y + (at > (low + high) / 2 ? -1 : 1) * (0.12 * metre + size);
            return (
              <g key={`${id}-${way}`} data-house-flow={`${id} ${way}`}>
                <g stroke='#f6fafb' stroke-width={0.03 * metre} paint-order='stroke' fill={colors[way]}>
                  <path
                    transform={`translate(${tip.x} ${tip.y}) rotate(${turn})`}
                    d={`M0 0L${-head} ${-0.55 * head}V${-0.2 * head}H${-long}V${0.2 * head}H${-head}V${0.55 * head}Z`}
                  />
                </g>
                <rect
                  x={x - wide / 2}
                  y={y - 0.85 * size}
                  width={wide}
                  height={1.7 * size}
                  rx={0.35 * size}
                  fill={colors[way]}
                />
                <text
                  x={x}
                  y={y}
                  text-anchor='middle'
                  dominant-baseline='central'
                  fill='#fff'
                  font-size={size}
                  font-weight='700'
                >
                  {label}
                </text>
              </g>
            );
          });
        })}
    </svg>
  );
}
