import { useMemo, useRef, useState } from 'preact/hooks';

import type { SkinView } from '../looks';
import type { GridFieldObject } from '../model/field-document';
import { locoSizes } from '../model/loco-sizes';
import { steamHands, type SteamReading, type SteamState } from '../model/steam-scene';
import {
  slipping,
  slipsMore,
  steamAxes,
  steamEye,
  steamPlace,
  steamSlope,
  steamStands,
} from '../model/steam-view';
import type { ViewTransform } from '../model/view-transform';
import { number } from './desk-parts';
import type { MainController } from './main-controller';
import { useSteamHands, type SteamHand } from './steam-hands';
import { Forces } from './steam-parts';

import './steam-instrument.css';

const { rear, firebox, hands: reaches } = locoSizes;
/** Where each hand reaches on the engine, and how a click there changes it. */
const handles: readonly (readonly [
  key: SteamHand,
  name: string,
  x: number,
  y: number,
  click: (now: number) => number,
])[] = [
  [
    'throttle',
    'Steam',
    reaches.regulator[0] - 0.35,
    reaches.regulator[1] - 0.25,
    (now) => (now > 0 ? 0 : 0.5),
  ],
  ['lever', 'Valve lever', reaches.lever[0], reaches.lever[1] + 0.85, (now) => (now > 0 ? -1 : 1)],
  ['brake', 'Brake', reaches.brake[0], reaches.brake[1], (now) => (now > 0 ? 0 : 1)],
  // Rails before the wheels of each unit, and the valve between both.
  ['sand', 'Sand, rear', locoSizes.sand.at[0], locoSizes.sand.top - 0.1, (now) => now ^ 1],
  ['sand', 'Sand, front', locoSizes.sand.at[1], locoSizes.sand.top - 0.1, (now) => now ^ 2],
  ['boost', 'Boost', locoSizes.hinge[0], 1.61, (now) => +!now],
  ['coal', 'Coal', firebox.back + 0.35, firebox.door, () => 1],
  ['damper', 'Air to the fire', 3.5, 0.85, (now) => (now > 0.5 ? 0 : 1)],
  ['blower', 'Blower', locoSizes.chimney.at, locoSizes.nozzle.y, (now) => +!now],
  ['injector', 'Water in', 0.75, 1.08, (now) => +!now],
  ['whistle', 'Whistle', reaches.cord[0], reaches.cord[1], () => 1],
  ['drains', 'Cylinder cocks', rear.cylinder + 0.4, 0.36, (now) => +!now],
];

/** What a handle says while one points at it or holds it. */
function tells(name: string, key: SteamHand, value: number, reading: SteamReading) {
  if (key === 'coal') {
    return `Throw coal on: ${number(reading.bed + reading.fresh)} kg on the fire`;
  }
  if (key === 'whistle') {
    return name;
  }
  if (key === 'lever') {
    const let_in = reading.cut_off,
      way = value > 0.05 ? 'forward' : value < -0.05 ? 'back' : 'middle';
    return `${name} ${way}${let_in > 0 ? ` · steam for ${number(100 * let_in)} % of the stroke` : ''}`;
  }
  if (key === 'sand') {
    return `${name} ${(name.endsWith('front') ? value >> 1 : value) & 1 ? 'on' : 'off'}`;
  }
  return steamHands.find((hand) => hand.key === key)!.turns
    ? `${name} ${value ? 'on' : 'off'}`
    : `${name} ${number(100 * value)} %`;
}

/** What stands on the picture: two readings, the forces, and the handles on the engine itself. The rest is at the desk. */
export function SteamInstrument({
  controller,
  grid,
  state,
  shown,
  view,
}: {
  controller: MainController;
  grid: GridFieldObject;
  state: SteamState;
  shown: SkinView | undefined;
  view: ViewTransform;
}) {
  const { reading } = state,
    { params, mine, now, move, begin, end, holds, throwCoal } = useSteamHands(controller, grid, reading),
    slipped = useRef(false),
    /** The hand on a handle: where it took hold and at what value, and whether it has moved. */
    drag = useRef<{ x: number; y: number; from: number; moved: boolean }>(undefined),
    [held, setHeld] = useState<string>(),
    heat = shown === 'heat',
    slip = Math.abs(reading[`${slipsMore(reading)}_slip`]),
    slips = slip > (slipped.current ? slipping.to : slipping.from) && reading.time > 0;
  slipped.current = slips;
  const { camera, raster, pixelsPerWorld, center } = view,
    axes = steamAxes(grid),
    slope = steamSlope(reading),
    eye = steamEye(axes, view),
    place = (x: number, y: number, z?: number) => steamPlace(eye, slope, x, y, z);
  const drawing = useMemo(() => {
    const steam = place(8.2, 3.98),
      /** On the coal, whose temperature it is. */
      fire = place(2.75, 1.68),
      big = raster.cssWidth > 1700;
    return (
      <svg
        class='steam-drawing'
        data-big={big || undefined}
        style={{ fontSize: `${big ? 14 : 12}px` }}
        width={raster.cssWidth}
        height={raster.cssHeight}
      >
        {reading.time > 0 && !!params.forces && (
          <Forces
            place={place}
            scale={steamStands(axes, view).scale}
            reading={reading}
            slips={slips}
            big={big}
            lift={0}
          />
        )}
        {!heat && (
          <>
            <text class='steam-title' x={steam.x} y={steam.y} text-anchor='middle'>
              {number(reading.bar, 1)} bar, {number(reading.boiler_celsius)} °C
            </text>
            <text class='steam-title' x={fire.x} y={fire.y} text-anchor='middle'>
              {number(10 * Math.round(reading.fire / 10))} °C
            </text>
          </>
        )}
      </svg>
    );
  }, [state, grid, shown, slips, raster, pixelsPerWorld, center.x, center.y, camera]);

  /** Steam, valve lever and brake are dragged: up or right is more. */
  const drags = (key: 'throttle' | 'lever' | 'brake', label: string, value: number) => {
    const from = key === 'lever' ? -1 : 0,
      to = (next: number) => move(key, Math.round(100 * Math.max(from, Math.min(1, next))) / 100);
    return {
      'data-drags': true,
      onPointerDown: (event: PointerEvent) => {
        event.stopPropagation();
        (event.currentTarget as Element).setPointerCapture(event.pointerId);
        drag.current = { x: event.clientX, y: event.clientY, from: value, moved: false };
        begin(key, label);
        setHeld(key);
      },
      onPointerMove: (event: PointerEvent) => {
        const hold = drag.current;
        if (hold && (event.currentTarget as Element).hasPointerCapture(event.pointerId)) {
          const far = event.clientX - hold.x - (event.clientY - hold.y);
          hold.moved ||= Math.abs(far) > 4;
          if (hold.moved) {
            to(hold.from + (far / 180) * (1 - from));
          }
        }
      },
      onLostPointerCapture: () => {
        if (drag.current) {
          end();
          setHeld(undefined);
        }
      },
      onKeyDown: (event: KeyboardEvent) => {
        const step = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[event.key];
        if (step) {
          event.preventDefault();
          event.stopPropagation();
          to(value + 0.05 * step);
        }
      },
    };
  };
  const off = (event: PointerEvent) => event.stopPropagation();
  return (
    <section class='steam-instrument' aria-label='Hands on the engine'>
      {drawing}
      {handles.map(([key, name, x, y, click]) => {
        const at = place(x, y, key === 'drains' || key === 'boost' ? rear.z : 0),
          value = now(key),
          dragged = key === 'throttle' || key === 'lever' || key === 'brake';
        return (
          <button
            key={name}
            type='button'
            class='steam-handle'
            data-held={held === key || undefined}
            data-own={mine(key) || undefined}
            aria-label={`${name} on the engine`}
            style={{ left: `${at.x}px`, top: `${at.y}px` }}
            onPointerDown={off}
            onPointerUp={off}
            {...(key === 'whistle' && holds)}
            {...(dragged && drags(key, name, value))}
            onClick={() => {
              // A drag ends in a click too.
              const moved = drag.current?.moved;
              drag.current = undefined;
              if (key === 'whistle' || moved) {
                return;
              }
              if (key === 'coal') {
                throwCoal();
              } else {
                move(key, click(value));
              }
            }}
          >
            <span>
              {tells(name, key, value, reading)}
              {key === 'lever' && (
                <i class='steam-gear' aria-hidden='true'>
                  <b style={{ left: `${50 * (value + 1)}%` }} />
                  <small>back</small>
                  <small>middle</small>
                  <small>forward</small>
                </i>
              )}
            </span>
          </button>
        );
      })}
    </section>
  );
}
