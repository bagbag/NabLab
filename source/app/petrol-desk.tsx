import type { ComponentProps } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import { carburettor, rests } from '../model/carburettor';
import { dieselGoals, dieselTasks } from '../model/diesel-tasks';
import { coilKilowatts, loadOn } from '../model/engine-load';
import { hotBulb, machines, sizesOf, turboBuilt, wankel, type MachineName } from '../model/engine-machine';
import { pulling } from '../model/engine-pull';
import { exhaustPieces, roundArea } from '../model/exhaust-line';
import type { GridFieldObject } from '../model/field-document';
import { petrolSlowdowns } from '../model/petrol-playback';
import { petrolBench } from '../model/petrol-run';
import {
  benchOf,
  dieselChosen,
  engineChosen,
  exhaustOf,
  boostLimitOf,
  boostLimitsOf,
  boostOf,
  boosts,
  boostsOf,
  antiLags,
  launches,
  launchOn,
  camshaftOf,
  feedOf,
  feeds,
  hotBulbChosen,
  wankelChosen,
  wankelOn,
  hotBulbOn,
  leastBoost,
  turboKinds,
  turboOf,
  machineOf,
  mostCompression,
  petrolChosen,
  petrolTasksOf,
  pullOf,
  unlimitedOf,
} from '../model/petrol-scene';
import { camshafts } from '../model/valve-train';
import { swept } from '../model/wankel-geometry';
import type { PetrolBoard, PetrolCurve } from '../runtime/petrol-grid';
import { Gauge, Lever, number, path, Whose } from './desk-parts';
import type { MainController } from './main-controller';
import { PullPlot } from './petrol-pull';

import './petrol-desk.css';

/** The fuel systems by name, and what each does that another does not. */
const feedNames: Readonly<Record<string, readonly [name: string, does: string]>> = {
  injector: [
    'injector',
    'A nozzle sprays petrol before the valve: simple, but some wets the wall, and cold much of it leaves unburnt',
  ],
  carburettor: [
    'carburettor',
    'The rushing air sucks petrol through jets: no electronics, the mixture only about right',
  ],
  direct: ['direct', 'Petrol sprayed into the cylinder cools the charge, and none stays behind in the port'],
  diesel: ['diesel', 'Air alone is compressed, and fuel sprayed into its heat lights by itself: no throttle'],
};
const engineNames = (name: MachineName) => `${name} ${number(1000 * sizesOf(machines[name]).swept, 1)} l`;
const hotBulbName = `hot bulb ${number(1000 * sizesOf(hotBulb).swept, 1)} l`;
const wankelName = `Wankel ${number(1000 * swept, 1)} l`;
/** °C of the bulb from which the two-stroke starts as wished, and above which it may be thrown back (model, by runs). */
const startsAt = [430, 580] as const,
  /** °C of the running engine's bulb below which the fire is about to go out (model, by runs at light load with the
   * silencer as it comes; with an open exhaust it misfires sooner). */
  coldAt = 420,
  /** N m of load from which its own fire keeps the bulb hot, with some to spare: without its pot, which holds the gas
   * back, more cold air flushes cylinder and bulb (model, by runs of 8 minutes). */
  glowsFrom = (silencer: number) => (silencer ? 100 : 300);

/** All that one sets on the left of the picture, all that one reads on the right. */
export function PetrolDesk({ controller, grid }: { controller: MainController; grid: GridFieldObject }) {
  const board = [...controller.presentedScenes.value.values()].flatMap(
      ({ submitted: { petrol } }) => petrol ?? [],
    )[0],
    // Here, so that it outlasts another engine or fuel system on the bench.
    [kept, setKept] = useState<Run>();
  return board && <Desk controller={controller} grid={grid} board={board.value} kept={kept} keep={setKept} />;
}

type Desks = Readonly<{ controller: MainController; grid: GridFieldObject; board: PetrolBoard }>;
type Keeps = Readonly<{ kept: Run | undefined; keep: (run: Run | undefined) => void }>;
type Edit = (values: Readonly<Record<string, number>>, key: string) => void;

function Desk({ controller, grid, board, kept, keep }: Desks & Keeps) {
  const owner = useRef({}).current,
    set: Edit = (values, key) =>
      void controller
        .edit(
          Object.entries(values).map(([parameter, value]) => ({
            kind: 'patch-grid-parameter' as const,
            target: grid.id,
            parameter,
            value,
          })),
          `petrol-${grid.id}-${key}`,
        )
        .catch(() => {
          // The controller reports edit refusal with the rest of the scene's errors.
        }),
    hold = (key: string, label: string) => () =>
      controller.beginPropertyGesture(`petrol-${key}`, label, owner),
    end = () => controller.endPropertyGesture(owner);
  useEffect(() => () => controller.endPropertyGesture(owner), [controller, owner]);
  return (
    <>
      <Controls controller={controller} grid={grid} board={board} set={set} hold={hold} end={end} />
      <Instruments controller={controller} grid={grid} board={board} kept={kept} keep={keep} set={set} />
    </>
  );
}

/** mm that the valve hangs open that the piston has bent most. */
const bentOf = ({ valves }: PetrolBoard['moment']) =>
  1e3 * Math.max(valves?.bent.intake ?? 0, valves?.bent.exhaust ?? 0);
const percent = (value: number) => `${number(100 * value)} %`;

const boostNames = [
  ['none', 'The engine draws its air itself'],
  ['turbo', 'A compressor on the shaft of a turbine that the exhaust drives'],
  ['belt', 'A Roots blower that the crank drives by a belt: it answers at once and takes some of the torque'],
] as const;
const whyShort = {
  knock: (bar: string) => `held at ${bar} bar: it knocks`,
  heat: (bar: string) => `held at ${bar} bar: the exhaust gets too hot`,
  exhaust: (bar: string) => `${bar} bar: too little exhaust`,
  shut: () => 'the lever is shut: no boost',
  throttle: (bar: string) => `${bar} bar: the throttle holds back`,
  blower: (bar: string) => `${bar} bar: all the blower gives here`,
  surge: (bar: string) => `${bar} bar: it surges, too little air for so big a wheel`,
  small: (bar: string) => `${bar} bar: the wheel is too small for so much air`,
};
/** mg at the top of a diesel's lever: with boost the more, by the pressure that the limit asks for. */
const topDose = (most: number, fitted: number, limit: number) => Math.round(most * (fitted ? 1 + limit : 1));

type Parts = Readonly<{ set: Edit; hold: (key: string, label: string) => () => void; end: () => void }>;

/** A slider whose way is filled up to its knob, in every browser. */
function Range(
  props: Omit<ComponentProps<'input'>, 'role' | 'type' | 'style'> & Record<'min' | 'max' | 'value', number>,
) {
  const { min, max, value } = props;
  return <input {...props} type='range' style={{ '--at': (value - min) / (max - min) }} />;
}

function Slider({
  params,
  name,
  label,
  from,
  to,
  step,
  says,
  title,
  set,
  hold,
  end,
}: Parts & {
  params: Readonly<Record<string, number>>;
  name: string;
  label: string;
  from: number;
  to: number;
  step: number;
  says: string;
  title?: string | undefined;
}) {
  return (
    <label class='petrol-slider' title={title}>
      <span>{label}</span>
      <Range
        min={from}
        max={to}
        step={step}
        value={params[name]}
        onPointerDown={hold(name, label)}
        onPointerUp={end}
        onInput={(event) => set({ [name]: event.currentTarget.valueAsNumber }, name)}
      />
      <output>{says}</output>
    </label>
  );
}

function Controls({ controller, grid, board: { moment }, set, hold, end }: Desks & Parts) {
  const { params } = grid.grid,
    engine = machineOf(params),
    machine = benchOf(params),
    { speeds, dose, desk } = machine,
    feed = feedOf(params),
    diesel = feed === 'diesel',
    carb = feed === 'carburettor',
    bulbous = hotBulbOn(params),
    rotary = wankelOn(params),
    /** °C of the hot bulb. */
    heat = (moment.bulb?.heat ?? 293) - 273.15,
    /** A dyno pull has lever and brake in its own hand, until one takes them. */
    pulls = pulling(moment) && moment.pull!.state !== 'starts',
    held = params.brake === 1 || pulls,
    /** Launch control holds the speed, by sparks it leaves out. */
    launching = !pulls && launchOn(params),
    grasp = (key: string, label: string) => () => {
      if (pulls) {
        controller.triggerGrid(grid.id, 'release');
      }
      hold(key, label)();
    },
    /** N m that the generator takes, or would as soon as it runs. */
    loaded = (held && moment.state === 'running' ? moment.takes : params.load!) + moment.load,
    /** What to do next with the two-stroke. */
    next = !bulbous
      ? ''
      : moment.state === 'running' && moment.reading.misfires > 0.05
        ? params.lamp
          ? 'Misfires: the bulb is too cold. Less load until the lamp has heated it.'
          : 'Misfires: the bulb is too cold. Light the blowlamp.'
        : moment.state === 'running' &&
            !params.brake &&
            moment.evenRpm < 0.7 * speeds.idle &&
            params.load! > 0
          ? params.throttle! > 0.95
            ? 'More load than full fuel can pull: take some away.'
            : 'Too much load for so little fuel: give fuel or take load away.'
          : moment.ended === 'stalled' && heat >= startsAt[0]
            ? 'It stalled. Less load, or more fuel.'
            : moment.state === 'cranking'
              ? 'The hand rocks the wheel up onto the compression.'
              : moment.state === 'running'
                ? moment.bulb?.backwards !== !!params.backwards
                  ? 'Wrong way round: idle control off, fuel to 0, give it again at about 75 rpm.'
                  : params.lamp
                    ? loaded >= glowsFrom(params.silencer!)
                      ? 'It runs, and under this load its fire keeps the bulb hot: put the blowlamp out.'
                      : `It runs. Keep the lamp burning, or load it: from ${number(glowsFrom(params.silencer!))} N m its fire keeps the bulb hot.`
                    : heat < coldAt
                      ? 'The bulb is going cold: load and fuel, or the lamp.'
                      : moment.bulb?.backwards
                        ? 'It runs backwards, as wished.'
                        : ''
                : heat >= startsAt[0] && heat <= startsAt[1]
                  ? 'Hot enough: start now.'
                  : heat > startsAt[1]
                    ? 'Too hot: it may run backwards. Lamp out and let it cool.'
                    : params.lamp
                      ? `Heating the bulb: ${number(heat)} of ${startsAt[0]} °C.`
                      : moment.ended === 'no start'
                        ? 'It did not catch: the bulb is too cold. Light the blowlamp.'
                        : 'Cold bulb: light the blowlamp under it.',
    bowl = moment.carburettor,
    /** Where a carburettor's throttle rests: on the idle screw, and further open by the choke's cam. */
    rest = carb ? rests({ screw: params.screw!, choke: params.choke! }) : 0,
    /** The main lever, 0 to 1. */
    accelerator = pulls ? moment.pull!.lever : diesel ? params.fuel! / dose.most : params.throttle!,
    pedalled = diesel ? 'Fuel' : 'Throttle',
    /** 0 none, 1 turbo, 2 belt: what stands on the engine, which not every engine can have. */
    fitted = boosts.indexOf(boostOf(params)),
    boostLimit = boostLimitOf(params),
    top = topDose(dose.most, fitted, boostLimit),
    /** Another boost or limit: a diesel's lever that stood at its top stays there. */
    boosted = (asks: Readonly<Record<string, number>>, key: string) => {
      // A turbo or blower newly put on begins with its own limit.
      const next = asks.boost ? { ...asks, boost_limit: boostLimitsOf({ ...params, ...asks })[1] } : asks,
        after = topDose(dose.most, next.boost ?? fitted, next.boost_limit ?? boostLimit);
      set(
        { ...next, ...(diesel && { fuel: params.fuel! >= top ? after : Math.min(params.fuel!, after) }) },
        key,
      );
    },
    limit = speeds.limit[diesel ? 'diesel' : 'petrol'],
    /** The diesel's cycle may be a picture behind the desk. */
    injects = moment.diesel?.start ?? params.injection_start!,
    start = params.start_own ? params.injection_start! : injects,
    running = moment.state !== 'off',
    spark = params.spark_own ? params.spark! : moment.spark,
    mixture = params.mixture_own && !carb ? params.mixture! : moment.mixture,
    /** rpm that the holding generator can be set to, and what it is rounded to. */
    [slowest, fastest] = desk.held[diesel ? 'diesel' : 'petrol'],
    fine = speeds.full > 1000 ? 100 : 10,
    heldAt = pulls ? fine * Math.round(moment.pull!.speed / fine) : params.speed!,
    /** What the load bank takes now. A coil counts while it is partly loaded. */
    bank = loadOn(machine, held && moment.state === 'running', launching ? 0 : loaded, moment.evenRpm),
    coils = Math.ceil(bank.on - 0.05),
    bankSays = (
      <span class='petrol-lit'>
        {coils === 1 ? '1 coil' : `${coils} coils`}
        {` · ${number(moment.state === 'running' ? coilKilowatts(machine) * bank.on * bank.share : 0, 1)} kW`}
      </span>
    ),
    /** Why the idle screw does nothing now: the throttle is open past it. */
    screwless = !carb
      ? undefined
      : params.throttle! > params.screw!
        ? 'the throttle is open past it'
        : rest > params.screw!
          ? 'the choke holds the throttle open past it'
          : undefined,
    /** A turbo's group and the exhaust's stand in one place, one at a time. */
    [tab, setTab] = useState<'Turbo' | 'Exhaust'>('Turbo'),
    tuned = fitted === 1 && tab === 'Turbo',
    /** When, in the bench's time, the pump last squirted, the throttle was last opened and the engine began to run. */
    squirted = useRef(-Infinity),
    opened = useRef({ at: -Infinity, throttle: params.throttle! }),
    /** Whether the hot bulb is losing heat: looked at every few seconds. */
    cooling = useRef({ at: 0, heat: 293, falls: false }),
    ran = useRef(Infinity),
    since = (at: number) => (moment.time >= at ? moment.time - at : Infinity),
    /** Why the engine with a carburettor will not run, and what to do. */
    wants =
      !carb || !bowl
        ? ''
        : bowl.level < 0.1 * carburettor.bowl.full
          ? bowl.tap
            ? 'The bowl is filling.'
            : 'The bowl is dry: open the petrol tap.'
          : moment.state === 'off' && moment.ended && moment.mixture > 1.7
            ? 'Flooded: open the choke and the throttle, then start.'
            : bowl.warmth < 0.2 && bowl.choke < 0.5 && moment.state !== 'running'
              ? 'Cold: shut the choke to start.'
              : bowl.warmth > 0.3 && bowl.choke > 0.3 && (moment.state !== 'running' || moment.mixture > 1.5)
                ? 'Warm: open the choke.'
                : '',
    mixed =
      // No petrol, no number.
      mixture < 0.05
        ? 'no petrol'
        : mixture > 1.005
          ? `rich ${number(mixture, 2)}`
          : mixture < 0.995
            ? `lean ${number(mixture, 2)}`
            : 'exact',
    /** On or off by itself; `on`: the parameter's value that means on. */
    toggle = (key: string, label: string, title: string, on = 1) => (
      <button
        type='button'
        class='petrol-chip'
        title={title}
        aria-pressed={params[key] === on}
        onClick={() => set({ [key]: 1 - params[key]! }, key)}
      >
        {label}
      </button>
    ),
    /** Slow enough for the idle control to be what keeps it running; above that it only runs down. */
    idles =
      moment.state === 'running' &&
      !params.idle_own &&
      !carb &&
      moment.evenRpm < 1.3 * speeds.idle &&
      moment.throttle > accelerator + 0.01,
    /** Under the lever, which itself always shows where the hand has put it: who gives the engine another amount. */
    gives = (amount: (share: number) => string) => (
      <span class='petrol-lit'>
        {idles && !pulls
          ? `idle ${amount(moment.throttle)}`
          : running && moment.limited && speeds.governs[diesel ? 'diesel' : 'petrol']
            ? `governor ${amount(moment.throttle)}`
            : running && allows !== undefined
              ? `air allows ${number(allows)} mg`
              : carb && params.throttle! < rest
                ? `held open by the ${params.choke! > 0.01 ? 'choke' : 'idle screw'}`
                : '\u00a0'}
      </span>
    ),
    milligrams = (share: number) => `${number(share * dose.most)} mg`,
    allows = moment.diesel?.allows,
    /** Anti-lag is at work. */
    lagging =
      antiLags(params) &&
      !!params.anti_lag &&
      !params.spark_own &&
      moment.state === 'running' &&
      moment.spark < -20,
    /** Under the boost: why the tank holds less than asked. */
    short = lagging
      ? 'the lever is shut: anti-lag keeps some'
      : running && moment.boost?.short
        ? whyShort[moment.boost.short](number(moment.boost.held, 1))
        : running && moment.boost?.lag !== undefined
          ? `full boost ${number(moment.boost.lag, 1)} s after the lever opened`
          : ' ',
    /** A lever that the controller moves until one takes it. */
    taken = (
      key: 'spark' | 'mixture',
      label: string,
      value: number,
      from: number,
      to: number,
      says: string,
    ) => (
      <Lever
        flat
        label={label}
        from={from}
        to={to}
        value={value}
        says={says}
        mine={!!params[`${key}_own`]}
        step={(to - from) / 50}
        onMove={(next) => set({ [key]: next, [`${key}_own`]: 1 }, key)}
        onHold={hold(key, label)}
        onLeave={end}
      >
        <Whose
          auto
          mine={!!params[`${key}_own`]}
          onPass={() =>
            set(params[`${key}_own`] ? { [`${key}_own`]: 0 } : { [key]: value, [`${key}_own`]: 1 }, key)
          }
          label={label}
        />
      </Lever>
    ),
    slider = (
      key: string,
      label: string,
      [from, to]: readonly [number, number],
      step: number,
      says: string,
      title: string,
    ) => (
      <Slider
        params={params}
        set={set}
        hold={hold}
        end={end}
        {...{ name: key, label, from, to, step, says, title }}
      />
    ),
    /** Another engine or fuel system: a stopped one. What one has set for a fair comparison stays. */
    choose = (next: Parameters<typeof engineChosen>[1], key: string) => {
      const chosen = engineChosen(params, next);
      set(
        {
          ...chosen,
          // The held speed stays while the engine does.
          ...(held &&
            !next.machine && {
              speed: Math.min(
                params.speed!,
                desk.held[(next.feed ?? feedOf(params)) === 'diesel' ? 'diesel' : 'petrol'][1],
              ),
            }),
        },
        key,
      );
    },
    line = (bulbous ? hotBulb : rotary ? wankel : machine).pipes,
    can = line.exhaust.silencer,
    pieces = exhaustPieces(line.exhaust, exhaustOf(params), line.slice.exhaust),
    /** `values`: what each puts on the desk, where that is not its place in the row. */
    pair = (
      name: string,
      value: number,
      key: string,
      options: readonly string[],
      values: readonly number[] = options.map((_, k) => k),
      title?: string,
    ) => (
      <div class='petrol-pair' role='group' aria-label={name} title={title}>
        <span>{name}</span>
        <div class='petrol-strip'>
          {options.map((option, k) => (
            <button
              key={option}
              type='button'
              aria-pressed={value === values[k]}
              onClick={() => set({ [key]: values[k]! }, key)}
            >
              {option}
            </button>
          ))}
        </div>
      </div>
    ),
    tabs = (
      <header class='petrol-tabs'>
        <div class='petrol-strip' role='group' aria-label='Turbo or exhaust'>
          {(['Turbo', 'Exhaust'] as const).map((name) => (
            <button key={name} type='button' aria-pressed={tab === name} onClick={() => setTab(name)}>
              {name}
            </button>
          ))}
        </div>
        {tuned && (
          <div class='petrol-strip petrol-kinds' role='group' aria-label='Ready-made turbos'>
            {Object.entries(turboKinds).map(([name, sizes]) => (
              <button
                key={name}
                type='button'
                title='Sets wheels and housing'
                aria-pressed={Object.entries(sizes).every(([key, value]) => params[key] === value)}
                onClick={() => set(sizes, 'turbo_kind')}
              >
                {name}
              </button>
            ))}
          </div>
        )}
      </header>
    ),
    /** The boost limit, and under it why the tank holds less. */
    limited = (
      <>
        <label class='petrol-slider' title='The pressure at which the wastegate, or the belt’s bypass, opens'>
          <span>Boost limit</span>
          <Range
            min={leastBoost}
            max={boostLimitsOf(params)[0]}
            step={0.05}
            value={boostLimit}
            onPointerDown={hold('boost_limit', 'Boost limit')}
            onPointerUp={end}
            onInput={(event) => boosted({ boost_limit: event.currentTarget.valueAsNumber }, 'boost_limit')}
          />
          <output>{number(boostLimit, 2)} bar</output>
        </label>
        <p class='petrol-short' data-petrol='boost'>
          {short}
        </p>
      </>
    ),
    { wheel, turbine } = turboBuilt(machine.boost, turboOf(params)),
    { least, most } = petrolSlowdowns;
  if (bulbous && performance.now() - cooling.current.at > 3000) {
    cooling.current = { at: performance.now(), heat, falls: heat < cooling.current.heat - 1.5 };
  }
  if ((moment.carburettor?.pumped ?? 0) > 1e-6) {
    squirted.current = moment.time;
  }
  if (params.throttle! !== opened.current.throttle) {
    opened.current = {
      at: params.throttle! > opened.current.throttle + 0.01 ? moment.time : opened.current.at,
      throttle: params.throttle!,
    };
  }
  ran.current = moment.state === 'running' ? Math.min(ran.current, moment.time) : Infinity;
  const starved = carb && !params.pump && running && since(opened.current.at) < 6 && moment.mixture < 0.85,
    /** The glow plug is on for an engine that no longer needs it: a warm one, or one whose fire has warmed it. */
    glows =
      diesel && !!params.glow && moment.state === 'running' && (!params.cold || since(ran.current) > 12),
    bent = bentOf(moment),
    says =
      (bent > 0 && 'The piston hit a valve: bent, it no longer shuts and leaks. Repair it on the right.') ||
      (pulls && 'Dyno pull: full throttle. Touch lever or speed to end it.') ||
      next ||
      wants ||
      (moment.ended === 'stalled'
        ? carb && !params.pump && since(opened.current.at) < 10
          ? 'It stalled without the pump: open the throttle slowly, or switch the pump on.'
          : `It stalled. Less load, or more ${pedalled.toLowerCase()}.`
        : moment.ended === 'no start'
          ? diesel && params.cold && !params.glow
            ? 'It did not catch: cold, the fuel does not light. Glow plug on.'
            : 'It did not catch. Try other settings.'
          : starved
            ? 'No pump: the opened throttle lets in mostly air until the petrol follows.'
            : moment.valves?.floats
              ? `The valves float: at ${number(100 * Math.round(moment.evenRpm / 100))} rpm the springs no longer hold them on their cams.`
              : launching && moment.state === 'running'
                ? params.throttle! > petrolBench.launch.lever
                  ? moment.evenRpm > 0.95 * params.launch_speed!
                    ? `Launch control leaves out sparks: ${number(moment.boost?.held ?? 0, 1)} bar. Free lets it go.`
                    : 'Launch control: up to its speed.'
                  : 'Launch control: open the throttle all the way.'
                : lagging
                  ? 'Anti-lag: petrol burns on into the exhaust and keeps the turbo turning.'
                  : moment.limited
                    ? speeds.governs[diesel ? 'diesel' : 'petrol']
                      ? bulbous
                        ? // It lets go a little under the limit (model/petrol-run.ts).
                          `Above ${Math.round(0.98 * limit - speeds.governs.petrol!)} rpm the governor takes fuel back, all of it at ${Math.round(0.98 * limit)}.`
                        : `The governor takes ${diesel ? 'fuel' : 'throttle'} back: no faster than ${limit} rpm.`
                      : `Rev limiter: no ${carb ? 'spark' : 'petrol'} above ${limit} rpm.`
                    : moment.reading.misfires > 0.05
                      ? diesel
                        ? 'Misfires: cold, the fuel does not light. Glow plug on.'
                        : mixture > 0.9 && mixture < 1.3
                          ? 'Misfires: the flame goes out before it is through.'
                          : `Misfires: too ${mixture < 1 ? 'lean' : 'rich'}, the flame goes out.`
                      : moment.retard >= 1
                        ? `It knocked: the spark is held back ${number(moment.retard)}°.`
                        : running && held && moment.evenRpm < 0.93 * params.speed!
                          ? `Too weak for ${number(params.speed!)} rpm: the generator takes nothing. More ${diesel ? 'fuel' : 'throttle'}.`
                          : running && (moment.liquid ?? 0) > 0.05
                            ? 'Cold: some petrol stays liquid.'
                            : glows
                              ? 'The fire keeps it warm: the glow plug can go off.'
                              : idles
                                ? bulbous && moment.evenRpm < 0.9 * speeds.idle
                                  ? `Below ${speeds.idle} rpm: the bulb is cooling. Put the lamp under it, or load it and give fuel.`
                                  : `The idle control holds about ${speeds.idle} rpm.`
                                : moment.state === 'cranking'
                                  ? 'The starter turns it.'
                                  : screwless && running
                                    ? `Idle screw: no effect, ${screwless}.`
                                    : '');
  return (
    <section class='petrol-panel petrol-controls' aria-label='Controls'>
      <div class='petrol-start'>
        <button
          type='button'
          class='petrol-go'
          onClick={() => controller.triggerGrid(grid.id, running ? 'stop' : 'crank')}
        >
          {running ? 'Stop' : 'Start'}
        </button>
        <p role='status' class='petrol-says'>
          {says}
        </p>
      </div>
      <div class='petrol-levers petrol-group' role='group' aria-label='Drive'>
        {diesel ? (
          <Lever
            flat
            label='Fuel'
            to={top}
            step={Math.ceil(dose.most / 50)}
            value={accelerator * dose.most}
            says={milligrams(accelerator)}
            onMove={(fuel) => set({ fuel: Math.round(fuel) }, 'fuel')}
            onHold={grasp('fuel', 'Fuel a stroke')}
            onLeave={end}
          >
            {gives(milligrams)}
          </Lever>
        ) : (
          <Lever
            flat
            label={bulbous ? 'Fuel' : 'Throttle'}
            value={accelerator}
            says={
              bulbous ? milligrams(accelerator) : accelerator < rest ? percent(rest) : percent(accelerator)
            }
            onMove={(throttle) => set({ throttle }, 'throttle')}
            onHold={grasp('throttle', 'Throttle')}
            onLeave={end}
          >
            {gives(bulbous ? milligrams : percent)}
          </Lever>
        )}
        {launching ? (
          <Lever
            flat
            label='Launch at'
            from={slowest}
            to={fastest}
            step={(fastest - slowest) / 20}
            value={params.launch_speed!}
            says={`${number(params.launch_speed!)} rpm`}
            onMove={(speed) => set({ launch_speed: fine * Math.round(speed / fine) }, 'launch_speed')}
            onHold={hold('launch_speed', 'Launch speed')}
            onLeave={end}
          >
            {bankSays}
          </Lever>
        ) : held ? (
          <Lever
            flat
            label='Speed'
            from={slowest}
            to={fastest}
            step={Math.max(fine, (fastest - slowest) / 20)}
            value={heldAt}
            says={`${number(heldAt)} rpm`}
            onMove={(speed) => set({ speed: fine * Math.round(speed / fine) }, 'speed')}
            onHold={grasp('speed', 'Held speed')}
            onLeave={end}
          >
            {bankSays}
          </Lever>
        ) : (
          <Lever
            flat
            label='Load'
            to={desk.load}
            step={desk.load / 20}
            value={params.load!}
            says={`${number(params.load!)} N m`}
            onMove={(load) => set({ load: Math.round(load) }, 'load')}
            onHold={hold('load', 'Load')}
            onLeave={end}
          >
            {bankSays}
          </Lever>
        )}
        <div class='petrol-pair'>
          <span>Generator</span>
          <div class='petrol-strip' role='group' aria-label='Generator'>
            {['free', 'holds speed', ...(launches(params) ? ['launch'] : [])].map((option, k) => (
              <button
                key={option}
                type='button'
                title={
                  [
                    'What it takes grows with the speed: the load is at full speed',
                    'It takes whatever keeps the speed',
                    'Launch control: the generator takes nothing, and sparks left out hold the speed while the boost builds. Free lets the engine go',
                  ][k]
                }
                aria-pressed={(held ? 1 : launching ? 2 : 0) === k}
                onClick={() => {
                  controller.triggerGrid(grid.id, 'release');
                  set({ brake: k }, 'brake');
                }}
              >
                {option}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div class='petrol-group' role='group' aria-label='Engine'>
        <h3>Engine</h3>
        <div class='petrol-strip petrol-engines' role='group' aria-label='Engine'>
          {(Object.keys(machines) as MachineName[]).map((option) => (
            <button
              key={option}
              type='button'
              title={`Idles at ${machines[option].speeds.idle}, pulls in full at ${machines[option].speeds.full} rpm`}
              aria-pressed={!bulbous && !rotary && engine === option}
              onClick={() =>
                (bulbous || rotary || option !== engine) && choose({ machine: option }, 'machine')
              }
            >
              {engineNames(option)}
            </button>
          ))}
          <button
            type='button'
            title='A two-stroke without valves, fired by the glowing bulb on its head'
            aria-pressed={bulbous}
            onClick={() => !bulbous && set(hotBulbChosen(), 'machine')}
          >
            {hotBulbName}
          </button>
          <button
            type='button'
            title='A rotor that walks round in its housing: three chambers, no valves, one fire a turn of the shaft'
            aria-pressed={rotary}
            onClick={() => !rotary && set(wankelChosen(), 'machine')}
          >
            {wankelName}
          </button>
        </div>
        {!bulbous &&
          !rotary &&
          slider(
            diesel ? 'diesel_compression' : 'compression',
            'Compression',
            diesel
              ? desk.diesel_compression
              : [desk.compression[0], Math.min(desk.compression[1], mostCompression(params))],
            0.1,
            `${number(params[diesel ? 'diesel_compression' : 'compression']!, 1)}:1`,
            `How far the charge is squeezed: more gets more work out of the fuel, and petrol knocks sooner${
              !diesel && mostCompression(params) < desk.compression[1]
                ? `. Above ${number(mostCompression(params), 1)}:1 this camshaft’s valves would touch the piston`
                : ''
            }`,
          )}
        {!bulbous && !rotary && (!diesel || engine === 'small') && (
          <div class='petrol-pair petrol-dense' role='group' aria-label='Camshaft and valves'>
            <span>{diesel ? 'Valves' : 'Camshaft'}</span>
            {!diesel && (
              <div
                class='petrol-strip'
                title='How long and how far it opens the valves. Longer pulls better at high speed and worse below, and idles rougher'
              >
                {camshafts.map((option, k) => (
                  <button
                    key={option}
                    type='button'
                    aria-pressed={camshaftOf(params) === option}
                    onClick={() => {
                      const clears = mostCompression({ ...params, camshaft: k });
                      set(
                        { camshaft: k, ...(params.compression! > clears && { compression: clears }) },
                        'camshaft',
                      );
                    }}
                  >
                    {option}
                  </button>
                ))}
              </div>
            )}
            {engine === 'small' &&
              toggle(
                'springs',
                'weak springs',
                'Valve springs with 40 % of their force let go of the cams sooner. Without the rev limiter a valve may then meet the piston',
              )}
          </div>
        )}
        {!bulbous && (
          <div class='petrol-pair' role='group' aria-label='Boost'>
            <span>Boost</span>
            {carb ? (
              <em class='petrol-unfit' title='Its jets sit at the throttle'>
                not with the carburettor
              </em>
            ) : (
              <div class='petrol-strip'>
                {boostNames.map(
                  ([name, does], k) =>
                    boostsOf(params).some((kind) => kind === boosts[k]) && (
                      <button
                        key={name}
                        type='button'
                        title={does}
                        aria-pressed={fitted === k}
                        onClick={() => k !== fitted && boosted({ boost: k }, 'boost')}
                      >
                        {name}
                      </button>
                    ),
                )}
              </div>
            )}
          </div>
        )}
        {fitted === 2 && limited}
        <div
          class='petrol-slider'
          title='Stores the turning: a heavy wheel idles evener and slower and rides out a load, a light one revs quicker'
        >
          <span>Flywheel</span>
          <Range
            aria-label='Flywheel'
            min={Math.log(desk.flywheel[0])}
            max={Math.log(desk.flywheel[1])}
            step={0.01}
            value={Math.log(params.flywheel!)}
            onPointerDown={hold('flywheel', 'Flywheel')}
            onPointerUp={end}
            onInput={(event) =>
              set(
                { flywheel: Number(Math.exp(event.currentTarget.valueAsNumber).toPrecision(2)) },
                'flywheel',
              )
            }
          />
          <output>{number(params.flywheel!, params.flywheel! < 10 ? 2 : 0)} kg m²</output>
        </div>
      </div>
      {bulbous && (
        <div class='petrol-group' role='group' aria-label='Hot bulb'>
          <h3>Hot bulb</h3>
          <div class='petrol-pair' role='group' aria-label='Blowlamp'>
            <span>Blowlamp</span>
            <button
              type='button'
              class='petrol-chip'
              title='Heats the bulb from outside. It warms some six times faster here than its iron would.'
              aria-pressed={!!params.lamp}
              onClick={() => set({ lamp: +!params.lamp }, 'lamp')}
            >
              {params.lamp ? 'burning' : 'light it'}
            </button>
          </div>
          <p
            class='petrol-bulb'
            data-petrol='bulb'
            data-hot={(moment.state === 'off' && heat > startsAt[1]) || undefined}
          >
            <span>Bulb</span>
            <strong>{number(heat)} °C</strong>
            <em>
              {moment.state === 'running'
                ? cooling.current.falls
                  ? 'cooling'
                  : params.lamp
                    ? 'the lamp heats it'
                    : 'its own fire keeps it hot'
                : heat > startsAt[1]
                  ? 'too hot: may run backwards'
                  : `starts well ${startsAt[0]} to ${startsAt[1]} °C`}
            </em>
          </p>
          <div class='petrol-pair petrol-direction' role='group' aria-label='Direction'>
            <span>Direction</span>
            <div class='petrol-strip'>
              {['forwards', 'backwards'].map((option, k) => (
                <button
                  key={option}
                  type='button'
                  title='The way that the hand starts it'
                  aria-pressed={params.backwards === k}
                  onClick={() => set({ backwards: k }, 'backwards')}
                >
                  {option}
                </button>
              ))}
            </div>
            <em data-petrol='turns'>
              {moment.rpm > 0 ? (moment.bulb?.backwards ? 'back' : 'fwd') : 'still'}
            </em>
          </div>
        </div>
      )}
      <div class='petrol-group' role='group' aria-label='Fuel'>
        <h3>{diesel || bulbous ? 'Fuel' : 'Fuel and ignition'}</h3>
        {!bulbous && !rotary && (
          <div class='petrol-strip petrol-engines' role='group' aria-label='Fuel by'>
            {feeds.map((option) => (
              <button
                key={option}
                type='button'
                title={feedNames[option]?.[1]}
                aria-pressed={feed === option}
                onClick={() => option !== feed && choose({ feed: option }, 'feed')}
              >
                {feedNames[option]?.[0] ?? option}
              </button>
            ))}
          </div>
        )}
        {carb && (
          <>
            {slider(
              'choke',
              'Choke',
              [0, 1],
              0.05,
              params.choke === 1 ? 'shut' : params.choke ? percent(params.choke) : 'open',
              'Shuts the air’s way in for a cold start: more petrol with less air',
            )}
            {slider(
              'screw',
              'Idle screw',
              desk.screw,
              0.0025,
              screwless ? 'no effect' : `${number(100 * params.screw!, 1)} %`,
              screwless
                ? `No effect now: ${screwless}`
                : 'The throttle rests on it: it sets how fast the engine idles with the lever down',
            )}
            <div class='petrol-pair' role='group' aria-label='Carburettor'>
              <span>Petrol</span>
              {toggle('tap', 'tap', 'Lets petrol into the bowl')}
              {toggle(
                'pump',
                'pump',
                'Squirts petrol as the throttle opens, so that the engine does not get mostly air for a moment',
              )}
              <em class='petrol-squirt'>{since(squirted.current) < 1 ? 'squirts' : ''}</em>
            </div>
          </>
        )}
        {feed === 'direct' && (
          <>
            {slider(
              'petrol_start',
              'Injection',
              [30, 340],
              5,
              `${number(params.petrol_start!)}° early`,
              'Where the injection begins, before the top where it fires: early wets the piston, late has no time to mix',
            )}
            {slider(
              'petrol_pressure',
              'Rail',
              [100, 200],
              5,
              `${number(params.petrol_pressure!)} bar`,
              'The fuel’s pressure: higher makes finer drops that evaporate sooner',
            )}
          </>
        )}
        {diesel && (
          <div class='petrol-pair' role='group' aria-label='Cold start'>
            <span>Cold start</span>
            {toggle('cold', '−20 °C', 'Engine and air start at 20 °C below zero')}
            {toggle(
              'glow',
              'glow plug',
              'A hot tip in the chamber that lights a cold engine’s fuel; a warm one needs none',
            )}
          </div>
        )}
        {diesel && (
          <>
            <Lever
              flat
              label='Injection'
              to={30}
              step={1}
              value={start}
              says={`${number(start)}° early`}
              mine={!!params.start_own}
              onMove={(next) => set({ injection_start: Math.round(next), start_own: 1 }, 'injection_start')}
              onHold={hold('injection_start', 'Injection start')}
              onLeave={end}
            >
              <Whose
                auto
                mine={!!params.start_own}
                onPass={() =>
                  set(
                    params.start_own
                      ? { start_own: 0 }
                      : { injection_start: Math.round(start), start_own: 1 },
                    'injection_start',
                  )
                }
                label='Injection'
              />
            </Lever>
            <Lever
              flat
              label='Pressure'
              from={300}
              to={2000}
              step={100}
              value={params.injection!}
              says={`${number(params.injection!)} bar`}
              onMove={(injection) => set({ injection: 10 * Math.round(injection / 10) }, 'injection')}
              onHold={hold('injection', 'Injection pressure')}
              onLeave={end}
            />
          </>
        )}
        {!diesel && (
          <>
            {bulbous ? null : carb ? (
              <Lever
                flat
                label='Mixture'
                from={0.55}
                to={1.75}
                value={mixture}
                says={mixed}
                fixed='The carburettor makes the mixture: it cannot be set.'
                onMove={() => {}}
                onHold={() => {}}
                onLeave={() => {}}
              />
            ) : (
              taken('mixture', 'Mixture', mixture, 0.55, 1.75, mixed)
            )}
            {!bulbous &&
              taken(
                'spark',
                'Ignition',
                spark,
                -30,
                50,
                `${number(Math.abs(spark))}° ${spark < 0 ? 'late' : 'early'}`,
              )}
          </>
        )}
        {!diesel &&
          !bulbous &&
          slider(
            'octane',
            'Octane',
            [85, 102],
            1,
            number(params.octane!),
            'How hard the petrol is to light by itself: more knocks later',
          )}
        <div class='petrol-pair petrol-dense' role='group' aria-label='Automatic'>
          <span>Automatic</span>
          {!carb && toggle('idle_own', 'idle', 'Gives just enough to keep it idling with the lever down', 0)}
          {!diesel &&
            !carb &&
            !bulbous &&
            !rotary &&
            toggle(
              'pops',
              'fuel cut',
              'No petrol while it runs down with the lever shut; without that some burns in the exhaust and pops',
              0,
            )}
          {antiLags(params) &&
            toggle(
              'anti_lag',
              'anti-lag',
              'With the lever shut some air still comes in and the spark very late: the fire goes on into the exhaust and keeps the turbo turning. It costs petrol and heats the turbine',
            )}
          {!bulbous &&
            !rotary &&
            toggle(
              'unlimited',
              speeds.governs[diesel ? 'diesel' : 'petrol'] ? 'governor' : 'limiter',
              engine === 'small'
                ? `No faster than ${limit} rpm. Without it the engine goes on until its valves no longer follow their cams`
                : `No faster than ${limit} rpm. Without it only friction and the narrow ports hold the engine back`,
              0,
            )}
        </div>
      </div>
      {tuned && (
        <div class='petrol-group' role='group' aria-label='Turbo'>
          {tabs}
          {limited}
          {slider(
            'turbo_wheels',
            'Wheels',
            [0.7, 1.6],
            0.1,
            `${number(1000 * wheel.exducer)} mm`,
            'Across the compressor’s wheel, and the turbine’s with it: small ones answer fast and run out of air, large ones answer late, breathe freely and surge when the engine gives them too little',
          )}
          {slider(
            'turbo_housing',
            'Housing',
            [0.6, 1.6],
            0.1,
            `${number(1e4 * (diesel ? turbine.diesel : turbine.area), 2)} cm²`,
            'The nozzle that the turbine’s housing leaves the gas: a tight one spins it up early and holds the exhaust back, a wide one the other way round',
          )}
          {/* A diesel has no throttle that shuts. */}
          {!diesel &&
            pair(
              'Lift-off',
              params.lift_off!,
              'lift_off',
              ['none', 'to air', 'back in'],
              undefined,
              'What lets the boost out as the throttle shuts: nothing, and it flutters back through the wheel; a valve that hisses it into the air; or one that leads it back before the wheel',
            )}
          <div class='petrol-pair' role='group' aria-label='Fitted'>
            <span>Fitted</span>
            {toggle(
              'airbox',
              'airbox',
              'A closed box with a snorkel round the compressor’s mouth: it keeps most of the sound in. Not in the picture',
            )}
            {toggle(
              'gate_pipe',
              'gate pipe',
              'What the wastegate lets past the turbine goes through a pipe of its own to the air, not through the silencer',
            )}
          </div>
        </div>
      )}
      {!tuned && (
        <div class='petrol-group' role='group' aria-label='Exhaust'>
          {fitted === 1 ? tabs : <h3>Exhaust</h3>}
          {bulbous
            ? pair('Silencer', params.silencer!, 'silencer', ['open', 'pot'], [0, 2])
            : pair('Silencer', params.silencer!, 'silencer', ['open', 'straight', 'chambers'])}
          {params.silencer !== 0 &&
            slider(
              'silencer_size',
              'Its size',
              [0.5, 2],
              0.1,
              `${number(1000 * can.long * roundArea(can.wide) * params.silencer_size!, 1)} l`,
              params.silencer === 1
                ? 'A pipe full of holes through wool: longer and thicker wool soaks up more, most of it the high tones'
                : 'The wider its rooms are beside the pipe, the more of the sound they throw back',
            )}
          {/* A turbine sits close to its engine, and where a header would end. */}
          {fitted !== 1 &&
            slider(
              'header',
              'Header',
              [0.6, 2],
              0.05,
              `${number(pieces.header.slices * line.slice.exhaust, 2)} m`,
              'The pipe from the engine to the silencer. The wave in it helps to empty the cylinder at one speed: the longer the pipe, the lower that is',
            )}
          {slider(
            'pipe_width',
            'Pipe width',
            [0.8, 1.3],
            0.1,
            `${number(1000 * line.exhaust.bore * params.pipe_width!)} mm`,
            'Wide is much louder and pulls more in the middle of the speeds; narrow is quieter',
          )}
          {slider(
            'tailpipe',
            'Tailpipe',
            [0.3, 1.5],
            0.05,
            `${number(params.tailpipe!, 2)} m`,
            'From the silencer to the open end: a short one sounds brighter, a long one rings lower',
          )}
        </div>
      )}
      <div class='petrol-group' role='group' aria-label='Picture'>
        {bulbous && pair('Look at', params.stand!, 'stand', ['cylinder', 'engine'])}
        {!bulbous &&
          pair('Look at', params.stand!, 'stand', [
            'chamber',
            'engine',
            ...(carb ? ['carburettor'] : fitted ? [fitted === 2 ? 'blower' : 'turbo'] : []),
          ])}
        <div
          class='petrol-slider petrol-slowed'
          title='How many times slower than the engine the picture runs'
        >
          <span>Slowed</span>
          <Range
            aria-label='Picture slowed'
            min={Math.log(least)}
            max={Math.log(most)}
            step={0.01}
            value={Math.log(params.slow!)}
            onPointerDown={hold('slow', 'Slowdown')}
            onPointerUp={end}
            onInput={(event) =>
              set({ slow: Math.round(Math.exp(event.currentTarget.valueAsNumber)) }, 'slow')
            }
          />
          <output>1/{number(params.slow!)}</output>
          <div class='petrol-strip'>
            {
              // The second offers what is not set: slow enough to follow the flame, or ten times slower still.
              [1, params.slow === desk.slowed ? 10 * desk.slowed : desk.slowed].map((factor) => (
                <button
                  key={factor}
                  type='button'
                  title={factor === 1 ? 'Show it at true speed' : 'Slow enough to follow the flame'}
                  aria-pressed={params.slow === factor}
                  onClick={() => set({ slow: factor }, 'slow')}
                >
                  {factor === 1 ? 'real' : `1/${factor}`}
                </button>
              ))
            }
          </div>
        </div>
      </div>
    </section>
  );
}

const storeOf = (key: string) => `nablab-petrol-${key}`;
function kept(key: string | undefined): number | undefined {
  try {
    const best = Number(localStorage.getItem(storeOf(key ?? '')) ?? Number.NaN);
    return Number.isFinite(best) ? best : undefined;
  } catch {
    return undefined;
  }
}

function Task({
  grid,
  moment,
  set,
  tries,
}: {
  grid: GridFieldObject;
  moment: PetrolBoard['moment'];
  set: Edit;
  /** What to try in a free run, where that is not the task's own line. */
  tries: string | undefined;
}) {
  const { params } = grid.grid,
    diesel = feedOf(params) === 'diesel',
    engine = machineOf(params),
    /** Those whose numbers are set for the engine on the bench. */
    offered = diesel
      ? dieselTasks.filter(({ machine }) => !machine || machine === engine)
      : petrolTasksOf(params),
    chosen = offered.find(({ task }) => task === params.task) ?? offered[0]!,
    state = moment.task,
    { line = '', share = 0, score } = state ?? {},
    [best, setBest] = useState(() => kept(chosen.key));
  useEffect(() => setBest(kept(chosen.key)), [chosen.key]);
  useEffect(() => {
    if (!chosen.key || score === undefined || state?.task !== chosen.task) {
      return;
    }
    const before = kept(chosen.key);
    if (before === undefined || (chosen.less ? score < before : score > before)) {
      setBest(score);
      try {
        localStorage.setItem(storeOf(chosen.key), String(score));
      } catch {
        // Without storage the best lasts as long as the page.
      }
    }
  }, [chosen.key, score]);
  return (
    <div class='petrol-task'>
      <select
        aria-label='Task'
        // As text, as the page keeps it: a number never equals that, and an open list would be set back at each picture.
        value={String(chosen.task)}
        onChange={(event) => {
          const task = Number(event.currentTarget.value);
          set(diesel ? dieselChosen(task) : petrolChosen(task), 'task');
        }}
      >
        {offered.map(({ name, task }) => (
          <option key={task} value={String(task)}>
            {task ? `Task: ${name}` : name}
          </option>
        ))}
      </select>
      {tries && !chosen.task ? (
        <p class='petrol-try'>{tries}</p>
      ) : (
        <p role='status' data-petrol='task'>
          {line}
        </p>
      )}
      {chosen.key && (
        <div class='petrol-best'>
          <progress max={1} value={share} aria-label='Progress of the task' />
          <span>
            {best === undefined ? 'No best yet.' : `Best ${number(best, chosen.digits)} ${chosen.unit}.`}
          </span>
        </div>
      )}
    </div>
  );
}

/** Pressure over the crank's angle from a turn before the top where it fires to a turn after it, or over the volume. */
function Curve({
  name,
  over,
  now,
  before,
  most,
  turn,
  room,
  marks,
}: {
  name: string;
  over: 'angle' | 'volume';
  /** What the orange mark stands for. */
  marks: string;
  now: PetrolCurve | undefined;
  before: PetrolCurve | undefined;
  most: number;
  /** Degrees of the crank that a cycle takes. */
  turn: number;
  /** Litres that the volume's axis reaches at least. */
  room: number;
}) {
  const [wide, high, left, bottom] = [300, 114, 28, 96],
    litres = Math.max(room, ...(now?.volume ?? [0]), ...(before?.volume ?? [0])),
    y = (bar: number) => bottom - (Math.min(bar, most) / most) * (bottom - 8),
    across = (share: number) => left + share * (wide - left - 6),
    line = ({ pressure, volume }: PetrolCurve) => {
      const points = pressure.length - 1;
      return `${path(
        Array.from(pressure.subarray(0, points), (_, k) => {
          // The first half of the samples lies after the top where it fires, the second half before it.
          const at = over === 'angle' ? (k + points / 2) % points : k;
          return {
            x: across(over === 'angle' ? k / points : volume[at]! / litres),
            y: y(pressure[at]!),
          };
        }),
        // Over the volume the loop closes.
      )}${over === 'volume' ? 'Z' : ''}`;
    },
    mark = now?.spark,
    at =
      mark === undefined
        ? undefined
        : Math.round((((turn - mark) % turn) / turn) * (now!.pressure.length - 1));
  return (
    <figure class='petrol-curve'>
      <figcaption>{name}</figcaption>
      <svg viewBox={`0 0 ${wide} ${high}`} role='img' aria-label={name}>
        <path class='petrol-axes' d={`M${left} 8V${bottom}H${wide - 6}`} />
        <text x={left - 3} y={14} text-anchor='end'>
          {most}
        </text>
        <text x={left - 3} y={bottom} text-anchor='end'>
          bar
        </text>
        {over === 'angle' ? (
          <>
            {[-2, -1, 0, 1, 2]
              .map((quarter) => (quarter * turn) / 4)
              .map((degrees) => (
                <text
                  key={degrees}
                  x={across(degrees / turn + 0.5)}
                  y={high - 4}
                  text-anchor={degrees === turn / 2 ? 'end' : 'middle'}
                >
                  {degrees}°
                </text>
              ))}
            {mark !== undefined && (
              <path class='petrol-spark' d={`M${across(0.5 - mark / turn)} 8V${bottom}`}>
                <title>{marks}</title>
              </path>
            )}
          </>
        ) : (
          <text x={wide - 6} y={high - 4} text-anchor='end'>
            volume, to {number(litres, litres < 2 ? 2 : 1)} l
          </text>
        )}
        {before && <path class='petrol-line' data-before d={line(before)} />}
        {over === 'angle' &&
          now?.others?.map((pressure, k) => (
            <path key={k} class='petrol-line' data-other d={line({ ...now, pressure })} />
          ))}
        {now && <path class='petrol-line' d={line(now)} />}
        {over === 'volume' && at !== undefined && (
          <circle
            class='petrol-spark'
            cx={across(now!.volume[at]! / litres)}
            cy={y(now!.pressure[at]!)}
            r={4}
          >
            <title>{marks}</title>
          </circle>
        )}
      </svg>
    </figure>
  );
}

/** A run that one has kept, to compare with what comes after a change. */
type Run = Readonly<{
  says: string;
  values: readonly (number | undefined)[];
  curve: PetrolCurve | undefined;
}>;
type Row = Readonly<{
  name: string;
  unit: string;
  /** Under this name the now value is read by the tests. */
  key?: string;
  digits: number;
  title?: string;
  value: number | undefined;
  show?: boolean;
  /** A word beside the value, while it says why the value is as it is. */
  says?: string | undefined;
}>;

/** s over which a settled run is read; the means of its two halves must agree. */
const settles = 4;

/** The mean of each row over the last seconds, once the engine runs and speed and torque stand still. */
function useSettled(moment: PetrolBoard['moment'], set: string, rows: readonly Row[], torque: number) {
  const seen = useRef({ set, rows: [] as { time: number; values: Row['value'][] }[] }).current,
    { time, state } = moment;
  if (seen.set !== set || state !== 'running' || time < (seen.rows.at(-1)?.time ?? 0)) {
    seen.set = set;
    seen.rows = [];
  }
  if (state === 'running' && time !== seen.rows.at(-1)?.time) {
    seen.rows.push({ time, values: rows.map(({ value }) => value) });
    // One row from before the span stays, so that the span is whole.
    while (seen.rows.length > 1 && time - seen.rows[1]!.time >= settles) {
      seen.rows.shift();
    }
  }
  if (!seen.rows.length || time - seen.rows[0]!.time < settles) {
    return;
  }
  const mean = (of: typeof seen.rows, k: number) => {
      const values = of.map((row) => row.values[k]);
      return values.includes(undefined)
        ? undefined
        : values.reduce<number>((sum, value) => sum + value!, 0) / values.length;
    },
    halves = [
      seen.rows.filter((row) => time - row.time > settles / 2),
      seen.rows.filter((row) => time - row.time <= settles / 2),
    ] as const,
    /** Whether the row of this name is the same in both halves, within this share or this much. */
    still = (name: string, share: number, least: number) => {
      const k = rows.findIndex((row) => row.name === name),
        [first, last] = [mean(halves[0], k)!, mean(halves[1], k)!];
      return Math.abs(first - last) <= Math.max(least, share * Math.abs(last));
    };
  return still('Speed', 0.02, 4) && still('Torque', 0.04, 0.02 * torque)
    ? rows.map((_, k) => mean(seen.rows, k))
    : undefined;
}

function Instruments({ controller, grid, board, kept, keep, set }: Desks & Keeps & { set: Edit }) {
  /** The plots show the last dyno pull, not the pressures. */
  const [pulled, showPulled] = useState(false),
    { moment, now, before, pulls } = board,
    under = pulling(moment),
    { reading, rpm, damage } = moment,
    { params } = grid.grid,
    feed = feedOf(params),
    diesel = feed === 'diesel',
    engine = machineOf(params),
    machine = benchOf(params),
    bulbous = hotBulbOn(params),
    rotary = wankelOn(params),
    { speeds, desk } = machine,
    unlimited = unlimitedOf(params),
    bent = bentOf(moment),
    smoke = reading.diesel?.soot ?? 0,
    lambda = reading.diesel?.lambda ?? Infinity,
    marked = diesel ? 'Injection' : 'Ignition',
    /** The faint curve: the kept run's, else the one from before the last change. */
    faint = kept ? kept.curve : before,
    most =
      20 *
      Math.ceil(
        Math.max(
          20,
          ...[now, faint].flatMap((curve) =>
            [curve?.pressure, ...(curve?.others ?? [])].map((one) => Math.max(0, ...(one ?? []))),
          ),
        ) / 20,
      ),
    rows: readonly Row[] = [
      { name: 'Speed', unit: 'rpm', digits: 0, value: rpm },
      { name: 'Torque', unit: 'N m', digits: speeds.full > 1000 ? 1 : 0, value: reading.torque },
      { name: 'Power', unit: 'kW', digits: 1, value: reading.power },
      { name: 'Fuel', unit: 'g/s', digits: 2, value: reading.fuel },
      {
        name: 'Per kWh',
        unit: 'g',
        title: 'Fuel for each kWh at the shaft',
        digits: 0,
        value: reading.consumption,
      },
      { name: 'Efficiency', unit: '%', key: 'efficiency', digits: 1, value: 100 * reading.efficiency },
      {
        name: 'Unburnt',
        unit: '%',
        key: 'unburnt',
        digits: 1,
        title: 'Share of the fuel that leaves unburnt',
        value: 100 * reading.unburnt,
        // The status line may be taken by the knock or the governor.
        says: moment.state === 'running' && (moment.liquid ?? 0) > 0.05 ? 'cold' : undefined,
      },
      {
        name: 'Filling',
        unit: '%',
        key: 'filling',
        digits: 0,
        title: 'Air that the cylinder gets, by what its stroke would hold',
        value: 100 * reading.filling,
      },
      {
        name: 'Boost',
        unit: 'bar',
        key: 'boost-bar',
        digits: 2,
        value: moment.boost?.bar,
        show: !!moment.boost,
      },
      {
        name: 'Turbo',
        unit: 'rpm',
        digits: 0,
        value: moment.boost && 100 * Math.round(moment.boost.rpm / 100),
        show: !!moment.boost && params.boost === 1,
      },
      {
        name: 'Belt takes',
        unit: 'N m',
        digits: speeds.full > 1000 ? 1 : 0,
        title: 'Torque that the belt to the blower takes from the crank',
        value: moment.boost?.takes,
        show: !!moment.boost && params.boost === 2,
      },
      {
        name: 'Past seals',
        unit: '%',
        key: 'leak',
        digits: 1,
        title: 'Gas that gets past the apexes into the next chamber, by what comes in',
        value: 100 * (reading.leak ?? 0),
        show: rotary,
      },
      { name: 'Exhaust', unit: '°C', key: 'exhaust', digits: 0, value: reading.exhaustHeat - 273.15 },
      { name: 'Peak', unit: 'bar', key: 'peak', digits: 0, value: reading.peak },
      {
        name: 'Misfires',
        unit: '%',
        key: 'misfires',
        digits: 0,
        title: diesel
          ? 'Cycles whose fuel did not light'
          : 'Cycles whose flame went out before half had burnt',
        value: 100 * reading.misfires,
        // A warm diesel's fuel always lights.
        show: !diesel || !!params.cold || reading.misfires > 0.005,
      },
      {
        name: 'Air excess',
        unit: '',
        key: 'air',
        digits: 1,
        title: 'Air by what the fuel needs',
        value: Number.isFinite(lambda) ? lambda : undefined,
        show: diesel,
      },
      {
        name: 'Rise',
        unit: 'bar/°',
        key: 'rise',
        digits: 1,
        title: 'The steepest rise of the pressure: the knock one hears',
        value: reading.diesel?.rise ?? 0,
        show: diesel,
      },
    ],
    // All that is set and changes what the engine does.
    settled = useSettled(
      moment,
      Object.entries(params)
        .filter(([key]) => !['slow', 'stand', 'task'].includes(key))
        .join(),
      rows,
      desk.gauges.torque,
    ),
    held = params.brake === 1,
    keeps = () =>
      keep({
        says: [
          bulbous ? hotBulbName : rotary ? wankelName : engineNames(engine),
          ...(bulbous || rotary ? [] : [feedNames[feed]?.[0] ?? feed]),
          held
            ? `held ${number(params.speed!)} rpm`
            : launchOn(params)
              ? `launch ${number(params.launch_speed!)} rpm`
              : `load ${number(params.load!)} N m`,
          ...(moment.boost
            ? [`${boostNames[params.boost!]![0]} ${number(boostLimitOf(params), 2)} bar`]
            : []),
          ...(bulbous
            ? [`${number(moment.throttle * hotBulb.dose.most)} mg`]
            : [
                diesel ? `${number(moment.diesel?.fuel ?? 0)} mg` : `throttle ${percent(moment.throttle)}`,
                diesel ? `${number(moment.diesel?.start ?? 0)}° early` : `spark ${number(moment.spark)}°`,
                ...(rotary ? [] : [`${number(params[diesel ? 'diesel_compression' : 'compression']!, 1)}:1`]),
              ]),
        ].join(' · '),
        values: settled!,
        curve: now,
      }),
    cell = (value: number | undefined, digits: number) => (value === undefined ? '–' : number(value, digits)),
    change = (next: number | undefined, was: number | undefined, digits: number) => {
      if (next === undefined || was === undefined) {
        return '';
      }
      const by = number(next - was, digits);
      return Number(by.replace('−', '-')) > 0 ? `+${by}` : by;
    },
    bar = (name: string, share: number, says: string, bad: boolean) => (
      <p class='petrol-bar' data-bad={bad || undefined}>
        <span>{name}</span>
        <i style={{ '--at': Math.max(0, Math.min(1, share)) }} />
        <output data-petrol={name}>{says}</output>
      </p>
    ),
    gauge = (name: string, unit: string, top: number, value: number, text: string, limit?: number) => (
      <Gauge
        name={name}
        unit={unit}
        most={top}
        ticks={[]}
        value={value}
        text={text}
        {...(limit !== undefined && { marks: [[limit, 'limit']] as const })}
      />
    ),
    curve = (name: string, over: 'angle' | 'volume') => (
      <Curve
        name={name}
        over={over}
        marks={marked}
        now={now}
        before={faint}
        turn={bulbous ? 360 : rotary ? 1080 : 720}
        most={most}
        room={1200 * sizesOf(machine).swept}
      />
    );
  return (
    <section class='petrol-panel petrol-instruments' aria-label='Instruments'>
      <div class='petrol-gauges'>
        {gauge(
          'Speed',
          'rpm',
          desk.gauges[unlimited ? 'free' : 'speed'][diesel ? 'diesel' : 'petrol'],
          rpm,
          number(speeds.full > 1000 ? 10 * Math.round(rpm / 10) : rpm),
          launchOn(params)
            ? params.launch_speed!
            : unlimited
              ? undefined
              : speeds.limit[diesel ? 'diesel' : 'petrol'],
        )}
        {gauge('Torque', 'N m', desk.gauges.torque, reading.torque, number(reading.torque))}
        {gauge('Power', 'kW', desk.gauges.power, reading.power, number(reading.power, 1))}
      </div>
      <div class='petrol-group'>
        <header>
          <h3>Readings</h3>
          {kept && (
            <button type='button' title='Forget the kept run' onClick={() => keep(undefined)}>
              Forget
            </button>
          )}
          <button
            type='button'
            disabled={!settled}
            title={
              settled
                ? 'Keep this run, then change something and compare'
                : moment.state === 'running'
                  ? 'Wait until speed and torque stand still'
                  : 'Start the engine first'
            }
            onClick={keeps}
          >
            Keep as before
          </button>
        </header>
        {kept ? (
          <>
            <table class='petrol-compare'>
              <thead>
                <tr>
                  <th />
                  <th>before</th>
                  <th>now</th>
                  <th data-petrol='change'>
                    {settled ? 'change' : moment.state === 'running' ? 'settling' : 'start it'}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map(
                  ({ name, unit, key, digits, title, value, show = true }, k) =>
                    show && (
                      <tr key={name} title={title}>
                        <th>
                          {name} <small>{unit}</small>
                        </th>
                        <td>{cell(kept.values[k], digits)}</td>
                        {/* The settled mean, so that the difference adds up. */}
                        <td data-petrol={key}>{cell(settled ? settled[k] : value, digits)}</td>
                        <td>{change(settled?.[k], kept.values[k], digits)}</td>
                      </tr>
                    ),
                )}
              </tbody>
            </table>
            <p class='petrol-note'>
              Before: {kept.says}.{held ? '' : ' Hold the speed to compare like with like.'}
            </p>
          </>
        ) : (
          // Speed, torque and power stand on the gauges above.
          <dl class='petrol-readings'>
            {rows.slice(3).map(
              ({ name, unit, key, digits, title, value, show = true, says }) =>
                show && (
                  <div key={name} title={title}>
                    <dt>{name}</dt>
                    <dd>
                      <span data-petrol={key}>{cell(value, digits)}</span>{' '}
                      <small>{says ? `${unit} ${says}` : unit}</small>
                    </dd>
                  </div>
                ),
            )}
          </dl>
        )}
        {bulbous ? null : diesel ? (
          bar('Smoke', smoke / (5 * dieselGoals.soot), `${number(smoke)} mg/m³`, smoke > dieselGoals.soot)
        ) : (
          <>
            {moment.carburettor &&
              bar(
                'Bowl',
                moment.carburettor.level / carburettor.bowl.full,
                percent(moment.carburettor.level / carburettor.bowl.full),
                moment.carburettor.level < 0.1 * carburettor.bowl.full,
              )}
            {bar(
              'Knock',
              reading.knock / 40,
              reading.knock > 0.5 ? `±${number(reading.knock)} bar` : 'none',
              reading.knock > 0.5,
            )}
          </>
        )}
        {bent > 0 && bar('Valves', 0, `bent, ${number(bent, 1)} mm open`, true)}
        {!bulbous && !rotary && (!diesel || bent > 0) && (
          <div class='petrol-health'>
            {!diesel && bar('Piston', 1 - damage, percent(1 - damage), damage > 0.05)}
            {(damage > 0.005 || bent > 0) && (
              <button type='button' onClick={() => controller.triggerGrid(grid.id, 'repair')}>
                Repair
              </button>
            )}
          </div>
        )}
      </div>
      <div class='petrol-group'>
        <header>
          <div class='petrol-strip' role='group' aria-label='Plots'>
            {['pressure', 'power'].map((option, k) => (
              <button
                key={option}
                type='button'
                aria-pressed={pulled === !!k}
                onClick={() => showPulled(!!k)}
              >
                {option}
              </button>
            ))}
          </div>
          <button
            type='button'
            class='petrol-pulls'
            title='Full throttle, and the brake lets the engine climb from low to top speed: its torque and power over the speed'
            onClick={() => {
              showPulled(true);
              controller.triggerGrid(grid.id, under ? 'release' : 'pull');
            }}
          >
            {under ? 'End the pull' : 'Dyno pull'}
          </button>
        </header>
        {pulled ? (
          <>
            <PullPlot now={pulls.now} before={pulls.before} pull={pullOf(params)} />
            <p class='petrol-note' role='status' data-petrol='pulls'>
              {moment.pull?.state === 'starts'
                ? 'It starts first.'
                : moment.pull?.state === 'settles'
                  ? 'To the speed where it begins.'
                  : moment.pull?.state === 'done' && !moment.pull.curve
                    ? 'It did not come to the speed where a pull begins.'
                    : pulls.before
                      ? 'Paler: the pull before.'
                      : under
                        ? 'The brake lets it climb.'
                        : pulls.now
                          ? 'Change something, pull again, compare.'
                          : 'Full throttle, and the brake lets the engine climb: its torque and power over the speed.'}
            </p>
          </>
        ) : (
          <>
            {curve(rotary ? 'Pressure over shaft angle' : 'Pressure over crank angle', 'angle')}
            {curve('Pressure over volume', 'volume')}
            <p class='petrol-note'>
              <i class='petrol-key' /> {marked.toLowerCase()}
              {faint && (
                <>
                  <i class='petrol-key' data-faint /> {kept ? 'the kept run' : 'before your last change'}
                </>
              )}
            </p>
          </>
        )}
      </div>
      <Task
        grid={grid}
        moment={moment}
        set={set}
        tries={
          bulbous
            ? 'Load it, put the blowlamp out and watch the bulb; then take the load off. Start it backwards, too. Warming is shortened here: a real bulb takes many minutes.'
            : rotary
              ? moment.boost
                ? 'Hold 3500 rpm, open the throttle and watch the boost build. Then raise the limit at 5000 rpm until the knock holds it.'
                : 'Slow the picture and count the fires in one turn of the shaft. Hold 6000 rpm and compare fuel and exhaust with the small single at the same power. Then idle it and watch the misfires and what gets past the seals.'
              : undefined
        }
      />
    </section>
  );
}
