import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';

import type { SkinView } from '../looks';
import type { GridFieldObject } from '../model/field-document';
import { locoSizes } from '../model/loco-sizes';
import { mallet, malletHeight, malletHill, malletTop } from '../model/mallet';
import { malletBoiler } from '../model/mallet-boiler';
import { coalThrow } from '../model/steam-run';
import {
  ownCoal,
  steamAdvice,
  steamHands,
  steamTask,
  steamTaskOf,
  type SteamReading,
  type SteamState,
} from '../model/steam-scene';
import {
  barColour,
  barShare,
  gasCelsius,
  gripCurve,
  heatColour,
  heatMarks,
  heatShare,
  indicatorLoops,
  pistonForce,
  pistonStands,
  placeNames,
  slipping,
  slipsMore,
  steamAxes,
  steamCloseEye,
  steamForces,
  steamLayout,
  steamEye,
  steamPlace,
  steamSlope,
  steamStands,
  steamTells,
  steamUnits,
  type SteamRect,
  type SteamUnit,
} from '../model/steam-view';
import type { ViewPoint, ViewTransform } from '../model/view-transform';
import type { MainController } from './main-controller';

import './steam-instrument.css';

const number = (value: number, digits = 0) =>
    value
      .toFixed(digits)
      .replace(/^-(?=0\.?0*$)/, '')
      .replace('-', '−'),
  spot = ({ x, y }: ViewPoint) => `${x.toFixed(1)} ${y.toFixed(1)}`,
  path = (points: readonly ViewPoint[]) => `M${points.map(spot).join('L')}`,
  shares = Array.from({ length: 21 }, (_, k) => k / 20);
/** The outline of a panel. */
const rounded = ({ left, top, right, bottom }: SteamRect, r: number) =>
  `M${left + r} ${top}H${right - r}a${r} ${r} 0 0 1 ${r} ${r}V${bottom - r}a${r} ${r} 0 0 1 ${-r} ${r}H${left + r}a${r} ${r} 0 0 1 ${-r} ${-r}V${top + r}a${r} ${r} 0 0 1 ${r} ${-r}Z`;
type Layout = ReturnType<typeof steamLayout>;
const { rear, firebox, hands } = locoSizes;

function Arrow({
  from,
  to,
  class: kind,
  thin,
}: {
  from: ViewPoint;
  to: ViewPoint;
  class: string;
  thin?: boolean;
}) {
  const long = Math.hypot(to.x - from.x, to.y - from.y);
  if (long < 3) {
    return null;
  }
  const [u, v] = [(to.x - from.x) / long, (to.y - from.y) / long],
    head = Math.min(long, thin ? 13 : 19),
    half = 0.42 * head,
    neck = { x: to.x - 0.85 * head * u, y: to.y - 0.85 * head * v };
  return (
    <g class={`steam-arrow ${kind}`} data-thin={thin || undefined}>
      <line x1={from.x} y1={from.y} x2={neck.x} y2={neck.y} />
      <path
        d={`${path([
          to,
          { x: to.x - head * u - half * v, y: to.y - head * v + half * u },
          { x: to.x - head * u + half * v, y: to.y - head * v - half * u },
        ])}Z`}
      />
    </g>
  );
}

function Dial({
  x,
  y,
  r,
  most,
  step,
  value,
  text,
  unit,
  name,
  danger,
  mark,
  holds,
  target,
  onTarget,
}: {
  x: number;
  y: number;
  r: number;
  most: number;
  step: number;
  value: number;
  text: string;
  unit: string;
  name: string;
  /** From where on it is red, and a red line at a value. */
  danger?: number;
  mark?: number;
  /** A second mark: what keeps things as they are. */
  holds?: number;
  /** A mark that one sets oneself, by a press or a drag on the scale; pressed again where it is, it goes. */
  target?: number;
  onTarget?: (value: number | undefined) => void;
}) {
  const at = (share: number, far: number) => {
      const turn = ((-210 + 240 * Math.max(0, Math.min(1.02, share))) * Math.PI) / 180;
      return { x: x + far * Math.cos(turn), y: y + far * Math.sin(turn) };
    },
    arc = (from: number, far: number) =>
      `M${spot(at(from, far))}A${far} ${far} 0 ${240 * (1 - from) > 180 ? 1 : 0} 1 ${spot(at(1, far))}`,
    ray = (share: number, near: number, far: number) => path([at(share, near), at(share, far)]),
    small = r / 6,
    aimed = (event: PointerEvent) => {
      const box = (event.currentTarget as SVGElement).ownerSVGElement!.getBoundingClientRect(),
        turn = (Math.atan2(event.clientY - box.top - y, event.clientX - box.left - x) * 180) / Math.PI,
        share = ((((turn + 210 + 60) % 360) + 360) % 360) - 60;
      return Math.max(0, Math.min(most, Math.round((share / 240) * most)));
    };
  return (
    <g class='steam-dial' role='img' aria-label={`${name} ${text} ${unit}`}>
      <path class='steam-rim' d={arc(0, r)} />
      {danger !== undefined && <path class='steam-danger' d={arc(danger / most, r - 3)} />}
      {Array.from({ length: (5 * most) / step + 1 }, (_, k) => {
        const share = (k * step) / 5 / most;
        return (
          <path
            key={k}
            data-long={k % 5 === 0 || undefined}
            d={ray(share, r, r - (k % 5 ? 0.07 : 0.15) * r)}
          />
        );
      })}
      {Array.from({ length: most / step - 1 }, (_, k) => {
        const { x: tx, y: ty } = at(((k + 1) * step) / most, 0.65 * r);
        return (
          <text
            key={k}
            x={tx}
            y={ty + 0.36 * small}
            font-size={Math.max(10, 1.2 * small)}
            text-anchor='middle'
          >
            {(k + 1) * step}
          </text>
        );
      })}
      {mark !== undefined && <path class='steam-mark' d={ray(mark / most, 0.8 * r, 1.04 * r)} />}
      {holds !== undefined && holds >= 5 && (
        <path class='steam-holds' d={ray(holds / most, 0.8 * r, 1.04 * r)}>
          <title>holds this speed: {holds.toFixed(0)} kN</title>
        </path>
      )}
      {target !== undefined && (
        <path
          class='steam-target'
          data-target={target}
          d={`${path([at(target / most, r + 1), at(target / most - 0.022, r + 12), at(target / most + 0.022, r + 12)])}Z`}
        />
      )}
      <path class='steam-needle' d={ray(value / most, -0.18 * r, 0.82 * r)} />
      <circle cx={x} cy={y} r={0.07 * r} />
      <text
        class='steam-value'
        x={x}
        y={y + 0.74 * r}
        font-size={Math.max(18, 0.38 * r)}
        text-anchor='middle'
      >
        {text}
        <tspan dx={3}>{unit}</tspan>
      </text>
      <text x={x} y={y + 0.74 * r + Math.max(15, 0.31 * r)} text-anchor='middle'>
        {name}
      </text>
      {onTarget && (
        <path
          class='steam-aim'
          role='slider'
          aria-label={`Target on the ${name} gauge`}
          aria-valuemin={0}
          aria-valuemax={most}
          aria-valuenow={target}
          d={arc(0, r - 6)}
          onPointerDown={(event) => {
            event.stopPropagation();
            event.currentTarget.setPointerCapture(event.pointerId);
            const next = aimed(event);
            onTarget(target !== undefined && Math.abs(next - target) <= most / 40 ? undefined : next);
          }}
          onPointerMove={(event) => {
            if (event.currentTarget.hasPointerCapture(event.pointerId)) {
              onTarget(aimed(event));
            }
          }}
          onPointerUp={(event) => event.stopPropagation()}
        />
      )}
    </g>
  );
}

/** Axes of a curve, and where a value of each lies. */
function frame({ left, top, right, bottom }: SteamRect, acrossMost: number, upMost: number) {
  return (across: number, up: number) => ({
    x: left + (across / acrossMost) * (right - left),
    y: bottom - (up / upMost) * (bottom - top),
  });
}
function Chart({
  rect,
  title,
  across,
  up,
  names,
  bare,
  children,
}: {
  rect: SteamRect;
  title: string;
  across: readonly number[];
  up: readonly number[];
  names: readonly [across: string, up: string];
  /** The numbers of its height stand elsewhere. */
  bare?: boolean;
  children: ComponentChildren;
}) {
  const at = frame(rect, across.at(-1) ?? 1, up.at(-1) ?? 1);
  return (
    <g class='steam-chart'>
      <text class='steam-title' x={rect.left - 26} y={rect.top} dy='-2.1em'>
        {title}
      </text>
      <text x={rect.left - 8} y={rect.top} dy='-0.8em' text-anchor='end'>
        {names[1]}
      </text>
      {up.map((value) => {
        const { x, y } = at(0, value);
        return (
          <g key={value}>
            <line data-foot={!value || undefined} x1={x} x2={rect.right} y1={y} y2={y} />
            {!bare && (
              <text x={x - 8} y={y + 4} text-anchor='end'>
                {value}
              </text>
            )}
          </g>
        );
      })}
      {across.map((value) => (
        <text key={value} x={at(value, 0).x} y={rect.bottom + 17} text-anchor='middle'>
          {value}
        </text>
      ))}
      <text x={rect.right} y={rect.bottom + 33} text-anchor='end'>
        {names[0]}
      </text>
      {children}
    </g>
  );
}

/** The bar scale that both diagrams and the receiver's gauge share. */
const barTicks = [0, 4, 8, 12, 16];
/** Pressure over volume in one unit's near cylinder. The line fades from the newest mark back to the oldest, so that it is seen to be drawn. */
function Indicator({
  rect,
  unit,
  bare,
  state: { reading, indicators },
}: {
  rect: SteamRect;
  unit: SteamUnit;
  /** The other diagram has the numbers of the bar scale. */
  bare: boolean;
  state: SteamState;
}) {
  const front = unit === 'front',
    across = front ? [0, 100, 200, 300, 400, 500] : [0, 50, 100, 150, 200],
    at = frame(rect, across.at(-1)!, barTicks.at(-1)!),
    loops = indicatorLoops(unit, indicators[steamUnits.indexOf(unit)], reading[`${unit}_angle`]),
    levels = [
      ['receiver', reading.receiver_bar],
      ...(front ? [] : [['boiler', reading.bar] as const]),
    ] as const,
    [head, crank] = loops;
  return (
    <Chart
      rect={rect}
      title={front ? 'Front cylinder, low pressure' : 'Rear cylinder, high pressure'}
      across={across}
      up={barTicks}
      names={['', bare ? '' : 'bar']}
      bare={bare}
    >
      {levels.map(([name, bar]) => {
        const { y } = at(0, Math.min(16, bar));
        return (
          <g key={name}>
            <line class={`steam-${name}`} x1={rect.left} x2={rect.right} y1={y} y2={y} />
            {name === 'boiler' && (
              <text class='steam-boiler' x={rect.left + 14} y={y - 5}>
                boiler
              </text>
            )}
          </g>
        );
      })}
      {loops.toReversed().map(({ points, now, work }, k) => {
        const side = 1 - k,
          bar = reading[`${unit}_${side ? 'crank' : 'head'}`],
          pen = at(now, bar);
        return (
          <g key={side} class='steam-loop' data-far={side || undefined}>
            {work !== undefined && <path d={`${path(points.map(([v, p]) => at(v, p)))}Z`} />}
            {points.slice(1).map(([v, p], n) => {
              const from = at(...points[n]),
                to = at(v, p);
              return (
                <line
                  key={n}
                  x1={from.x}
                  y1={from.y}
                  x2={to.x}
                  y2={to.y}
                  style={{ stroke: `color-mix(in srgb, ${barColour(barShare(p))}, #fff 30%)` }}
                  opacity={0.4 + (0.6 * n) / points.length}
                />
              );
            })}
            {reading.time > 0 && <circle cx={pen.x} cy={pen.y} r={side ? 4 : 5.5} />}
          </g>
        );
      })}
      {head.work !== undefined && crank.work !== undefined && (
        <text class='steam-title' x={rect.right} y={rect.top} dy='-0.8em' text-anchor='end'>
          {number(head.work + crank.work, 1)} kJ a turn
        </text>
      )}
    </Chart>
  );
}
/** The steam between both cylinders, on the diagrams' scale: what the rear lets go and the front takes. */
function Receiver({ x, rect, reading }: { x: number; rect: SteamRect; reading: SteamReading }) {
  const at = frame(rect, 1, barTicks.at(-1)!),
    { y } = at(0, Math.min(16, reading.receiver_bar));
  return (
    <g class='steam-between'>
      <text x={x} y={rect.top} dy='-0.8em' text-anchor='middle'>
        {reading.boost ? (
          'boost'
        ) : reading.simple ? (
          // At a start it lets fresh steam to the front, until the rear's exhaust pushes it over.
          <>
            <tspan x={x} dy='-1.9em'>
              starting
            </tspan>
            <tspan x={x} dy='1.1em'>
              valve
            </tspan>
          </>
        ) : (
          'compound'
        )}
      </text>
      <rect class='steam-tube' x={x - 9} y={rect.top} width={18} height={rect.bottom - rect.top} rx={4} />
      <rect
        x={x - 8}
        y={y}
        width={16}
        height={rect.bottom - y}
        style={{ fill: barColour(barShare(reading.receiver_bar)) }}
      />
      {barTicks.map((bar) => (
        <path key={bar} class='steam-scale' d={`M${x + 11} ${at(0, bar).y}h6`} />
      ))}
      <text x={x} y={rect.bottom + 17} text-anchor='middle'>
        receiver
      </text>
      <text class='steam-title' x={x} y={rect.bottom + 33} text-anchor='middle'>
        {number(reading.receiver_bar, 1)} bar
      </text>
    </g>
  );
}
/** What the rail gives the wheels at each slip, and why too much steam gives less. */
function Grip({ rect, reading }: { rect: SteamRect; reading: SteamReading }) {
  const unit = slipsMore(reading),
    slips = reading[`${unit}_slip`],
    sanded = (reading.sand >> steamUnits.indexOf(unit)) & 1,
    most = Math.max(6, Math.ceil(Math.abs(slips) / 3) * 3),
    up = sanded ? 400 : 240,
    at = frame(rect, most, up),
    curve = gripCurve(unit, reading, most),
    [bestSlip, bestPull] = curve.reduce((a, b) => (b[1] > a[1] ? b : a)),
    { pull, push } = steamForces(reading).units[steamUnits.indexOf(unit)],
    slip = Math.abs(slips),
    now = at(slip, Math.abs(pull)),
    best = at(bestSlip, bestPull),
    asks = at(slip, Math.min(up, Math.abs(push)));
  return (
    <Chart
      rect={rect}
      title={`Grip of the ${unit} wheels, ${sanded ? 'sanded' : 'damp'} rail`}
      across={[0, 1, 2, 3, 4, 5, 6].map((k) => (k * most) / 6)}
      up={[0, 1, 2, 3, 4].map((k) => (k * up) / 4)}
      names={['slip, m/s', 'kN']}
    >
      <path class='steam-grip' d={path(curve.map((point) => at(...point)))} />
      <line class='steam-asks' x1={rect.left} x2={rect.right} y1={asks.y} y2={asks.y} />
      <line class='steam-asks' data-whole x1={asks.x} x2={now.x} y1={asks.y} y2={now.y} />
      <text class='steam-asks' x={rect.right} y={asks.y - 6} text-anchor='end'>
        pistons push {number(Math.abs(push))} kN
      </text>
      <circle class='steam-best' cx={best.x} cy={best.y} r={4.5} />
      <text class='steam-best' x={rect.right} y={rect.top} dy='-0.8em' text-anchor='end'>
        the rail’s most {number(bestPull)} kN
      </text>
      <circle class='steam-now' cx={now.x} cy={now.y} r={5.5} />
      <text
        class='steam-title'
        x={now.x}
        y={now.y + 20}
        text-anchor={rect.right - now.x < 40 ? 'end' : 'middle'}
      >
        now {number(Math.abs(pull))} kN
      </text>
    </Chart>
  );
}

const hillLine = Array.from({ length: malletHill.length / 10 + 1 }, (_, k) => 10 * k);
/** The line with its station and hill, the train's front on it, and how far it is to the top or back to the mark. */
function Profile({
  left,
  right,
  bottom,
  high,
  head,
  reading,
}: {
  left: number;
  right: number;
  bottom: number;
  high: number;
  /** Where the line of words above the hill stands. */
  head: number;
  reading: SteamReading;
}) {
  const at = (place: number, up: number) => ({
      x: left + (place / malletHill.length) * (right - left),
      y: bottom - 16 - (up / 17) * high,
    }),
    now = at(reading.place, malletHeight(reading.place)),
    over = malletTop(reading.wagons),
    top = at(over, malletHeight(over)),
    grade = Math.round(1000 * steamSlope(reading)),
    /** m of this round, from the mark. */
    round =
      (((reading.place - malletHill.start) % malletHill.length) + malletHill.length) % malletHill.length,
    // Past the top the next thing is the station's mark.
    late = round >= over - malletHill.start,
    goes = late ? malletHill.length - round : over - malletHill.start - round,
    mark = at(malletHill.start, 0);
  return (
    <g class='steam-hill' role='img' aria-label='The line'>
      <path
        class='steam-land'
        d={`${path([...hillLine.map((x) => at(x, malletHeight(x))), at(malletHill.length, -1), at(0, -1)])}Z`}
      />
      <path d={path(hillLine.map((x) => at(x, malletHeight(x))))} />
      <path class='steam-station' d={`M${mark.x} ${mark.y}v-9h6v4h-6`} />
      <text x={top.x} y={top.y - 6} text-anchor='middle'>
        top
      </text>
      <circle cx={now.x} cy={now.y} r={4.5} />
      <text class='steam-title' data-steam='to-go' x={left} y={head}>
        {number(goes)} m to the {late ? 'station' : 'top'}
      </text>
      <text x={left} y={bottom}>
        {grade ? `grade ${number(grade)} in 1000` : 'level'}
      </text>
      <text x={right} y={bottom} text-anchor='end'>
        {malletHill.length} m
      </text>
    </g>
  );
}

/**
 * The boiler's glass, for whoever has the water in hand: how full it is, and the red line below which the top of the
 * firebox is dry on this slope. The water stays level while the engine tilts.
 */
function Glass({ at, high, reading }: { at: ViewPoint; high: number; reading: SteamReading }) {
  const share = (value: number) => Math.max(0, Math.min(1, value)),
    [low_, full] = locoSizes.boiler.glass,
    dry = share(reading.level - reading.covered / (full - low_)),
    water = share(reading.level),
    low = reading.level <= Math.max(0.12, dry + 0.05),
    y = (value: number) => at.y + high * (1 - value);
  return (
    <g
      class='steam-glass'
      data-low={low || undefined}
      role='img'
      aria-label={`Water glass ${number(100 * water)} %`}
    >
      <rect class='steam-panel' x={at.x - 36} y={at.y - 14} width={72} height={high + 40} rx={10} />
      <rect class='steam-tube' x={at.x - 9} y={at.y} width={18} height={high} rx={4} />
      <rect class='steam-water' x={at.x - 8} y={y(water)} width={16} height={high * water} />
      {Array.from({ length: 5 }, (_, k) => (
        <path key={k} class='steam-scale' d={`M${at.x + 11} ${y(k / 4)}h${k % 2 ? 4 : 7}`} />
      ))}
      <path class='steam-dry' d={`M${at.x - 17} ${y(dry)}h34`}>
        <title>below this line the firebox top is dry</title>
      </path>
      <text class='steam-title' x={at.x} y={at.y + high + 19} text-anchor='middle'>
        water {number(100 * water)} %
      </text>
    </g>
  );
}

/** Colours and what they stand for, upright. */
function Legend({ x, top, bottom, heat }: { x: number; top: number; bottom: number; heat: boolean }) {
  const colour = heat ? heatColour : barColour,
    marks = heat
      ? heatMarks.map((mark) => [heatShare(mark), mark])
      : [1, 4, 8, 12, 16].map((mark) => [barShare(mark), mark]);
  return (
    <g class='steam-legend'>
      <linearGradient id='steam-colours' x1='0' y1='1' x2='0' y2='0'>
        {shares.map((share) => (
          <stop key={share} offset={share} stop-color={colour(share)} />
        ))}
      </linearGradient>
      <text x={x} y={top - 12}>
        {heat ? '°C, uneven scale' : 'steam, bar'}
      </text>
      <rect x={x} y={top} width={14} height={bottom - top} rx={3} fill='url(#steam-colours)' />
      {marks.map(([share, mark]) => (
        <text key={mark} x={x + 21} y={bottom - share * (bottom - top) + 4}>
          {mark}
        </text>
      ))}
    </g>
  );
}

/** What is written on the enlarged cylinder. */
function CloseUp({
  rect,
  view,
  slope,
  place,
  reading,
  heat,
}: {
  rect: SteamRect;
  view: ViewTransform;
  slope: number;
  place: (x: number, y: number, z?: number) => ViewPoint;
  reading: SteamReading;
  heat: boolean;
}) {
  const own = steamCloseEye(view, slope, rect.right - rect.left, rect.bottom - rect.top),
    at = (x: number, y: number) => {
      const shown = steamPlace(own, slope, x, y, rear.z);
      return { x: rect.left + shown.x, y: rect.top + shown.y };
    },
    piston = pistonStands(reading),
    force = pistonForce(reading),
    [crankEnd, headEnd] = [-1, 1].map((side) => rear.cylinder + (side * locoSizes.stroke) / 2),
    rod = at((piston + crankEnd) / 2 - 0.05, 0.93),
    head = at((piston + headEnd) / 2 + 0.05, 0.72),
    chest = at(rear.cylinder, rear.valve.y + 0.09),
    push = at(piston, 0.57),
    say = (bar: number, celsius: number) => (heat ? `${number(celsius)} °C` : `${number(bar, 1)} bar`);
  return (
    <g class='steam-close'>
      {/* From the cylinder on the engine. */}
      {!heat && (
        <path
          class='steam-leads'
          d={`${path([place(rear.cylinder - 0.6, 0.42, rear.z), { x: rect.left + 14, y: rect.top }])}${path([place(rear.cylinder + 0.6, 0.42, rear.z), { x: rect.right - 14, y: rect.top }])}`}
        />
      )}
      <rect x={rect.left} y={rect.top} width={rect.right - rect.left} height={rect.bottom - rect.top} />
      <text x={rect.left} y={rect.bottom + 19}>
        near rear cylinder, enlarged
      </text>
      {/* Where the piston leaves no room, its pressure stands in the diagram. */}
      {piston - crankEnd > 0.27 && (
        <text class='steam-bar' x={rod.x} y={rod.y} text-anchor='middle'>
          {say(reading.rear_crank, reading.rear_crank_celsius)}
        </text>
      )}
      {headEnd - piston > 0.27 && (
        <text class='steam-bar' x={head.x} y={head.y} text-anchor='middle'>
          {say(reading.rear_head, reading.rear_head_celsius)}
        </text>
      )}
      <text class='steam-bar' data-small x={chest.x} y={chest.y} text-anchor='middle'>
        chest {say(reading.rear_chest_bar, reading.rear_chest_celsius)}
      </text>
      {!heat && Math.abs(force) > 8 && (
        <>
          <Arrow class='steam-load' from={push} to={{ x: push.x - 0.35 * force, y: push.y }} thin />
          <text class='steam-load' x={rect.right} y={rect.bottom + 19} text-anchor='end'>
            {number(Math.abs(force))} kN on the piston
          </text>
        </>
      )}
    </g>
  );
}

/** How the gas cools from the fire to the chimney, right under the engine. */
function Cooling({
  place,
  layout: { room },
  reading,
}: {
  place: (x: number, y: number, z?: number) => ViewPoint;
  layout: Layout;
  reading: SteamReading;
}) {
  const [from, tubes, box, to] = [firebox.back, firebox.end, locoSizes.tubes.end, locoSizes.smokebox.to].map(
      (x) => place(x, 0).x,
    ),
    [top, bottom] = [room.top + 34, room.bottom - 26],
    most = 1500,
    y = (celsius: number) => bottom - (celsius / most) * (bottom - top),
    share = (x: number) => (x - tubes) / (box - tubes),
    points = [from, ...shares.map((part) => tubes + part * (box - tubes)), to].map((x) => {
      const celsius = gasCelsius(reading, share(x));
      return { x, y: y(celsius), celsius };
    }),
    out = gasCelsius(reading, 1),
    walls = reading.boiler_celsius;
  return (
    <g class='steam-chart'>
      <text class='steam-title' x={from - 40} y={top - 18}>
        Gas from the fire to the chimney, °C
      </text>
      {[0, 500, 1000, 1500].map((celsius) => (
        <g key={celsius}>
          <line data-foot={!celsius || undefined} x1={from} x2={to} y1={y(celsius)} y2={y(celsius)} />
          <text x={from - 8} y={y(celsius) + 4} text-anchor='end'>
            {celsius}
          </text>
        </g>
      ))}
      {[from, tubes, box, to].map((x) => (
        <line key={x} class='steam-ends' x1={x} x2={x} y1={top} y2={bottom} />
      ))}
      {points.slice(1).map((point, k) => (
        <line
          key={k}
          class='steam-gas'
          x1={points[k].x}
          y1={points[k].y}
          x2={point.x}
          y2={point.y}
          style={{ stroke: heatColour(heatShare(point.celsius)) }}
        />
      ))}
      <line
        class='steam-gas'
        data-thin
        x1={from}
        x2={box}
        y1={y(walls)}
        y2={y(walls)}
        style={{ stroke: heatColour(heatShare(walls)) }}
      />
      <text class='steam-title' x={(from + tubes) / 2} y={y(reading.fire) + 20} text-anchor='middle'>
        {number(reading.fire)} °C
      </text>
      <text class='steam-title' x={(box + to) / 2} y={y(out) - 10} text-anchor='middle'>
        {number(out)} °C
      </text>
      <text class='steam-title' x={(from + tubes) / 2} y={y(walls) - 7} text-anchor='middle'>
        water {number(walls)} °C
      </text>
      <text class='steam-title' x={(tubes + box) / 2} y={top + 16} text-anchor='middle'>
        {number(reading.warms / 1000, 1)} MW into the water
      </text>
      {(
        [
          [from, tubes, 'firebox'],
          [tubes, box, `tubes, ${(locoSizes.tubes.end - firebox.end).toFixed(1)} m`],
          [box, to, 'smokebox'],
        ] as const
      ).map(([a, b, name]) => (
        <text key={name} x={(a + b) / 2} y={bottom + 17} text-anchor='middle'>
          {name}
        </text>
      ))}
    </g>
  );
}

/** Forces along the rail, one scale for all, with the most that the rail can bear. */
function Forces({
  place,
  scale,
  reading,
  slips,
  big,
  lift,
}: {
  big: boolean;
  /** m that they are raised, over what stands under the track; the marks of the most would lie in the cylinders then. */
  lift: number;
  place: (x: number, y: number, z?: number) => ViewPoint;
  scale: number;
  reading: SteamReading;
  slips: boolean;
}) {
  const { units, hill, rolling, brakes } = steamForces(reading),
    /** m a kN. */
    long = 0.018,
    at = (kilonewtons: number, unit: 'rear' | 'front' = 'rear', down = -0.085) =>
      place(locoSizes.axles[unit][1] + long * kilonewtons, down + lift, locoSizes[unit].z),
    /** Its weight hangs here, of which the driven wheels carry the most. */
    heavy = place(locoSizes.pivot, 1.5),
    against = hill + rolling + brakes,
    way = reading.lever < 0 ? -1 : 1,
    text = (point: ViewPoint, words: string, kind: string) => (
      <text class={`steam-force ${kind}`} x={point.x} y={point.y} text-anchor='middle'>
        {words}
      </text>
    ),
    /** Under the arrows, clear of the ballast's edge. */
    under = -0.085 - Math.max(0.17, 27 / scale);
  return (
    <g>
      <Arrow class='steam-load' from={at(0)} to={at(-against)} />
      {steamUnits.map((unit, u) => {
        const { pull, push, limit } = units[u],
          races = slips && Math.abs(reading[`${unit}_slip`]) > slipping.to;
        return (
          <g key={unit} data-unit={unit}>
            {races && <Arrow class='steam-load steam-dashed' from={at(0, unit)} to={at(push, unit)} thin />}
            <Arrow class='steam-pull' from={at(0, unit)} to={at(pull, unit)} />
            {!lift && (
              <path
                class='steam-limit'
                d={path([at(way * limit, unit, 0.05), at(way * limit, unit, -0.22)])}
              />
            )}
            {text(
              at((way * limit) / 2, unit, under),
              races
                ? `rail gives ${number(pull)} of ${number(limit)} kN`
                : `pull ${number(pull)} of ${number(limit)} kN`,
              'steam-pull',
            )}
          </g>
        );
      })}
      {big && (
        <>
          <Arrow class='steam-load' from={heavy} to={{ x: heavy.x, y: heavy.y + 1.2 * scale }} thin />
          <circle class='steam-heavy' cx={heavy.x} cy={heavy.y} r={6} />
          <text class='steam-force steam-load' x={heavy.x + 16} y={heavy.y + 5}>
            weight {number(mallet.engine / 1000)} t
          </text>
        </>
      )}
      {Math.abs(against) > 20 &&
        text(
          // A long arrow runs on under the buttons and the card.
          at(-Math.min(against / 2, 105), 'rear', under),
          `${hill < 0 ? 'downhill' : 'hill'} ${number(Math.abs(hill))}${brakes ? ` ${hill < 0 ? '−' : '+'} brakes ${number(Math.abs(brakes))}` : ''} ${hill < 0 ? '−' : '+'} rolling ${number(Math.abs(rolling))} kN`,
          'steam-load',
        )}
    </g>
  );
}

/** The tasks in the card's order, the unit of each score, and the bests kept from before. */
const steamTaskKeys = ['hill', 'coal', 'slope', 'stop'] as const,
  steamTaskUnits = ['s', 'kg', 's', 'm'] as const;
function keptBests() {
  return Object.fromEntries(
    steamTaskKeys.flatMap((key) => {
      try {
        const kept = localStorage.getItem(`nablab-mallet-${key}`);
        return kept === null ? [] : [[key, Number(kept)]];
      } catch {
        return [];
      }
    }),
  ) as Partial<Record<(typeof steamTaskKeys)[number], number>>;
}

/** Where each hand reaches on the engine, how a click there changes it, and where its name goes. */
const handles: readonly (readonly [
  key: (typeof steamHands)[number]['key'] | 'coal',
  name: string,
  x: number,
  y: number,
  aside: number,
  up: number,
  click: (now: number) => number,
])[] = [
  [
    'throttle',
    'Regulator',
    hands.regulator[0] - 0.35,
    hands.regulator[1] - 0.25,
    -1.2,
    1.3,
    (now) => (now > 0 ? 0 : 0.5),
  ],
  ['lever', 'Valve lever', hands.lever[0], hands.lever[1] + 0.85, -1.15, -0.6, (now) => (now > 0 ? -1 : 1)],
  ['brake', 'Brake', hands.brake[0], hands.brake[1], -1.1, 0.3, (now) => (now > 0 ? 0 : 1)],
  // Rails before the wheels of each unit, and the valve between both.
  ['sand', 'Sand, rear', locoSizes.sand.at[0], locoSizes.sand.top - 0.1, 0.6, 0.72, (now) => now ^ 1],
  ['sand', 'Sand, front', locoSizes.sand.at[1], locoSizes.sand.top - 0.1, 0.6, 0.72, (now) => now ^ 2],
  ['boost', 'Boost', locoSizes.hinge[0], 1.61, 0.7, 0.75, (now) => +!now],
  ['coal', 'Coal', firebox.back + 0.35, firebox.door, 0.7, 0.35, () => 1],
  ['damper', 'Air to the fire', 3.5, 0.85, 0.7, -0.6, (now) => (now > 0.5 ? 0 : 1)],
  ['blower', 'Blower', locoSizes.chimney.at, locoSizes.nozzle.y, 0.75, 0.5, (now) => +!now],
  ['injector', 'Water in', 0.75, 1.08, -1, -0.65, (now) => +!now],
  ['whistle', 'Whistle', hands.cord[0], hands.cord[1], -1.4, 0.72, () => 1],
  ['drains', 'Cylinder cocks', rear.cylinder + 0.4, 0.36, 0.95, -0.32, (now) => +!now],
];

/** The instruments, the handles on the engine and the board with every control. */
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
  const owner = useRef({}).current,
    slipped = useRef(false),
    pulling = useRef(false),
    /** The hand on a handle: where it took hold and at what value, and whether it has moved. */
    drag = useRef<{ x: number; y: number; from: number; moved: boolean }>(undefined),
    [held, setHeld] = useState<string>(),
    [targets, setTargets] = useState<Readonly<Record<string, number | undefined>>>({}),
    [best, setBest] = useState(keptBests);
  useEffect(() => () => controller.endPropertyGesture(owner), [controller, owner]);
  const { params } = grid.grid,
    { reading } = state,
    heat = shown === 'heat',
    board = !!params.board,
    /** What the diagrams tell takes the room under the track; without them speed, pull and the colours stand in a corner. */
    open = !!params.diagram,
    slip = Math.abs(reading[`${slipsMore(reading)}_slip`]),
    slips = slip > (slipped.current ? slipping.to : slipping.from) && reading.time > 0;
  slipped.current = slips;
  const { camera, raster, pixelsPerWorld, center } = view,
    /** The diagram comes with the first turn of the wheels. */
    drawn = steamTells(state, false),
    axes = steamAxes(grid),
    slope = steamSlope(reading),
    stand = steamStands(axes, view),
    layout = steamLayout(raster, axes, heat),
    eye = steamEye(axes, view),
    place = (x: number, y: number, z?: number) => steamPlace(eye, slope, x, y, z);
  const drawing = useMemo(() => {
    const { room, big, dials, close, chart, legend } = layout,
      r = dials / (big ? 7 : 7.2),
      { pull, limit, hill, rolling } = steamForces(reading),
      runs = reading.time > 0,
      enlarged = open && steamTells(state, heat) ? close : undefined,
      small = big ? 14 : 12,
      steam = place(8.2, 3.98),
      /** On the coal, whose temperature it is. */
      fire = place(2.75, 1.68),
      /** Quiet ground for what is read: left and right edge, and the foot where it is not the usual one. */
      top = layout.panel(open),
      panels: readonly (readonly [left: number, right: number, foot?: number])[] = !open
        ? [[room.left - 12, room.left + (2 * dials) / 3 + (big ? 168 : 118)]]
        : heat
          ? [
              [place(firebox.back, 0).x - (big ? 66 : 54), room.right + 4],
              ...(enlarged ? [[enlarged.left - 12, enlarged.right + 12] as const] : []),
            ]
          : [
              [room.left - 12, room.left + dials + 10],
              ...(drawn ? [[chart.left - (big ? 58 : 40), room.right + 4] as const] : []),
            ],
      /** The first of the numbers under the colours, all of them inside the panel. */
      sums = big ? Math.min(chart.top + 186, room.bottom - 132) : chart.bottom - 14,
      dial = (k: number) => ({
        x: room.left + r + (k * dials) / 3 + (k ? 4 * k : 0),
        y: top + r + 6,
        r,
      }),
      aims = (name: string) =>
        open
          ? {
              target: targets[name],
              onTarget: (value: number | undefined) => setTargets((now) => ({ ...now, [name]: value })),
            }
          : {},
      /**
       * The line with its hill: a strip of its own beside the small gauges, with the hill filling its height, and a low one
       * under them beside the diagrams. Its lower words stand clear of the panel's edge and of the note of slow motion.
       */
      strip = !open
        ? {
            left: panels[0][1] + 28,
            right: Math.min(panels[0][1] + (big ? 508 : 288), room.right - 12),
            bottom: room.bottom - 14,
            head: top + 8,
            high: room.bottom - top - 64,
          }
        : {
            left: room.left,
            right: room.left + dials,
            bottom: room.bottom - 4,
            head: room.bottom - (big ? 80 : 50),
            high: big ? 54 : 24,
          };
    return (
      <svg
        class='steam-drawing'
        data-big={big || undefined}
        style={{ fontSize: `${small}px` }}
        width={raster.cssWidth}
        height={raster.cssHeight}
      >
        {!board &&
          panels.map(([left, right, foot = room.bottom + 6]) => (
            <path
              key={left}
              class='steam-panel'
              fill-rule='evenodd'
              // The enlarged cylinder is part of the picture below: it needs an opening.
              d={`${rounded({ left, right, top: top - 14, bottom: foot }, 12)}${enlarged && enlarged.left > left && enlarged.right < right ? rounded(enlarged, 0) : ''}`}
            />
          ))}
        {!!params.ownInjector && <Glass at={place(-0.35, 3.3)} high={big ? 170 : 90} reading={reading} />}
        {!board && (
          <>
            {runs && !!params.forces && (
              <Forces
                place={place}
                scale={stand.scale}
                reading={reading}
                slips={slips}
                big={big}
                lift={open && !big ? 75 / stand.scale : 0}
              />
            )}
            {!heat && (
              <text class='steam-title' x={steam.x} y={steam.y} text-anchor='middle'>
                {number(reading.bar, 1)} bar, {number(reading.boiler_celsius)} °C
              </text>
            )}
            {!heat && (
              <text class='steam-title' x={fire.x} y={fire.y} text-anchor='middle'>
                {number(10 * Math.round(reading.fire / 10))} °C
              </text>
            )}
            {heat && open ? (
              <Cooling place={place} layout={layout} reading={reading} />
            ) : (
              <>
                {open && (
                  <Dial
                    {...dial(2)}
                    most={20}
                    step={5}
                    value={reading.bar}
                    text={number(reading.bar, 1)}
                    unit='bar'
                    name='boiler'
                    danger={malletBoiler.safety}
                  />
                )}
                <Dial
                  {...dial(0)}
                  {...aims('speed')}
                  most={80}
                  step={20}
                  value={Math.abs(3.6 * reading.speed)}
                  text={number(Math.abs(3.6 * reading.speed), Math.abs(reading.speed) < 2.7 ? 1 : 0)}
                  unit='km/h'
                  name='speed'
                />
                <Dial
                  {...dial(1)}
                  {...aims('pull')}
                  holds={Math.max(0, hill + rolling)}
                  most={600}
                  step={200}
                  value={Math.abs(pull)}
                  text={number(Math.abs(pull))}
                  unit='kN'
                  name='pull at the rail'
                  mark={runs ? limit : undefined}
                />
                {open && drawn && (
                  <>
                    {steamUnits.map((unit) =>
                      slips && unit === slipsMore(reading) ? (
                        <Grip key={unit} rect={layout[unit]} reading={reading} />
                      ) : (
                        <Indicator
                          key={unit}
                          rect={layout[unit]}
                          unit={unit}
                          bare={unit === 'front' && !(slips && slipsMore(reading) === 'rear')}
                          state={state}
                        />
                      ),
                    )}
                    <Receiver x={layout.receiver} rect={chart} reading={reading} />
                    <text
                      x={slips && slipsMore(reading) === 'rear' ? layout.front.left : layout.rear.left}
                      y={chart.bottom + 33}
                    >
                      over litres swept, one bar scale
                    </text>
                  </>
                )}
              </>
            )}
            {!(open && heat) && (
              <>
                {!open && strip.right - strip.left > 120 && (
                  <path
                    class='steam-panel'
                    d={rounded(
                      {
                        left: strip.left - 16,
                        right: strip.right + 12,
                        top: top - 14,
                        bottom: room.bottom + 6,
                      },
                      12,
                    )}
                  />
                )}
                {strip.right - strip.left > 120 && <Profile {...strip} reading={reading} />}
              </>
            )}
            {enlarged && (
              <CloseUp
                rect={enlarged}
                view={view}
                slope={slope}
                place={place}
                reading={reading}
                heat={heat}
              />
            )}
            {(!open || heat || drawn) && (
              <Legend
                x={open ? legend : room.left + (2 * dials) / 3 + (big ? 44 : 26)}
                top={open ? chart.top : top + 18}
                bottom={!open ? room.bottom - 6 : heat || !big ? chart.bottom - (heat ? 0 : 40) : sums - 36}
                heat={heat}
              />
            )}
            {open && drawn && !heat && (
              <g class='steam-sums'>
                {(
                  [
                    ['at the pistons', number(reading.indicated), 'kW'],
                    ...(big
                      ? ([
                          ['coal', number(reading.coal_use), 'kg/h'],
                          ['of its heat used', number(100 * reading.efficiency, 1), '%'],
                        ] as const)
                      : []),
                  ] as const
                ).map(([name, value, unit], k) => {
                  const y = sums + 50 * k;
                  return (
                    <text key={name} x={legend} y={y}>
                      {name}
                      <tspan class='steam-value' x={legend} dy={big ? 24 : 20}>
                        {value}
                      </tspan>
                      <tspan dx={4}>{unit}</tspan>
                    </text>
                  );
                })}
              </g>
            )}
          </>
        )}
      </svg>
    );
  }, [state, grid, shown, slips, drawn, targets, raster, pixelsPerWorld, center.x, center.y, camera]);

  const set = (values: Readonly<Record<string, number>>, key: string) =>
      void controller
        .edit(
          Object.entries(values).map(([parameter, value]) => ({
            kind: 'patch-grid-parameter' as const,
            target: grid.id,
            parameter,
            value,
          })),
          `steam-${grid.id}-${key}`,
        )
        .catch(() => {
          // The controller reports edit refusal with the rest of the scene's errors.
        }),
    coal = () => controller.triggerGrid(grid.id, 'coal'),
    /** Whose a control is. It is taken over as the crew leaves it, so that nothing jumps. */
    whose = (label: string, own: string, takes: Readonly<Record<string, number>>) => (
      <div class='steam-whose' role='group' aria-label={`Who: ${label}`}>
        {(['Auto', 'Hand'] as const).map((name, k) => (
          <button
            key={name}
            type='button'
            aria-label={`${label}: ${name.toLowerCase()}`}
            aria-pressed={!!params[own] === !!k}
            onClick={() => set(k ? { [own]: 1, ...(params[own] ? {} : takes) } : { [own]: 0 }, own)}
          >
            {name}
          </button>
        ))}
      </div>
    ),
    advice = reading.time > 0 ? steamAdvice(reading) : undefined,
    says = place(1.6, 4.9),
    off = (event: PointerEvent) => event.stopPropagation(),
    pull = () => {
      pulling.current = true;
      controller.beginPropertyGesture('steam-whistle', 'Whistle', owner);
      set({ ownWhistle: 1, whistle: 1 }, 'whistle');
    },
    release = () => {
      if (pulling.current) {
        pulling.current = false;
        set({ whistle: 0 }, 'whistle');
        controller.endPropertyGesture(owner);
      }
    },
    /** The whistle sounds as long as its cord is held. */
    holds = {
      onPointerDown: (event: PointerEvent) => {
        event.stopPropagation();
        (event.currentTarget as Element).setPointerCapture(event.pointerId);
        pull();
      },
      onLostPointerCapture: release,
      onKeyDown: (event: KeyboardEvent) => {
        if (event.key === ' ' || event.key === 'Enter') {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) {
            pull();
          }
        }
      },
      onKeyUp: release,
      onBlur: release,
    },
    task = reading && steamTask(params.task, reading),
    /** With all controls open the handles have their names beside them, where there is room. */
    named = handles.map(([key, name, x, y, aside, up]) => ({
      at: place(x, y, key === 'drains' || key === 'boost' ? rear.z : 0),
      aside: aside * stand.scale,
      up: up * stand.scale,
      wide: 7 * name.length + 16,
    })),
    names = board
      ? placeNames(
          named,
          [
            layout.room,
            ...(task
              ? [
                  {
                    left: layout.room.left - 12,
                    right: layout.room.left + 100 + 7 * task.line.length,
                    top: layout.room.top - 46,
                    bottom: layout.room.top,
                  },
                ]
              : []),
          ],
          { left: layout.room.left - 8, right: layout.room.right },
        )
      : [],
    taskKey = steamTaskKeys[params.task - 1],
    kept = taskKey === undefined ? undefined : best[taskKey],
    /** A best counts only where the player drove. */
    scored = reading.aided ? undefined : task?.score,
    /** From the station again, the brake off. Steam and lever stay: opening the steam by hand would set it off. */
    retry = () => {
      if (params.ownBrake) {
        // On the slope the brake holds it until one lets go.
        set({ brake: +!!steamTaskOf(params.task) }, 'retry');
      }
      controller.restartTime();
    },
    /** What a handle says while one points at it or holds it. */
    tells = (name: string, key: string, value: number) => {
      if (key === 'coal') {
        return `${name}: ${number(reading.bed + reading.fresh)} kg on the fire`;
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
    },
    /** Steam, valve lever and brake are dragged: up or right is more. */
    drags = (key: 'throttle' | 'lever' | 'brake', own: string, label: string, now: number) => {
      const from = key === 'lever' ? -1 : 0,
        to = (value: number) =>
          set({ [own]: 1, [key]: Math.round(100 * Math.max(from, Math.min(1, value))) / 100 }, key),
        end = () => {
          if (drag.current) {
            controller.endPropertyGesture(owner);
            setHeld(undefined);
          }
        };
      return {
        'data-drags': true,
        onPointerDown: (event: PointerEvent) => {
          event.stopPropagation();
          (event.currentTarget as Element).setPointerCapture(event.pointerId);
          drag.current = { x: event.clientX, y: event.clientY, from: now, moved: false };
          controller.beginPropertyGesture(`steam-${key}`, label, owner);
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
        onLostPointerCapture: end,
        onKeyDown: (event: KeyboardEvent) => {
          const step = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[event.key];
          if (step) {
            event.preventDefault();
            event.stopPropagation();
            to(now + 0.05 * step);
          }
        },
      };
    },
    slider = (key: string, label: string, from: number, to: number, value: number, own?: string) => (
      <input
        type='range'
        aria-label={label}
        min={from}
        max={to}
        step={0.01}
        value={value}
        style={{ '--value': `${(100 * (value - from)) / (to - from)}%` }}
        onPointerDown={() => controller.beginPropertyGesture(`steam-${key}`, label, owner)}
        onLostPointerCapture={() => controller.endPropertyGesture(owner)}
        onInput={(event) => set({ ...(own && { [own]: 1 }), [key]: Number(event.currentTarget.value) }, key)}
      />
    ),
    control = (key: (typeof steamHands)[number]['key']) => {
      const { own, label, from, turns } = steamHands.find((hand) => hand.key === key)!,
        value = params[own] ? params[key] : reading[key];
      return (
        <div class='steam-control' key={key}>
          <p>
            <strong>{label}</strong>
            <output data-steam={key}>
              {key === 'injector'
                ? `${number(reading.feeds, 1)} kg/s`
                : turns
                  ? value
                    ? 'on'
                    : 'off'
                  : key === 'lever'
                    ? number(value, 2)
                    : key === 'sand'
                      ? ['off', 'rear', 'front', 'both'][value]
                      : `${number(100 * value)} %`}
            </output>
          </p>
          {key === 'sand' ? (
            <div class='steam-pair'>
              {['Rear', 'Front'].map((unit, u) => (
                <button
                  key={unit}
                  type='button'
                  aria-label={`Sand, ${unit.toLowerCase()} wheels`}
                  aria-pressed={!!((value >> u) & 1)}
                  onClick={() => set({ [own]: 1, sand: value ^ (1 << u) }, key)}
                >
                  {unit}
                </button>
              ))}
            </div>
          ) : key === 'whistle' ? (
            <button type='button' aria-pressed={!!value} {...holds}>
              Hold to sound
            </button>
          ) : turns ? (
            <button
              type='button'
              aria-pressed={!!value}
              onClick={() => set({ [own]: 1, [key]: +!value }, key)}
            >
              {value ? 'Turn off' : 'Turn on'}
            </button>
          ) : (
            slider(key, label, from, 1, value, own)
          )}
          {whose(label, own, {
            // The whistle falls silent: nobody holds its cord yet.
            [key]: key === 'whistle' ? 0 : turns ? Math.round(reading[key]) : reading[key],
          })}
        </div>
      );
    };
  useEffect(() => {
    if (taskKey !== undefined && scored !== undefined && !(kept !== undefined && kept <= scored)) {
      setBest((all) => ({ ...all, [taskKey]: scored }));
      try {
        localStorage.setItem(`nablab-mallet-${taskKey}`, String(scored));
      } catch {
        // Without storage the best lasts as long as the page.
      }
    }
  }, [taskKey, scored, kept]);
  return (
    <section class='steam-instrument' aria-label='Engine'>
      {drawing}
      <p
        role='status'
        class='steam-says'
        hidden={!advice}
        style={{
          left: `${Math.max(says.x, layout.room.left + 3.7 * (advice?.length ?? 0) + 16)}px`,
          top: `${says.y}px`,
        }}
      >
        {advice}
      </p>
      {!board && (
        <div
          class='steam-more'
          style={{ left: `${layout.room.left - 12}px`, top: `${layout.panel(open) - 48}px` }}
          onPointerDown={off}
          onPointerUp={off}
        >
          {(['diagram', 'forces'] as const).map((key) => (
            <button
              key={key}
              type='button'
              aria-pressed={!!params[key]}
              onClick={() => set({ [key]: +!params[key] }, key)}
            >
              {key === 'diagram' ? (heat ? 'Gas and cylinder' : 'Pressure diagrams') : 'Forces'}
            </button>
          ))}
        </div>
      )}
      {handles.map(([key, name, , , , , click], k) => {
        const { at } = named[k],
          beside = names[k],
          hand = steamHands.find((one) => one.key === key),
          own = hand?.own ?? ownCoal,
          now = !hand ? 0 : params[own] ? params[hand.key] : reading[hand.key],
          dragged = key === 'throttle' || key === 'lever' || key === 'brake';
        return (
          <button
            key={name}
            type='button'
            class='steam-handle'
            data-shown={board || undefined}
            data-named={!!beside || undefined}
            data-held={held === key || undefined}
            data-own={!!params[own] || undefined}
            data-left={(beside && beside.x < 0) || undefined}
            aria-label={`${name} on the engine`}
            style={{
              left: `${at.x}px`,
              top: `${at.y}px`,
              ...(beside && {
                '--aside': `${beside.x}px`,
                '--up': `${beside.y}px`,
                '--long': `${Math.hypot(beside.x, beside.y)}px`,
                '--turn': `${Math.atan2(beside.y, beside.x)}rad`,
              }),
            }}
            onPointerDown={off}
            onPointerUp={off}
            {...(key === 'whistle' && holds)}
            {...(dragged && drags(key, own, name, now))}
            onClick={() => {
              // A drag ends in a click too.
              const moved = drag.current?.moved;
              drag.current = undefined;
              if (key === 'whistle' || moved) {
                return;
              }
              set({ [own]: 1, ...(hand && { [hand.key]: click(now) }) }, key);
              if (!hand) {
                coal();
              }
            }}
          >
            <span>
              {board ? name : tells(key === 'throttle' ? 'Steam' : name, key, now)}
              {key === 'lever' && !board && (
                <i class='steam-gear' aria-hidden='true'>
                  <b style={{ left: `${50 * (now + 1)}%` }} />
                  <small>back</small>
                  <small>middle</small>
                  <small>forward</small>
                </i>
              )}
            </span>
          </button>
        );
      })}
      {task && (
        <div
          class='steam-task'
          style={{
            left: `${layout.room.left - 12}px`,
            top: `${(board ? layout.room.top : layout.panel(open) - 48) - 44}px`,
          }}
          onPointerDown={off}
          onPointerUp={off}
        >
          <p role='status' data-steam='task'>
            {task.line}
            {kept !== undefined && ` Best ${number(kept, 1)} ${steamTaskUnits[params.task - 1]}.`}
            {task.score !== undefined && reading.aided > 0 && ' The crew drove: no best.'}
          </p>
          <button type='button' onClick={retry}>
            Again
          </button>
        </div>
      )}
      {board && (
        <div
          class='steam-board'
          role='group'
          aria-label='All controls'
          style={{
            left: `${layout.room.left}px`,
            top: `${layout.room.top}px`,
            width: `${layout.room.right - layout.room.left}px`,
            maxHeight: `${layout.room.bottom - layout.room.top + 18}px`,
          }}
          onPointerDown={off}
          onPointerUp={off}
        >
          <h3>Driver</h3>
          {(['throttle', 'lever', 'brake', 'boost', 'sand', 'whistle'] as const).map(control)}
          <div class='steam-control'>
            <p>
              <strong>Front lever</strong>
              <output data-steam='front'>{number(params.front, 2)}</output>
            </p>
            {slider('front', 'Front lever apart', -0.6, 0.6, params.front)}
            <small>Experiment: apart from the rear’s.</small>
          </div>
          <h3>Fireman</h3>
          <div class='steam-control'>
            <p>
              <strong>Coal</strong>
              <output data-steam='bed'>{number(reading.bed + reading.fresh)} kg</output>
            </p>
            {slider('stoker', 'Coal feed', 0, 1, params[ownCoal] ? params.stoker : reading.stoker, ownCoal)}
            {whose('Coal', ownCoal, { stoker: reading.stoker })}
          </div>
          {(['damper', 'blower', 'injector', 'drains'] as const).map(control)}
          <div class='steam-control'>
            <p>
              <strong>Shovel</strong>
            </p>
            <button type='button' onClick={coal}>
              Throw {coalThrow} kg on
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
