import type { Look } from '../looks';
import type { GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { malletHill } from './mallet';
import type { MalletHands } from './mallet-crew';
import { scalarObjectDefaults } from './scalar-document';
import { steamFrame } from './steam-view';

/**
 * What the engine tells of itself (model/steam-run.ts), one number each in this order: `Machine` in the picture's shaders,
 * `reading` for the instruments. `rear_` is the high pressure unit, `front_` the low pressure one; in each cylinder `head` is
 * the end away from the wheels, `crank` the other one.
 */
export const steamNames = [
  // Radians of each unit's near crank (0 with its piston furthest from the wheels) and a second, where its lever is on its way;
  // m/s, m of the line, rise a metre, m above the valley.
  'rear_angle',
  'front_angle',
  'rear_turning',
  'front_turning',
  'rear_gear',
  'front_gear',
  'speed',
  'place',
  'slope',
  'height',
  'wagons',
  // The most that a newton on the bare rail grips with: dry or in rain (model/rail-grip.ts).
  'bare',
  // What the hands hold, the crew's or one's own: 0 to 1, the lever -1 to 1; sand 1 rear, 2 front, 3 both.
  'throttle',
  'lever',
  'brake',
  'sand',
  'boost',
  'drains',
  'damper',
  'blower',
  'injector',
  'whistle',
  'stoker',
  // 1 while the front unit gets live steam: in boost, and at every start until the rear's exhaust has filled the receiver.
  'simple',
  // Boiler and fire: bar, °C, part of the glass, m above the rail, m of water over the firebox's top and its °C, 0 or 1, °C,
  // kg alight and just thrown on, kW into the water.
  'bar',
  'boiler_celsius',
  'level',
  'water',
  'covered',
  'crown',
  'plug',
  'fire',
  'bed',
  'fresh',
  'warms',
  // Only drawn from these: kg a second of steam that leaves beyond what that heat boils off, as the water gives it up of
  // itself where the pressure falls; m that the mist over the water has drifted to the dome.
  'flashes',
  'drifts',
  // kg a second of air through the fire and of coal burnt, °C in the smokebox, N of the jet up the chimney.
  'draught',
  'burns',
  'smoke',
  'blast',
  // At the nozzle: kg a second, °C, the part of it that is no mist, and the most kg a second of the last turn.
  'puff',
  'puff_celsius',
  'puff_dry',
  'strongest',
  // kg a second: safety valves, what each end of the cylinders blows through its cock and relief valve, water out of the
  // cocks, water in.
  'safety',
  'rear_head_blows',
  'rear_crank_blows',
  'rear_far_head_blows',
  'rear_far_crank_blows',
  'front_head_blows',
  'front_crank_blows',
  'front_far_head_blows',
  'front_far_crank_blows',
  // s since the air pump's last stroke began, and what the injector's overflow lets go, kg a second.
  'pump_stroke',
  'overflow_blows',
  'wet',
  'feeds',
  // bar and °C on the steam's way, bar in the exhaust pipe, and bar at both ends of all cylinders.
  'live_bar',
  'live_celsius',
  'rear_chest_bar',
  'rear_chest_celsius',
  'receiver_bar',
  'receiver_celsius',
  'front_chest_bar',
  'front_chest_celsius',
  'pipe',
  'rear_head',
  'rear_crank',
  'rear_far_head',
  'rear_far_crank',
  'front_head',
  'front_crank',
  'front_far_head',
  'front_far_crank',
  'rear_head_celsius',
  'rear_crank_celsius',
  // Part of the stroke where the rear's steam was last shut off; kN at the rail, what the pistons push with there and what it
  // can bear; m/s that the rims run faster than the train.
  'cut_off',
  'rear_pull',
  'front_pull',
  'rear_push',
  'front_push',
  'rear_limit',
  'front_limit',
  // kN that hill and rolling ask, and s that it has stood though steam is on.
  'asks',
  'stuck',
  'rear_slip',
  'front_slip',
  // kW on the pistons, kg of coal an hour, part of its heat that becomes work.
  'indicated',
  'coal_use',
  'efficiency',
  // Since the start: s, m, kg of coal burnt and thrown on, kg of water that left the boiler.
  'time',
  'gone',
  'burnt',
  'thrown',
  'boiled',
  // For the tasks: s, kg of coal and of water when the goal was reached; m that it rolled back at most, m gone where it first
  // stood near the mark after one round, 1 once the crew has had a hand in the driving, the fewest wagons so far.
  'top_time',
  'top_burnt',
  'top_boiled',
  'rolled_back',
  'stood',
  'aided',
  'wagons_least',
  // Where the ring of puffs was written last, and s since then.
  'head',
  'mark',
] as const;
export type SteamName = (typeof steamNames)[number];
export type SteamReading = Readonly<Record<SteamName, number>>;
/** How the run to the next stop goes; once the train has stood there it stays as it is. */
export type SteamRecord = {
  /** kg of coal: burnt, with what fills the boiler up again, and that alone; no one gets round on the steam it began with. */
  spent: number;
  refills: number;
  /** s when it had stood at the mark, 0 before; m that it has gone; m/s at most downhill; 1 on wet rails, nothing once they changed. */
  arrived: number;
  gone: number;
  fastest: number;
  rails: number | undefined;
  /** s that the sand still lasts under one unit's wheels; nothing where it never ends. */
  sand: number | undefined;
  /** s with wheels slipping, kg of steam out of the safety valves; s with boost, with steam on after the top, and with a long lever at speed. */
  slipped: number;
  blown: number;
  boosted: number;
  pushed: number;
  long: number;
};
/** The numbers, and for the rear and the front unit bar on both sides of the near piston at each mark of a turn (`malletMarks`), 0 where there is none yet. */
export type SteamState = Readonly<{
  reading: SteamReading;
  indicators: readonly Float32Array[];
  record: SteamRecord;
  /** It has set off: till then all stands. */
  goes: boolean;
}>;
export const steamReading = (machine: ArrayLike<number>) =>
  Object.fromEntries(steamNames.map((name, k) => [name, machine[k]])) as SteamReading;

/** Everything that is done by hand on the engine but for the coal; `turns` where it is on or off. */
export const steamHands = [
  { key: 'throttle', own: 'ownThrottle', label: 'Steam', from: 0, turns: false },
  { key: 'lever', own: 'ownLever', label: 'Valve lever', from: -1, turns: false },
  { key: 'brake', own: 'ownBrake', label: 'Brake', from: 0, turns: false },
  { key: 'boost', own: 'ownBoost', label: 'Boost', from: 0, turns: true },
  { key: 'sand', own: 'ownSand', label: 'Sand', from: 0, turns: false },
  { key: 'drains', own: 'ownDrains', label: 'Cylinder cocks', from: 0, turns: true },
  { key: 'damper', own: 'ownDamper', label: 'Air to the fire', from: 0, turns: false },
  { key: 'blower', own: 'ownBlower', label: 'Blower', from: 0, turns: true },
  { key: 'injector', own: 'ownInjector', label: 'Water in', from: 0, turns: true },
  { key: 'whistle', own: 'ownWhistle', label: 'Whistle', from: 0, turns: true },
] as const satisfies readonly {
  key: keyof MalletHands | 'sand';
  own: string;
  label: string;
  from: number;
  turns: boolean;
}[];
/** How the driver's controls stand for a start: most of the steam and a push for most of each stroke. */
export const steamSetOff = { throttle: 0.8, lever: 0.9, front: 0, brake: 0, boost: 0, sand: 0 } as const;
/** Whether the player feeds the coal. */
export const ownCoal = 'ownCoal';
/** kN that it starts against with boost, wherever its cranks stand: 8 wagons on the steepest ask 384, 9 ask 415 and never start. */
const starts = 400;
/** What matters now, in one line; the first that holds. */
export function steamAdvice(reading: SteamReading, sandLeft?: number) {
  const {
      plug,
      water,
      asks,
      stuck,
      boost,
      rear_push,
      front_push,
      rear_slip,
      front_slip,
      sand,
      bar,
      bed,
      fresh,
      top_time,
      top_burnt,
      top_boiled,
    } = reading,
    front = Math.abs(front_slip) > Math.abs(rear_slip);
  if (plug) {
    return 'The firebox ran dry and its lead plug melted. Press Again.';
  }
  // The mean height: in the glass it swings as the train climbs, tops the hill and brakes.
  if (water < 3.7) {
    return 'Water low: open Water in.';
  }
  if (Math.abs(front ? front_slip : rear_slip) > 0.9) {
    return `The ${front ? 'front' : 'rear'} wheels slip: less steam${(sand >> +front) & 1 ? '' : sandLeft === 0 ? ', the sand is out' : ', or sand'}.`;
  }
  if (stuck > 4 && boost && rear_push + front_push < asks) {
    return asks > starts
      ? 'Too heavy to start here: take a run-up or fewer wagons.'
      : 'The cranks stand badly: keep the steam on, or let it roll back a little and try again.';
  }
  if (bed + fresh < 120) {
    return 'The fire is thin: feed coal.';
  }
  if (bar < 10) {
    return 'Pressure low: more fire, less steam.';
  }
  if (top_time > 0) {
    return `Top reached after ${top_time.toFixed(0)} s with ${top_burnt.toFixed(0)} kg of coal and ${top_boiled.toFixed(0)} kg of water.`;
  }
  return undefined;
}

/** What would help now: more pull where it crawls uphill under steam, sand where wheels slip on a bare rail. */
export function steamHints(
  { slope, speed, throttle, boost, time, sand, rear_slip, front_slip }: SteamReading,
  sandLeft?: number,
) {
  const hints = new Set<keyof MalletHands | 'sand' | 'coal'>();
  if (time > 4 && slope > 0.004 && Math.abs(speed) < 2 && throttle > 0.5 && !boost) {
    hints.add('boost');
  }
  if (
    sandLeft !== 0 &&
    [rear_slip, front_slip].some((slip, u) => Math.abs(slip) > 0.9 && !((sand >> u) & 1))
  ) {
    hints.add('sand');
  }
  return hints as ReadonlySet<string>;
}

/**
 * The tasks: how many wagons hang on; s to be over the top in; m of the line where it stands on the slope at the start, m
 * that it must get up from there and may roll back; m before the station's mark from where a stop counts after one round, and
 * s that the train must stand for it.
 */
export const steamTasks = {
  hill: { wagons: 6 },
  coal: { wagons: 5, within: 110 },
  slope: { wagons: 8, from: 330, run: 30, back: 2 },
  stop: { near: 80, stands: 1 },
} as const;
/**
 * The run: once round to the next stop on time, for the least coal. All set: s that the sand lasts under one unit's wheels;
 * m from the mark at most, and s that it stands there; m/s allowed downhill; m/s of slip and of speed that the finish sheet
 * counts from.
 */
export const steamTimetable = {
  task: 5,
  sand: 90,
  near: 10,
  stands: 1,
  limit: 40 / 3.6,
  slip: 0.9,
  fast: 5,
  /** s for a train of so many wagons, and the part of it until the top. */
  top: 0.55,
  due: (wagons: number) => 150 + 10 * wagons,
} as const;
/** Of a task that does not begin in the station: m of the line where it does, and m to go. */
export const steamTaskOf = (task: number) => (task === 3 ? steamTasks.slope : undefined);
export type SteamTaskResult = Readonly<{
  /** How it stands, in one line. */
  line: string;
  /** Once it is done: the smaller the better. */
  score?: number;
}>;
/** Task 1 to 4 as the engine's numbers have it, or nothing for 0. */
export function steamTask(task: number, reading: SteamReading): SteamTaskResult | undefined {
  const { hill, coal, slope } = steamTasks,
    { time, gone, top_time, top_burnt, burnt, stood, rolled_back, wagons_least } = reading,
    again = 'Try again.',
    asks = [0, hill.wagons, coal.wagons, slope.wagons, 0][task],
    done = top_time > 0;
  if (wagons_least < asks) {
    return { line: `This needs ${asks} wagons. ${again}` };
  }
  if (task === 1) {
    return done
      ? { line: `Over the top with ${asks} wagons in ${top_time.toFixed(0)} s.`, score: top_time }
      : { line: `Over the top with ${asks} wagons: ${time.toFixed(0)} s.` };
  }
  if (task === 2) {
    if ((top_time || time) > coal.within) {
      return { line: `Over the top: not within ${coal.within} s. ${again}` };
    }
    return done
      ? {
          line: `Over the top in ${top_time.toFixed(0)} s on ${top_burnt.toFixed(1)} kg of coal.`,
          score: top_burnt,
        }
      : {
          line: `Over the top: ${(coal.within - time).toFixed(0)} s left, ${burnt.toFixed(1)} kg of coal burnt.`,
        };
  }
  if (task === 3) {
    if (rolled_back > slope.back) {
      return { line: `Start on the slope: it rolled back. ${again}` };
    }
    return done
      ? { line: `${slope.run} m up the slope in ${top_time.toFixed(0)} s.`, score: top_time }
      : { line: `Start on the slope: ${Math.max(0, slope.run - gone).toFixed(0)} m to go.` };
  }
  if (task === 4) {
    const short = malletHill.length - (stood || gone),
      where = `${Math.abs(short).toFixed(stood ? 1 : 0)} m ${short < 0 ? 'past' : 'short of'} the mark`;
    return stood > 0
      ? { line: `Stopped ${where}.`, score: Math.abs(short) }
      : {
          line:
            short < 0
              ? `Stop at the mark: you are ${where}.`
              : `Stop at the mark: ${short.toFixed(0)} m to go, once round.`,
        };
  }
  return undefined;
}

export const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
/** How the run stands, or how it went: `ok` for each thing that counts, and the score in kg of coal if all of them hold. */
export function steamRunResult({ time, wagons_least, aided }: SteamReading, record: SteamRecord) {
  const { due, limit } = steamTimetable,
    { arrived, gone, fastest, rails, spent } = record,
    late = (arrived || time) - due(wagons_least),
    kept = { time: late <= 0, limit: fastest <= limit + 0.3, alone: !aided && rails !== undefined };
  return {
    late,
    kept,
    /** m past the mark, below 0 short of it. */
    off: gone - malletHill.length,
    score: arrived && kept.time && kept.limit && kept.alone ? spent : undefined,
  };
}
/** The run on its way, in one line: what comes next, and when it is due. */
export function steamRunLine(reading: SteamReading, record: SteamRecord) {
  const { due, top, near } = steamTimetable,
    { top_time, wagons_least } = reading,
    { off } = steamRunResult(reading, record);
  if (off > near) {
    return `${off.toFixed(0)} m past the mark: stop, lever back, and reverse to it.`;
  }
  if (off > -150) {
    return off < 0
      ? `Stop at the mark: ${(-off).toFixed(0)} m to go.`
      : `Stop now: ${off.toFixed(0)} m past the mark.`;
  }
  return top_time
    ? `Station due at ${clock(due(wagons_least))}, at most ${(3.6 * steamTimetable.limit).toFixed(0)} km/h downhill.`
    : `Top due at ${clock(top * due(wagons_least))}, station at ${clock(due(wagons_least))}.`;
}
/** What would have saved most, in one line. */
export function steamRunTip(reading: SteamReading, record: SteamRecord) {
  const { kept, late } = steamRunResult(reading, record),
    { slipped, blown, boosted, pushed, long, sand } = record;
  if (!kept.limit) {
    return 'Shut the steam before the top and brake early: the hill does the rest.';
  }
  if (slipped > 6) {
    return sand
      ? 'The wheels slipped a lot: sand under them, or less steam, saves coal and time.'
      : 'The sand ran out: keep it for the climb, and only under the wheels that slip.';
  }
  if (!kept.time) {
    return late > 30
      ? 'Take the hill with a run-up: more steam before it, a longer lever on it.'
      : 'A little more steam before the hill makes up for it.';
  }
  if (boosted > 5) {
    return 'Boost uses the steam only once: keep it for when it crawls.';
  }
  if (pushed > 8) {
    return 'Shut the steam at the top: from there it rolls to the station by itself.';
  }
  if (long > 15) {
    return 'Once it runs, bring the valve lever nearer the middle: the steam then works for longer.';
  }
  if (blown > 40) {
    return 'The safety valves blew: less air to the fire when the pressure is high.';
  }
  return 'Well driven. Can you take one more wagon?';
}

export const steamSceneCatalogue = [
  {
    id: 'steam-train',
    name: 'Steam locomotive',
    group: 'Machines',
    description:
      'A compound Mallet of 1949, cut open, takes coal wagons over a hill. The rear cylinders use the steam first, the front ones use it once more. Fire, boiler, steam, valve gear, wheels and rails are calculated while you drive.',
    tryThis: 'Set off. Can you stop at the station on time, on little coal?',
    // No card: its controls are the desk's (app/steam-desk.tsx).
  },
] as const;
export type SteamSceneId = (typeof steamSceneCatalogue)[number]['id'];

export function steamSceneParts(id: SteamSceneId): Readonly<{ grid: GridFieldObject; look: Look }> {
  const definition = defaultGridDefinition('steam');
  return {
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Locomotive',
      appearance: 'steam-train',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...definition,
        // It opens on the run, with the driver's controls in one's own hands.
        params: {
          ...definition.params,
          ...steamSetOff,
          task: steamTimetable.task,
          ownThrottle: 1,
          ownLever: 1,
          ownBrake: 1,
          ownBoost: 1,
          ownSand: 1,
        },
        size: steamFrame.wide,
        extent: { width: 1, height: steamFrame.high / steamFrame.wide },
      },
    },
    look: { layers: [], frame: { objects: 'skins' } },
  };
}
