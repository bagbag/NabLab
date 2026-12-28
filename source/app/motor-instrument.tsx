import { useEffect, useRef } from 'preact/hooks';

import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import { fieldGrid, machine, machineScale } from '../model/motor-field';
import { viewCssToWorld, viewWorldToCss, type ViewTransform } from '../model/view-transform';
import type { MotorReading } from '../runtime/motor-grid';
import type { MainController } from './main-controller';

import './motor-instrument.css';

export const shownMotor = (object: FieldObjectDefinition | undefined): GridFieldObject | undefined =>
  object?.kind === 'grid' && object.grid.solver === 'motor' && object.appearance === 'electric-machine'
    ? object
    : undefined;

const watts = (value: number) => {
  const shown = Math.abs(value) < 0.005 ? 0 : value;
  return `${shown.toFixed(Math.abs(shown) < 10 ? 2 : 1)} W`;
};

/** The hand on the magnet of an electric machine, and where its power comes from and goes. */
export function MotorInstrument({
  controller,
  grid,
  reading,
  hand,
  view,
}: {
  controller: MainController;
  grid: GridFieldObject;
  reading: MotorReading;
  /** Only the Hand turns: the other tools act on the picture beneath. */
  hand: boolean;
  view: ViewTransform;
}) {
  const holding = useRef(false),
    battery = grid.grid.params.battery === 1,
    middle = viewWorldToCss(view, grid.frame),
    radius =
      ((machine.outside / (machineScale * 1000)) * view.pixelsPerWorld) / (grid.grid.size * fieldGrid.cell);
  const hold = (event: PointerEvent & { currentTarget: HTMLElement }, holds: boolean) => {
    const box = event.currentTarget.parentElement!.getBoundingClientRect(),
      { x, y } = viewCssToWorld(view, { x: event.clientX - box.left, y: event.clientY - box.top });
    controller.holdBall(grid.id, [x, y], holds);
    holding.current = holds;
  };
  useEffect(
    () => () => {
      if (holding.current) {
        controller.holdBall(grid.id, [0, 0], false);
      }
    },
    [controller, grid.id],
  );
  return (
    <>
      {hand && (
        <div
          class='motor-reach'
          data-motor-reach
          style={{
            left: `${middle.x - radius}px`,
            top: `${middle.y - radius}px`,
            width: `${2 * radius}px`,
            height: `${2 * radius}px`,
          }}
          onPointerDown={(event) => {
            if (event.button || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
              return;
            }
            event.stopPropagation();
            if (!event.isPrimary) {
              return;
            }
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            hold(event, true);
          }}
          onPointerMove={(event) => {
            if (event.currentTarget.hasPointerCapture(event.pointerId)) {
              event.stopPropagation();
              hold(event, true);
            }
          }}
          onLostPointerCapture={(event) => hold(event, false)}
        />
      )}
      <div class='motor-power'>
        <span>{battery ? 'Battery' : 'Your hand'}</span>
        <output data-motor-in>{watts(battery ? reading.battery : reading.hand)}</output>
        <span>{battery ? 'Fan' : 'Light'}</span>
        <output data-motor-out>{watts(battery ? reading.fan : reading.lamps)}</output>
        <span>Lost as heat</span>
        <output data-motor-lost>{watts(reading.lost)}</output>
        <span>Turns a minute</span>
        <output data-motor-rpm>{Math.abs(Math.round(reading.rpm / 10) * 10)}</output>
        <small>shown 20 times slower</small>
      </div>
    </>
  );
}
