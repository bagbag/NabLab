import type { SkinView } from '../looks';
import { blockKinds } from '../model/building-block';
import type { BuildingPicture } from '../runtime/building-grid';
import { SkinLegend } from './skin-legend';

import './city-instrument.css';

/** Metres between two houses beside each other. */
const gap = 3;

/** How much of each house still stands, and of all of them; below it what the colours of the view on say. */
export function BuildingInstrument({
  place: { houses },
  standing,
  each,
  shown,
}: Pick<BuildingPicture, 'place' | 'standing' | 'each'> & { shown: SkinView | undefined }) {
  const outlines = houses.map(({ kind }, k) => ({
      left: houses.slice(0, k).reduce((sum, one) => sum + blockKinds[one.kind].long + gap, 0),
      width: blockKinds[kind].long,
      height: 3 * blockKinds[kind].storeys,
    })),
    high = Math.max(...outlines.map(({ height }) => height)),
    { left, width } = outlines.at(-1)!;
  return (
    <div class='city-standing'>
      <svg viewBox={`0 ${-high} ${left + width} ${high}`} style={{ height: '2.7rem' }} aria-hidden='true'>
        {outlines.map(({ left, width, height }, k) => (
          <g key={left}>
            <rect class='city-was' x={left} y={-height} width={width} height={height} />
            <rect class='city-is' x={left} y={-height * each[k]} width={width} height={height * each[k]} />
          </g>
        ))}
      </svg>
      <span>Still standing</span>
      <output data-building-standing>{Math.round(100 * standing)} %</output>
      {shown && <SkinLegend shown={shown} />}
    </div>
  );
}
