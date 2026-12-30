import { useEffect, useRef, useState } from 'preact/hooks';

import { carburettor } from '../model/carburettor';
import { dieselBench } from '../model/diesel-cylinder';
import { dieselGoals, dieselTasks } from '../model/diesel-tasks';
import type { GridFieldObject } from '../model/field-document';
import { petrolDriveTasks, petrolGears, petrolGrade, petrolVehicle } from '../model/petrol-drive';
import { petrolSlowdowns } from '../model/petrol-playback';
import { petrolBench, petrolSettings } from '../model/petrol-run';
import { dieselChosen, engineChosen, petrolBenchTasks, petrolChosen } from '../model/petrol-scene';
import { petrolTasks } from '../model/petrol-tasks';
import type { PetrolBoard, PetrolCurve } from '../runtime/petrol-grid';
import { Gauge, Lever, number, path, Whose } from './desk-parts';
import type { MainController } from './main-controller';

import './petrol-desk.css';

/** The bench's controls on the left of the picture, its instruments on the right: all of them, always in sight. */
export function PetrolDesk({ controller, grid }: { controller: MainController; grid: GridFieldObject }) {
  const board = [...controller.presentedScenes.value.values()].flatMap(
    ({ submitted: { petrol } }) => petrol ?? [],
  )[0];
  return board && <Desk controller={controller} grid={grid} board={board.value} />;
}

type Desks = Readonly<{ controller: MainController; grid: GridFieldObject; board: PetrolBoard }>;
type Edit = (values: Readonly<Record<string, number>>, key: string) => void;

function Desk({ controller, grid, board }: Desks) {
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
      <Instruments controller={controller} grid={grid} board={board} set={set} hold={hold} end={end} />
    </>
  );
}

const percent = (value: number) => `${number(100 * value)} %`;

type Parts = Readonly<{ set: Edit; hold: (key: string, label: string) => () => void; end: () => void }>;

function Slider({
  params,
  name,
  label,
  from,
  to,
  step,
  says,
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
}) {
  return (
    <label class='petrol-slider'>
      <span>{label}</span>
      <input
        type='range'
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

/** Going over to the drive, or leaving it: the diesel's accelerator is let go too, and its injection left to itself. */
const driveChosen = (diesel: boolean, driving: boolean) => ({
  ...petrolChosen('drive', driving),
  ...(diesel && { fuel: 0, start_own: 0 }),
});

function Controls({ controller, grid, board: { moment, slow }, set, hold, end }: Desks & Parts) {
  const { params } = grid.grid,
    diesel = params.engine === 1,
    carb = !diesel && params.carburettor === 1,
    bowl = moment.carburettor,
    /** The main lever, 0 to 1. */
    accelerator = diesel ? params.fuel! / dieselBench.most : params.throttle!,
    pedalled = diesel ? 'Fuel' : 'Throttle',
    limit = diesel ? dieselBench.limit : petrolBench.limit,
    /** The diesel's cycle may be a picture behind the desk. */
    injects = moment.diesel?.start ?? params.injection_start!,
    start = params.start_own ? params.injection_start! : injects,
    running = moment.state !== 'off',
    held = params.brake === 1,
    driving = params.brake === 2,
    vehicle = driving ? moment.drive?.reading : undefined,
    gear = params.gear_own ? params.gear! : (vehicle?.gear ?? 1),
    shift = (by: number) =>
      set({ gear: Math.max(0, Math.min(petrolGears.ratios.length, gear + by)), gear_own: 1 }, 'gear'),
    // Left to itself, where the pedal would have to be for the clutch to hold as much as it does.
    pedal = params.clutch_own
      ? params.clutch!
      : vehicle && vehicle.clutch.holds < petrolVehicle.clutch
        ? 0.8 - 0.6 * Math.sqrt(vehicle.clutch.holds / petrolVehicle.clutch)
        : 0,
    spark = params.spark_own ? params.spark! : moment.spark,
    mixture = params.mixture_own && !carb ? params.mixture! : moment.mixture,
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
    toggle = (key: 'tap' | 'pump', label: string) => (
      <button type='button' aria-pressed={!!params[key]} onClick={() => set({ [key]: +!params[key] }, key)}>
        {label}
      </button>
    ),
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
    slider = (key: string, label: string, from: number, to: number, step: number, says: string) => (
      <Slider
        params={params}
        set={set}
        hold={hold}
        end={end}
        {...{ name: key, label, from, to, step, says }}
      />
    ),
    pair = (name: string, value: number, key: string, options: readonly string[]) => (
      <div class='petrol-pair' role='group' aria-label={name}>
        <span>{name}</span>
        {options.map((option, k) => (
          <button
            key={option}
            type='button'
            aria-pressed={value === k}
            onClick={() => set({ [key]: k }, key)}
          >
            {option}
          </button>
        ))}
      </div>
    ),
    { least, most } = petrolSlowdowns,
    /** What to do next to drive, from the key to moving. */
    way = !driving
      ? ''
      : moment.state === 'off'
        ? moment.ended === 'stalled'
          ? `It stalled. Press Start, then give more ${pedalled.toLowerCase()}.`
          : params.gear_own || params.clutch_own
            ? 'Press Start.'
            : `Press Start, then push the ${pedalled} up.`
        : moment.state === 'cranking' || !vehicle
          ? ''
          : vehicle.kmh < -1
            ? `Rolling back: more ${pedalled.toLowerCase()}, or the brake.`
            : vehicle.spins
              ? `The wheel spins: less ${pedalled.toLowerCase()}.`
              : params.gear_own && moment.limited
                ? 'Rev limiter: shift up with +.'
                : vehicle.kmh > 3
                  ? ''
                  : params.road_brake! > 0.1
                    ? params.clutch_own
                      ? `${pedalled} up, Clutch half up, then let the Brake go.`
                      : 'Let the brake go to move off.'
                    : params.gear_own && !gear
                      ? 'Shift into first with +.'
                      : params.clutch_own
                        ? `Give some ${pedalled.toLowerCase()}, then let the Clutch up slowly.`
                        : accelerator < 0.1
                          ? params.gear_own
                            ? `Full ${pedalled.toLowerCase()}, then shift up with + near ${diesel ? 3500 : 4500} rpm.`
                            : `Push the ${pedalled} up: clutch and gears work by themselves.`
                          : '',
    says =
      wants ||
      way ||
      (moment.ended === 'stalled'
        ? `It stalled. Less load, or more ${pedalled.toLowerCase()}.`
        : moment.ended === 'no start'
          ? diesel && params.cold && !params.glow
            ? 'It did not catch: cold, the fuel does not light. Glow plug on.'
            : 'It did not catch. Try other settings.'
          : moment.limited
            ? `${diesel ? 'Governor: no fuel' : 'Rev limiter: no spark'} above ${limit} rpm.`
            : moment.reading.misfires > 0.05
              ? diesel
                ? 'Misfires: cold, the fuel does not light. Glow plug on.'
                : mixture > 0.9 && mixture < 1.3
                  ? 'Misfires: the flame goes out before it is through.'
                  : `Misfires: too ${mixture < 1 ? 'lean' : 'rich'}, the flame goes out.`
              : moment.retard >= 1
                ? `It knocked: the spark is held back ${number(moment.retard)}°.`
                : running &&
                    !driving &&
                    !held &&
                    !params.idle_own &&
                    !carb &&
                    moment.throttle > accelerator + 0.005
                  ? `The idle control holds about ${diesel ? dieselBench.idle : petrolBench.idle} rpm.`
                  : moment.state === 'cranking'
                    ? 'The starter turns it.'
                    : '');
  return (
    <section class='petrol-panel petrol-controls' aria-label='Controls'>
      <div class='petrol-row'>
        <button
          type='button'
          class='petrol-go'
          onClick={() => controller.triggerGrid(grid.id, running ? 'stop' : 'crank')}
        >
          {running ? 'Stop' : 'Start'}
        </button>
        <button
          type='button'
          title='A cold, unharmed engine, and the task from its beginning'
          onClick={() => controller.restartTime()}
        >
          Start over
        </button>
        <div class='petrol-engines' role='group' aria-label='Engine'>
          {['petrol', 'diesel'].map((option, k) => (
            <button
              key={option}
              type='button'
              aria-pressed={+diesel === k}
              onClick={() => {
                if (k === +diesel) {
                  return;
                }
                set(
                  {
                    ...engineChosen(k === 1),
                    speed: k ? 2000 : petrolSettings.speed,
                    ...(driving && { throttle: 0, fuel: 0 }),
                  },
                  'engine',
                );
              }}
            >
              {option}
            </button>
          ))}
        </div>
      </div>
      <p role='status' class='petrol-says'>
        {says}
      </p>
      <div class='petrol-levers' data-drive={driving || undefined}>
        {diesel ? (
          <>
            <Lever
              label='Fuel'
              to={dieselBench.most}
              step={1}
              value={params.fuel!}
              says={`${number(params.fuel!)} mg`}
              onMove={(fuel) => set({ fuel: Math.round(fuel) }, 'fuel')}
              onHold={hold('fuel', 'Fuel a stroke')}
              onLeave={end}
            />
            <Lever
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
        ) : (
          <>
            <Lever
              label='Throttle'
              value={params.throttle!}
              says={percent(params.throttle!)}
              onMove={(throttle) => set({ throttle }, 'throttle')}
              onHold={hold('throttle', 'Throttle')}
              onLeave={end}
            />
            {taken('spark', 'Ignition', spark, 0, 50, `${number(spark)}° early`)}
            {carb ? (
              <Lever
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
          </>
        )}{' '}
        {/* prettier-ignore */}
        {driving ? (
          <>
            <Lever
              label='Clutch'
              value={pedal}
              says={pedal > 0.005 ? percent(pedal) : 'let go'}
              mine={!!params.clutch_own}
              onMove={(clutch) => set({ clutch, clutch_own: 1 }, 'clutch')}
              onHold={hold('clutch', 'Clutch')}
              onLeave={end}
            >
              <Whose
                auto
                mine={!!params.clutch_own}
                onPass={() => set({ clutch: pedal, clutch_own: +!params.clutch_own }, 'clutch')}
                label='Clutch'
              />
            </Lever>
            <Lever
              label='Brake'
              value={params.road_brake!}
              says={params.road_brake! > 0.005 ? percent(params.road_brake!) : 'off'}
              onMove={(road_brake) => set({ road_brake }, 'road_brake')}
              onHold={hold('road_brake', 'Road brake')}
              onLeave={end}
            />
          </>
        ) : held ? (
          <Lever
            label='Speed'
            from={1000}
            to={diesel ? dieselBench.limit : 6000}
            step={250}
            value={params.speed!}
            says={`${number(params.speed!)} rpm`}
            onMove={(speed) => set({ speed: 100 * Math.round(speed / 100) }, 'speed')}
            onHold={hold('speed', 'Held speed')}
            onLeave={end}
          />
        ) : (
          <Lever
            label='Load'
            to={40}
            step={2}
            value={params.load!}
            says={`${number(params.load!)} N m`}
            onMove={(load) => set({ load: Math.round(load) }, 'load')}
            onHold={hold('load', 'Brake load')}
            onLeave={end}
          />
        )}
      </div>
      {driving && (
        <div class='petrol-pair' role='group' aria-label='Gear'>
          <span>Gear</span>
          <button type='button' aria-label='Gear down' onClick={() => shift(-1)}>
            −
          </button>
          <b data-petrol='gear'>{gear || 'N'}</b>
          <button type='button' aria-label='Gear up' onClick={() => shift(1)}>
            +
          </button>
          <Whose
            auto
            mine={!!params.gear_own}
            onPass={() => set({ gear, gear_own: +!params.gear_own }, 'gear')}
            label='Gears'
          />
        </div>
      )}
      <div class='petrol-pair' role='group' aria-label='Bench brake'>
        <span>Bench brake</span>
        {['free', 'holds speed', 'drive'].map((option, k) => (
          <button
            key={option}
            type='button'
            aria-pressed={params.brake === k}
            onClick={() => {
              if (k === params.brake) {
                return;
              }
              set(
                k === 2
                  ? driveChosen(diesel, driving)
                  : {
                      brake: k,
                      ...(driving && { throttle: 0, ...(diesel && { fuel: 0 }) }),
                      // A task of the drive ends with it.
                      ...((driving || params.task! > petrolBenchTasks) && { task: 0 }),
                    },
                'brake',
              );
            }}
          >
            {option}
          </button>
        ))}
      </div>
      {!diesel && (
        <div class='petrol-pair' role='group' aria-label='Fuel by'>
          <span>Fuel by</span>
          {['injector', 'carburettor'].map((option, k) => (
            <button
              key={option}
              type='button'
              aria-pressed={+carb === k}
              // A carburettor has no idle control: the brake is let off, so that the screw can hold the idle.
              onClick={() =>
                k !== +carb &&
                set(
                  { carburettor: k, ...(k ? { load: 0, stand: 2 } : params.stand === 2 && { stand: 0 }) },
                  'carburettor',
                )
              }
            >
              {option}
            </button>
          ))}
        </div>
      )}
      {carb ? (
        <>
          {slider(
            'choke',
            'Choke',
            0,
            1,
            0.05,
            params.choke === 1 ? 'shut' : params.choke ? percent(params.choke) : 'open',
          )}
          {slider('screw', 'Idle screw', 0.03, 0.09, 0.0025, `${number(100 * params.screw!, 1)} %`)}
          <div class='petrol-pair' role='group' aria-label='Carburettor'>
            <span>Carburettor</span>
            {toggle('tap', 'petrol tap')}
            {toggle('pump', 'pump')}
          </div>
        </>
      ) : (
        // A holding brake keeps the speed: the idle control has nothing to do then.
        !held && pair('Idle control', params.idle_own!, 'idle_own', ['on', 'off'])
      )}
      {diesel ? (
        <>
          {slider(
            'diesel_compression',
            'Compression',
            15,
            20,
            0.1,
            `${number(params.diesel_compression!, 1)} : 1`,
          )}
          <div class='petrol-pair' role='group' aria-label='Cold start'>
            <span>Cold start</span>
            <button
              type='button'
              aria-pressed={!!params.cold}
              onClick={() => set({ cold: +!params.cold }, 'cold')}
            >
              −20 °C
            </button>
            <button
              type='button'
              aria-pressed={!!params.glow}
              onClick={() => set({ glow: +!params.glow }, 'glow')}
            >
              glow plug
            </button>
          </div>
        </>
      ) : (
        <>
          {slider('compression', 'Compression', 7, 13, 0.1, `${number(params.compression!, 1)} : 1`)}
          {slider('octane', 'Octane', 85, 102, 1, number(params.octane!))}
        </>
      )}
      {slider('muffling', 'Silencer', 0, 1, 0.05, percent(params.muffling!))}
      {slider('tailpipe', 'Tailpipe', 0.3, 1.5, 0.05, `${number(params.tailpipe!, 2)} m`)}
      {pair('Look at', params.stand!, 'stand', ['chamber', 'engine', ...(carb ? ['carburettor'] : [])])}
      <div class='petrol-slider'>
        <span>Slowed</span>
        <input
          type='range'
          aria-label='Picture slowed'
          min={Math.log(least)}
          max={Math.log(most)}
          step={0.01}
          value={Math.log(params.slow_own ? params.slow! : slow)}
          onPointerDown={hold('slow', 'Slowdown')}
          onPointerUp={end}
          onInput={(event) =>
            set({ slow: Math.round(Math.exp(event.currentTarget.valueAsNumber)), slow_own: 1 }, 'slow')
          }
        />
        <output>
          {(params.slow_own ? params.slow! : slow) < 1.5
            ? 'real'
            : `1/${number(params.slow_own ? params.slow! : slow)}`}
        </output>
        <Whose
          auto
          mine={!!params.slow_own}
          onPass={() => set({ slow_own: +!params.slow_own, slow: Math.round(slow) }, 'slow')}
          label='Slowdown'
        />
      </div>
      <Task grid={grid} moment={moment} set={set} />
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

/** How a best is kept: its name in the browser, its decimals and whether less of it is better. */
const driveBests = [
  { key: undefined, digits: 0 },
  { key: 'sprint', digits: 1 },
  { key: 'hill', digits: 0 },
  { key: 'economy', digits: 2 },
] as const;

function Task({ grid, moment, set }: { grid: GridFieldObject; moment: PetrolBoard['moment']; set: Edit }) {
  const { params } = grid.grid,
    diesel = params.engine === 1,
    driving = params.brake === 2,
    number_ = params.task!,
    // The diesel drives freely only: the drive's goals are the petrol engine's.
    mine = driving
      ? diesel
        ? 0
        : Math.max(0, number_ - petrolBenchTasks)
      : number_ > petrolBenchTasks
        ? 0
        : number_,
    chosen = driving
      ? { ...petrolDriveTasks[mine]!, ...driveBests[mine]!, less: true }
      : diesel
        ? dieselTasks[mine]!
        : { ...petrolTasks[mine]!, digits: mine === 1 ? 2 : 0 },
    state = driving ? moment.drive?.task : moment.task,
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
        value={driving && !mine ? 'drive' : String(number_)}
        onChange={(event) => {
          const { value } = event.currentTarget;
          set(
            value === 'drive'
              ? driveChosen(diesel, driving)
              : diesel
                ? { ...(driving && { brake: 0, fuel: 0 }), ...dieselChosen(Number(value)) }
                : petrolChosen(Number(value), driving),
            'task',
          );
        }}
      >
        <optgroup label='Test bench'>
          {(diesel ? dieselTasks : petrolTasks).map(({ name, task }) => (
            <option key={task} value={String(task)}>
              {task ? `Task: ${name}` : name}
            </option>
          ))}
        </optgroup>
        <optgroup label='Drive'>
          {(diesel ? petrolDriveTasks.slice(0, 1) : petrolDriveTasks).map(({ name, task }) => (
            <option key={task} value={task ? String(task + petrolBenchTasks) : 'drive'}>
              {task ? `Task: ${name}` : name}
            </option>
          ))}
        </optgroup>
      </select>
      <p role='status' data-petrol='task'>
        {line}
      </p>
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
  marks,
}: {
  name: string;
  over: 'angle' | 'volume';
  /** What the orange mark stands for. */
  marks: string;
  now: PetrolCurve | undefined;
  before: PetrolCurve | undefined;
  most: number;
}) {
  const [wide, high, left, bottom] = [300, 128, 28, 110],
    litres = Math.max(0.6, ...(now?.volume ?? [0]), ...(before?.volume ?? [0])),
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
      mark === undefined ? undefined : Math.round((((720 - mark) % 720) / 720) * (now!.pressure.length - 1));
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
            {[-360, -180, 0, 180, 360].map((degrees) => (
              <text key={degrees} x={across((degrees + 360) / 720)} y={high - 4} text-anchor='middle'>
                {degrees}°
              </text>
            ))}
            {mark !== undefined && (
              <path class='petrol-spark' d={`M${across((360 - mark) / 720)} 8V${bottom}`}>
                <title>{marks}</title>
              </path>
            )}
          </>
        ) : (
          <text x={wide - 6} y={high - 4} text-anchor='end'>
            volume, to {number(litres, 2)} l
          </text>
        )}
        {before && <path class='petrol-line' data-before d={line(before)} />}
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

/** The road from a little behind to well ahead, drawn steeper than it is, and the vehicle on it. */
function Road({ road, hill, at, grade }: { road: number; hill: number; at: number; grade: number }) {
  const [wide, high, behind, ahead, step] = [300, 46, 100, 500, 10],
    heights = [0];
  for (let along = at - behind; along < at + ahead; along += step) {
    heights.push(heights.at(-1)! + step * (petrolGrade(road, along + step / 2) + hill));
  }
  const here = heights[behind / step]!,
    place = (k: number) => ({
      x: (wide * k * step) / (behind + ahead),
      y: high / 2 - ((heights[k]! - here) * high) / 120,
    }),
    says =
      Math.abs(grade) < 0.005 ? 'level' : `${number(100 * Math.abs(grade))} % ${grade > 0 ? 'up' : 'down'}`;
  return (
    <figure class='petrol-curve'>
      <figcaption>
        Road: {says}, {number(at / 1000, 2)} km
      </figcaption>
      <svg viewBox={`0 0 ${wide} ${high}`} role='img' aria-label={`Road, ${says}`}>
        <path class='petrol-line' d={path(heights.map((_, k) => place(k)))} />
        <circle class='petrol-spark' cx={place(behind / step).x} cy={high / 2} r={4} />
      </svg>
    </figure>
  );
}

/** The vehicle that the brake acts as: what it has done, and what one can set of it and its road. */
function Vehicle({ grid, board: { moment }, set, hold, end }: Desks & Parts) {
  const { params } = grid.grid,
    vehicle = moment.drive?.reading,
    tasked = petrolDriveTasks[Math.max(0, params.task! - petrolBenchTasks)]!,
    road = tasked.road ?? params.road!,
    hill = tasked.task ? 0 : params.hill! / 100,
    slide = (key: string, label: string, from: number, to: number, step: number, says: string) => (
      <Slider
        params={params}
        set={set}
        hold={hold}
        end={end}
        {...{ name: key, label, from, to, step, says }}
      />
    );
  return (
    <>
      {vehicle && (road !== 0 || hill !== 0) && (
        <Road road={road} hill={hill} at={Math.max(0, vehicle.distance)} grade={vehicle.grade} />
      )}
      {!tasked.task && (
        <>
          <div class='petrol-pair' role='group' aria-label='Road'>
            <span>Road</span>
            {['flat', 'climb', 'up and down'].map((option, k) => (
              <button
                key={option}
                type='button'
                aria-pressed={params.road === k}
                onClick={() => set({ road: k }, 'road')}
              >
                {option}
              </button>
            ))}
          </div>
          {slide('hill', 'Hill', -15, 15, 1, `${number(params.hill!)} %`)}
          {slide('mass', 'Mass', 200, 700, 10, `${number(params.mass!)} kg`)}
        </>
      )}
      {slide('flywheel', 'Flywheel', 0.1, 0.4, 0.01, `${number(params.flywheel!, 2)} kg m²`)}
    </>
  );
}

function Instruments({ controller, grid, board, set, hold, end }: Desks & Parts) {
  const { moment, now, before } = board,
    { reading, rpm, damage } = moment,
    diesel = grid.grid.params.engine === 1,
    smoke = reading.diesel?.soot ?? 0,
    lambda = reading.diesel?.lambda ?? Infinity,
    driving = grid.grid.params.brake === 2,
    vehicle = driving ? moment.drive?.reading : undefined,
    litres = (value: number | undefined) => (value === undefined ? '–' : `${number(value, 1)} L/100 km`),
    marked = diesel ? 'Injection' : 'Ignition',
    most = 20 * Math.ceil(Math.max(20, ...(now?.pressure ?? []), ...(before?.pressure ?? [])) / 20),
    bar = (name: string, share: number, says: string, bad: boolean) => (
      <p class='petrol-bar' data-bad={bad || undefined}>
        <span>{name}</span>
        <i style={{ '--at': Math.max(0, Math.min(1, share)) }} />
        <output data-petrol={name}>{says}</output>
      </p>
    );
  return (
    <section class='petrol-panel petrol-instruments' aria-label='Instruments'>
      <div class='petrol-gauges'>
        <Gauge
          name={driving ? 'Engine' : 'Speed'}
          unit='rpm'
          most={diesel ? 5000 : 7000}
          ticks={diesel ? [0, 2500, 5000] : [0, 3500, 7000]}
          value={rpm}
          text={number(10 * Math.round(rpm / 10))}
          marks={[[diesel ? dieselBench.limit : petrolBench.limit, 'limit']]}
        />{' '}
        {driving ? (
          <>
            <Gauge
              name='Speed'
              unit='km/h'
              most={160}
              ticks={[0, 80, 160]}
              value={Math.abs(vehicle?.kmh ?? 0)}
              text={number(vehicle?.kmh ?? 0)}
            />
            <figure class='petrol-gear'>
              <figcaption>Gear</figcaption>
              <b>{vehicle?.gear || 'N'}</b>
            </figure>
          </>
        ) : (
          <>
            {/* prettier-ignore */}
            <Gauge name='Torque' unit='N m' most={40} ticks={[0, 20, 40]} value={reading.torque} text={number(reading.torque)} />{' '}
            {/* prettier-ignore */}
            <Gauge name='Power' unit='kW' most={20} ticks={[0, 10, 20]} value={reading.power} text={number(reading.power, 1)} />{' '}
            {/* prettier-ignore */}
          </>
        )}
      </div>
      <dl class='petrol-numbers'>
        {driving ? (
          <>
            <div>
              <dt>Fuel now</dt>
              <dd data-petrol='now'>{litres(vehicle?.now)}</dd>
            </div>
            <div>
              <dt>Mean</dt>
              <dd data-petrol='mean'>{litres(vehicle?.mean)}</dd>
            </div>
            <div>
              <dt>Torque</dt>
              <dd>{number(reading.torque)} N m</dd>
            </div>
            <div>
              <dt>Power</dt>
              <dd>{number(reading.power, 1)} kW</dd>
            </div>
          </>
        ) : (
          <div>
            <dt>Fuel</dt>
            <dd>
              {reading.consumption === undefined
                ? `${number(reading.fuel, 2)} g/s`
                : `${number(reading.consumption)} g/kWh`}
            </dd>
          </div>
        )}
        <div>
          <dt>Efficiency</dt>
          <dd data-petrol='efficiency'>{percent(reading.efficiency)}</dd>
        </div>
        <div>
          <dt>Exhaust</dt>
          <dd data-petrol='exhaust'>{number(reading.exhaustHeat - 273.15)} °C</dd>
        </div>
        {(!diesel || !!grid.grid.params.cold || reading.misfires > 0.005) && (
          <div
            title={
              diesel ? 'Cycles whose fuel did not light' : 'Cycles whose flame went out before half had burnt'
            }
          >
            <dt>Misfires</dt>
            <dd data-petrol='misfires'>{percent(reading.misfires)}</dd>
          </div>
        )}
        <div>
          <dt>Peak</dt>
          <dd data-petrol='peak'>{number(reading.peak)} bar</dd>
        </div>
        {diesel && (
          <>
            <div>
              <dt title='Air by what the fuel needs'>Air excess</dt>
              <dd data-petrol='air'>{Number.isFinite(lambda) ? number(lambda, 1) : '–'}</dd>
            </div>
            <div>
              <dt title='The steepest rise of the pressure: the knock one hears'>Rise</dt>
              <dd data-petrol='rise'>{number(reading.diesel?.rise ?? 0, 1)} bar/°</dd>
            </div>
          </>
        )}
      </dl>
      {diesel ? (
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
          <div class='petrol-health'>
            {bar('Piston', 1 - damage, percent(1 - damage), damage > 0.05)}
            <button
              type='button'
              disabled={!damage}
              onClick={() => controller.triggerGrid(grid.id, 'repair')}
            >
              Repair
            </button>
          </div>
        </>
      )}
      {vehicle &&
        vehicle.clutch.temperature > 40 &&
        bar(
          'Clutch',
          vehicle.clutch.temperature / 300,
          `${number(vehicle.clutch.temperature)} °C`,
          vehicle.clutch.temperature > 200,
        )}
      {driving && <Vehicle {...{ controller, grid, board, set, hold, end }} />}
      <Curve
        name='Pressure over crank angle'
        over='angle'
        marks={marked}
        now={now}
        before={before}
        most={most}
      />
      <Curve name='Pressure over volume' over='volume' marks={marked} now={now} before={before} most={most} />
      <p class='petrol-note'>Bright: now. Faint: before your last change. Orange: {marked.toLowerCase()}.</p>
    </section>
  );
}
