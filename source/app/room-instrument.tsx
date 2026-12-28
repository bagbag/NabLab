import { useRef } from 'preact/hooks';

import type { FieldDocument } from '../model/field-document';
import {
  roomAc,
  roomSeat,
  roomMetres,
  roomOpenings,
  roomWindow,
  type RoomOpening,
} from '../model/scene-presentation';
import { viewWorldToCss, type ViewTransform } from '../model/view-transform';
import { seatCelsius, type RoomReading } from '../runtime/room-gauge';
import { homeBoxes } from './home-boxes';
import { armchairPicture } from './home-pictures';

import './room-instrument.css';

type Air = Readonly<{ left: number; right: number; floor: number }>;

/** The air of a furnished room in world units, while `id` is one. */
export function roomAirOf(document: FieldDocument, id: string): Air | undefined {
  const grid = document.root.children.find((node) => node.id === id);
  if (grid?.kind !== 'grid' || grid.appearance !== 'furnished-room') {
    return undefined;
  }
  const { x, y } = grid.frame;
  const { width, height } = grid.grid.extent;
  // The grid goes on past the right-hand wall, with the outdoor air.
  const right = x + width / 2 - roomWindow.wall - roomWindow.outdoors;
  return { left: x - width / 2, right, floor: y + height / 2 };
}

/** The grip over the armchair, centred on its upper sensor. */
export function roomSeatGrip(view: ViewTransform) {
  const metre = view.pixelsPerWorld / roomMetres;
  return { width: `${Math.max(44, 0.8 * metre)}px`, height: `${2.2 * metre}px`, borderRadius: '6px' };
}

/** The window worked by hand: a click goes on to the next opening, a drag into the room opens and back shuts. */
export function RoomWindowGrip({
  view,
  air,
  opening,
  onOpening,
}: Readonly<{
  view: ViewTransform;
  air: Air;
  opening: RoomOpening;
  onOpening: (opening: RoomOpening) => void;
}>) {
  const from = viewWorldToCss(view, { x: air.right - roomWindow.wall, y: roomWindow.top });
  const to = viewWorldToCss(view, { x: air.right + 2 * roomWindow.wall, y: roomWindow.bottom });
  const { cssWidth, cssHeight } = view.raster;
  const press = useRef<number | undefined>(undefined);
  const at = roomOpenings.indexOf(opening);
  const go = (index: number) => {
    const next = roomOpenings[Math.max(0, Math.min(roomOpenings.length - 1, index))];
    if (next !== opening) {
      onOpening(next);
    }
  };
  const label = `Window ${opening}: click or drag to change`;
  return (
    <button
      type='button'
      class='explorer-probe-handle'
      data-room-window={opening}
      aria-label={label}
      title={label}
      style={{
        left: `${(50 * (from.x + to.x)) / cssWidth}%`,
        top: `${(50 * (from.y + to.y)) / cssHeight}%`,
        width: `${Math.max(32, to.x - from.x)}px`,
        height: `${to.y - from.y}px`,
        borderRadius: '6px',
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) {
          return;
        }
        event.stopPropagation();
        press.current = event.clientX;
        if (event.isTrusted) {
          event.currentTarget.setPointerCapture(event.pointerId);
        }
      }}
      onPointerUp={(event) => {
        if (press.current === undefined) {
          return;
        }
        event.stopPropagation();
        const moved = event.clientX - press.current;
        press.current = undefined;
        go(Math.abs(moved) < 8 ? (at + 1) % roomOpenings.length : at - Math.sign(moved));
      }}
      onClick={(event) => {
        // A key's click; the pointer's is handled above.
        if (event.detail === 0) {
          go((at + 1) % roomOpenings.length);
        }
      }}
    />
  );
}

/** Warm air over cold at the ankles bothers people from about this many kelvin on (ISO 7730, category B). */
const mostApart = 3;
/** Metres from the armchair's headrest to its picture's middle. */
const headrest = 0.16;

/** The armchair with a sensor where the ankles are and one on the headrest, and what they read. */
export function RoomSeat({
  view,
  air,
  x,
  reading,
  clip,
}: Readonly<{
  view: ViewTransform;
  air: Air;
  x: number;
  reading: RoomReading | undefined;
  clip?: Readonly<{ minX: number; maxX: number }>;
}>) {
  const metre = view.pixelsPerWorld / roomMetres,
    foot = viewWorldToCss(view, { x, y: air.floor }),
    wall = viewWorldToCss(view, { x: air.right, y: air.floor }),
    celsius = reading && seatCelsius(reading, x),
    apart = celsius && celsius[1] - celsius[0],
    // Beside the wall the numbers go to the other side.
    side = foot.x + 0.75 * metre + 9.5 * 16 > wall.x ? 'left' : 'right',
    at = (up: number) => ({
      left: `${foot.x + (side === 'left' ? -0.3 : 0.7) * metre}px`,
      top: `${foot.y - up * metre}px`,
    }),
    { left, right, low, high } = homeBoxes.armchair;
  return (
    <div
      class='room-seat'
      data-room-seat={celsius?.map((value) => value.toFixed(1)).join(' ') ?? ''}
      data-side={side}
      role='img'
      aria-label={
        celsius
          ? `Armchair: ${celsius.map((value, k) => `${value.toFixed(1)} °C at ${roomSeat.heights[k]} m`).join(', ')}`
          : 'Armchair'
      }
      style={clip && { clipPath: `inset(0 calc(100% - ${clip.maxX}px) 0 ${clip.minX}px)` }}
    >
      {/* Its headrest stands at `x`. */}
      <img
        src={armchairPicture}
        alt=''
        style={{
          left: `${foot.x + (left + headrest) * metre}px`,
          top: `${foot.y - high * metre}px`,
          width: `${(right - left) * metre}px`,
          height: `${(high - low) * metre}px`,
        }}
      />
      {roomSeat.heights.map((up) => (
        <i key={up} style={{ left: `${foot.x}px`, top: `${foot.y - up * metre}px` }} />
      ))}
      {celsius?.map((value, k) => (
        <p key={k} style={at(roomSeat.heights[k])}>
          <span>{roomSeat.heights[k].toFixed(1)} m</span>
          <output>{value.toFixed(1)} °C</output>
        </p>
      ))}
      {apart !== undefined && (
        <p
          class='apart'
          data-room-apart={apart.toFixed(1)}
          data-too-much={apart > mostApart || undefined}
          style={at((roomSeat.heights[0] + roomSeat.heights[1]) / 2)}
        >
          <span>Head to ankles</span>
          <output>{apart.toFixed(1)} K</output>
        </p>
      )}
    </div>
  );
}

/** What passes the air conditioner's outlet, beside the unit. */
export function RoomUnit({
  view,
  air,
  unit: { x, y, celsius, flow, heat },
}: Readonly<{ view: ViewTransform; air: Air; unit: NonNullable<RoomReading['unit']> }>) {
  const middle = { x: x - roomAc.outlet.x, y: y - roomAc.outlet.y },
    right = viewWorldToCss(view, { x: middle.x + roomAc.halfWidth, y: middle.y }),
    left = viewWorldToCss(view, { x: middle.x - roomAc.halfWidth, y: middle.y }),
    wall = viewWorldToCss(view, { x: air.right, y: middle.y }),
    side = right.x + 12 * 16 > wall.x ? 'left' : 'right';
  return (
    <dl
      class='room-unit'
      data-side={side}
      data-room-flow={flow.toFixed(0)}
      data-room-heat={heat.toFixed(2)}
      style={{ left: `${side === 'left' ? left.x : right.x}px`, top: `${right.y}px` }}
    >
      <dt>Supply air</dt>
      <dd>{celsius.toFixed(1)} °C</dd>
      <dt>Air flow</dt>
      <dd>{10 * Math.round(flow / 10)} m³/h</dd>
      <dt>{heat < 0 ? 'Heat put in' : 'Heat taken out'}</dt>
      <dd>{Math.abs(heat).toFixed(1)} kW</dd>
    </dl>
  );
}
