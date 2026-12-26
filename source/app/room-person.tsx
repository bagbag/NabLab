import { useRef } from 'preact/hooks';

import type { FieldDocument } from '../model/field-document';
import type { ScalarObservation } from '../model/scalar-probes';
import {
  roomCelsius,
  roomLayout,
  roomOpenings,
  roomPersonSpot,
  roomWindow,
  type RoomOpening,
} from '../model/scene-presentation';
import { viewWorldToCss, type ViewTransform } from '../model/view-transform';
import { wordSize } from './skin-pens';

type Air = Parameters<typeof roomPersonSpot>[0];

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

/** Points over the outline of the figure whose chest is at `position`, while it stands or sits in a room. */
export function roomBody(
  document: FieldDocument,
  id: string,
  [x, y]: readonly [number, number],
): (readonly [number, number])[] | undefined {
  const air = roomAirOf(document, id);
  const spot = air && roomPersonSpot(air, x);
  if (!air || !spot || Math.abs(spot.y - y) >= 1e-3) {
    return undefined;
  }
  const height = roomLayout.person.height * (air.right - air.left);
  // In figure heights from the chest: head, shoulders, hips, knees.
  const parts = spot.seated ? [-0.09, 0.15, 0.35, 0.55] : [-0.09, 0.2, 0.45, 0.7];
  return parts.flatMap((down) =>
    [-0.06, 0.06].map((side) => [x + side * height, y + down * height] as const),
  );
}

/** Skin and clothes take about this long to follow the air round them, in scene seconds. */
const feelingTime = 10;

const personSize = (view: ViewTransform, air: Air) =>
  roomLayout.person.height * (air.right - air.left) * view.pixelsPerWorld;

/** The grip over the figure's upper body, centred on the chest. */
export function roomPersonGrip(view: ViewTransform, air: Air) {
  const size = personSize(view, air);
  return { width: `${0.3 * size}px`, height: `${0.62 * size}px`, borderRadius: `${0.1 * size}px` };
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

const { zero, perUnit, chilly, hot } = roomCelsius;

/** The figure at the point probe, dressed for what it measures and saying it in a word. */
export function RoomPerson({
  view,
  air,
  position: [x, y],
  reading,
  clip,
}: Readonly<{
  view: ViewTransform;
  air: Air;
  position: readonly [number, number];
  reading: ScalarObservation | undefined;
  clip?: Readonly<{ minX: number; maxX: number }>;
}>) {
  const chest = viewWorldToCss(view, { x, y });
  const size = personSize(view, air);
  const { seated } = roomPersonSpot(air, x);
  const felt = useRef<{ x: number; time: number; value: number } | undefined>(undefined);
  const last = felt.current,
    now = reading?.value ?? undefined;
  if (now === undefined) {
    felt.current = undefined;
  } else if (!last || last.x !== x || reading!.time < last.time) {
    felt.current = { x, time: reading!.time, value: now };
  } else if (reading!.time > last.time) {
    const share = -Math.expm1((last.time - reading!.time) / feelingTime);
    felt.current = { x, time: reading!.time, value: last.value + share * (now - last.value) };
  }
  const value = felt.current?.value;
  // The word goes by the number shown, so 18° is never both.
  const celsius = value === undefined ? undefined : Math.round(zero + perUnit * value);
  const feel =
    celsius === undefined ? undefined : celsius < chilly ? 'chilly' : celsius > hot ? 'hot' : 'comfortable';
  // Everything below is in figure heights from the chest; the feet reach the floor from there.
  const total = seated ? roomLayout.person.seatedHeight / roomLayout.person.height : 1;
  const top = -roomLayout.person.headToChest / roomLayout.person.height;
  const feet = top + total;
  const head = top + 0.085,
    shoulders = top + 0.21,
    hips = seated ? feet - 0.36 : feet - 0.47;
  const cold = feel === 'chilly';
  const skin = cold ? '#d0ada2' : feel === 'hot' ? '#e6906e' : '#deaa8a';
  const shirt = cold ? '#7d6aa0' : '#4f8a78';
  const limb = (points: readonly (readonly [number, number])[], width: number, color: string) => (
    <polyline
      points={points.map(([px, py]) => `${px},${py}`).join(' ')}
      stroke={color}
      stroke-width={width}
      stroke-linecap='round'
      stroke-linejoin='round'
      fill='none'
    />
  );
  const mouth = head + (feel === 'comfortable' ? 0.03 : 0.036);
  const bend = feel === 'comfortable' ? 0.014 : feel === undefined ? 0 : -0.012;
  const label = feel && `${celsius}° ${feel}`;
  const font = wordSize(0.05 * size);
  // Only as large as the figure and its label: a pane-sized layer costs frame time on a big screen.
  const box = {
    x: chest.x - Math.max(0.2 * size, 0.27 * font * (label?.length ?? 0) + font),
    y: chest.y + top * size - 3 * font,
  };
  const width = 2 * (chest.x - box.x);
  const height = chest.y + (feet + 0.01) * size - box.y;
  return (
    <svg
      class='explorer-probe-overlay'
      data-room-person={feel ?? ''}
      role='img'
      aria-label={label ? `The person feels ${label}` : 'A person in the room'}
      // Above the furniture, which the presentation overlay draws later in the pane.
      style={{
        zIndex: 2,
        inset: `${box.y}px auto auto ${box.x}px`,
        width: `${width}px`,
        height: `${height}px`,
        clipPath: clip && `inset(0 ${box.x + width - clip.maxX}px 0 ${clip.minX - box.x}px)`,
      }}
    >
      <g transform={`translate(${chest.x - box.x} ${chest.y - box.y}) scale(${size})`}>
        {[-1, 1].map((side) => (
          <g key={side}>
            {limb(
              seated
                ? [
                    [side * 0.045, hips],
                    [side * 0.075, feet - 0.27],
                    [side * 0.075, feet - 0.035],
                  ]
                : [
                    [side * 0.045, hips],
                    [side * 0.05, feet - 0.035],
                  ],
              0.078,
              '#33475a',
            )}
            <rect
              x={side * (seated ? 0.08 : 0.055) - 0.045}
              y={feet - 0.035}
              width='0.09'
              height='0.035'
              rx='0.015'
              fill='#f3f5f4'
            />
          </g>
        ))}
        <rect
          x='-0.1'
          y={shoulders - 0.035}
          width='0.2'
          height={hips - shoulders + 0.08}
          rx='0.06'
          fill={shirt}
        />
        {cold ? (
          <>
            {limb(
              [
                [-0.095, shoulders + 0.02],
                [-0.12, shoulders + 0.13],
                [0.05, shoulders + 0.13],
              ],
              0.052,
              '#6c5a8e',
            )}
            {limb(
              [
                [0.095, shoulders + 0.02],
                [0.12, shoulders + 0.15],
                [-0.04, shoulders + 0.155],
              ],
              0.052,
              '#8a77ad',
            )}
          </>
        ) : (
          [-1, 1].map((side) => (
            <g key={side}>
              {limb(
                [
                  [side * 0.095, shoulders + 0.02],
                  [side * 0.125, shoulders + 0.12],
                ],
                0.05,
                shirt,
              )}
              {limb(
                [
                  [side * 0.125, shoulders + 0.13],
                  [side * (seated ? 0.06 : 0.12), shoulders + (seated ? 0.2 : 0.24)],
                ],
                0.036,
                skin,
              )}
            </g>
          ))
        )}
        {limb(
          [
            [0, shoulders - 0.03],
            [0, head + 0.05],
          ],
          0.055,
          skin,
        )}
        {cold &&
          limb(
            [
              [-0.05, shoulders - 0.035],
              [0.05, shoulders - 0.035],
            ],
            0.055,
            '#e0b56b',
          )}
        <ellipse cx='0' cy={head} rx='0.062' ry='0.074' fill={skin} />
        <path
          d={`M-0.07 ${head + 0.006}V${head - 0.028}A0.07 0.057 0 0 1 0.07 ${head - 0.028}V${head}Q0.045 ${head - 0.03} -0.02 ${head - 0.034}Q-0.055 ${head - 0.028} -0.07 ${head + 0.006}Z`}
          fill='#38271f'
        />
        {[-0.023, 0.023].map((eye) => (
          <circle key={eye} cx={eye} cy={head + 0.008} r='0.006' fill='#22323e' />
        ))}
        <path
          d={`M-0.017 ${mouth}Q0 ${mouth + 2 * bend} 0.017 ${mouth}`}
          stroke='#22323e'
          stroke-width='0.006'
          stroke-linecap='round'
          fill='none'
        />
        {feel === 'hot' &&
          [-0.055, 0.058].map((drop) => (
            <ellipse key={drop} cx={drop} cy={head - 0.005} rx='0.007' ry='0.012' fill='#69b4ea' />
          ))}
      </g>
      {label && (
        <g transform={`translate(${chest.x - box.x} ${chest.y - box.y + top * size - 1.7 * font})`}>
          <rect
            x={-0.27 * font * label.length - font}
            y={-0.95 * font}
            width={0.54 * font * label.length + 2 * font}
            height={1.9 * font}
            rx={0.95 * font}
            fill='rgb(19 33 44 / 90%)'
          />
          <text
            text-anchor='middle'
            dominant-baseline='central'
            fill='#fff'
            font-size={font}
            font-weight='600'
          >
            {label}
          </text>
        </g>
      )}
    </svg>
  );
}
