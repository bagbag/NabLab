import { useSignal } from '@preact/signals';
import { useRef } from 'preact/hooks';

import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import { gridLattice } from '../model/grid-field';
import {
  core,
  heldFor,
  heldWithin,
  reactorGrid,
  reactorTasks,
  rodPlaces,
  tripAt,
  type ControlReading,
} from '../model/reactor';
import { viewWorldToCss, type ViewTransform } from '../model/view-transform';
import type { MainController } from './main-controller';

import './reactor-instrument.css';

export const shownReactor = (object: FieldObjectDefinition | undefined): GridFieldObject | undefined =>
  object?.kind === 'grid' && object.grid.solver === 'reactor' && object.appearance === 'reactor-core'
    ? object
    : undefined;

const percent = (share: number) => `${Math.round(100 * share)} %`,
  /** The gauge ends here. */
  most = 1.4,
  long = core.bottom - core.top;
const orders = [
  `Light the city: hold ${percent(reactorTasks[0])} for ${heldFor} s`,
  `Late at night: go down to ${percent(reactorTasks[1])}`,
  'Both done',
];

/** The rods to drag, all of them on one slider, the gauge and the task. */
export function ReactorInstrument({
  controller,
  grid,
  reading: { rods, wanted, power, dropped, task, held },
  hand,
  view,
}: {
  controller: MainController;
  grid: GridFieldObject;
  reading: ControlReading;
  /** Only the Hand takes rods: the other tools act on the picture beneath. */
  hand: boolean;
  view: ViewTransform;
}) {
  const grab = useRef(0),
    // What the slider was put to, until it is let go: the reading comes a few frames later.
    put = useSignal<number | undefined>(undefined),
    { i0, j0, h } = gridLattice(grid.grid, grid.frame),
    toCss = (x: number, y: number) =>
      viewWorldToCss(view, {
        x: (i0 - 0.5 + x / reactorGrid.cell) * h,
        y: (j0 - 0.5 + y / reactorGrid.cell) * h,
      }),
    move = (depth: number, rod?: number) =>
      controller.triggerGrid(
        grid.id,
        `rods ${Math.max(0, Math.min(1, depth)).toFixed(3)}${rod === undefined ? '' : ` ${rod}`}`,
      ),
    high = toCss(0, core.top),
    low = toCss(0, core.bottom),
    out = put.value ?? 1 - wanted.reduce((sum, depth) => sum + depth, 0) / wanted.length,
    goal = reactorTasks[task] as number | undefined;
  const depthAt = (event: PointerEvent & { currentTarget: HTMLElement }) =>
    (event.clientY - event.currentTarget.parentElement!.getBoundingClientRect().top - high.y) /
    (low.y - high.y);
  return (
    <>
      {hand &&
        rods.map((depth, rod) => {
          const at = toCss(rodPlaces[rod], core.top + depth * long);
          return (
            <div
              key={rod}
              class='reactor-rod'
              data-reactor-rod={rod}
              role='slider'
              tabIndex={0}
              aria-label={`Rod ${rod + 1}`}
              aria-orientation='vertical'
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(100 * (1 - depth))}
              aria-valuetext={`${percent(1 - depth)} out`}
              style={{ left: `${at.x}px`, top: `${at.y}px` }}
              onKeyDown={(event) => {
                const by = { ArrowUp: -0.02, ArrowDown: 0.02 }[event.key];
                if (by) {
                  event.preventDefault();
                  event.stopPropagation();
                  move(wanted[rod] + by, rod);
                }
              }}
              onPointerDown={(event) => {
                if (event.button || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
                  return;
                }
                event.stopPropagation();
                if (!event.isPrimary) {
                  return;
                }
                event.currentTarget.setPointerCapture(event.pointerId);
                grab.current = depth - depthAt(event);
              }}
              onPointerMove={(event) => {
                if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                  event.stopPropagation();
                  move(depthAt(event) + grab.current, rod);
                }
              }}
            >
              <i />
            </div>
          );
        })}
      <div class='reactor-state' data-reactor-state={dropped ? 'dropped' : task}>
        <strong>{dropped ? 'The rods fell: the city goes dark' : orders[task]}</strong>
        {dropped ? (
          <span>Draw them up again.</span>
        ) : goal === undefined ? (
          <span>Try it with single rods.</span>
        ) : (
          <span class='reactor-held'>
            <i style={{ width: `${(100 * held) / heldFor}%` }} />
            <em>{held ? `${Math.floor(held)} of ${heldFor} s` : `Within ${100 * heldWithin} points`}</em>
          </span>
        )}
        <span>
          Power <output data-reactor-power={power.toFixed(3)}>{percent(power)}</output>
        </span>
        <div class='reactor-gauge'>
          <i style={{ width: `${(100 * Math.min(most, power)) / most}%` }} />
          {goal !== undefined && (
            <b
              style={{
                left: `${(100 * (goal - heldWithin)) / most}%`,
                width: `${(200 * heldWithin) / most}%`,
              }}
            />
          )}
          <u style={{ left: `${(100 * tripAt) / most}%` }} />
        </div>
        <label>
          All rods <output>{percent(out)} out</output>
          <input
            type='range'
            min='0'
            max='100'
            step='0.5'
            value={100 * out}
            aria-label='All rods'
            onInput={({ currentTarget }) => {
              put.value = Number(currentTarget.value) / 100;
              move(1 - put.value);
            }}
            onChange={() => (put.value = undefined)}
          />
        </label>
        <small>
          <i data-kind='fast' /> fast <i data-kind='slow' /> slow <i data-kind='late' /> still to come
        </small>
      </div>
    </>
  );
}
