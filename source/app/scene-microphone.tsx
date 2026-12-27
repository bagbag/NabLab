import type { GridFieldObject } from '../model/field-document';
import { placeInCity } from '../model/microphone';
import { cityListener } from '../model/rubble-sound';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';

import './scene-microphone.css';

const metres = (away: number) => (away < 100 ? Math.round(away) : 5 * Math.round(away / 5));

/** The microphone of a scene, with what tells where it is. The canvas under it takes the drags. */
export function SceneMicrophone({
  at,
  size,
  city,
  indoors,
  view,
}: {
  at: ViewPoint;
  size: number;
  city: GridFieldObject | undefined;
  indoors: boolean;
  view: ViewTransform;
}) {
  const { x, y } = viewWorldToCss(view, at),
    away = city && (placeInCity(at, city.frame)?.away ?? cityListener);
  return (
    <div
      class='scene-microphone'
      data-microphone
      style={{ left: `${x}px`, top: `${y}px`, height: `${Math.max(30, size * view.pixelsPerWorld)}px` }}
    >
      <svg viewBox='-10 -14 20 28' aria-hidden='true'>
        <rect x={-4.5} y={-13} width={9} height={16} rx={4.5} />
        <path d='M-8 -2v1a8 8 0 0 0 16 0v-1M0 7v6M-5 13h10' />
      </svg>
      <span>
        {indoors
          ? 'Indoors'
          : away === undefined
            ? 'Microphone'
            : away > 5
              ? `${metres(away)} m`
              : 'In the street'}
      </span>
    </div>
  );
}
