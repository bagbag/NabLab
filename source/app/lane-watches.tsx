import { viewWorldToCss, type ViewTransform } from '../model/view-transform';
import type { LaneWatch } from '../runtime/magnet-table';

import './lane-watches.css';

/** A stopwatch above each lane of a magnetic brake: the seconds since its magnet was let go, held once it is down. */
export function LaneWatches({ lanes, view }: { lanes: readonly LaneWatch[]; view: ViewTransform }) {
  return (
    <>
      {lanes.map(({ id, material, seconds, landed, ...at }) => {
        const { x, y } = viewWorldToCss(view, at);
        return (
          <div
            key={id}
            class='lane-watch'
            data-landed={landed || undefined}
            style={{ left: `${x}px`, top: `${y}px` }}
          >
            <span>{material[0].toUpperCase() + material.slice(1)}</span>
            <output data-lane-watch={material}>{seconds.toFixed(2)} s</output>
          </div>
        );
      })}
    </>
  );
}
