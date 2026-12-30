import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';

import type { SkinView } from '../looks';
import type { GridFieldObject } from '../model/field-document';
import { locoSizes } from '../model/loco-sizes';
import { malletHill, malletTop } from '../model/mallet';
import { malletBoiler } from '../model/mallet-boiler';
import { coalThrow } from '../model/steam-run';
import {
  clock,
  steamAdvice,
  steamHints,
  steamRunLine,
  steamRunResult,
  steamRunTip,
  steamSetOff,
  steamTask,
  steamTaskOf,
  steamTasks,
  steamTimetable,
  type SteamReading,
  type SteamState,
} from '../model/steam-scene';
import { steamForces } from '../model/steam-view';
import type { MainController } from './main-controller';
import { useSteamHands, type SteamHand } from './steam-hands';
import { Cooling, Cylinder, Gauge, Glass, Legend, Line, number, pastMark, type Trace } from './steam-parts';

import './steam-desk.css';

/** The tasks in the list's order, how each begins, the unit of its score. */
const tasks = [
  { task: steamTimetable.task, name: 'Run on time', key: 'run', unit: 'kg', begins: {} },
  { task: 0, name: 'Free run', begins: {} },
  { task: 1, name: 'Hill', key: 'hill', unit: 's', begins: { wagons: steamTasks.hill.wagons } },
  { task: 2, name: 'Coal', key: 'coal', unit: 'kg', begins: { wagons: steamTasks.coal.wagons } },
  {
    task: 3,
    name: 'Start on the slope',
    key: 'slope',
    unit: 's',
    begins: { wagons: steamTasks.slope.wagons, ownBrake: 1, brake: 1 },
  },
  { task: 4, name: 'Stop', key: 'stop', unit: 'm', begins: {} },
] as const satisfies readonly {
  task: number;
  name: string;
  key?: string;
  unit?: string;
  begins: Readonly<Record<string, number>>;
}[];
/** The best of a task and how fast it went where, kept from before. */
type Best = Readonly<{ score: number; line: Trace }>;
const storeOf = (key: string) => `nablab-mallet-${key}`;
function kept(key: string | undefined): Best | undefined {
  try {
    const best = JSON.parse(
      (key !== undefined && localStorage.getItem(storeOf(key))) || 'null',
    ) as Best | null;
    return Number.isFinite(best?.score) && Array.isArray(best?.line) ? best! : undefined;
  } catch {
    return undefined;
  }
}

type Hands = ReturnType<typeof useSteamHands>;
/** Whose it is; a press passes it to the other. */
function Whose({ hands, at, label, keys }: { hands: Hands; at: SteamHand; label: string; keys?: string }) {
  const mine = hands.mine(at);
  return (
    <button
      type='button'
      class='steam-desk-whose'
      data-mine={mine || undefined}
      aria-label={`${label}: ${mine ? 'yours, give it to the crew' : 'the crew has it, take it'}`}
      title={mine ? 'Yours. Press to give it to the crew.' : 'The crew has it. Press or move it to take it.'}
      onClick={() => hands.pass(at)}
    >
      {mine ? 'you' : 'crew'}
      {keys && <kbd>{keys}</kbd>}
    </button>
  );
}

/** An upright lever: up is more. */
function Lever({
  label,
  from = 0,
  to = 1,
  value,
  says,
  mine = true,
  onMove,
  onHold,
  onLeave,
  children,
}: {
  label: string;
  from?: number;
  to?: number;
  value: number;
  says: string;
  mine?: boolean;
  onMove: (value: number) => void;
  onHold: () => void;
  onLeave: () => void;
  children?: ComponentChildren;
}) {
  const share = (value - from) / (to - from),
    rest = Math.max(0, -from / (to - from)),
    move = (next: number) => onMove(Math.round(100 * Math.max(from, Math.min(to, next))) / 100),
    /** Where the grip was taken hold of, so that it does not jump under the hand. */
    grip = useRef(0),
    at = (event: PointerEvent) => {
      const { top, height } = (event.currentTarget as Element).getBoundingClientRect();
      return 1 - (event.clientY - top) / height;
    };
  return (
    <div class='steam-lever' data-mine={mine || undefined}>
      <strong>{label}</strong>
      <div
        class='steam-lever-way'
        role='slider'
        tabIndex={0}
        aria-label={label}
        aria-orientation='vertical'
        aria-valuemin={from}
        aria-valuemax={to}
        aria-valuenow={value}
        aria-valuetext={says}
        style={{ '--at': share, '--low': Math.min(share, rest), '--high': Math.max(share, rest) }}
        data-middle={rest > 0 || undefined}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          const off = at(event) - share;
          grip.current = Math.abs(off) < 0.12 ? off : 0;
          onHold();
          move(from + (at(event) - grip.current) * (to - from));
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            move(from + (at(event) - grip.current) * (to - from));
          }
        }}
        onLostPointerCapture={onLeave}
        onKeyDown={(event) => {
          const step = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[event.key];
          if (step) {
            event.preventDefault();
            event.stopPropagation();
            move(value + 0.05 * step);
          }
        }}
      >
        <i />
        <b />
      </div>
      <output>{says}</output>
      {children}
    </div>
  );
}

/** What the keys do while the desk is there: they come before the page's own. */
const keys: Readonly<Record<string, readonly [key: 'throttle' | 'lever' | 'brake', by: number]>> = {
  w: ['throttle', 0.05],
  s: ['throttle', -0.05],
  d: ['lever', 0.05],
  a: ['lever', -0.05],
  e: ['brake', 0.1],
  q: ['brake', -0.1],
};
function useDeskKeys(hands: Hands) {
  const latest = useRef(hands);
  latest.current = hands;
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
        const { move, now, pull } = latest.current,
          key = event.key.toLowerCase();
        if (
          event.metaKey ||
          event.ctrlKey ||
          event.altKey ||
          event.shiftKey ||
          (event.target instanceof Element &&
            event.target.closest(
              'input:not([type=range]):not([type=checkbox]):not([type=radio]), textarea, select, [contenteditable], dialog, [role=dialog]',
            ))
        ) {
          return;
        }
        if (keys[key]) {
          const [lever, by] = keys[key],
            from = lever === 'lever' ? -1 : 0;
          move(lever, Math.round(100 * Math.max(from, Math.min(1, now(lever) + by))) / 100);
        } else if (key === 'f') {
          if (!event.repeat) {
            move('boost', +!now('boost'));
          }
        } else if (key === 'h') {
          if (!event.repeat) {
            pull();
          }
        } else {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
      },
      up = (event: KeyboardEvent) => {
        if (event.key.toLowerCase() === 'h') {
          latest.current.release();
        }
      },
      away = () => latest.current.release();
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('blur', away);
    return () => {
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('blur', away);
    };
  }, []);
}

type Shown = Readonly<{ controller: MainController; grid: GridFieldObject }>;
/** The engine in the picture that is shown. */
const engineOf = (controller: MainController) =>
  [...controller.presentedScenes.value.values()].flatMap(({ submitted: { steam } }) => steam ?? [])[0];

/** The train and its line, over the picture: how many wagons, the start, where it is and how it goes. */
export function SteamHead(shown: Shown) {
  const state = engineOf(shown.controller);
  return state && <Head {...shown} state={state} />;
}
function Head({ controller, grid, state }: Shown & { state: SteamState }) {
  const { reading, record } = state,
    { params, set, allToCrew } = useSteamHands(controller, grid, reading),
    task = steamTask(params.task, reading),
    chosen = tasks.find((one) => one.task === params.task) ?? tasks[1],
    runs = params.task === steamTimetable.task,
    result = steamRunResult(reading, record),
    arrived = runs && record.arrived > 0,
    // A run is measured against others with as many wagons on the same rails.
    key = !('key' in chosen)
      ? undefined
      : runs
        ? `run-${arrived ? reading.wagons_least : params.wagons}-${(arrived ? record.rails : params.rain) ? 'wet' : 'dry'}`
        : chosen.key,
    [best, setBest] = useState(() => kept(key)),
    /** The best before this round, which the finish sheet still compares with. */
    [former, setFormer] = useState<Best>(),
    /** A best counts only where the player drove. */
    scored = runs ? result.score : reading.aided ? undefined : task?.score,
    /** m from the station that it left, on this round. */
    way = (steamTaskOf(params.task)?.from ?? malletHill.start) - malletHill.start + reading.gone,
    round = Math.max(0, Math.floor((way - pastMark) / malletHill.length)),
    here = way - round * malletHill.length,
    /** How fast it went where, on this round and on the one before. */
    traces = useRef<{ round: number; time: number; now: [number, number][]; before: Trace }>({
      round: 0,
      time: 0,
      now: [],
      before: [],
    }).current;
  if (reading.time < traces.time || round !== traces.round) {
    traces.before = traces.now.length > 20 ? traces.now : traces.before;
    traces.now = [];
    traces.round = round;
  }
  traces.time = reading.time;
  const last = traces.now.at(-1);
  if (reading.time > 0 && !arrived && (!last || Math.abs(here - last[0]) > 4)) {
    traces.now.push([Math.round(here), Math.round(100 * reading.speed) / 100]);
  }
  useEffect(() => setBest(kept(key)), [key]);
  useEffect(() => {
    if (key !== undefined && scored !== undefined && !(best && best.score <= scored)) {
      const next = { score: scored, line: [...traces.now] };
      setFormer(best);
      setBest(next);
      try {
        localStorage.setItem(storeOf(key), JSON.stringify(next));
      } catch {
        // Without storage the best lasts as long as the page.
      }
    }
  }, [key, scored, best]);
  const over = malletTop(params.wagons) - malletHill.start,
    down = here >= over,
    grade = Math.round(1000 * reading.slope),
    again = () => {
      // From the station again with the levers as at the first start; on the slope the brake holds it until one lets go.
      set({ ...steamSetOff, ...(params.ownBrake && { brake: +!!steamTaskOf(params.task) }) }, 'again');
      controller.restartTime();
    };
  return (
    <>
      <div class='steam-train' role='group' aria-label='Train'>
        {state.goes ? (
          <button type='button' onClick={again}>
            Again
          </button>
        ) : (
          <button type='button' class='steam-go' onClick={() => controller.triggerGrid(grid.id, 'go')}>
            Set off
          </button>
        )}
        <span class='steam-wagons'>
          <button
            type='button'
            aria-label='One wagon less'
            disabled={params.wagons <= 0}
            onClick={() => set({ wagons: params.wagons - 1 }, 'wagons')}
          >
            −
          </button>
          <output>
            {params.wagons} {params.wagons === 1 ? 'wagon' : 'wagons'}
          </output>
          <button
            type='button'
            aria-label='One wagon more'
            disabled={params.wagons >= 10}
            onClick={() => set({ wagons: params.wagons + 1 }, 'wagons')}
          >
            +
          </button>
        </span>
        <button
          type='button'
          aria-pressed={!!params.rain}
          title='Rain has wetted the rails: the wheels grip less, sand helps.'
          onClick={() => set({ rain: +!params.rain }, 'rain')}
        >
          {params.rain ? 'Wet rails' : 'Dry rails'}
        </button>
        <select
          aria-label='Task'
          // As text, as the page keeps it: a number never equals that, and an open list would be set back at each picture.
          value={String(params.task)}
          onChange={(event) => {
            const next = Number(event.currentTarget.value);
            set({ ...steamSetOff, task: next, ...tasks.find(({ task: k }) => k === next)?.begins }, 'task');
            controller.restartTime();
          }}
        >
          {tasks.map(({ name, task: k }) => (
            <option key={k} value={String(k)}>
              {k && !(k === steamTimetable.task) ? `Task: ${name}` : name}
            </option>
          ))}
        </select>
        <button type='button' onClick={allToCrew}>
          All to the crew
        </button>
      </div>
      <div class='steam-line'>
        <p>
          <span>
            {arrived ? (
              <b>At the station</b>
            ) : (
              <>
                <b>{down ? 'Downhill' : grade > 1 ? 'Climb' : 'Run-up'}</b>{' '}
                <span data-steam='to-go'>
                  {number(Math.max(0, down ? malletHill.length - here : over - here))} m to the{' '}
                  {down ? 'station' : 'top'}
                </span>
              </>
            )}
          </span>
          <span>{grade ? `grade ${number(Math.abs(grade))} in 1000` : 'level'}</span>
          <span data-late={(runs && result.late > 0) || undefined}>
            <b>{clock(arrived ? record.arrived : reading.time)}</b>
            {runs && ` of ${clock(steamTimetable.due(reading.wagons_least))}`}
          </span>
          <span>
            coal <b>{number(runs ? record.spent : reading.burnt)} kg</b>
            {runs && best && !arrived && ` of best ${number(best.score)}`}
          </span>
        </p>
        <Line
          way={here}
          wagons={params.wagons}
          now={traces.now}
          before={(runs && (arrived ? former : best)?.line) || traces.before}
          limit={runs ? steamTimetable.limit : undefined}
        />
        {arrived ? (
          <Finish
            {...{ reading, record, result, again }}
            best={former ?? best}
            isBest={scored !== undefined && best?.score === scored}
          />
        ) : runs ? (
          <p role='status' data-steam='task'>
            {steamRunLine(reading, record)}
          </p>
        ) : (
          task && (
            <p role='status' data-steam='task'>
              {task.line}
              {best && 'unit' in chosen && ` Best ${number(best.score, 1)} ${chosen.unit}.`}
              {task.score !== undefined && reading.aided > 0 && ' The crew drove: no best.'}
            </p>
          )
        )}
      </div>
    </>
  );
}

/** How the run went, under its line. */
function Finish({
  reading,
  record,
  result: { kept: held, late, off, score },
  best,
  isBest,
  again,
}: Pick<SteamState, 'reading' | 'record'> & {
  result: ReturnType<typeof steamRunResult>;
  best: Best | undefined;
  isBest: boolean;
  again: () => void;
}) {
  const { spent, refills, fastest, slipped, boosted, blown, rails } = record,
    lost = [
      slipped >= 1 && `wheels slipped ${number(slipped)} s`,
      boosted >= 1 && `boost ${number(boosted)} s`,
      blown >= 1 && `safety valves let off ${number(blown)} kg of steam`,
    ].filter(Boolean);
  return (
    <section class='steam-finish' aria-label='How the run went' role='status'>
      <dl>
        <div data-ok={held.time}>
          <dt>Time</dt>
          <dd>{clock(record.arrived)}</dd>
          <dd>{late <= 0 ? `${number(-late)} s early` : `${number(late)} s late`}</dd>
        </div>
        <div data-ok={held.limit}>
          <dt>Fastest downhill</dt>
          <dd>{number(3.6 * fastest)} km/h</dd>
          <dd>limit {number(3.6 * steamTimetable.limit)}</dd>
        </div>
        <div data-ok>
          <dt>Stopped</dt>
          <dd>{number(Math.abs(off), 1)} m</dd>
          <dd>{off > 0 ? 'past the mark' : 'short of the mark'}</dd>
        </div>
        <div data-ok={score === undefined ? 'open' : true}>
          <dt>Coal</dt>
          <dd>{number(spent)} kg</dd>
          <dd>
            {score === undefined
              ? `no best: ${!held.time ? 'too late' : !held.limit ? 'too fast' : rails === undefined ? 'the rails changed' : 'the crew helped'}`
              : !isBest
                ? `best ${number(best?.score ?? spent)}`
                : best && best.score > spent
                  ? `new best, before ${number(best.score)}`
                  : 'your first best'}
          </dd>
        </div>
      </dl>
      <p>
        <span>
          {steamRunTip(reading, record)}{' '}
          <small>
            {refills > 1 && `${number(refills)} kg of the coal fill the boiler up again. `}
            {lost.length > 0 && `Lost on the way: ${lost.join(', ')}. `}
          </small>
        </span>
        <button type='button' class='steam-go' onClick={again}>
          Again
        </button>
      </p>
    </section>
  );
}

type Views = readonly Readonly<{ name: string; heat: boolean; pick: () => void }>[];
/** Every control and every instrument of the locomotive, always in sight. */
export function SteamDesk({
  shown,
  views,
  ...rest
}: Shown & {
  shown: SkinView | undefined;
  /** The ways to colour the steam. */
  views: Views;
}) {
  const state = engineOf(rest.controller);
  return state && <Desk {...rest} state={state} heat={shown === 'heat'} views={views} />;
}
function Desk({
  controller,
  grid,
  state,
  heat,
  views,
}: Shown & { state: SteamState; heat: boolean; views: Views }) {
  const { reading, record } = state,
    hands = useSteamHands(controller, grid, reading),
    { params, set, begin, end, mine, now, move, holds } = hands,
    { pull, limit, hill, rolling } = steamForces(reading),
    [targets, setTargets] = useState<Readonly<Record<string, number | undefined>>>({}),
    aims = (name: string) => ({
      target: targets[name],
      onTarget: (value: number | undefined) => setTargets((all) => ({ ...all, [name]: value })),
    }),
    hints = steamHints(reading, record.sand),
    needs = Math.max(0, hill + rolling),
    speed = Math.abs(3.6 * reading.speed),
    percent = (value: number) => `${number(100 * value)} %`,
    lever = (key: SteamHand, label: string, says: string, from = 0, keyed?: string) => (
      <Lever
        label={label}
        from={from}
        value={now(key)}
        says={says}
        mine={mine(key)}
        onMove={(value) => move(key, value)}
        onHold={() => begin(key, label)}
        onLeave={end}
      >
        <Whose hands={hands} at={key} label={label} keys={keyed} />
      </Lever>
    ),
    turn = (key: SteamHand, label: string, keyed?: string) => (
      <div class='steam-turn' data-hint={hints.has(key) || undefined}>
        <button type='button' aria-pressed={!!now(key)} onClick={() => move(key, +!now(key))}>
          {label}
        </button>
        <Whose hands={hands} at={key} label={label} keys={keyed} />
      </div>
    ),
    way = now('lever'),
    sand = now('sand'),
    advice =
      reading.time > 0
        ? (steamAdvice(reading, record.sand) ??
          (hints.has('boost') ? 'Boost helps now: it crawls.' : undefined))
        : undefined,
    gasPlace = useMemo(() => {
      const from = locoSizes.firebox.back,
        long = locoSizes.smokebox.to - from;
      return (x: number) => ({ x: 44 + ((x - from) / long) * 400, y: 0 });
    }, []);
  useDeskKeys(hands);
  return (
    <section class='steam-desk' aria-label='Engine' data-heat={heat || undefined}>
      <div class='steam-desk-part' role='group' aria-label='Driver'>
        <h3>Driver</h3>
        <div class='steam-desk-row'>
          {lever('throttle', 'Steam', now('throttle') ? percent(now('throttle')) : 'shut', 0, 'W S')}
          {lever(
            'lever',
            'Valve lever',
            Math.abs(way) < 0.05 ? 'middle' : `${percent(Math.abs(way))} ${way < 0 ? 'back' : 'ahead'}`,
            -1,
            'A D',
          )}
          <Lever
            label='Front lever'
            from={-0.6}
            to={0.6}
            value={params.front}
            says={params.front ? `${params.front > 0 ? '+' : ''}${number(100 * params.front)} %` : 'as rear'}
            mine={!!params.front}
            onMove={(front) => set({ front: Math.abs(front) < 0.03 ? 0 : front }, 'front')}
            onHold={() => begin('front', 'Front lever')}
            onLeave={end}
          >
            <button
              type='button'
              class='steam-desk-whose'
              data-mine={!!params.front || undefined}
              title='An experiment: the real engine had one lever for both.'
              disabled={!params.front}
              onClick={() => set({ front: 0 }, 'front')}
            >
              {params.front ? 'join again' : 'joined'}
            </button>
          </Lever>
          {lever('brake', 'Brake', now('brake') ? percent(now('brake')) : 'off', 0, 'Q E')}
          <div class='steam-turns'>
            {turn('boost', 'Boost', 'F')}
            <div
              class='steam-turn'
              data-hint={hints.has('sand') || undefined}
              style={record.sand === undefined ? undefined : { '--sand': record.sand / steamTimetable.sand }}
              title={
                record.sand === undefined
                  ? undefined
                  : `Sand for ${number(record.sand)} s under one pair of cylinders' wheels, half as long under both`
              }
            >
              {['Sand rear', 'Sand front'].map((label, u) => (
                <button
                  key={label}
                  type='button'
                  aria-pressed={!!((sand >> u) & 1) && record.sand !== 0}
                  disabled={record.sand === 0}
                  onClick={() => move('sand', sand ^ (1 << u))}
                >
                  {label}
                </button>
              ))}
              <Whose hands={hands} at='sand' label='Sand' />
            </div>
            {turn('drains', 'Cylinder cocks')}
            <div class='steam-turn'>
              <button type='button' aria-pressed={!!now('whistle')} {...holds}>
                Whistle
              </button>
              <Whose hands={hands} at='whistle' label='Whistle' keys='H' />
            </div>
            <p role='status' class='steam-desk-says'>
              {advice}
            </p>
          </div>
        </div>
      </div>
      <div class='steam-desk-part' role='group' aria-label='Instruments'>
        <h3>
          Engine
          <span class='steam-desk-shows' role='group' aria-label='Show'>
            {views.map(({ name, heat: hot, pick }) => (
              <button key={name} type='button' aria-pressed={hot === heat} onClick={pick}>
                {name}
              </button>
            ))}
            <button
              type='button'
              aria-pressed={!!params.forces}
              onClick={() => set({ forces: +!params.forces }, 'forces')}
            >
              Forces
            </button>
          </span>
        </h3>
        <div class='steam-desk-row'>
          <Gauge
            name='Speed'
            unit='km/h'
            most={80}
            ticks={[0, 20, 40, 60, 80]}
            value={speed}
            text={number(speed, speed < 9.95 ? 1 : 0)}
            marks={
              params.task === steamTimetable.task && reading.slope < -0.004
                ? [[3.6 * steamTimetable.limit, 'limit']]
                : []
            }
            {...aims('speed')}
          >
            {reading.speed < -0.05 ? 'backwards' : ''}
          </Gauge>
          <Gauge
            name='Pull'
            unit='kN'
            most={600}
            ticks={[0, 200, 400, 600]}
            value={Math.abs(pull)}
            text={number(Math.abs(pull))}
            marks={[[limit, 'limit'], ...(needs >= 5 ? [[needs, 'needs'] as const] : [])]}
            {...aims('pull')}
          >
            <b data-kind='needs'>needed {number(needs)}</b>
            <b data-kind='limit'>rails hold {number(limit)}</b>
          </Gauge>
          <Gauge
            name='Boiler'
            unit='bar'
            most={20}
            ticks={[0, 5, 10, 15, 20]}
            value={reading.bar}
            text={number(reading.bar, 1)}
            marks={[[malletBoiler.safety, 'limit']]}
          >
            valves open at {number(malletBoiler.safety, 1)}
          </Gauge>
          <Gauge
            name='Middle pipe'
            unit='bar'
            most={12}
            ticks={[0, 4, 8, 12]}
            value={reading.receiver_bar}
            text={number(reading.receiver_bar, 1)}
          >
            {reading.boost ? 'boost: fresh steam' : reading.simple ? 'starting valve open' : 'rear to front'}
          </Gauge>
          {heat ? (
            <figure class='steam-cooling'>
              <svg viewBox='0 0 456 236'>
                <Cooling place={gasPlace} room={{ top: 6, bottom: 232 }} reading={reading} />
              </svg>
            </figure>
          ) : (
            <>
              <Cylinder unit='rear' state={state} />
              <Cylinder unit='front' state={state} />
            </>
          )}
          <Legend heat={heat} />
        </div>
      </div>
      <div class='steam-desk-part' role='group' aria-label='Fire and water'>
        <h3>Fire and water</h3>
        <div class='steam-desk-row'>
          {lever('coal', 'Coal feed', percent(now('coal')))}
          {lever('damper', 'Air to fire', percent(now('damper')))}
          <div class='steam-turns' data-narrow>
            {turn('blower', 'Blower')}
            {turn('injector', 'Water in')}
            <div class='steam-turn'>
              <button type='button' title={`${coalThrow} kg at once`} onClick={hands.throwCoal}>
                Throw coal
              </button>
            </div>
          </div>
          <Glass reading={reading} />
          <Numbers reading={reading} />
        </div>
      </div>
    </section>
  );
}

const Numbers = ({ reading }: { reading: SteamReading }) => (
  <dl class='steam-numbers'>
    {(
      [
        ['Fire', `${number(10 * Math.round(reading.fire / 10))} °C`],
        ['Smoke', `${number(reading.smoke)} °C`],
        ['On the grate', `${number(reading.bed + reading.fresh)} kg`],
        ['Coal burnt', `${number(reading.burnt)} kg`],
        ['Water used', `${number(reading.boiled)} kg`],
        ['Power', `${number(reading.indicated)} kW`],
        ['Heat to work', `${number(100 * reading.efficiency, 1)} %`],
      ] as const
    ).map(([name, value]) => (
      <div key={name}>
        <dt>{name}</dt>
        <dd>{value}</dd>
      </div>
    ))}
  </dl>
);
