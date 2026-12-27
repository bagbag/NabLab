import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import { viewWorldToCss, type ViewTransform } from '../model/view-transform';
import { bowlRadius } from '../model/wine-glass';
import { drawnLarger, onPicture, wineView } from '../model/wine-scene';
import type { WineReading } from '../runtime/wine-grid';

import './wine-instrument.css';

export const shownWine = (object: FieldObjectDefinition | undefined): GridFieldObject | undefined =>
  object?.kind === 'grid' && object.grid.solver === 'wine' && object.appearance === 'wine-glass'
    ? object
    : undefined;

const rim = 1000 * bowlRadius(1),
  /** The oval of a rim that goes so many millimetres out towards the loudspeaker, as the picture draws it. */
  oval = (out: number) =>
    `M${Array.from({ length: 72 }, (_, k) => {
      const turn = (2 * Math.PI * k) / 72,
        r = rim + drawnLarger * out * Math.cos(2 * turn),
        // The wall keeps its length, so it also goes round a little.
        around = turn - (drawnLarger * out * Math.sin(2 * turn)) / (2 * rim);
      return `${(r * Math.cos(around)).toFixed(2)} ${(r * Math.sin(around)).toFixed(2)}`;
    }).join('L')}Z`,
  least = 0.001,
  millimetres = (value: number) =>
    value < 0.0005 ? '0 mm' : `${value < 0.0995 ? value.toFixed(3) : value.toFixed(2)} mm`;

/** The rim from above, the two pitches, and how near the swing is to the break. */
export function WineInstrument({
  grid,
  reading,
  view,
}: {
  grid: GridFieldObject;
  reading: WineReading;
  view: ViewTransform;
}) {
  const { state, swing, now, limit, tone, speaker, spared, pieces } = reading,
    { frame } = grid,
    spot = onPicture(0, 0, 168),
    at = viewWorldToCss(view, {
      x: frame.x + ((spot.x - rim - 22) / wineView.width) * frame.size,
      y: frame.y - (spot.y / wineView.width) * frame.size,
    }),
    most = 1.4 * limit,
    share = (value: number) => Math.min(1, Math.max(0, Math.log(value / least) / Math.log(most / least))),
    whole = state === 'whole';
  return (
    <>
      {whole && swing >= 0.0005 && (
        <span class='wine-swing' style={{ left: `${at.x}px`, top: `${at.y}px` }}>
          {tone && <strong>{tone.toFixed(1)} Hz</strong>}
          <span>
            rim <output data-wine-swing={swing.toFixed(4)}>{millimetres(swing)}</output> in and out
          </span>
        </span>
      )}
      <figure class='wine-side' data-wine-state={state}>
        <figcaption>
          {whole ? 'The rim from above' : state === 'breaks' ? 'It breaks, in slow motion' : 'Broken'}
        </figcaption>
        {whole && (
          <svg viewBox='-58 -54 132 108' aria-hidden='true'>
            <path class='wine-speaker' data-on={!!speaker || undefined} d='M62 -20H70V20H62L56 9V-9Z' />
            {swing > 0.01 && (
              <>
                <path class='wine-reach' d={oval(swing)} />
                <path class='wine-reach' d={oval(-swing)} />
              </>
            )}
            <circle r={rim} class='wine-rest' />
            <path class='wine-rim' d={oval(now)} />
          </svg>
        )}
        <dl>
          <dt>Loudspeaker</dt>
          <dd data-wine-speaker={speaker?.hertz.toFixed(1)}>
            {speaker ? `${speaker.hertz.toFixed(1)} Hz, ${speaker.decibels.toFixed(0)} dB` : 'off'}
          </dd>
          <dt>Tone of the glass</dt>
          <dd data-wine-tone={tone?.toFixed(1)}>
            {tone ? `${tone.toFixed(1)} Hz` : whole ? 'tap to hear it' : 'gone'}
          </dd>
          {!whole && (
            <>
              <dt>Its rim swung</dt>
              <dd>{millimetres(swing)}</dd>
            </>
          )}
          {state === 'broken' && (
            <>
              <dt>Pieces that flew off</dt>
              <dd data-wine-pieces={pieces}>{pieces}</dd>
            </>
          )}
        </dl>
        {whole && (
          <div class='wine-bar' style={{ '--now': share(swing), '--limit': share(limit) }}>
            <i />
            <span>about {limit.toFixed(1)} mm breaks it</span>
          </div>
        )}
        {spared && (
          <p>Empty it would have broken now, so the loudspeaker stopped. Pour the water out to see it.</p>
        )}
      </figure>
    </>
  );
}
