import type { ReadonlySignal } from '@preact/signals';
import { useSignal } from '@preact/signals';
import { Fragment } from 'preact';
import { useRef } from 'preact/hooks';

import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import { clusters, fuel } from '../model/plant-parts';
import { plantEye } from '../model/plant-view';
import { plantLaw } from '../model/power-plant';
import { rodGroups, type Protection } from '../model/reactor-nodes';
import { paces, paceWithRods, type Alarm, type ReactorMoment } from '../model/reactor-run';
import { reactorState } from '../model/reactor-state';
import { solidShown } from '../model/solid-camera';
import type { Place } from '../model/solid-shapes';
import type { ViewTransform } from '../model/view-transform';
import type { MainController } from './main-controller';

import './reactor-instrument.css';

export const shownReactor = (object: FieldObjectDefinition | undefined): GridFieldObject | undefined =>
  object?.kind === 'grid' && object.grid.solver === 'reactor' && object.appearance === 'reactor-core'
    ? object
    : undefined;

const percent = (share: number) => `${Math.round(100 * share)} %`,
  whole = (value: number) => Math.round(value).toLocaleString('en'),
  /** The gauge ends here. */
  most = 1.4,
  /** The protection drops the rods here (model/reactor-nodes.ts). */
  trips = 1.15,
  plays = ['evening', 'pumps', 'cooling', 'window'] as const,
  clock: Readonly<Record<(typeof paces)[number], string>> = {
    1: '1×',
    10: '10×',
    60: '1 min/s',
    300: '5 min/s',
    3600: '1 h/s',
  },
  /** Why the protection dropped the rods (model/reactor-nodes.ts). */
  fell: Readonly<Record<Protection, string>> = {
    power: 'power above 115 %',
    flow: 'flow round the loop below 90 %',
    heat: 'water above 338 °C',
    climb: 'the power climbed too fast',
  },
  alarmed: Readonly<Record<Exclude<Alarm, 'rods fell'>, string>> = {
    'steam generators dry': 'steam generators dry',
    'fuel bare': 'fuel stands bare',
    'cladding fails': 'cladding fails',
    'fuel melts': 'fuel melts',
  };

/** A rod of each group to take hold of, as far apart from left to right as they stand. */
const grips = Array.from({ length: rodGroups }, (_, group) => clusters.filter((one) => one.group === group))
    .reduce<(typeof clusters)[]>(
      (sets, group) => sets.flatMap((set) => group.map((one) => [...set, one])),
      [[]],
    )
    .map((set) => {
      const across = set.map(({ x }) => x).sort((a, b) => a - b);
      return { set, apart: Math.min(...across.slice(1).map((x, k) => x - across[k])) };
    })
    .reduce((best, one) => (one.apart > best.apart ? one : best)).set,
  long = fuel.to - fuel.from,
  groupName = (group: number) => (group === rodGroups - 1 ? 'Shutdown rods' : `Rod group ${group + 1}`);

function task({ play, game: { state, score } }: ReactorMoment): string {
  if (play === 'evening') {
    return state === 'open'
      ? 'Evening demand: the city will want twice as much'
      : `${state === 'won' ? 'Done: only ' : state === 'lost' ? 'Missed: ' : 'Missing '}${score.toFixed(1)} MWh`;
  }
  if (play === 'pumps') {
    return state === 'open'
      ? 'Pumps off: what will the core do?'
      : state === 'lost'
        ? 'The fuel is damaged'
        : `${state === 'won' ? 'No damage: the steam holds it at ' : 'Power '}${Math.round(score)} %`;
  }
  if (play === 'cooling') {
    return state === 'open'
      ? 'Save the core: no current after a shutdown'
      : `${state === 'won' ? 'Core saved after ' : state === 'lost' ? 'Fuel damaged after ' : 'Without water '}${whole(score)} min`;
  }
  return state === 'open'
    ? 'Catch the window: xenon after a shutdown'
    : state === 'won'
      ? `Back at power after ${score.toFixed(1)} h`
      : state === 'lost'
        ? 'The xenon holds it down: drop the rods again and wait'
        : score
          ? `Rods drawn after ${score.toFixed(1)} h`
          : 'Wait, then draw the rods';
}

/** All rods on one slider, what the task needs, two readings; the rest behind More. */
export function ReactorInstrument({
  controller,
  grid,
  live,
  hand,
  view,
}: {
  controller: MainController;
  grid: GridFieldObject;
  live: ReadonlySignal<ReactorMoment | undefined>;
  /** Only the Hand takes rods: the other tools act on the picture beneath. */
  hand: boolean;
  view: ViewTransform;
}) {
  const grab = useRef<Readonly<{ y: number; depth: number }> | undefined>(undefined);
  // What a slider was put to, until it is let go: the answer comes a little later.
  const put = useSignal<Readonly<{ group: number | undefined; out: number }> | undefined>(undefined),
    moment = live.value,
    { situation, plant: stand } = grid.grid.params;
  if (moment?.play !== plays[situation]) {
    return (
      <div class='reactor-state'>
        <strong>Working out the core…</strong>
      </div>
    );
  }
  const { play, lever, depths, wanted, dropped, pumps, water, guarded, pace, alarms, balance } = moment,
    { plant } = reactorState(moment.block),
    harm = alarms.findLast((one) => one !== 'rods fell'),
    power = plant('power'),
    send = (event: string) => controller.triggerGrid(grid.id, event),
    mean = (values: readonly number[]) => values.reduce((sum, one) => sum + one, 0) / values.length,
    moving = depths.some((depth, g) => depth !== wanted[g]),
    /** It shows where it was put; the rods follow at their own pace. */
    slider = (label: string, group: number | undefined) => {
      const to = group === undefined ? (lever ?? mean(wanted)) : wanted[group],
        out = put.value && put.value.group === group ? put.value.out : 1 - to,
        on = group === undefined ? moving : depths[group] !== wanted[group];
      return (
        <label>
          {label} <output>{percent(out)} out</output>
          {on && ' · rods moving'}
          <input
            type='range'
            min='0'
            max='100'
            step='0.5'
            value={100 * out}
            aria-label={label}
            onInput={({ currentTarget }) => {
              const next = Number(currentTarget.value) / 100;
              put.value = { group, out: next };
              send(`rods ${(1 - next).toFixed(3)}${group === undefined ? '' : ` ${group}`}`);
            }}
            onChange={() => (put.value = undefined)}
          />
        </label>
      );
    },
    button = (name: string, event: string, pressed?: boolean, off?: boolean) => (
      <button key={name} type='button' aria-pressed={pressed} disabled={off} onClick={() => send(event)}>
        {name}
      </button>
    ),
    speeds = (
      <>
        <div class='reactor-row' aria-label='Clock'>
          {paces.map((one) => button(clock[one], `pace ${one}`, pace === one, moving && one > paceWithRods))}
        </div>
        {moving && <span>At most 10× while rods move.</span>}
      </>
    ),
    doubles = moment.doubles,
    eye = plantEye('core', view),
    move = (group: number, depth: number) =>
      send(`rods ${Math.max(0, Math.min(1, depth)).toFixed(3)} ${group}`);
  return (
    <>
      {hand &&
        !stand &&
        grips.map(({ x, z }, group) => {
          const up = (depth: number): Place => [x, fuel.top + 0.4 + (1 - depth) * long, z],
            at = solidShown(eye, up(depths[group])),
            to = solidShown(eye, up(wanted[group])),
            name = groupName(group);
          return (
            <Fragment key={group}>
              {Math.abs(to.y - at.y) > 3 && (
                <u class='reactor-goes' style={{ left: `${to.x}px`, top: `${to.y}px` }} />
              )}
              <div
                class='reactor-rod'
                data-reactor-rod={group}
                title={`${name}: draw it up or down`}
                role='slider'
                tabIndex={0}
                aria-label={`${name}, in the picture`}
                aria-orientation='vertical'
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(100 * (1 - depths[group]))}
                aria-valuetext={`${percent(1 - depths[group])} out`}
                style={{ left: `${at.x}px`, top: `${at.y}px` }}
                onKeyDown={(event) => {
                  const by = { ArrowUp: -0.02, ArrowDown: 0.02 }[event.key];
                  if (by) {
                    event.preventDefault();
                    event.stopPropagation();
                    move(group, wanted[group] + by);
                  }
                }}
                onPointerDown={(event) => {
                  if (event.button || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
                    return;
                  }
                  event.stopPropagation();
                  if (event.isPrimary) {
                    event.currentTarget.setPointerCapture(event.pointerId);
                    grab.current = { y: event.clientY, depth: depths[group] };
                  }
                }}
                onPointerMove={(event) => {
                  if (grab.current && event.currentTarget.hasPointerCapture(event.pointerId)) {
                    event.stopPropagation();
                    move(group, grab.current.depth + (event.clientY - grab.current.y) / at.each / long);
                  }
                }}
                onLostPointerCapture={() => (grab.current = undefined)}
              >
                <i />
              </div>
            </Fragment>
          );
        })}
      <div
        class='reactor-state'
        data-reactor-state={dropped ? 'dropped' : moment.game.state}
        data-reactor-time={plant('time').toFixed(1)}
        onPointerDown={(event) => event.stopPropagation()}
        // The open panel scrolls; the wheel does not zoom the stage from here.
        onWheel={(event) => event.stopPropagation()}
      >
        <strong>{task(moment)}</strong>
        {dropped && dropped !== 'hand' && <span class='reactor-alarm'>Rods dropped: {fell[dropped]}</span>}
        {harm && <span class='reactor-alarm'>{alarmed[harm]}</span>}
        <span>
          Reactor <output data-reactor-power={power.toFixed(3)}>{percent(power)}</output>
        </span>
        <div class='reactor-gauge'>
          <i style={{ width: `${(100 * Math.min(most, power)) / most}%` }} />
          {guarded && <u style={{ left: `${(100 * trips) / most}%` }} />}
        </div>
        <span>
          City{' '}
          <output>
            {whole(plant('supplied'))} of {whole(plant('wanted'))} MW
          </output>
        </span>
        {slider('All rods', undefined)}
        {play === 'evening' ? (
          moment.game.state === 'open' && <div class='reactor-row'>{button('Evening begins', 'dusk')}</div>
        ) : (
          <>
            <div class='reactor-row'>
              {play === 'pumps' &&
                button(pumps ? 'Stop the pumps' : 'Start the pumps', `pumps ${Number(!pumps)}`)}
              {play === 'cooling' &&
                (water ? button('Cut the current', 'blackout') : button('Restore feed water', 'water 1'))}
            </div>
            {speeds}
          </>
        )}
        <div class='reactor-row'>
          {(['At the core', 'Whole plant'] as const).map((name, value) => (
            <button
              key={name}
              type='button'
              aria-pressed={stand === value}
              onClick={() =>
                void controller
                  .edit(
                    [{ kind: 'patch-grid-parameter', target: grid.id, parameter: 'plant', value }],
                    `reactor-${grid.id}-plant`,
                  )
                  .catch(() => {
                    // The controller reports edit refusal with the rest of the scene's errors.
                  })
              }
            >
              {name}
            </button>
          ))}
        </div>
        <details>
          <summary>More</summary>
          {Array.from({ length: rodGroups }, (_, group) => slider(groupName(group), group))}
          <div class='reactor-row'>
            {button('Protection', `guarded ${Number(!guarded)}`, guarded)}
            {button('Pumps', `pumps ${Number(!pumps)}`, pumps)}
            {button('Feed water', `water ${Number(!water)}`, water)}
          </div>
          {play === 'evening' && speeds}
          <dl>
            <dt>Time of the reactor</dt>
            <dd>{(plant('time') / 3600).toFixed(2)} h</dd>
            <dt>Heat of fission products</dt>
            <dd>{(plant('decay') * plantLaw.heat).toFixed(0)} MW</dd>
            <dt>Power doubles or halves in</dt>
            <dd>{doubles === undefined ? '–' : `${Math.abs(doubles)} s ${doubles < 0 ? 'down' : 'up'}`}</dd>
            <dt>Hottest cladding</dt>
            <dd>{whole(moment.hottest)} °C</dd>
            <dt>Damaged boxes</dt>
            <dd>{moment.damaged}</dd>
            <dt>Water into and out of the core</dt>
            <dd>
              {whole(plant('cold'))} / {whole(plant('hot'))} °C
            </dd>
            <dt>Flow round the loop</dt>
            <dd>{percent(plant('flow'))}</dd>
            <dt>Steam</dt>
            <dd>{plant('pressure').toFixed(0)} bar</dd>
            <dt>Turbine</dt>
            <dd>{whole(plant('speed') * plantLaw.turns)} rpm</dd>
            <dt>Heat to the river</dt>
            <dd>{whole(plant('river'))} MW</dd>
          </dl>
          <span>Balance of the reaction, % (0: steady)</span>
          <dl>
            {(
              [
                ['Fuel to spare', balance.reserve],
                ['Rods', balance.rods],
                ['Hot fuel', balance.fuel],
                ['Warm water', balance.water],
                ['Steam', balance.steam],
                ['Xenon', balance.xenon],
                ['Sum', balance.all],
              ] as const
            ).map(([name, value]) => (
              <Fragment key={name}>
                <dt>{name}</dt>
                <dd>{value ?? '–'}</dd>
              </Fragment>
            ))}
          </dl>
        </details>
      </div>
    </>
  );
}
