import { turnCrank, type Crank } from './engine-crank';
import { createBlastPipe, createLocoBoiler } from './loco-boiler';
import { createLocoCrew, type LocoHands, type LocoSight } from './loco-crew';
import { createLocoGauges } from './loco-gauges';
import { createSteamCylinder, soaks, type SteamSetup } from './steam-engine';

/**
 * A small steam locomotive with a train on a hill. Sizes as of the Hungarian class 375.5 of 1907 and after, a 2-6-2 tank
 * engine: cylinders 410 by 600 mm, driving wheels 1.18 m, 12 bar, 52.8 t, of which 30.8 on the six driven wheels
 * (de.wikipedia.org, MÁV-Baureihe 375). Ours has slide valves and no superheater; the real one had piston valves and one. Both cylinders are calculated
 * in full (steam-engine.ts), a quarter turn apart.
 */
export const locomotive = {
  /** The connecting rod goes to the rear one of the three driven axles. */
  size: { bore: 0.41, stroke: 0.6, rodTakes: (0.07 / 0.41) ** 2, rod: 2.8 },
  /** m. */
  wheel: 0.59,
  /** kg of the engine, of that on the driven wheels, and set: of each of the three carriages. */
  weight: 52800,
  driven: 30800,
  carriage: 19000,
  /** m from the front to the middle of the engine and of each carriage. */
  vehicles: [5.5, 16.5, 27, 37.5],
  /** Set: kg m² of six wheels, axles and rods; kg that go to and fro on each side. */
  inertia: 830,
  slides: 220,
  rings: 900,
  bearings: 500,
  sticks: 1.5,
  /**
   * N/kg that the train rolls with: 1.3 + 29/w + 0.045 v pounds a ton for w tons on an axle and v miles an hour, and the
   * air on 10 m² (W. J. Davis, 1926), for the engine and for the carriages.
   */
  rolls: [0.0186, 0.0215],
  rollsFaster: 0.0005,
  air: 6,
  /** Set: N/kg that the blocks hold with, on the engine's driven wheels and on the carriages'. */
  blocks: [1, 0.8],
  /** Set: how wide each cylinder cock is, in cell faces. */
  cocks: 0.15,
} as const;

/** What the slope adds up to from the start of the track. */
const area = (x: number, [a, b, c, d]: readonly number[]) => {
  const rise = Math.max(0, Math.min(x, b) - a),
    fall = Math.max(0, Math.min(x, d) - c);
  return rise ** 2 / (2 * (b - a)) + Math.max(0, Math.min(x, c) - b) + fall - fall ** 2 / (2 * (d - c));
};
const up = [35, 70, 370, 415] as const,
  down = [435, 470, 760, 820] as const;
/** The track: level, up 4.5 in 100, over the top, down again and level, and then the same once more. m from the start. */
export const locoHill = {
  length: 860,
  /** The train waits here, at the foot of the climb. */
  start: 70,
  /** Where it is highest. */
  top: 425,
  steepest: 0.045,
  /** Where the slope is: from, steepest from and to, to. */
  up,
  down,
  /** The down side is as high as the up side. */
  evens: area(860, up) / area(860, down),
} as const;
const bump = (x: number, [a, b, c, d]: readonly number[]) =>
    Math.max(0, Math.min(1, (x - a) / (b - a), (d - x) / (d - c))),
  along = (place: number) => ((place % locoHill.length) + locoHill.length) % locoHill.length;
/** Rise per metre, and m above the valley. */
export const slopeAt = (place: number) =>
  locoHill.steepest * (bump(along(place), up) - locoHill.evens * bump(along(place), down));
export const heightAt = (place: number) =>
  locoHill.steepest * (area(along(place), up) - locoHill.evens * area(along(place), down));

/**
 * The grip of wheels on rails: it falls the faster they slip (O. Polach, Creep forces in simulations of traction vehicles
 * running on adhesion limit, Wear 258, 2005, eq. 9 and 11). Where sand lies as he measured it on dry rail under a GM SD45X
 * at 16 to 32 km/h (his table 1). Dew keeps the shape and lowers it (K. Six and others, Tribology International, 2016:
 * peaks near 0.2, down to 0.06 at much slip); how far is set.
 */
export const railGrip = {
  dew: { firm: 0.68, slides: 0.14, most: 0.28, falls: 0.4, by: 0.6 },
  sand: { firm: 0.68, slides: 0.14, most: 0.4, falls: 0.44, by: 0.6 },
  /** By Hertz and Kalker for a wheel of 0.59 m under 51 kN: how steeply the grip grows with the creep, times its most. */
  steep: 137,
  /** Set: m/s below which slip counts as if at this speed. */
  slow: 1,
} as const;
/** N along the rail for a weight in N, while the rims run `slip` m/s faster than a train at this speed. */
export function gripAt(weight: number, slip: number, speed: number, sand: number) {
  const { dew, sand: sanded, steep, slow } = railGrip,
    w = Math.abs(slip),
    creep = w / Math.max(slow, Math.abs(speed)),
    of = ({ firm, slides, most, falls, by }: Record<keyof typeof dew, number>) => {
      const rubs = most * ((1 - falls) * Math.exp(-by * w) + falls),
        e = (steep / rubs) * creep;
      return ((2 * rubs) / Math.PI) * ((firm * e) / (1 + (firm * e) ** 2) + Math.atan(slides * e));
    };
  return Math.sign(slip) * weight * ((1 - sand) * of(dew) + sand * of(sanded));
}

/** The most that the rails can bear at this speed, N: the top of that curve. */
export const gripLimit = (weight: number, speed: number, sand: number) =>
  Math.max(...Array.from({ length: 40 }, (_, k) => gripAt(weight, 0.03 * (k + 1), speed, sand)));

export type LocoSetup = SteamSetup &
  Readonly<{ step: number; bar: number; level: number; bed: number; fire: number }>;
/** Steam whose sound is eight times too slow: at 13 km/h the engine then pulls a seventh to a fifth less than with twice to three times faster sound, on hardly another amount of steam for its work. */
export const usualLocoSetup: LocoSetup = {
  fineness: 2,
  sound: 60,
  /** Short enough for 34 radians a second, which the train reaches unbraked down the hill: 8.8e-5 is not. */
  step: 4.4e-4 / 6,
  walls: true,
  slips: true,
  angle: 0.6,
  bar: 12.6,
  level: 0.5,
  bed: 28,
  fire: 1120,
};

export function createLocomotive(setup: LocoSetup = usualLocoSetup) {
  const its = locomotive,
    hands: LocoHands = {
      throttle: 0,
      lever: 1,
      brake: 0,
      sand: 0,
      drains: 0,
      damper: 1,
      blower: 0,
      injector: 0,
      whistle: 0,
    },
    /** What the player has in hand; the crew does the rest once it `goes`. */
    mine = new Set<keyof LocoHands | 'coal'>(),
    crew = createLocoCrew(),
    cylinders = [0, 1].map((k) =>
      createSteamCylinder({ ...setup, angle: setup.angle + (k * Math.PI) / 2 }, its.size, hands.lever),
    ),
    crank: Crank = {
      angle: setup.angle,
      speed: 0,
      radius: its.size.stroke / 2,
      rod: its.size.rod,
      inertia: its.inertia,
      slides: its.slides,
      rings: its.rings,
      bearings: its.bearings,
      sticks: its.sticks,
    },
    boiler = createLocoBoiler(setup),
    { pipe, run: puff } = createBlastPipe(),
    { gauges, indicator, read } = createLocoGauges(),
    mass = its.weight + 3 * its.carriage,
    weight = 9.81 * its.driven,
    train = {
      goes: false,
      speed: 0,
      place: locoHill.start as number,
      gone: 0,
      lever: hands.lever as number,
      pull: 0,
      wet: 0,
    },
    /** Seconds; J: of the steam, at the rail, rubbed away in the engine; kg of steam out of the boiler into the chests. */
    sums = { time: 0, work: 0, pulled: 0, rubbed: 0, steam: 0 };
  /** Mean slope under the train, by weight. */
  const slope = () =>
      its.vehicles.reduce(
        (sum, x, k) => sum + (k ? its.carriage : its.weight) * slopeAt(train.place - x),
        0,
      ) / mass,
    slip = () => crank.speed * its.wheel - train.speed,
    see = (): LocoSight => ({
      time: sums.time,
      speed: train.speed,
      slip: slip(),
      slope: slope(),
      ahead: slopeAt(train.place + 25),
      gone: train.gone,
      bar: boiler.state.bar,
      level: boiler.level(),
      coal: boiler.state.bed + boiler.state.fresh,
      draught: boiler.state.draught,
      wet: train.wet,
    });

  /** What moves slowly: crew, metal, pipe, fire, boiler and train, after `impulse` N s at the rail. */
  function settle(seconds: number, before: readonly { steam: number; out: number }[], impulse: number) {
    if (train.goes) {
      const sight = see(),
        does = crew.drive(seconds, sight);
      if (crew.fire(seconds, does, sight) && !mine.has('coal')) {
        boiler.stoke();
      }
      for (const key of Object.keys(does) as (keyof LocoHands)[]) {
        if (!mine.has(key)) {
          hands[key] = does[key]!;
        }
      }
    }
    // Above a full glass the steam takes water along, the more the higher it stands.
    const over = Math.max(0, boiler.level() - 0.95) * 4,
      took = cylinders.map(({ sums: now }, k) => now.steam - before[k].steam),
      steam = hands.throttle > 0 ? took.reduce((a, b) => a + b, 0) : 0,
      water = Math.min(2, over) * steam;
    sums.steam += steam;
    let blown = 0;
    cylinders.forEach((cylinder) => {
      cylinder.rest(seconds, crank.speed, pipe.bar);
      blown += cylinder.wash(water / 2, seconds, hands.drains);
    });
    train.wet += (blown / seconds - train.wet) * Math.min(1, seconds / 0.3);
    puff(
      seconds,
      cylinders.reduce((sum, { sums: now }, k) => sum + now.out + now.slipped - before[k].out, 0),
    );
    boiler.run(seconds, hands, { steam, water }, pipe.blast, slopeAt(train.place - its.vehicles[0]));
    const { speed } = train,
      rolls =
        its.weight * its.rolls[0] +
        3 * its.carriage * its.rolls[1] +
        mass * its.rollsFaster * Math.abs(speed) +
        its.air * speed * speed,
      holds = rolls + hands.brake * 3 * its.carriage * its.blocks[1],
      pushes = impulse / seconds - mass * 9.81 * slope(),
      // What only holds stops the train and never turns it round.
      free = speed + (pushes / mass) * seconds,
      most = (holds / mass) * seconds;
    train.speed = Math.sign(free) * Math.max(0, Math.abs(free) - most);
    train.pull = impulse / seconds;
    train.place = along(train.place + train.speed * seconds);
    train.gone += train.speed * seconds;
    sums.pulled += impulse * train.speed;
    const [near] = cylinders,
      { lap, cell } = near.layout;
    read(seconds, {
      angle: crank.angle,
      valve: near.valveAt(crank.angle, train.lever) * cell,
      lap: lap * cell,
      size: its.size,
      sides: () => [near.sideOf(0).pressure, near.sideOf(1).pressure],
      bar: boiler.state.bar,
      chest: near.chest(),
      work: cylinders.reduce((sum, { sums: now }) => sum + now.work, 0),
      steam: sums.steam,
      water: boiler.sums.steam,
      coal: boiler.sums.burnt,
      pull: train.pull,
      limit: gripLimit(weight, speed, hands.sand),
      speed,
      slip: slip(),
    });
  }

  /** N on the pistons in the last step: the crank feels them in the next, so that the chip can turn it beside the gas (fields/steam-gas.wgsl). */
  let forces = [0, 0];
  function run(seconds: number, each?: () => void) {
    const steps = Math.round(seconds / setup.step / soaks);
    for (let n = 0; n < steps; n++) {
      const before = cylinders.map(({ sums: now }) => ({ steam: now.steam, out: now.out + now.slipped }));
      let impulse = 0;
      // With the throttle shut the pistons would empty the chest: a small valve lets outside air in, here as steam.
      const inlets = cylinders.map((cylinder) =>
        cylinder.chest() < 1.013 && hands.throttle < 0.02
          ? { pressure: 1.013, open: 1 }
          : { pressure: boiler.state.bar, open: hands.throttle },
      );
      for (let k = 0; k < soaks; k++) {
        const dt = setup.step;
        train.lever += Math.max(-2 * dt, Math.min(2 * dt, hands.lever - train.lever));
        crank.angle += crank.speed * dt;
        const pushes = cylinders.map((cylinder, side) => {
            cylinder.gas.pace();
            return cylinder.step(
              dt,
              crank.angle + (side * Math.PI) / 2,
              train.lever,
              inlets[side],
              pipe.bar,
              hands.drains * its.cocks,
            );
          }),
          grips = gripAt(weight, slip(), train.speed, hands.sand);
        impulse += grips * dt;
        sums.rubbed += turnCrank(
          crank,
          forces,
          grips * its.wheel,
          dt,
          hands.brake * its.driven * its.blocks[0] * its.wheel,
        );
        forces = pushes;
      }
      settle(soaks * setup.step, before, impulse);
      if (!Number.isFinite(crank.speed)) {
        throw Error('The steam ran away');
      }
      sums.time += soaks * setup.step;
      each?.();
    }
  }
  return {
    setup,
    hands,
    mine,
    crew,
    cylinders,
    crank,
    boiler,
    pipe,
    train,
    sums,
    gauges,
    indicator,
    slip,
    slope,
    see,
    run,
  };
}
