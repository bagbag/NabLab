import { useEffect, useRef } from 'preact/hooks';

import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import { viewWorldToCss, type ViewTransform } from '../model/view-transform';
import { bowlRadius } from '../runtime/grid-solvers/vessel';
import type { MainController } from './main-controller';

import './vessel-instrument.css';

export const stirredBowl = (object: FieldObjectDefinition | undefined): GridFieldObject | undefined =>
  object?.kind === 'grid' && object.grid.solver === 'vessel' && object.appearance === 'stirred-bowl'
    ? object
    : undefined;

const limit = 50;

/** The hand on a stirred bowl's rod, which takes hold anywhere in the bowl, and the count of its turns. */
export function VesselInstrument({
  controller,
  grid,
  turns,
  grip,
  view,
}: {
  controller: MainController;
  grid: GridFieldObject;
  /** Where the crank stands in the picture, in turns since the drops went in. */
  turns: number;
  /** The other tools act on the picture beneath. */
  grip: boolean;
  view: ViewTransform;
}) {
  const owner = useRef({}).current;
  useEffect(() => () => controller.endPropertyGesture(owner), [controller, owner]);
  const held = useRef<{ angle: number; asked: number } | undefined>(undefined);
  const middle = viewWorldToCss(view, grid.frame),
    radius = bowlRadius(grid.grid) * grid.frame.size * view.pixelsPerWorld;
  const pointed = (event: PointerEvent & { currentTarget: HTMLElement }) => {
    const box = event.currentTarget.getBoundingClientRect(),
      x = event.clientX - box.left - box.width / 2,
      y = event.clientY - box.top - box.height / 2;
    // Around the very middle a small move would be a wild turn.
    return Math.hypot(x, y) < 0.08 * radius ? undefined : Math.atan2(y, x) / (2 * Math.PI);
  };
  const ask = (value: number) =>
    void controller
      .edit(
        [
          {
            kind: 'patch-grid-parameter',
            target: grid.id,
            parameter: 'turns',
            value: Math.round(1000 * Math.max(-limit, Math.min(limit, value))) / 1000,
          },
        ],
        `vessel-${grid.id}-turns`,
      )
      .catch(() => {
        // The controller reports edit refusal with the rest of the scene's errors.
      });
  const angle = 2 * Math.PI * turns,
    shown = Math.abs(turns) < 0.005 ? 0 : turns;
  return (
    <>
      {grip && (
        <div
          class='vessel-grip'
          title='Drag round to turn the rod'
          data-vessel-grip
          style={{
            left: `${middle.x}px`,
            top: `${middle.y}px`,
            width: `${2 * radius}px`,
            height: `${2 * radius}px`,
          }}
          onPointerDown={(event) => {
            event.stopPropagation();
            if (event.button || controller.replacementPending.value) {
              return;
            }
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            controller.beginPropertyGesture('vessel-turns', 'Turns', owner);
            held.current = { angle: pointed(event) ?? 0, asked: turns };
            ask(turns);
          }}
          onPointerMove={(event) => {
            event.stopPropagation();
            const at = pointed(event),
              hand = held.current;
            if (!hand || at === undefined) {
              return;
            }
            const step = at - hand.angle;
            hand.angle = at;
            hand.asked += step - Math.round(step);
            // A hand faster than the rod can turn gains whole turns on it; those it does not make up later.
            const ahead = hand.asked - turns;
            if (Math.abs(ahead) > 1) {
              hand.asked -= Math.trunc(ahead);
            }
            ask(hand.asked);
          }}
          onPointerUp={(event) => event.stopPropagation()}
          onLostPointerCapture={() => {
            held.current = undefined;
            controller.endPropertyGesture(owner);
          }}
        />
      )}
      <div class='vessel-turns'>
        <svg viewBox='-20 -20 40 40' aria-hidden='true'>
          <circle r='17' fill='none' stroke='#5a6a80' stroke-width='2' />
          <path
            d={`M 0 0 L 17 0 A 17 17 0 ${Math.abs(turns % 1) > 0.5 ? 1 : 0} ${turns < 0 ? 0 : 1} ${17 * Math.cos(angle)} ${17 * Math.sin(angle)} Z`}
            fill='#e8a03a90'
          />
          <line
            x2={17 * Math.cos(angle)}
            y2={17 * Math.sin(angle)}
            stroke='#fff'
            stroke-width='3'
            stroke-linecap='round'
          />
          <circle cx='17' r='3' fill='#e8a03a' />
        </svg>
        <span>Turns</span>
        <output data-vessel-turns>{shown.toFixed(2).replace('-', '−')}</output>
      </div>
    </>
  );
}
