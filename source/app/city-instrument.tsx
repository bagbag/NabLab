import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import type { CityStanding } from '../runtime/city-grid';

import './city-instrument.css';

export const cityBlockGrid = (object: FieldObjectDefinition | undefined): GridFieldObject | undefined =>
  object?.kind === 'grid' && object.grid.solver === 'city' && object.appearance === 'city-block'
    ? object
    : undefined;

/** The skyline's outlines, left to right: middle, width and height. */
const outlines = [
  [9, 14, 14],
  [30, 18, 44],
  [51, 14, 19],
  [70, 13, 39],
  [84, 5, 34],
] as const;

/** How much of each building still stands, and of all of them. */
export function CityInstrument({ standing }: { standing: CityStanding }) {
  const { each, all } = standing;
  return (
    <div class='city-standing'>
      <svg viewBox='0 0 90 46' aria-hidden='true'>
        {outlines.map(([x, width, height], k) => (
          <g key={x}>
            <rect class='city-was' x={x - width / 2} y={45 - height} width={width} height={height} />
            <rect
              class='city-is'
              x={x - width / 2}
              y={45 - height * (each[k] ?? 1)}
              width={width}
              height={height * (each[k] ?? 1)}
            />
          </g>
        ))}
      </svg>
      <span>Still standing</span>
      <output data-city-standing>{Math.round(100 * all)} %</output>
    </div>
  );
}
