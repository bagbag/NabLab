import type { ComponentChildren } from 'preact';
import { useRef } from 'preact/hooks';

import { locoSizes } from '../model/loco-sizes';
import { mallet, malletHeight, malletHill, malletTop } from '../model/mallet';
import type { SteamReading, SteamState } from '../model/steam-scene';
import {
  barColour,
  barShare,
  gasCelsius,
  gripCurve,
  heatColour,
  heatMarks,
  heatShare,
  indicatorLoops,
  slipping,
  steamForces,
  steamUnits,
  type SteamRect,
  type SteamUnit,
} from '../model/steam-view';
import type { ViewPoint } from '../model/view-transform';

/** What the locomotive's desk and picture are drawn with. */
export const number = (value: number, digits = 0) =>
    value
      .toFixed(digits)
      .replace(/^-(?=0\.?0*$)/, '')
      .replace('-', '−'),
  spot = ({ x, y }: ViewPoint) => `${x.toFixed(1)} ${y.toFixed(1)}`,
  path = (points: readonly ViewPoint[]) => `M${points.map(spot).join('L')}`,
  shares = Array.from({ length: 21 }, (_, k) => k / 20);
const { firebox } = locoSizes;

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

/** Axes of a curve, and where a value of each lies. */
function frame({ left, top, right, bottom }: SteamRect, acrossMost: number, upMost: number) {
  return (across: number, up: number) => ({
    x: left + (across / acrossMost) * (right - left),
    y: bottom - (up / upMost) * (bottom - top),
  });
}

/** A round gauge: a bow filled to its value, with marks across it. */
export function Gauge({
  name,
  unit,
  most,
  ticks,
  value,
  text,
  marks = [],
  target,
  onTarget,
  children,
}: {
  name: string;
  unit: string;
  most: number;
  ticks: readonly number[];
  value: number;
  text: string;
  marks?: readonly (readonly [at: number, kind: 'limit' | 'needs'])[];
  /** A mark that one sets oneself, by a press or a drag on the bow; pressed again where it is, it goes. */
  target?: number;
  onTarget?: (value: number | undefined) => void;
  /** Words under it. */
  children?: ComponentChildren;
}) {
  const [x, y, r] = [92, 94, 78],
    from = 140,
    span = 260,
    at = (amount: number, far: number) => {
      const turn = ((from + span * Math.max(0, Math.min(1, amount / most))) * Math.PI) / 180;
      return { x: x + far * Math.cos(turn), y: y + far * Math.sin(turn) };
    },
    bow = (to: number) =>
      `M${spot(at(0, r))}A${r} ${r} 0 ${(span * to) / most > 180 ? 1 : 0} 1 ${spot(at(to, r))}`,
    aimed = (event: PointerEvent) => {
      const box = (event.currentTarget as SVGElement).ownerSVGElement!.getBoundingClientRect(),
        scale = 184 / box.width,
        turn =
          (Math.atan2((event.clientY - box.top) * scale - y, (event.clientX - box.left) * scale - x) * 180) /
          Math.PI,
        share = ((turn - from + 50 + 720) % 360) - 50;
      return Math.max(0, Math.min(most, Math.round((share / span) * most)));
    };
  return (
    <figure class='steam-gauge'>
      <figcaption>{name}</figcaption>
      <svg viewBox='0 0 184 166' role='img' aria-label={`${name} ${text} ${unit}`}>
        <path class='steam-bow' d={bow(most)} />
        <path class='steam-bow' data-full d={bow(Math.max(0, Math.min(most, value)))} />
        {ticks.map((tick) => {
          const place = at(tick, r - 21);
          return (
            <text key={tick} x={place.x} y={place.y + 5} text-anchor='middle'>
              {tick}
            </text>
          );
        })}
        {marks.map(([where, kind]) => (
          <path
            key={kind}
            class='steam-mark'
            data-kind={kind}
            d={path([at(where, r - 9), at(where, r + 9)])}
          />
        ))}
        {target !== undefined && (
          <path
            class='steam-mark'
            data-kind='target'
            data-target={target}
            d={path([at(target, r - 9), at(target, r + 13)])}
          />
        )}
        <text class='steam-value' x={x} y={y + 12} text-anchor='middle'>
          {text}
        </text>
        <text x={x} y={y + 33} text-anchor='middle'>
          {unit}
        </text>
        {onTarget && (
          <path
            class='steam-aim'
            role='slider'
            aria-label={`Target on the ${name} gauge`}
            aria-valuemin={0}
            aria-valuemax={most}
            aria-valuenow={target}
            d={bow(most)}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              const next = aimed(event);
              onTarget(target !== undefined && Math.abs(next - target) <= most / 40 ? undefined : next);
            }}
            onPointerMove={(event) => {
              if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                onTarget(aimed(event));
              }
            }}
          >
            <title>Press to set a mark of your own</title>
          </path>
        )}
      </svg>
      <p>{children}</p>
    </figure>
  );
}

const box: SteamRect = { left: 24, top: 8, right: 206, bottom: 122 };
/**
 * One unit's near cylinder: pressure over what its piston sweeps, fading from the newest mark back to the oldest, so that it
 * is seen to be drawn. While its wheels slip, what the rail gives them at each slip instead. Below, how much of the grip is
 * used, and the slip.
 */
export function Cylinder({ unit, state: { reading, indicators } }: { unit: SteamUnit; state: SteamState }) {
  const front = unit === 'front',
    u = steamUnits.indexOf(unit),
    slip = Math.abs(reading[`${unit}_slip`]),
    slipped = useRef(false),
    { pull, push, limit } = steamForces(reading).units[u],
    used = limit > 0 ? Math.min(1, Math.abs(pull) / limit) : 0;
  slipped.current = reading.time > 0 && slip > (slipped.current ? slipping.to : slipping.from);
  let drawing: ComponentChildren;
  if (slipped.current) {
    const wide = Math.max(6, Math.ceil(slip / 3) * 3),
      curve = gripCurve(unit, reading, wide),
      high = 1.15 * Math.max(...curve.map(([, bears]) => bears)),
      at = frame(box, wide, high),
      now = at(slip, Math.min(high, Math.abs(pull))),
      asks = at(slip, Math.min(high, Math.abs(push)));
    drawing = (
      <>
        <path class='steam-grip' d={path(curve.map((point) => at(...point)))} />
        <line class='steam-asks' x1={box.left} x2={box.right} y1={asks.y} y2={asks.y} />
        <circle class='steam-now' cx={now.x} cy={now.y} r={5} />
        <text x={box.right} y={box.top + 4} text-anchor='end'>
          the rail gives {number(Math.abs(pull))} kN
        </text>
        <text x={box.right} y={138} text-anchor='end'>
          slip, to {wide} m/s
        </text>
      </>
    );
  } else {
    const most = front ? 12 : 20,
      loops = indicatorLoops(unit, indicators[u], reading[`${unit}_angle`]),
      at = frame(box, front ? 520 : 200, most),
      work = loops.every((loop) => loop.work !== undefined)
        ? loops.reduce((sum, loop) => sum + loop.work!, 0)
        : undefined;
    drawing = (
      <>
        <text x={box.left + 5} y={box.top + 6}>
          {most} bar
        </text>
        {!front && (
          <line
            class='steam-boiler'
            x1={box.left}
            x2={box.right}
            y1={at(0, Math.min(most, reading.bar)).y}
            y2={at(0, Math.min(most, reading.bar)).y}
          >
            <title>boiler</title>
          </line>
        )}
        {loops.toReversed().map(({ points, now }, k) => {
          const side = 1 - k,
            pen = at(now, Math.min(most, reading[`${unit}_${side ? 'crank' : 'head'}`]));
          return (
            <g key={side} class='steam-loop' data-far={side || undefined}>
              {points.slice(1).map(([v, p], n) => {
                const from = at(points[n][0], Math.min(most, points[n][1])),
                  to = at(v, Math.min(most, p));
                return (
                  <line
                    key={n}
                    x1={from.x}
                    y1={from.y}
                    x2={to.x}
                    y2={to.y}
                    style={{ stroke: `color-mix(in srgb, ${barColour(barShare(p))}, #fff 30%)` }}
                    opacity={0.35 + (0.65 * n) / points.length}
                  />
                );
              })}
              {reading.time > 0 && <circle cx={pen.x} cy={pen.y} r={side ? 3.5 : 4.5} />}
            </g>
          );
        })}
        <text x={box.left} y={138}>
          {work === undefined ? '' : `${number(work, 0)} kJ a turn`}
        </text>
        <text x={box.right} y={138} text-anchor='end'>
          stroke
        </text>
      </>
    );
  }
  return (
    <figure class='steam-cylinder'>
      <figcaption>{front ? 'Front cylinder' : 'Rear cylinder'}</figcaption>
      <svg viewBox='0 0 212 142'>
        <path class='steam-axes' d={`M${box.left} ${box.top}V${box.bottom}H${box.right}`} />
        {drawing}
      </svg>
      {(
        [
          ['grip', used, `${number(100 * used)} %`],
          ['slip', Math.min(1, slip / 3), `${number(slip, 1)} m/s`],
        ] as const
      ).map(([name, share, says]) => (
        <p key={name} data-bar={name}>
          <span>{name}</span>
          <i style={{ '--at': share }} />
          <b>{says}</b>
        </p>
      ))}
    </figure>
  );
}

/** The colours' scale. */
export function Legend({ heat }: { heat: boolean }) {
  const colour = heat ? heatColour : barColour,
    marks = heat
      ? heatMarks.map((mark) => [heatShare(mark), mark])
      : [1, 4, 8, 12, 16].map((mark) => [barShare(mark), mark]);
  return (
    <figure class='steam-legend'>
      <figcaption>{heat ? '°C' : 'bar'}</figcaption>
      <svg viewBox='0 0 54 142'>
        {shares.slice(1).map((share) => (
          <rect key={share} x={2} y={126 - 114 * share} width={11} height={6.2} fill={colour(share)} />
        ))}
        {marks.map(([share, mark]) => (
          <text key={mark} x={19} y={131 - 114 * share}>
            {mark}
          </text>
        ))}
      </svg>
    </figure>
  );
}

/**
 * The boiler's glass: how full it is, and the red line below which the top of the firebox is dry on this slope. The water
 * stays level while the engine tilts.
 */
export function Glass({ reading }: { reading: SteamReading }) {
  const share = (value: number) => Math.max(0, Math.min(1, value)),
    [low_, full] = locoSizes.boiler.glass,
    dry = share(reading.level - reading.covered / (full - low_)),
    water = share(reading.level),
    low = reading.level <= Math.max(0.12, dry + 0.05);
  return (
    <figure
      class='steam-glass'
      data-low={low || undefined}
      aria-label={`Water glass ${number(100 * water)} %`}
    >
      <figcaption>Water</figcaption>
      <div style={{ '--at': water, '--dry': dry }}>
        <i />
        <b title='Below this line the top of the firebox is dry' />
      </div>
      <output>{number(100 * water)} %</output>
    </figure>
  );
}

/** m past the mark that still belong to a round, so that a stop there ends its line. */
export const pastMark = 40;
const hillLine = Array.from(
  { length: (malletHill.length + 2 * pastMark) / 10 + 1 },
  (_, k) => 10 * k - pastMark,
);
/** m from the station's mark, and m/s. */
export type Trace = readonly (readonly [way: number, speed: number])[];
/** Where the train is, `way` m from the station: the hill between two stops with its top, how fast it has gone on this round and on another one, and the speed allowed downhill. */
export function Line({
  way,
  wagons,
  now,
  before,
  limit,
}: {
  way: number;
  wagons: number;
  now: Trace;
  before: Trace;
  limit: number | undefined;
}) {
  const [wide, high] = [1120, 88],
    x = (at: number) => 20 + ((at + pastMark) / (malletHill.length + 2 * pastMark)) * (wide - 40),
    ground = (at: number) => high - 10 - (malletHeight(malletHill.start + at) / 17) * 34,
    height = (speed: number) => 62 - Math.min(60, Math.abs(speed) * 3),
    fast = ([at, speed]: Trace[number]) => ({ x: x(at), y: height(speed) }),
    hill = path(hillLine.map((at) => ({ x: x(at), y: ground(at) }))),
    top = malletTop(wagons) - malletHill.start,
    down = malletHill.down.map((place) => place - malletHill.start);
  return (
    <svg class='steam-hill' viewBox={`0 0 ${wide} ${high}`} role='img' aria-label='The line'>
      <path class='steam-land' d={`${hill}V${high}H${x(-pastMark)}Z`} />
      <path d={hill} />
      {[0, malletHill.length].map((at) => (
        <path key={at} class='steam-station' d={`M${x(at)} ${ground(at)}v-22h13v9h-13`} />
      ))}
      {limit !== undefined && (
        <>
          <path class='steam-limit' d={`M${x(down[0])} ${height(limit)}H${x(down[3])}`} />
          <text x={x(down[3])} y={height(limit) + 17} text-anchor='end'>
            {number(3.6 * limit)}
          </text>
        </>
      )}
      <path class='steam-top' d={`M${x(top)} ${ground(top)}v-9`} />
      <text x={x(top)} y={ground(top) + 16} text-anchor='middle'>
        top
      </text>
      {before.length > 1 && <path class='steam-trace' data-before d={path(before.map(fast))} />}
      {now.length > 1 && <path class='steam-trace' d={path(now.map(fast))} />}
      <circle cx={x(way)} cy={ground(way)} r={6} />
    </svg>
  );
}

/** How the gas cools from the fire to the chimney, right under the engine. */
export function Cooling({
  place,
  room,
  reading,
}: {
  place: (x: number, y: number, z?: number) => ViewPoint;
  room: Readonly<{ top: number; bottom: number }>;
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
export function Forces({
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
