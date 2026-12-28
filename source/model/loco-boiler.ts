import { boilingAt, steamDensity, steamHeat, steamMachine, waterHeat } from './steam-engine';

/**
 * The boiler of a small locomotive and the fire under it. How fast coal burns, water boils and steam leaves is as in a
 * real one; the stores are set far smaller than a real one's (water, coal alight and the heat in them), so that a hill of
 * a few hundred metres empties them. Grate and walls are those of the Hungarian class 375: 1.85 and 103 m².
 */
export const locoBoiler = {
  /** m²: the grate, whose glow the firebox takes. */
  grate: 1.85,
  /** Set: kg of water with the glass empty and full, m that the glass is high and that the firebox lies behind the middle. */
  empty: 500,
  full: 720,
  glass: 0.25,
  behind: 1.8,
  /** bar at which the safety valve lifts and shuts, and kg a second that it lets out. */
  safety: 13,
  reseats: 12.7,
  blows: 1,
  /** kg a second that the injector takes in, and bar that it needs. */
  injects: 0.9,
  needs: 3,
  /** °C at which the lead plug in the firebox's top melts, and kg a second that it lets out. */
  melts: 327,
  leaks: 6,
  /** Set: J/(m² K) of the dry firebox top, 10 mm of copper. */
  crown: 3.4e4,
  /** J from a kilogram of coal, and kg of air that it gets: a good third more than it needs. */
  coal: 3e7,
  air: 15.4,
  /** kg on a shovel; set: seconds until it glows, J/kg that its burning gas gives by then beyond what dries it. */
  shovel: 4,
  kindles: 8,
  gives: 6e5,
  /** Set: kg of coal alight that leave no holes for cold air, and at which the air has a hard way through. */
  covers: 20,
  chokes: 130,
  /** Set: J/K of the bricks and bars beside the coal. */
  bricks: 4.5e4,
  /** Set: W/K from the smoke to the tubes at a kilogram a second: 95 m² of them. */
  tubes: 2300,
  /** kg/s of air for the root of a pascal; set so that a kilogram of exhaust draws about 2.4 of air, and the fire then boils as much again. */
  draws: 0.1,
  /** Set: Pa of the warm chimney alone, m² over which the jets spread, and N of the blower's. */
  chimney: 6,
  spreads: 0.25,
  blower: 40,
  /** kg/s that the blower takes. */
  blowerTakes: 0.08,
  /** kg/s that the whistle takes at each bar: Napier's rule for a slit of 1.5 cm² (set). */
  whistle: 0.022,
} as const;

/** What the fireman's hands do: 0 to 1 each. */
export type FiremanHands = { damper: number; blower: number; injector: number; whistle: number };

export function createLocoBoiler(start: { bar: number; level: number; bed: number; fire: number }) {
  const its = locoBoiler,
    state = {
      bar: start.bar,
      /** kg. */
      water: its.empty + start.level * (its.full - its.empty),
      /** °C of the coal and of the firebox's top. */
      fire: start.fire,
      crown: boilingAt(start.bar),
      /** kg alight, and just thrown on. */
      bed: start.bed,
      fresh: 0,
      plug: false,
      blows: false,
      /** kg a second: air through the fire, coal burnt, out of the safety valve and into the boiler. */
      draught: 0,
      burns: 0,
      safety: 0,
      injector: 0,
      /** W into the water. */
      heat: 0,
    },
    /** kg burnt, thrown on, boiled away and put in; J into the water and out with what left it. */
    sums = { burnt: 0, thrown: 0, steam: 0, fed: 0, heat: 0, lost: 0 };

  /** In the glass, 0 to 1, and above the firebox's top on this slope: the water stays level while the engine tilts. */
  const level = () => (state.water - its.empty) / (its.full - its.empty),
    covered = (slope: number) => level() + (slope * its.behind) / its.glass;

  /** Runs for so many seconds, while `steam` and `water` kg leave it through the throttle and a jet of `blast` N goes up the chimney. */
  function run(
    seconds: number,
    hands: FiremanHands,
    drawn: { steam: number; water: number },
    blast: number,
    slope: number,
  ) {
    const boils = boilingAt(state.bar),
      hot = waterHeat(boils),
      pulls = its.chimney + (blast + hands.blower * its.blower) / its.spreads,
      air =
        (its.draws * (0.05 + 0.95 * hands.damper) * Math.sqrt(pulls)) /
        Math.sqrt(1 + (state.bed + state.fresh) / its.chokes),
      whole = 1 - Math.exp(-state.bed / its.covers),
      // Below a dull red nothing burns.
      glows = Math.max(0, Math.min(1, (state.fire - 500) / 300)),
      burns = (air / its.air) * whole * glows,
      gas = air + burns,
      radiant = 0.8 * 5.67e-8 * its.grate * whole * ((state.fire + 273) ** 4 - (boils + 273) ** 4),
      // The faster the smoke, the better it brushes the tubes, and the less of its heat it leaves there.
      tubes = gas * 1150 * (state.fire - boils) * (1 - Math.exp(-(its.tubes * gas ** 0.8) / (gas * 1150))),
      kindled = Math.min(state.fresh, (state.fresh / its.kindles) * seconds),
      holds = its.bricks + 1000 * (state.bed + state.fresh),
      drowns = state.plug ? 0.4 * holds * Math.max(0, state.fire - 100) : 0,
      warms =
        burns * its.coal -
        gas * 1150 * (state.fire - 15) -
        radiant -
        drowns -
        (kindled / seconds) * (1000 * (state.fire - 15) - its.gives);
    state.fire = Math.max(boils, state.fire + (warms * seconds) / holds);
    state.fresh -= kindled;
    state.bed = Math.max(0, state.bed + kindled - burns * seconds);
    state.draught = air;
    state.burns = burns;

    state.heat = Math.max(0, radiant) + tubes;
    state.blows = state.bar > (state.blows ? its.reseats : its.safety);
    state.safety = state.blows ? its.blows : 0;
    state.injector = state.bar > its.needs ? hands.injector * its.injects : 0;
    const steam =
        drawn.steam +
        (state.safety + hands.blower * its.blowerTakes + hands.whistle * its.whistle * (state.bar - 1.013)) *
          seconds,
      water = drawn.water + (state.plug && state.bar > 1.02 ? its.leaks * seconds : 0),
      fed = state.injector * seconds,
      into = state.heat * seconds,
      // The injector's own steam comes back with the water that it warms.
      out = steam * (steamHeat(state.bar) - hot) + fed * (hot - waterHeat(steamMachine.feed)),
      steep = (boilingAt(state.bar * 1.001) - boils) / (0.001 * state.bar);
    state.bar = Math.max(1.013, state.bar + (into - out) / (state.water * 4400) / steep);
    state.water = Math.max(50, state.water + fed - steam - water);
    if (covered(slope) > 0 && !state.plug) {
      state.crown += (boils - state.crown) * Math.min(1, seconds);
    } else {
      state.crown += (Math.max(0, radiant) / its.grate / its.crown) * seconds;
      state.plug ||= state.crown > its.melts;
    }
    sums.burnt += burns * seconds;
    sums.steam += steam + water;
    sums.fed += fed;
    sums.heat += into;
    sums.lost += out;
  }
  return {
    state,
    sums,
    level,
    covered,
    run,
    stoke() {
      state.fresh += its.shovel;
      sums.thrown += its.shovel;
    },
  };
}

/**
 * The pipe from the cylinders to the chimney: steam comes in puffs and leaves through the blast nozzle. The jet's push
 * draws the air through the fire (G. Zeuner, Das Locomotiven-Blasrohr, 1863).
 */
export const blastPipe = {
  /** Set: m³ of the pipe, m² of a nozzle 110 mm across. */
  volume: 0.1,
  nozzle: Math.PI * 0.055 ** 2,
} as const;
export function createBlastPipe() {
  const pipe = { bar: 1.013, puff: 0, blast: 0 };
  return {
    pipe,
    /** `came` kg have come in during so many seconds. */
    run(seconds: number, came: number) {
      const { volume, nozzle } = blastPipe,
        over = Math.max(0, pipe.bar - 1.013) * 1e5,
        density = steamDensity(pipe.bar),
        // Slow enough for the steam to keep its density, up to a pressure that it never reaches here.
        speed = Math.sqrt((2 * over) / density),
        held = density * volume + came,
        out = Math.min(nozzle * density * speed * seconds, 0.5 * held);
      pipe.puff = out / seconds;
      pipe.blast = pipe.puff * speed;
      pipe.bar = Math.max(1.013, ((1.694 * (held - out)) / volume) ** (16 / 15));
    },
  };
}
