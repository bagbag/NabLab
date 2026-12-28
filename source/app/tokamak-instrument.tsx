import { useEffect, useRef, useState } from 'preact/hooks';

import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import type { TokamakMoment } from '../model/tokamak-run';
import { machine, tokamakView } from '../model/tokamak-scene';
import { viewCssToWorld, viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import type { MainController } from './main-controller';

import './tokamak-instrument.css';

export const shownTokamak = (object: FieldObjectDefinition | undefined): GridFieldObject | undefined =>
  object?.kind === 'grid' && object.grid.solver === 'tokamak' && object.appearance === 'tokamak'
    ? object
    : undefined;

const megawatts = (value: number) => `${Math.round(value / 1e6)} MW`;

/** One value over the last minute, `at` places after the time in `past`. */
function Curve({
  past,
  at,
  least,
  most,
  name,
}: {
  past: Float32Array;
  at: number;
  least: number;
  most: number;
  name: string;
}) {
  const end = Math.max(20, past.at(-3) ?? 0),
    from = Math.max(0, end - 60),
    x = (time: number) => 30 + (190 * (time - from)) / (end - from),
    y = (value: number) => 66 - (56 * (Math.max(least, Math.min(most, value)) - least)) / (most - least),
    points: string[] = [];
  for (let k = 0; k < past.length; k += 3) {
    if (past[k] >= from) {
      points.push(`${x(past[k]).toFixed(1)},${y(past[k + at]).toFixed(1)}`);
    }
  }
  return (
    <svg viewBox='0 0 230 82' role='img' aria-label={name}>
      <path class='axes' d='M30 8V66H222' />
      {[least, (least + most) / 2, most].map((value) => (
        <text key={value} x={26} y={y(value) + 3} text-anchor='end'>
          {`${value}`.replace('-', '−')}
        </text>
      ))}
      <text x={34} y={8}>
        {name}
      </text>
      <text x={222} y={78} text-anchor='end'>
        {`${Math.round(end)} s`}
      </text>
      <polyline points={points.join(' ')} />
    </svg>
  );
}

/** The hand on the ring, and how hot it is and how long it has lasted. */
export function TokamakInstrument({
  controller,
  grid,
  moment,
  hand,
  view,
}: {
  controller: MainController;
  grid: GridFieldObject;
  moment: TokamakMoment;
  /** Only the Hand steers: the other tools act on the picture beneath. */
  hand: boolean;
  view: ViewTransform;
}) {
  const holding = useRef(false),
    [open, setOpen] = useState(false),
    /** Once the ring was held, nobody need be told. */
    [known, setKnown] = useState(false),
    /** Where the pointer took the ring and is now, in CSS pixels, and where the ring was then. */
    [grip, setGrip] = useState<
      Readonly<{ from: ViewPoint; to: ViewPoint; side: number; r: number; z: number }> | undefined
    >(),
    /** CSS pixels a metre, and where a place of the machine is. */
    scale = (view.pixelsPerWorld * grid.frame.size) / tokamakView.unit,
    middle = viewWorldToCss(view, grid.frame),
    place = (x: number, y: number) => ({
      x: middle.x + scale * (x - tokamakView.x),
      y: middle.y - scale * (y - tokamakView.y),
    }),
    { box } = machine,
    burning = moment.phase === 'burning';
  const hold = (event: PointerEvent & { currentTarget: HTMLElement }, side: number, holds: boolean) => {
    const frame = event.currentTarget.parentElement!.getBoundingClientRect(),
      to = { x: event.clientX - frame.left, y: event.clientY - frame.top },
      { x, y } = viewCssToWorld(view, to);
    controller.holdBall(grid.id, [x, y], holds);
    setGrip(holds ? (now) => ({ from: to, side, r: moment.r, z: moment.z, ...now, to }) : undefined);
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
  const follows = grip && {
      x: grip.from.x + grip.side * scale * (moment.r - grip.r),
      y: grip.from.y - scale * (moment.z - grip.z),
    },
    label = place(moment.r, moment.z);
  return (
    <>
      {hand &&
        [1, -1].map((side) => {
          const corner = place(side > 0 ? box.left : -box.right, box.top);
          return (
            <div
              key={side}
              class='tokamak-chamber'
              data-tokamak-chamber={side > 0 ? 'right' : 'left'}
              style={{
                left: `${corner.x}px`,
                top: `${corner.y}px`,
                width: `${scale * (box.right - box.left)}px`,
                height: `${scale * (box.top - box.bottom)}px`,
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
                setKnown(true);
                hold(event, side, true);
              }}
              onPointerMove={(event) => {
                if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                  event.stopPropagation();
                  hold(event, side, true);
                }
              }}
              onLostPointerCapture={(event) => hold(event, side, false)}
            />
          );
        })}
      {burning && grip && follows && (
        <svg class='tokamak-mark tokamak-grip' aria-hidden>
          <line x1={follows.x} y1={follows.y} x2={grip.to.x} y2={grip.to.y} />
          <circle cx={follows.x} cy={follows.y} r='5' />
          <circle cx={grip.to.x} cy={grip.to.y} r='9' />
        </svg>
      )}
      {burning && hand && !known && !grid.grid.params.steers && (
        <span class='tokamak-mark tokamak-hint' style={{ left: `${label.x}px`, top: `${label.y}px` }}>
          Drag the ring
        </span>
      )}
      <div class='tokamak-panel' data-tokamak-height={moment.z}>
        <span>Hottest</span>
        <output data-tokamak-hottest={moment.hottest}>
          {burning ? `${Math.round(moment.hottest)} million °C` : '–'}
        </output>
        <span>Held</span>
        <output data-tokamak-held={moment.held}>{`${moment.held.toFixed(1)} s`}</output>
        {moment.longest > 0 && (
          <small data-tokamak-longest>{`longest by hand ${moment.longest.toFixed(1)} s`}</small>
        )}
        {moment.phase === 'out' && <strong data-tokamak-out>It touched the wall and went out.</strong>}
        <button
          type='button'
          aria-expanded={open}
          onPointerDown={(event) => event.stopPropagation()}
          onPointerUp={(event) => event.stopPropagation()}
          onClick={() => setOpen(!open)}
        >
          Curves and power
        </button>
        {open && (
          <div class='tokamak-more'>
            <Curve past={moment.past} at={1} least={0} most={160} name='million °C' />
            <Curve past={moment.past} at={2} least={-4} most={4} name='height of the ring, m' />
            <span>Current in the ring</span>
            <output>{`${(moment.current / 1e6).toFixed(1)} MA`}</output>
            <span>Heating</span>
            <output>{megawatts(moment.watts)}</output>
            <span>Heat to the tiles</span>
            <output>{megawatts(moment.lost)}</output>
            <span>Light of the gas</span>
            <output>{megawatts(moment.light)}</output>
            <span>Hottest tile</span>
            <output>{`${Math.round(Math.max(...moment.tiles))} °C`}</output>
            <span>Height to width</span>
            <output>{burning ? moment.tall.toFixed(2) : '–'}</output>
            <span>Safety factor (kinks below 2)</span>
            <output>{burning ? moment.safety.toFixed(1) : '–'}</output>
          </div>
        )}
      </div>
    </>
  );
}
