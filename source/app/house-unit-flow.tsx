import { houseMetres, houseSpot } from '../model/house-scene';
import { unitPace } from '../model/house-unit';
import { viewWorldToCss, type ViewTransform } from '../model/view-transform';
import { unitDucts, unitLanes } from './house-skin';

/** Dashes that run with the air through the ventilation unit's ducts and between its plates. */
export function HouseUnitFlow({
  view,
  fan,
  time,
}: Readonly<{ view: ViewTransform; fan: number; time: number }>) {
  const foot = viewWorldToCss(view, houseSpot(0, 0)),
    scale = view.pixelsPerWorld / houseMetres;
  // In ducts of 20 cm × 20 cm for both rooms of a stream, as much faster than true as the air in the rooms.
  const run = ((unitPace * fan) / 3600 / 0.04 / 4) * time;
  const dashes = (points: readonly (readonly [number, number])[], key: string) => (
    <polyline
      key={key}
      points={points.map(([x, up]) => `${x},${-up}`).join(' ')}
      stroke-dashoffset={-(run % 0.4)}
    />
  );
  return (
    <svg
      class='explorer-probe-overlay'
      aria-hidden='true'
      width={view.raster.cssWidth}
      height={view.raster.cssHeight}
    >
      <g
        transform={`translate(${foot.x} ${foot.y}) scale(${scale})`}
        fill='none'
        stroke='#22323e'
        stroke-opacity='0.55'
        stroke-width='0.035'
        stroke-linecap='round'
        stroke-dasharray='0.12 0.28'
      >
        {unitDucts.map(({ points }, k) => dashes(points, `duct-${k}`))}
        {unitLanes.map(({ x, fresh, low, high }) =>
          dashes(
            fresh
              ? [
                  [x, high],
                  [x, low],
                ]
              : [
                  [x, low],
                  [x, high],
                ],
            `lane-${x}`,
          ),
        )}
      </g>
    </svg>
  );
}
