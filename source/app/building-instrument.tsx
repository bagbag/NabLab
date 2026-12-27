import type { SkinView } from '../looks';
import { SkinLegend } from './skin-legend';

import './city-instrument.css';

/** How much of the house still stands; below it what the colours of the view on say. */
export function BuildingInstrument({ standing, shown }: { standing: number; shown: SkinView | undefined }) {
  return (
    <div class='city-standing'>
      <svg viewBox='0 -21 13 21' style={{ width: '1.7rem' }} aria-hidden='true'>
        <rect class='city-was' y={-21} width={13} height={21} />
        <rect class='city-is' y={-21 * standing} width={13} height={21 * standing} />
      </svg>
      <span>Still standing</span>
      <output data-building-standing>{Math.round(100 * standing)} %</output>
      {shown && <SkinLegend shown={shown} />}
    </div>
  );
}
