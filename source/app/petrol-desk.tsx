import { useEffect, useRef, useState } from 'preact/hooks';

import type { GridFieldObject } from '../model/field-document';
import { petrolSlowdowns } from '../model/petrol-playback';
import { petrolBench } from '../model/petrol-run';
import { petrolGoals, petrolTasks } from '../model/petrol-tasks';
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
      <Instruments controller={controller} grid={grid} board={board} />
    </>
  );
}

const percent = (value: number) => `${number(100 * value)} %`;

function Controls({
  controller,
  grid,
  board: { moment, slow },
  set,
  hold,
  end,
}: Desks & { set: Edit; hold: (key: string, label: string) => () => void; end: () => void }) {
  const { params } = grid.grid,
    running = moment.state !== 'off',
    held = params.brake === 1,
    spark = params.spark_own ? params.spark! : moment.spark,
    mixture = params.mixture_own ? params.mixture! : moment.mixture,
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
        step={(to - from) / 20}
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
      <label class='petrol-slider'>
        <span>{label}</span>
        <input
          type='range'
          min={from}
          max={to}
          step={step}
          value={params[key]}
          onPointerDown={hold(key, label)}
          onPointerUp={end}
          onInput={(event) => set({ [key]: event.currentTarget.valueAsNumber }, key)}
        />
        <output>{says}</output>
      </label>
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
    says =
      moment.ended === 'stalled'
        ? 'It stalled. Less load, or more throttle.'
        : moment.ended === 'no start'
          ? 'It did not catch. Try other settings.'
          : moment.limited
            ? `Rev limiter: no spark above ${petrolBench.limit} rpm.`
            : moment.retard >= 1
              ? `It knocked: the spark is held back ${number(moment.retard)}°.`
              : running && !held && !params.idle_own && moment.throttle > params.throttle! + 0.005
                ? `The idle control holds about ${petrolBench.idle} rpm.`
                : moment.state === 'cranking'
                  ? 'The starter turns it.'
                  : '';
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
      </div>
      <p role='status' class='petrol-says'>
        {says}
      </p>
      <div class='petrol-levers'>
        <Lever
          label='Throttle'
          value={params.throttle!}
          says={percent(params.throttle!)}
          onMove={(throttle) => set({ throttle }, 'throttle')}
          onHold={hold('throttle', 'Throttle')}
          onLeave={end}
        />
        {taken('spark', 'Ignition', spark, 0, 50, `${number(spark)}° early`)}
        {taken(
          'mixture',
          'Mixture',
          mixture,
          0.7,
          1.3,
          mixture > 1.005
            ? `rich ${number(mixture, 2)}`
            : mixture < 0.995
              ? `lean ${number(mixture, 2)}`
              : 'exact',
        )}{' '}
        {/* prettier-ignore */}
        {held ? (
          <Lever
            label='Speed'
            from={1000}
            to={6000}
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
      {pair('Brake', params.brake!, 'brake', ['free', 'holds speed'])}
      {pair('Idle control', params.idle_own!, 'idle_own', ['on', 'off'])}
      {slider('compression', 'Compression', 7, 13, 0.1, `${number(params.compression!, 1)} : 1`)}
      {slider('octane', 'Octane', 85, 102, 1, number(params.octane!))}
      <h3>Picture</h3>
      {pair('Look at', params.stand!, 'stand', ['chamber', 'engine'])}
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
        <output>1/{number(params.slow_own ? params.slow! : slow)}</output>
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

function Task({ grid, moment, set }: { grid: GridFieldObject; moment: PetrolBoard['moment']; set: Edit }) {
  const task = grid.grid.params.task!,
    chosen = petrolTasks[task]!,
    { line, share, score } = moment.task,
    [best, setBest] = useState(() => kept(chosen.key));
  useEffect(() => setBest(kept(chosen.key)), [chosen.key]);
  useEffect(() => {
    if (!chosen.key || score === undefined || moment.task.task !== chosen.task) {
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
        value={String(task)}
        onChange={(event) => {
          const next = Number(event.currentTarget.value);
          set({ task: next, ...petrolTasks[next]!.begins }, 'task');
        }}
      >
        {petrolTasks.map(({ name, task: k }) => (
          <option key={k} value={String(k)}>
            {k ? `Task: ${name}` : name}
          </option>
        ))}
      </select>
      <p role='status' data-petrol='task'>
        {line}
      </p>
      {chosen.key && (
        <>
          <progress max={1} value={share} aria-label={`Measured over ${petrolGoals.holds} s`} />
          <p>
            {best === undefined
              ? 'No best yet.'
              : `Best ${number(best, chosen.key === 'power' ? 2 : 0)} ${chosen.unit}.`}
          </p>
        </>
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
}: {
  name: string;
  over: 'angle' | 'volume';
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
                <title>Ignition</title>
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
            <title>Ignition</title>
          </circle>
        )}
      </svg>
    </figure>
  );
}

function Instruments({ controller, grid, board: { moment, now, before } }: Desks) {
  const { reading, rpm, damage } = moment,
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
          name='Speed'
          unit='rpm'
          most={7000}
          ticks={[0, 3500, 7000]}
          value={rpm}
          text={number(10 * Math.round(rpm / 10))}
          marks={[[petrolBench.limit, 'limit']]}
        />{' '}
        {/* prettier-ignore */}
        <Gauge name='Torque' unit='N m' most={40} ticks={[0, 20, 40]} value={reading.torque} text={number(reading.torque)} />{' '}
        {/* prettier-ignore */}
        <Gauge name='Power' unit='kW' most={20} ticks={[0, 10, 20]} value={reading.power} text={number(reading.power, 1)} />{' '}
        {/* prettier-ignore */}
      </div>
      <dl class='petrol-numbers'>
        <div>
          <dt>Efficiency</dt>
          <dd data-petrol='efficiency'>{percent(reading.efficiency)}</dd>
        </div>
        <div>
          <dt>Fuel</dt>
          <dd>
            {reading.consumption === undefined
              ? `${number(reading.fuel, 2)} g/s`
              : `${number(reading.consumption)} g/kWh`}
          </dd>
        </div>
        <div>
          <dt>Exhaust</dt>
          <dd data-petrol='exhaust'>{number(reading.exhaustHeat - 273.15)} °C</dd>
        </div>
        <div>
          <dt>Peak</dt>
          <dd data-petrol='peak'>{number(reading.peak)} bar</dd>
        </div>
      </dl>
      {bar(
        'Knock',
        reading.knock / 40,
        reading.knock > 0.5 ? `±${number(reading.knock)} bar` : 'none',
        reading.knock > 0.5,
      )}{' '}
      {/* prettier-ignore */}
      <div class='petrol-health'>
        {bar('Piston', 1 - damage, percent(1 - damage), damage > 0.05)}
        <button type='button' disabled={!damage} onClick={() => controller.triggerGrid(grid.id, 'repair')}>
          Repair
        </button>
      </div>
      <Curve name='Pressure over crank angle' over='angle' now={now} before={before} most={most} />
      <Curve name='Pressure over volume' over='volume' now={now} before={before} most={most} />
      <p class='petrol-note'>Bright: now. Faint: before your last change. Orange: ignition.</p>
    </section>
  );
}
