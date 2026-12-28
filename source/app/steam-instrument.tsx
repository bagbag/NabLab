import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef } from 'preact/hooks';

import type { SkinView } from '../looks';
import type { GridFieldObject } from '../model/field-document';
import { cylinderAt } from '../model/loco-parts';
import { heightAt, locoHill, locomotive } from '../model/locomotive';
import { boilingAt } from '../model/steam-engine';
import { ownCoal, steamAdvice, steamHands, type SteamReading, type SteamState } from '../model/steam-scene';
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
  slipping,
  steamAxes,
  steamCloseEye,
  steamForces,
  steamLayout,
  steamEye,
  steamPlace,
  steamSlope,
  steamStands,
  steamTells,
  sweptAll,
  type SteamRect,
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
}) {
  const at = (share: number, far: number) => {
      const turn = ((-210 + 240 * Math.max(0, Math.min(1.02, share))) * Math.PI) / 180;
      return { x: x + far * Math.cos(turn), y: y + far * Math.sin(turn) };
    },
    arc = (from: number, far: number) =>
      `M${spot(at(from, far))}A${far} ${far} 0 ${240 * (1 - from) > 180 ? 1 : 0} 1 ${spot(at(1, far))}`,
    ray = (share: number, near: number, far: number) => path([at(share, near), at(share, far)]),
    small = r / 6;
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
  children,
}: {
  rect: SteamRect;
  title: string;
  across: readonly number[];
  up: readonly number[];
  names: readonly [across: string, up: string];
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
            <text x={x - 8} y={y + 4} text-anchor='end'>
              {value}
            </text>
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

/** Pressure over volume. The line fades from the newest mark back to the oldest, so that it is seen to be drawn. */
function Indicator({ rect, state: { reading, indicator } }: { rect: SteamRect; state: SteamState }) {
  const at = frame(rect, 80, 15),
    loops = indicatorLoops(indicator, reading.angle),
    boiler = at(80, Math.min(15, reading.bar)),
    middle = at(sweptAll / 2, 4.6),
    [head] = loops;
  return (
    <Chart
      rect={rect}
      title='Indicator diagram, near cylinder'
      across={[0, 20, 40, 60, 80]}
      up={[0, 5, 10, 15]}
      names={['swept volume, litres', 'bar']}
    >
      <line class='steam-boiler' x1={rect.left} x2={rect.right} y1={boiler.y} y2={boiler.y} />
      <text class='steam-boiler' x={rect.right} y={boiler.y - 5} text-anchor='end'>
        boiler
      </text>
      {loops.toReversed().map(({ points, now, work }, k) => {
        const side = 1 - k,
          bar = side ? reading.right : reading.left,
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
      {!!head.work && (
        <text class='steam-title' x={middle.x} y={middle.y} text-anchor='middle'>
          {number(head.work, 1)} kJ a turn, front side
        </text>
      )}
    </Chart>
  );
}
/** What the rail gives the wheels at each slip, and why too much steam gives less. */
function Grip({ rect, reading }: { rect: SteamRect; reading: SteamReading }) {
  const most = Math.max(6, Math.ceil(Math.abs(reading.slip) / 3) * 3),
    up = reading.sand > 0.5 ? 160 : 100,
    at = frame(rect, most, up),
    curve = gripCurve(reading, most),
    [bestSlip, bestPull] = curve.reduce((a, b) => (b[1] > a[1] ? b : a)),
    { pull, push } = steamForces(reading),
    slip = Math.abs(reading.slip),
    now = at(slip, Math.abs(pull)),
    best = at(bestSlip, bestPull),
    asks = at(slip, Math.min(up, Math.abs(push)));
  return (
    <Chart
      rect={rect}
      title={`Grip of the driven wheels, ${reading.sand > 0.5 ? 'sanded' : 'damp'} rail`}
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

const hillLine = Array.from({ length: 87 }, (_, k) => 10 * k);
/** The line with its hill, and the train's front on it. */
function Profile({
  left,
  right,
  bottom,
  high,
  reading,
}: {
  left: number;
  right: number;
  bottom: number;
  high: number;
  reading: SteamReading;
}) {
  const at = (place: number, up: number) => ({
      x: left + (place / locoHill.length) * (right - left),
      y: bottom - 16 - (up / 16) * high,
    }),
    now = at(reading.place, heightAt(reading.place)),
    top = at(locoHill.top, heightAt(locoHill.top)),
    grade = Math.round(1000 * steamSlope(reading)),
    late = reading.place > locoHill.top;
  return (
    <g class='steam-hill'>
      <path
        class='steam-land'
        d={`${path([...hillLine.map((x) => at(x, heightAt(x))), at(860, -1), at(0, -1)])}Z`}
      />
      <path d={path(hillLine.map((x) => at(x, heightAt(x))))} />
      <text x={top.x} y={top.y - 6} text-anchor='middle'>
        top
      </text>
      <circle cx={now.x} cy={now.y} r={4.5} />
      <text
        class='steam-title'
        x={now.x + (late ? 8 : -8)}
        y={now.y - 9}
        text-anchor={!late && now.x > left + 90 ? 'end' : 'start'}
      >
        {number(reading.place)} m
      </text>
      <text x={left} y={bottom}>
        {grade ? `grade ${number(grade)} in 1000` : 'level'}
      </text>
      <text x={right} y={bottom} text-anchor='end'>
        {locoHill.length} m
      </text>
    </g>
  );
}

/** Colours and what they stand for, upright. */
function Legend({ x, top, bottom, heat }: { x: number; top: number; bottom: number; heat: boolean }) {
  const colour = heat ? heatColour : barColour,
    marks = heat
      ? heatMarks.map((mark) => [heatShare(mark), mark])
      : [1, 4, 8, 12].map((mark) => [barShare(mark), mark]);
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
      const shown = steamPlace(own, slope, x, y, cylinderAt);
      return { x: rect.left + shown.x, y: rect.top + shown.y };
    },
    piston = pistonStands(reading),
    force = pistonForce(reading),
    rod = at((piston - 0.0375 + 7.1575) / 2, 0.7),
    head = at((piston + 0.0375 + 7.8825) / 2, 0.55),
    chest = at(7.52, 1.078),
    push = at(piston, 0.445),
    say = (bar: number) => (heat ? `${number(boilingAt(bar))} °C` : `${number(bar, 1)} bar`);
  return (
    <g class='steam-close'>
      {/* From the cylinder on the engine. */}
      {!heat && (
        <path
          class='steam-leads'
          d={`${path([place(6.98, 0.3, cylinderAt), { x: rect.left + 14, y: rect.top }])}${path([place(8.06, 0.3, cylinderAt), { x: rect.right - 14, y: rect.top }])}`}
        />
      )}
      <rect x={rect.left} y={rect.top} width={rect.right - rect.left} height={rect.bottom - rect.top} />
      <text x={rect.left} y={rect.bottom + 19}>
        near cylinder, enlarged
      </text>
      {/* Where the piston leaves no room, its pressure stands in the diagram. */}
      {piston - 7.195 > 0.2 && (
        <text class='steam-bar' x={rod.x} y={rod.y} text-anchor='middle'>
          {say(reading.right)}
        </text>
      )}
      {7.845 - piston > 0.2 && (
        <text class='steam-bar' x={head.x} y={head.y} text-anchor='middle'>
          {say(reading.left)}
        </text>
      )}
      <text class='steam-bar' data-small x={chest.x} y={chest.y} text-anchor='middle'>
        chest {say(reading.chest_bar)}
      </text>
      {!heat && Math.abs(force) > 8 && (
        <>
          <Arrow class='steam-load' from={push} to={{ x: push.x - 0.9 * force, y: push.y }} thin />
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
  const [from, tubes, box, to] = [2.75, 4.62, 8.42, 9.9].map((x) => place(x, 0).x),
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
          [tubes, box, 'tubes, 3.80 m'],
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
}: {
  big: boolean;
  place: (x: number, y: number, z?: number) => ViewPoint;
  scale: number;
  reading: SteamReading;
  slips: boolean;
}) {
  const { pull, push, limit, hill, rolling, brakes } = steamForces(reading),
    /** m a kN. */
    long = 0.046,
    from = 5.125,
    at = (kilonewtons: number, down = -0.085) => place(from + long * kilonewtons, down, cylinderAt),
    /** Its weight hangs here, of which the driven wheels carry the most. */
    heavy = place(5.5, 1.5),
    against = hill + rolling + brakes,
    way = reading.lever < 0 ? -1 : 1,
    text = (point: ViewPoint, words: string, kind: string, anchor: 'start' | 'middle' | 'end' = 'middle') => (
      <text class={`steam-force ${kind}`} x={point.x} y={point.y} text-anchor={anchor}>
        {words}
      </text>
    ),
    /** Under the arrows, clear of the ballast's edge. */
    under = -0.085 - Math.max(0.17, 27 / scale),
    edge = [at(way * limit, 0.05), at(way * limit, -0.22)];
  return (
    <g>
      {slips && <Arrow class='steam-load steam-dashed' from={at(0)} to={at(push)} thin />}
      <Arrow class='steam-load' from={at(0)} to={at(-against)} />
      <Arrow class='steam-pull' from={at(0)} to={at(pull)} />
      <path class='steam-limit' d={path(edge)} />
      {big && (
        <>
          <Arrow class='steam-load' from={heavy} to={{ x: heavy.x, y: heavy.y + 1.2 * scale }} thin />
          <circle class='steam-heavy' cx={heavy.x} cy={heavy.y} r={6} />
          <text class='steam-force steam-load' x={heavy.x + 16} y={heavy.y + 5}>
            weight {number(locomotive.weight / 1000, 1)} t
          </text>
        </>
      )}
      {Math.abs(against) > 8 &&
        text(
          at(-against / 2, under),
          `${hill < 0 ? 'downhill' : 'hill'} ${number(Math.abs(hill))}${brakes ? ` ${hill < 0 ? '−' : '+'} brakes ${number(Math.abs(brakes))}` : ''} ${hill < 0 ? '−' : '+'} rolling ${number(Math.abs(rolling))} kN`,
          'steam-load',
        )}
      {Math.abs(pull) > 8 &&
        text(at(pull / 2, under), `${slips ? 'rail gives' : 'pull'} ${number(pull)} kN`, 'steam-pull')}
      {text(
        at(way * limit + 2.5, under),
        slips
          ? `pistons push ${number(Math.abs(push))} kN, rail bears ${number(limit)}`
          : `grip limit ${number(limit)} kN`,
        'steam-limit',
        way < 0 ? 'end' : 'start',
      )}
    </g>
  );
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
  ['throttle', 'Regulator', 2.3, 2.72, -0.95, 1.05, (now) => (now > 0 ? 0 : 0.5)],
  ['lever', 'Valve lever', 1.86, 2.05, -1.15, -0.78, (now) => (now > 0 ? -1 : 1)],
  ['brake', 'Brake', 2.16, 2.52, -1.8, 0.95, (now) => (now > 0 ? 0 : 1)],
  ['sand', 'Sand', 6.72, 3.44, 0.6, 0.62, (now) => +!now],
  ['coal', 'Coal', 2.7, 1.97, 0.5, 0.3, () => 1],
  ['damper', 'Air to the fire', 4.55, 1.06, 0.7, -0.6, (now) => (now > 0.5 ? 0 : 1)],
  ['blower', 'Blower', 9.36, 2.14, 0.95, 0.05, (now) => +!now],
  ['injector', 'Water in', 2.46, 1.02, -1, -0.75, (now) => +!now],
  ['whistle', 'Whistle', 2.02, 3.2, 1.75, 0.72, () => 1],
  ['drains', 'Cylinder cocks', 7.86, 0.3, 0.95, -0.32, (now) => +!now],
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
    pulling = useRef(false);
  useEffect(() => () => controller.endPropertyGesture(owner), [controller, owner]);
  const { params } = grid.grid,
    { reading } = state,
    heat = shown === 'heat',
    board = !!params.board,
    /** What the diagrams tell takes the room under the track; without them speed, pull and the colours stand in a corner. */
    open = !!params.diagram,
    slip = Math.abs(reading.slip),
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
      { pull, limit } = steamForces(reading),
      runs = reading.time > 0,
      enlarged = open && steamTells(state, heat) ? close : undefined,
      small = big ? 14 : 12,
      steam = place(7.25, 2.84),
      fire = place(3.3, 2.42),
      /** Quiet ground for what is read: left and right edge, and the foot where it is not the usual one. */
      top = layout.panel(open),
      panels: readonly (readonly [left: number, right: number, foot?: number])[] = !open
        ? [[room.left - 12, room.left + (2 * dials) / 3 + (big ? 168 : 118)]]
        : heat
          ? [
              [place(2.75, 0).x - (big ? 66 : 54), room.right + 4],
              ...(enlarged ? [[enlarged.left - 12, enlarged.right + 12] as const] : []),
            ]
          : [
              [room.left - 12, room.left + dials + 10, runs ? undefined : room.top + 2.55 * r],
              ...(drawn ? [[chart.left - (big ? 58 : 40), room.right + 4] as const] : []),
            ],
      dial = (k: number) => ({
        x: room.left + r + (k * dials) / 3 + (k ? 4 * k : 0),
        y: top + r + 6,
        r,
      });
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
        {!board && (
          <>
            {runs && !!params.forces && (
              <Forces place={place} scale={stand.scale} reading={reading} slips={slips} big={big} />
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
                    most={16}
                    step={4}
                    value={reading.bar}
                    text={number(reading.bar, 1)}
                    unit='bar'
                    name='boiler'
                    danger={13}
                  />
                )}
                <Dial
                  {...dial(0)}
                  most={40}
                  step={10}
                  value={Math.abs(3.6 * reading.speed)}
                  text={number(Math.abs(3.6 * reading.speed), Math.abs(reading.speed) < 2.7 ? 1 : 0)}
                  unit='km/h'
                  name='speed'
                />
                <Dial
                  {...dial(1)}
                  most={120}
                  step={20}
                  value={Math.abs(pull)}
                  text={number(Math.abs(pull))}
                  unit='kN'
                  name='pull at the rail'
                  mark={runs ? limit : undefined}
                />
                {open && runs && (
                  <Profile
                    left={room.left}
                    right={room.left + dials}
                    bottom={room.bottom - 4}
                    high={big ? 70 : 32}
                    reading={reading}
                  />
                )}
                {open &&
                  drawn &&
                  (slips ? (
                    <Grip rect={chart} reading={reading} />
                  ) : (
                    <Indicator rect={chart} state={state} />
                  ))}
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
                bottom={
                  !open ? room.bottom - 6 : heat || !big ? chart.bottom - (heat ? 0 : 40) : chart.top + 150
                }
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
                  const y = (big ? chart.top + 186 : chart.bottom - 14) + 50 * k;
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
  }, [state, grid, shown, slips, drawn, raster, pixelsPerWorld, center.x, center.y, camera]);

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
    says = place(2.3, 3.9),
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
                    : `${number(100 * value)} %`}
            </output>
          </p>
          {key === 'whistle' ? (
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
            <input
              type='range'
              aria-label={label}
              min={from}
              max={1}
              step={0.01}
              value={value}
              style={{ '--value': `${(100 * (value - from)) / (1 - from)}%` }}
              onPointerDown={() => controller.beginPropertyGesture(`steam-${key}`, label, owner)}
              onLostPointerCapture={() => controller.endPropertyGesture(owner)}
              onInput={(event) => set({ [own]: 1, [key]: Number(event.currentTarget.value) }, key)}
            />
          )}
          {whose(label, own, {
            // The whistle falls silent: nobody holds its cord yet.
            [key]: key === 'whistle' ? 0 : turns ? Math.round(reading[key]) : reading[key],
          })}
        </div>
      );
    };
  return (
    <section class='steam-instrument' aria-label='Engine'>
      {drawing}
      <p
        role='status'
        class='steam-says'
        hidden={!advice}
        style={{ left: `${says.x}px`, top: `${says.y}px` }}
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
              {key === 'diagram' ? (heat ? 'Gas and cylinder' : 'Diagram and cylinder') : 'Forces'}
            </button>
          ))}
        </div>
      )}
      {handles.map(([key, name, x, y, aside, up, click]) => {
        const at = place(x, y, key === 'drains' ? cylinderAt : 0),
          hand = steamHands.find((one) => one.key === key),
          own = hand?.own ?? ownCoal,
          now = !hand ? 0 : params[own] ? params[hand.key] : reading[hand.key];
        return (
          <button
            key={key}
            type='button'
            class='steam-handle'
            data-named={board || undefined}
            data-own={!!params[own] || undefined}
            data-left={aside < 0 || undefined}
            aria-label={`${name} on the engine`}
            style={{
              left: `${at.x}px`,
              top: `${at.y}px`,
              '--aside': `${aside * stand.scale}px`,
              '--up': `${-up * stand.scale}px`,
              '--long': `${Math.hypot(aside, up) * stand.scale}px`,
              '--turn': `${Math.atan2(-up, aside)}rad`,
            }}
            onPointerDown={off}
            onPointerUp={off}
            {...(key === 'whistle' && holds)}
            onClick={() => {
              if (key === 'whistle') {
                return;
              }
              set({ [own]: 1, ...(hand && { [hand.key]: click(now) }) }, key);
              if (!hand) {
                coal();
              }
            }}
          >
            <span>{name}</span>
          </button>
        );
      })}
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
          {(['throttle', 'lever', 'brake', 'sand', 'whistle'] as const).map(control)}
          <h3>Fireman</h3>
          <div class='steam-control'>
            <p>
              <strong>Coal</strong>
              <output data-steam='bed'>{number(reading.bed + reading.fresh)} kg on the fire</output>
            </p>
            <button type='button' onClick={coal}>
              Throw a shovel on
            </button>
            {whose('Coal', ownCoal, {})}
          </div>
          {(['damper', 'blower', 'injector', 'drains'] as const).map(control)}
        </div>
      )}
    </section>
  );
}
