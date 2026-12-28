import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import { crackedThrough, type DropReading } from '../runtime/drop-grid';

import './drop-instrument.css';

export const shownDrop = (object: FieldObjectDefinition | undefined): GridFieldObject | undefined =>
  object?.kind === 'grid' && object.grid.solver === 'drop' && object.appearance === 'glass-drop'
    ? object
    : undefined;

function says({ state, slowly, torn, clock }: DropReading) {
  switch (state) {
    case 'hot':
      return slowly ? 'Soft glass, 1000 °C' : 'Soft glass, 1000 °C, over cold water';
    case 'cools':
      return slowly ? 'It cools for a day in an oven' : 'It cools in water, twice as fast as real';
    case 'lifts':
      return 'Onto the bench';
    case 'flies':
      return 'Powder';
    default:
      return torn > 0.985
        ? 'All of it goes to powder'
        : torn > crackedThrough && state === 'ready'
          ? 'Cracked through: take a new drop'
          : torn > 0.005
            ? state === 'ready'
              ? 'It has cracked'
              : 'It cracks'
            : clock === undefined
              ? 'Ready: hit the head or snip the tail'
              : 'It holds';
  }
}
const time = (clock: number) => (clock < 1000 ? `${clock.toFixed(1)} µs` : `${(clock / 1000).toFixed(1)} ms`);

/** What the drop goes through, the time since the blow, its push and how much has torn. */
export function DropInstrument({ reading }: { reading: DropReading }) {
  const { state, clock, push, torn } = reading;
  return (
    <figure class='drop-side' data-drop-state={state} data-drop-torn={torn.toFixed(3)}>
      <figcaption>{says(reading)}</figcaption>
      {clock !== undefined && (
        <dl>
          <dt>Since then</dt>
          <dd>{time(clock)}</dd>
          <dt>Hammer</dt>
          <dd>{push > 0.005 ? `${push.toFixed(1)} kN` : 'off'}</dd>
          <dt>Torn</dt>
          <dd>{(100 * torn).toFixed(0)} %</dd>
        </dl>
      )}
    </figure>
  );
}
