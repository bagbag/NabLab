import type { ChipMallet } from '../runtime/mallet-chip';
import { pistonAt } from './engine-crank';
import { locoSizes } from './loco-sizes';
import {
  beatStep,
  malletStep,
  malletBeats,
  malletHeight,
  malletHill,
  malletTop,
  type MalletSetup,
  usualMalletSetup,
} from './mallet';
import { malletBoiler } from './mallet-boiler';
import type { MalletHands } from './mallet-crew';
import { railGrip } from './rail-grip';
import { boilingAt, steamHeat, waterHeat } from './steam-facts';
import {
  ownCoal,
  steamHands,
  steamNames,
  steamReading,
  steamTasks,
  steamTaskOf,
  steamTimetable,
  type SteamName,
  type SteamRecord,
  type SteamState,
} from './steam-scene';
import { looks, saturated } from './steam-state';
import { steamFrame } from './steam-view';

/**
 * The Mallet as the scene runs it: the card's settings in, and out of it one block of numbers for picture and instruments,
 * the steam along its way, and what the tasks need. The engine answers a picture late (runtime/mallet-chip.ts).
 */
type Params = Readonly<Record<string, number>>;
/** Where the picture shows steam, each with `samples` places along it: a pipe the way the steam goes, a chest and what is under it from the end away from the wheels, a cylinder from its cover to the piston. */
export const steamStrips = [
  'dry',
  'loops',
  'live',
  'receiver',
  'exhaust',
  'rear_chest',
  'front_chest',
  'rear_under',
  'front_under',
  'rear_head',
  'rear_crank',
  'front_head',
  'front_crank',
] as const;
export const samples = 16;
/** Metal that the temperature view shows: the bores of both near cylinders from the end away from the wheels, then both faces of each piston. */
export const metalWords = 2 * samples + 4;
/** Moments of the exhaust that make one puff of the picture's ring, how many it holds, and s of one. */
export const puffs = { beats: 11, count: 256, every: 11 * beatStep * malletStep } as const;
/** What the player has to hold for a best to count. */
const drivers = ['ownThrottle', 'ownLever', 'ownBrake', 'ownSand'] as const;
/** kg that one press throws on: some four shovels. */
export const coalThrow = 15;
/**
 * m/s, about, above which the drawn mist over the water falls behind the steam, and m after which its pattern comes round:
 * the noise of fields/field-steam.wgsl does so at every whole number of them.
 */
const keeps = 0.8,
  round = 64;
/**
 * m that the drawn mist goes when the steam goes `step` m while `shown` s pass before the eye: true while slow, and about
 * 4 m a second when the steam makes 100. Doubling a fast flow always adds the same.
 */
export const drawnWay = (step: number, shown: number) => keeps * shown * Math.asinh(step / (keeps * shown));
/** m² of the steam's way over the water to the dome, set, for the drift that is drawn there. */
const overWater = 1.4;
/** Scene seconds between two looks at the instruments: several in each beat. */
const lookSeconds = 0.05;
/** The air pump, set: s for a stroke while it works and while it only makes up for leaks, s in which each blows, and s of work
 * for all brakes filled once. */
export const airPump = { works: 0.9, idles: 5, blows: 0.4, refills: 12 };
/** The injector's overflow, set: kg a second of steam as it starts, s until it has caught the water, and s shut that empty it. */
const overflow = { much: 0.015, lasts: 1.5, empties: 8 };

export function createSteamRun(params: Params, start: (setup: MalletSetup) => ChipMallet) {
  const task = steamTaskOf(params.task),
    engine = start({ ...usualMalletSetup, place: task?.from ?? malletHill.start, wagons: params.wagons }),
    { hands, mine, steamed, cranks, boiler, train, sums, marks, beats, opens, openings } = engine,
    { line, pipes, cylinders } = steamed,
    machine = new Float32Array(steamNames.length + boiler.waves.length),
    at = Object.fromEntries(steamNames.map((name, k) => [name, k])) as Record<SteamName, number>,
    seen = new Float32Array(4 * samples * steamStrips.length),
    metal = new Float32Array(2 * metalWords),
    ring = new Float32Array(4 * puffs.count),
    shown = [
      pipes.dry,
      pipes.loops,
      pipes.live,
      pipes.receiver,
      pipes.exhaust,
      cylinders[0].chest,
      cylinders[2].chest,
      cylinders[0].under,
      cylinders[2].under,
      ...cylinders[0].rooms,
      ...cylinders[2].rooms,
    ],
    /** m/s of the steam in each pipe, without the swings; kg that had passed each opening. */
    paces = new Float64Array(shown.indexOf(cylinders[0].chest)),
    through = new Float64Array(openings.length),
    /** kg of steam that had left the boiler, what of it boils up of itself, and the drift over the water. */
    drum = { steam: boiler.sums.steam, flashes: 0, drifts: 0 },
    /** bar, °C and dry part of the slices of one pipe. */
    slices = new Float32Array(3 * line.pressure.length),
    pushes = [0, 0],
    book = {
      top: { time: 0, burnt: 0, steam: 0 },
      gone: 0,
      still: 0,
      stuck: 0,
      stood: 0,
      aided: 0,
      wagons: params.wagons,
      back: 0,
    },
    record: SteamRecord = {
      spent: 0,
      refills: 0,
      arrived: 0,
      gone: 0,
      fastest: 0,
      rails: params.rain,
      sand: params.task === steamTimetable.task ? steamTimetable.sand : undefined,
      slipped: 0,
      blown: 0,
      boosted: 0,
      pushed: 0,
      long: 0,
    },
    /** Brakes filled at the last look, how often all of them still lack air, s since the pump's last stroke began, and since the injector ran; s that it still spills. */
    helps = { filled: 0, lacks: 0, stroke: airPump.idles / 2, shut: overflow.empties, spills: 0 },
    was = { time: 0, waited: 0, push: 0, puffed: 0, blown: 0, let: 0, air: 0, beats: 0, looked: -Infinity };
  /** Where the engine is with each answer, as `machine` and `seen`: for all that moves. `state` is for the eye that reads. */
  const moment = { time: 0, place: train.place };
  let asked: Params | undefined, state: SteamState;

  function take(next: Params) {
    if (next === asked) {
      return;
    }
    asked = next;
    mine.clear();
    const hold = (key: keyof MalletHands, value: number) => {
      mine.add(key);
      hands[key] = value;
    };
    for (const { key, own } of steamHands) {
      if (!next[own]) {
        continue;
      }
      if (key === 'sand') {
        hold('sandRear', next.sand & 1);
        hold('sandFront', next.sand >> 1);
      } else {
        hold(key, next[key]);
      }
    }
    if (next[ownCoal]) {
      hold('stoker', next.stoker);
    }
    hold('front', next.front);
    train.wagons = next.wagons;
    train.bare = next.rain ? railGrip.bare.wet : railGrip.bare.dry;
  }

  /** On the run the sand comes to an end, whoever lets it out. */
  function sands(seconds: number) {
    if (record.sand === undefined) {
      return;
    }
    record.sand = Math.max(0, record.sand - (hands.sandRear + hands.sandFront) * seconds);
    if (!record.sand) {
      for (const key of ['sandRear', 'sandFront'] as const) {
        mine.add(key);
        hands[key] = 0;
      }
    }
  }

  /** kg in a pipe. */
  function holds(pipe: number) {
    const { first, now } = line.pipes[pipe];
    let sum = 0;
    for (let i = first; i < first + now; i++) {
      sum += line.mass[i];
    }
    return sum;
  }
  /**
   * How fast the steam goes in each pipe, by what has passed: the mean of what came in and what left, over the kg that a
   * metre of it holds. `seconds` of the engine's time went by, `waited` before the eye.
   */
  function carry(seconds: number, waited: number) {
    const passed = openings.map((_, k) => line.flows[k].mass - through[k]);
    passed.forEach((kilograms, k) => (through[k] += kilograms));
    // Shut in, the steam swings to and fro five times a second: the eye gets what goes through, not each swing.
    const follows = 1 - Math.exp(-waited / 0.8);
    for (let k = 0; k < paces.length; k++) {
      let net = 0;
      openings.forEach(({ from, to }, n) => {
        net += 'pipe' in from && from.pipe === shown[k] ? passed[n] / 2 : 0;
        net += 'pipe' in to && to.pipe === shown[k] ? passed[n] / 2 : 0;
      });
      paces[k] += ((net * line.pipes[shown[k]].long) / holds(shown[k]) / seconds - paces[k]) * follows;
    }
  }

  /** What the water gives off, over about half a second, and how far the steam over it has gone to the dome. */
  function boils(seconds: number, waited: number) {
    const { bar, heat } = boiler.state,
      leaves = (boiler.sums.steam - drum.steam) / seconds,
      // What the heat alone boils off.
      heated = heat / (steamHeat(bar) - waterHeat(boilingAt(bar))),
      drawn = (line.flows[opens.regulator].mass - through[opens.regulator]) / saturated(bar * 1e5).density;
    drum.steam = boiler.sums.steam;
    drum.flashes += (Math.max(0, leaves - heated) - drum.flashes) * (1 - Math.exp(-seconds / 0.5));
    drum.drifts = (((drum.drifts + drawnWay(drawn / overWater, waited)) % round) + round) % round;
  }

  /**
   * Steam along one strip, smoothly from the middle of each slice to the next one's, and in the fourth number of the first
   * place the kg in the whole strip, of the second place the m/s of a pipe's steam.
   */
  function strip(k: number) {
    const { first, now, slice, long } = line.pipes[shown[k]],
      kilograms = holds(shown[k]),
      middle = (n: number) => (n < now - 1 ? (n + 0.5) * slice : 0.5 * ((now - 1) * slice + long));
    for (let n = 0; n < now; n++) {
      const { celsius, dry } = looks(line.density[first + n], line.pressure[first + n]);
      slices[3 * n] = line.pressure[first + n] / 1e5;
      slices[3 * n + 1] = celsius;
      slices[3 * n + 2] = dry;
    }
    for (let j = 0, n = 0; j < samples; j++) {
      const x = ((j + 0.5) / samples) * long;
      while (n < now - 2 && x > middle(n + 1)) {
        n++;
      }
      const next = Math.min(now - 1, n + 1),
        t = next === n ? 0 : Math.max(0, Math.min(1, (x - middle(n)) / (middle(next) - middle(n)))),
        to = 4 * (k * samples + j);
      for (let c = 0; c < 3; c++) {
        seen[to + c] = slices[3 * n + c] + t * (slices[3 * next + c] - slices[3 * n + c]);
      }
      seen[to + 3] = j === 1 && k < paces.length ? paces[k] : kilograms;
    }
  }
  function iron(unit: number) {
    const { rings, covers } = cylinders[2 * unit];
    for (let j = 0; j < samples; j++) {
      metal[2 * (unit * samples + j)] = rings[Math.floor(((j + 0.5) / samples) * rings.length)].celsius[0];
    }
    covers.forEach(([, piston], side) => (metal[2 * (2 * samples + 2 * unit + side)] = piston.celsius[0]));
  }

  /** What left the nozzle since the last picture: into the ring of puffs, and the strongest moment of the last turn. */
  function blows(seconds: number) {
    // Rolling with the regulator shut the pistons draw air in, which leaves with the steam but does not turn white.
    const aired = opens.air.reduce((sum, k) => sum + line.flows[k].mass, 0),
      blown = line.flows[opens.nozzle].mass,
      full = line.pipes.reduce((sum, _, k) => sum + (k === pipes.dry || k === pipes.loops ? 0 : holds(k)), 0);
    was.air = Math.min(
      full,
      Math.max(0, was.air + aired - was.let - (Math.max(0, blown - was.blown) * was.air) / full),
    );
    was.let = aired;
    was.blown = blown;
    const steam = 1 - was.air / full;
    for (; was.beats < beats.count; was.beats++) {
      was.puffed += beats.of[3 * (was.beats % malletBeats)] / puffs.beats;
      if (was.beats % puffs.beats === puffs.beats - 1) {
        const n = Math.floor(was.beats / puffs.beats) % puffs.count,
          late = Math.min(seconds, (beats.count - 1 - was.beats) * beatStep * malletStep);
        ring.set(
          [
            Math.max(0, was.puffed) * steam,
            beats.of[3 * (was.beats % malletBeats) + 1],
            boiler.state.fresh,
            train.place - train.speed * late,
          ],
          4 * n,
        );
        // The steam in the exhaust pipe swings: what the nozzle draws back in comes out again before any new steam does.
        was.puffed = Math.min(0, was.puffed);
      }
    }
    const turning = Math.max(...cranks.map(({ speed }) => Math.abs(speed))),
      last = Math.min(
        malletBeats,
        beats.count,
        Math.ceil((2 * Math.PI) / Math.max(1, turning) / (beatStep * malletStep)),
      );
    let most = 0;
    for (let k = 1; k <= last; k++) {
      most = Math.max(most, beats.of[3 * ((beats.count - k) % malletBeats)]);
    }
    return most;
  }

  function note(seconds: number, now: ReturnType<typeof engine.read>) {
    const { top } = book;
    book.wagons = Math.min(book.wagons, train.wagons);
    book.back = Math.max(book.back, book.gone - now.gone);
    book.gone = Math.max(book.gone, now.gone);
    if (!top.time && now.gone >= (task?.run ?? malletTop(train.wagons) - malletHill.start)) {
      Object.assign(top, { time: now.time, burnt: boiler.sums.burnt, steam: boiler.sums.steam });
    }
    book.still = now.speed ? 0 : book.still + seconds;
    book.stuck = Math.abs(now.speed) < 0.02 && hands.throttle > 0.5 ? book.stuck + seconds : 0;
    if (
      !book.stood &&
      book.still >= steamTasks.stop.stands &&
      now.gone >= malletHill.length - steamTasks.stop.near
    ) {
      book.stood = now.gone;
    }
    if (!drivers.every((own) => asked![own])) {
      book.aided = 1;
    }
    if (!record.arrived) {
      keep(seconds, now);
    }
  }

  /** The run to the next stop, until it stands there. */
  function keep(seconds: number, { time, gone, speed, slips, slope }: ReturnType<typeof engine.read>) {
    const { near, stands, slip, fast } = steamTimetable,
      steams = hands.throttle > 0.1,
      refills = boiler.owes();
    record.refills = refills;
    record.spent = Math.max(0, boiler.sums.burnt + refills);
    record.gone = gone;
    record.fastest = slope < -0.004 ? Math.max(record.fastest, speed) : record.fastest;
    record.slipped += Math.max(...slips.map(Math.abs)) > slip ? seconds : 0;
    record.blown += boiler.state.safety * seconds;
    record.boosted += hands.boost && steams ? seconds : 0;
    record.pushed += steams && book.top.time && gone < malletHill.length - near ? seconds : 0;
    record.long += steams && speed > fast && Math.abs(hands.lever) > 0.7 ? seconds : 0;
    if (record.rails !== +(train.bare === railGrip.bare.wet)) {
      record.rails = undefined;
    }
    if (book.still >= stands && Math.abs(gone - malletHill.length) <= near) {
      record.arrived = time;
    }
  }

  /** How far the air pump's stroke is, s, and what the injector's overflow lets go, kg a second. */
  function aside(seconds: number) {
    const filled = train.brakes[1],
      goes = boiler.state.bar > 3,
      every = helps.lacks ? airPump.works : airPump.idles;
    // The air that a release lets go has to be pumped once more.
    helps.lacks = Math.max(
      0,
      helps.lacks + Math.max(0, helps.filled - filled) - (goes ? seconds / airPump.refills : 0),
    );
    helps.filled = filled;
    helps.stroke = goes ? helps.stroke + seconds : airPump.idles / 2;
    if (helps.stroke >= every) {
      helps.stroke = 0;
    }
    helps.spills =
      hands.injector && helps.shut >= overflow.empties ? overflow.lasts : Math.max(0, helps.spills - seconds);
    helps.shut = hands.injector ? 0 : helps.shut + seconds;
    return {
      pump_stroke: helps.stroke,
      overflow_blows: (overflow.much * helps.spills) / overflow.lasts,
    };
  }

  /** Writes everything down as it is now, after steps or at the start. */
  function tell() {
    const seconds = sums.time - was.time,
      now = engine.read(),
      { state: fire, sums: burnt } = boiler,
      { ends, rooms, rates } = now;
    was.time = sums.time;
    if (seconds) {
      note(seconds, now);
      // Nothing was waited where only the last answer is written down. `boils` first: it reads what `carry` moves on.
      boils(seconds, was.waited || seconds);
      carry(seconds, was.waited || seconds);
      was.waited = 0;
    }
    const blown = cylinders.flatMap(({ opens: own }) =>
      [0, 1].map((side) => Math.max(0, rates[own.drains[side]]) + rates[own.reliefs[side]]),
    );
    for (let u = 0; u < 2; u++) {
      pushes[u] += (engine.push(u) / 1000 - pushes[u]) * Math.min(1, seconds / 0.3);
    }
    const indicated = (now.powers[0] + now.powers[1]) / 1000,
      heat = (now.coal * malletBoiler.coal) / 1000,
      [rearPull, frontPull] = now.pulls,
      strongest = blows(seconds),
      values: Record<SteamName, number> = {
        rear_angle: now.angles[0],
        front_angle: now.angles[1],
        rear_turning: now.turning[0],
        front_turning: now.turning[1],
        rear_gear: now.levers[0],
        front_gear: now.levers[1],
        speed: now.speed,
        place: now.place,
        slope: now.slope,
        height: malletHeight(now.place),
        wagons: now.wagons,
        bare: train.bare,
        throttle: hands.throttle,
        lever: hands.lever,
        brake: hands.brake,
        sand: hands.sandRear + 2 * hands.sandFront,
        boost: hands.boost,
        drains: hands.drains,
        damper: hands.damper,
        blower: hands.blower,
        injector: hands.injector,
        whistle: hands.whistle,
        stoker: hands.stoker,
        simple: +now.simple,
        bar: fire.bar,
        boiler_celsius: boilingAt(fire.bar),
        level: now.level,
        water: now.water,
        covered: fire.covered,
        crown: fire.crown,
        plug: +fire.plug,
        fire: fire.fire,
        bed: fire.bed,
        fresh: fire.fresh,
        warms: fire.heat / 1000,
        flashes: drum.flashes,
        drifts: drum.drifts,
        draught: fire.draught,
        burns: fire.burns,
        smoke: fire.smoke,
        blast: seconds ? (line.flows[opens.nozzle].push - was.push) / seconds : 0,
        puff: rates[opens.nozzle],
        puff_celsius: rooms.celsius[6],
        puff_dry: rooms.dry[6],
        strongest,
        safety: fire.safety,
        rear_head_blows: blown[0],
        rear_crank_blows: blown[1],
        rear_far_head_blows: blown[2],
        rear_far_crank_blows: blown[3],
        front_head_blows: blown[4],
        front_crank_blows: blown[5],
        front_far_head_blows: blown[6],
        front_far_crank_blows: blown[7],
        ...aside(seconds),
        wet: now.wet,
        feeds: fire.injector,
        live_bar: rooms.bar[5],
        live_celsius: rooms.celsius[5],
        rear_chest_bar: rooms.bar[0],
        rear_chest_celsius: rooms.celsius[0],
        receiver_bar: rooms.bar[4],
        receiver_celsius: rooms.celsius[4],
        front_chest_bar: rooms.bar[2],
        front_chest_celsius: rooms.celsius[2],
        pipe: rooms.bar[6],
        rear_head: ends.bar[0],
        rear_crank: ends.bar[1],
        rear_far_head: ends.bar[2],
        rear_far_crank: ends.bar[3],
        front_head: ends.bar[4],
        front_crank: ends.bar[5],
        front_far_head: ends.bar[6],
        front_far_crank: ends.bar[7],
        rear_head_celsius: ends.celsius[0],
        rear_crank_celsius: ends.celsius[1],
        cut_off: (now.cutOffs[0][0] + now.cutOffs[0][1]) / 2,
        rear_pull: rearPull / 1000,
        front_pull: frontPull / 1000,
        rear_push: pushes[0],
        front_push: pushes[1],
        rear_limit: now.limits[0] / 1000,
        front_limit: now.limits[1] / 1000,
        asks: engine.see().asks / 1000,
        stuck: book.stuck,
        rear_slip: now.slips[0],
        front_slip: now.slips[1],
        indicated,
        coal_use: 3600 * now.coal,
        efficiency: heat > 1 ? Math.max(0, indicated / heat) : 0,
        time: now.time,
        gone: now.gone,
        burnt: burnt.burnt,
        thrown: burnt.thrown,
        boiled: burnt.steam,
        top_time: book.top.time,
        top_burnt: book.top.burnt,
        top_boiled: book.top.steam,
        rolled_back: book.back,
        stood: book.stood,
        aided: book.aided,
        wagons_least: book.wagons,
        head: (Math.floor(beats.count / puffs.beats) + puffs.count - 1) % puffs.count,
        mark: (beats.count % puffs.beats) * beatStep * malletStep,
      };
    was.push = line.flows[opens.nozzle].push;
    Object.assign(moment, { time: sums.time, place: train.place });
    for (const name of steamNames) {
      machine[at[name]] = values[name];
    }
    machine.set(boiler.waves, steamNames.length);
    for (let k = 0; k < shown.length; k++) {
      strip(k);
    }
    iron(0);
    iron(1);
    if (!state || sums.time - was.looked >= lookSeconds || state.goes !== train.goes) {
      was.looked = sums.time;
      state = {
        reading: steamReading(machine),
        indicators: marks.map((one) => one.slice()),
        record: { ...record },
        goes: train.goes,
      };
    }
  }

  take(params);
  tell();
  return {
    engine,
    /** `steamNames`, then m of the boiler's water over its mean in each of its cells. */
    machine,
    seen,
    metal,
    ring,
    moment,
    /** What the instruments show: some twenty times a second. */
    get state() {
      return state;
    },
    go() {
      train.goes = true;
      state = { ...state, goes: true };
    },
    coal() {
      boiler.state.fresh += coalThrow;
      boiler.sums.thrown += coalThrow;
    },
    /** `shows`: s that pass before the eye meanwhile, other than `seconds` in slow or fast motion. */
    run(next: Params, seconds: number, shows = seconds) {
      was.waited += shows;
      take(next);
      sands(train.goes ? seconds : 0);
      engine.run(seconds);
      if (sums.time > was.time) {
        tell();
      }
    },
    /** bar at each node of the field: the near high pressure cylinder with its chest, rows from the top; 0 in the metal. */
    nodes(to: Float32Array) {
      const { wide, high } = steamFrame,
        { stroke, piston, clearance } = locoSizes,
        end = 0.5 * (stroke + piston) + clearance,
        goes = 0.5 * stroke - pistonAt(cranks[0], cranks[0].angle),
        cell = stroke / 48,
        value = (name: (typeof steamStrips)[number], share: number) =>
          seen[
            4 *
              (steamStrips.indexOf(name) * samples +
                Math.max(0, Math.min(samples - 1, Math.floor(share * samples))))
          ];
      for (let i = 0; i < wide; i++) {
        const x = (wide / 2 - 0.5 - i) * cell,
          [head, crank] = [goes + piston / 2, goes - piston / 2],
          bore =
            Math.abs(x) > end || (x < head && x > crank)
              ? 0
              : x > goes
                ? value('rear_head', (end - x) / (end - head))
                : value('rear_crank', (x + end) / (crank + end)),
          chest = value('rear_chest', 0.5 - x / (2 * locoSizes.valve.chest));
        for (let j = 0; j < high; j++) {
          const row = high - 1 - j;
          to[j * wide + i] = row < 16 ? bore : row < 18 ? 0 : chest;
        }
      }
      return to;
    },
  };
}
export type SteamRun = ReturnType<typeof createSteamRun>;
