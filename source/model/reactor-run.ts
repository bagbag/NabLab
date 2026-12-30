import { decaying, fullSteam, plantLaw } from './power-plant';
import { assemblies, coreLaw, createCore, depthsAt, type Core, type Protection } from './reactor-nodes';
import { reactorState, rodAssemblies, setPlant, stateBoxes, stateHeights } from './reactor-state';

/**
 * The reactor as it is played: four ways to begin, one clock for real time and time lapse, alarms, and how each game ends.
 * All time is the core's own: a second of ours is `pace` of its seconds, and what a busy machine could not work out yet is
 * owed, never dropped.
 */
export const plays = {
  /** The city's evening: the demand climbs from half to all. */
  evening: { fuel: 1, share: 0.5, lever: 0.3833, guarded: true },
  /** Pumps off at full power, without protection. */
  pumps: { fuel: 1, share: 1, lever: 0.0596, guarded: false },
  /** No current for pumps and water after a shutdown. */
  cooling: { fuel: 1, share: 1, lever: 0.0596, guarded: true },
  /** Nearly spent fuel, a shutdown, and xenon; the protection would stop a start with all rods at once. */
  window: { fuel: 0.97, share: 0.25, lever: 0.0721, guarded: false },
} as const;
export type Play = keyof typeof plays;

/** What the user can do; each is told once. */
export type ReactorOrder = Readonly<
  Partial<{
    /** 0 all rods out, 1 all in; or how far in one group is, the last of which only shuts down. */
    lever: number;
    group: readonly [group: number, depth: number];
    drop: true;
    pumps: boolean;
    water: boolean;
    guarded: boolean;
    /** Share of all its lights that the city wants; the evening goes on by itself until this is told. */
    demand: number;
    /** The evening begins. */
    dusk: true;
    /** Seconds of the reactor in one of ours: 1, or a lapse. */
    pace: number;
  }>
>;
export const paces = [1, 10, 60, 300, 3600] as const;
/** So much faster at most while rods move: that is still worked out in steps of a quarter second. */
export const paceWithRods = 10;

export type Alarm = 'rods fell' | 'steam generators dry' | 'fuel bare' | 'cladding fails' | 'fuel melts';
export type ReactorMoment = Readonly<{
  play: Play;
  /** The block that model/reactor-state.ts describes. */
  block: Float32Array<ArrayBuffer>;
  lever: number | undefined;
  /** How far in each group of rods is, and where it is going. */
  depths: readonly number[];
  wanted: readonly number[];
  dropped: false | 'hand' | Protection;
  pumps: boolean;
  water: boolean;
  guarded: boolean;
  pace: number;
  /** All that has happened since the start, in order. */
  alarms: readonly Alarm[];
  /** °C of the hottest cladding, and how many boxes are damaged. */
  hottest: number;
  damaged: number;
  /** Seconds in which the power doubles, or halves below zero; undefined while it stands. */
  doubles: number | undefined;
  /** Percent, rounded to what holds: rods and steam to 0.5, the others to 0.1. Far below balance rods, steam and the sum have no value. */
  balance: Readonly<
    Record<'reserve' | 'fuel' | 'water' | 'xenon', number> &
      Record<'rods' | 'steam' | 'all', number | undefined>
  >;
  game: Readonly<{
    state: 'open' | 'on' | 'won' | 'lost';
    /** Evening: MWh missing. Pumps: percent of power the core fell to by itself. Cooling: minutes without water. Window: hours waited. */
    score: number;
  }>;
}>;

/** Seconds from one step to the next when all is well, the longest when much is owed, and the longest of a lapse. */
const usual = 1 / 30,
  longest = 1 / 4,
  lapseStep = 300,
  mostSteps = 10,
  evening = { from: 0.5, lasts: 90 },
  /** Set: the window is caught when the core is back at its old power in so many seconds after the rods came out. */
  windowLasts = 900,
  full = coreLaw.heights * assemblies.length;
const round = (value: number, to: number) => Number((Math.round(value / to) * to).toFixed(2)) || 0;

export function createReactorRun(play: Play = 'evening') {
  const start = plays[play],
    core: Core = createCore({ yields: coreLaw.yields * start.fuel }),
    alarms: Alarm[] = [];
  let lever: number | undefined = start.lever,
    pumps = true,
    water = true,
    guarded: boolean = start.guarded,
    demand: number = start.share,
    dusk: number | undefined,
    pace = 1,
    going = 1,
    owed = 0,
    rounds = 0,
    state: ReactorMoment['game']['state'] = 'open',
    score = 0,
    /** When the water stopped, the rods fell, and the rods came out again. */
    since: number | undefined,
    pulled: number | undefined;
  core.turn({ guarded, demand });
  core.place(depthsAt(start.lever));
  core.settle(start.share);
  // Xenon of a mean box after long work at full power, which the picture measures against.
  const usualXenon = 2.09e15,
    mean = plantLaw.heat / full,
    prompt = 1 - decaying.reduce((sum, [share]) => sum + share, 0);

  const alarm = (what: Alarm) => {
    if (!alarms.includes(what)) {
      alarms.push(what);
      pace = 1;
    }
  };
  /** Looks what a stretch of so many seconds has brought. */
  function watch(seconds: number): void {
    const { plant, dropped, power, failed, molten, flow } = core.reading;
    rounds += (seconds * flow * coreLaw.flow) / 1000 / plantLaw.loopWater;
    if (dropped && dropped !== 'hand') {
      alarm('rods fell');
    }
    if (plant.boilerWater < 1) {
      alarm('steam generators dry');
    }
    if (core.covered < 1) {
      alarm('fuel bare');
    }
    if (failed) {
      alarm('cladding fails');
    }
    if (molten) {
      alarm('fuel melts');
    }
    if (play === 'evening' && dusk !== undefined && state === 'on') {
      score += (seconds * (plant.wanted - plant.supplied)) / 3600;
      if (core.time - dusk > evening.lasts + 30) {
        state = score < 5 ? 'won' : 'lost';
      }
    } else if (play === 'pumps' && !pumps) {
      score = 100 * power;
      state = failed + molten ? 'lost' : core.time - since! > 300 && !dropped ? 'won' : state;
    } else if (play === 'cooling' && since !== undefined) {
      score = water ? score : (core.time - since) / 60;
      if (failed + molten) {
        state = 'lost';
      } else if (
        water &&
        alarms.includes('steam generators dry') &&
        core.covered === 1 &&
        core.reading.hottestClad < 400
      ) {
        state = 'won';
      }
    } else if (play === 'window' && pulled !== undefined && state === 'on') {
      if (power > start.share) {
        state = 'won';
      } else if (core.time - pulled > windowLasts) {
        state = 'lost';
      }
    }
  }
  return {
    order(what: ReactorOrder): void {
      // A hand still on the lever does not hold falling rods.
      const falls = core.reading.dropped && core.moving;
      if (!falls && (what.lever !== undefined || what.group)) {
        if (what.lever !== undefined) {
          ({ lever } = what);
          core.move(what.lever);
        } else {
          lever = undefined;
          core.move(what.group![1], what.group![0]);
        }
        pace = pace > paceWithRods ? 1 : pace;
        if (play === 'window' && since !== undefined && (what.lever ?? what.group![1]) < 0.5) {
          pulled ??= core.time;
          score = (pulled - since) / 3600;
        }
      }
      if (what.drop) {
        // Only a shutdown from power makes new xenon; one after a failed try waits on.
        if (play === 'window' && (since === undefined || core.reading.power > 0.1)) {
          since = core.time;
        }
        core.drop();
        lever = 1;
        pace = 1;
        if (play === 'window') {
          pulled = undefined;
          state = 'on';
        }
      }
      pumps = what.pumps ?? pumps;
      water = what.water ?? water;
      guarded = what.guarded ?? guarded;
      if ((play === 'cooling' && what.water === false) || (play === 'pumps' && what.pumps === false)) {
        since = core.time;
        state = 'on';
      }
      if (what.demand !== undefined) {
        ({ demand } = what);
        dusk = undefined;
      }
      if (what.dusk) {
        dusk = core.time;
        score = 0;
        state = 'on';
      }
      core.turn({ pumps, fed: water, guarded });
      pace = what.pace ?? pace;
    },
    /**
     * So many seconds of ours. One call takes a few steps only, so that the picture goes on; what it leaves is owed and comes
     * with the next. None is dropped.
     */
    advance(seconds: number): void {
      owed += seconds;
      const before = core.time;
      let paid = 0;
      for (let steps = 0; steps < mostSteps && owed > usual * 0.999; steps++) {
        if (dusk !== undefined) {
          const gone = (core.time - dusk) / evening.lasts;
          demand = evening.from + (1 - evening.from) * Math.max(0, Math.min(1, gone));
        }
        core.turn({ demand });
        // A lapse shows nothing of what moves in seconds.
        pace = core.moving && pace > paceWithRods ? 1 : pace;
        const lapse = pace,
          real = Math.min(owed, longest, Math.max(usual, owed / 3)),
          done =
            lapse === 1
              ? core.advance(real, longest)
              : lapse <= paceWithRods
                ? core.advance(Math.min(owed * lapse, longest), longest)
                : core.advance(owed * lapse, lapseStep, 1);
        owed -= done / lapse;
        paid += done / lapse;
        if (done) {
          watch(done);
        }
      }
      going = paid ? (core.time - before) / paid : going;
    },
    /** Seconds of ours that are still to come. */
    get owed() {
      return owed;
    },
    get moment(): ReactorMoment {
      const { reading } = core,
        { plant, parts, reactivity, period, failed, molten } = reading,
        made = reactorState(),
        { boxes } = made,
        across = assemblies.length;
      for (let k = 0; k < across; k++) {
        for (let n = 0; n < stateHeights; n++) {
          const i = n * across + k,
            to = k * stateHeights + n,
            splits = (prompt * core.power[i]) / mean,
            all = splits + core.decayAt(i) / mean;
          boxes.power[to] = all;
          boxes.glow[to] = all ? splits / all : 0;
          boxes.fuel[to] = core.fuel[i];
          boxes.clad[to] = core.clad[i];
          boxes.steam[to] = core.steam[i];
          boxes.xenon[to] = core.xenon[i] / usualXenon;
          boxes.damage[to] = core.damage[i];
        }
      }
      rodAssemblies.forEach((k, n) => (made.rods[n] = 1 - reading.depths[assemblies[k].group]));
      setPlant(made.block, {
        time: core.time,
        pace: going,
        power: reading.power,
        decay: reading.decay,
        flow: reading.flow,
        rounds,
        covered: core.covered,
        above: Math.max(0, (plant.loopWater - coreLaw.topDry) / (plantLaw.loopWater - coreLaw.topDry)),
        boilers: plant.boilerWater / plantLaw.boilerWater,
        hot: plant.hot,
        cold: plant.cold,
        pressure: plant.pressure,
        steam: plant.steam / fullSteam,
        dumped: plant.dumped / fullSteam,
        speed: plant.speed,
        turned: plant.turned,
        supplied: plant.supplied,
        wanted: plant.wanted,
        river: plant.carriedAway,
      });
      const near = reactivity > -0.03,
        doubles = period * Math.LN2,
        percent = (value: number, to = 0.1) => round(100 * value, to);
      return {
        play,
        block: made.block,
        lever: reading.dropped ? 1 : lever,
        depths: reading.depths,
        wanted: reading.wanted,
        dropped: reading.dropped,
        pumps,
        water,
        guarded,
        pace,
        alarms: [...alarms],
        hottest: reading.hottestClad,
        damaged: failed + molten,
        doubles: Math.abs(doubles) < 300 ? Number(doubles.toPrecision(2)) : undefined,
        balance: {
          reserve: percent(coreLaw.reserve - (1 / start.fuel - 1)),
          rods: near ? percent(parts.rods + (1 / start.fuel - 1), 0.5) : undefined,
          fuel: percent(parts.fuel),
          water: percent(parts.water),
          steam: near ? percent(parts.steam, 0.5) : undefined,
          xenon: percent(parts.xenon),
          all: near ? percent(reactivity, 0.01) : undefined,
        },
        game: { state, score },
      };
    },
    /** For checks. */
    core,
    boxes: stateBoxes,
  };
}
export type ReactorRun = ReturnType<typeof createReactorRun>;
