import { locoSizes } from './loco-sizes';
import { boilingAt, steamHeat, waterHeat } from './steam-facts';

/**
 * The Mallet's boiler and the fire under it, with as much water as the real one. Everything that loco-sizes.ts has is not
 * here. Blast draws air through the coal (G. Zeuner, 1863), the fire's glow and its gas boil the water, by m² of grate and tubes.
 */
const { firebox, boiler: shell, tubes, dome } = locoSizes;
export const malletBoiler = {
  /** kg of water at its usual level, for each m³, and m² of each cell's surface in firebox and barrel by its length. */
  water: 19000,
  dense: 865,
  wide: [1.95, 1.68],
  /** m² that water flows through along the boiler: over and beside the firebox, round its chamber, between the tubes. Set. */
  ways: [0.95, 1.8, 2.4],
  /** Set: how fast sloshing calms, a second. */
  calms: 0.25,
  /** Set: the steam takes water along from where it stands this high under the dome, m, and all it can this much higher; kg for each of steam. */
  lifts: 3.98,
  full: 0.15,
  carries: 0.5,
  safety: 15.5,
  reseats: 15.2,
  /** kg/s: two safety valves, injectors; bar that these need. */
  blows: 5,
  injects: 7,
  /** °C of the water that they put in. */
  feed: 15,
  needs: 3,
  /** Set: J/(m² K) of the dry firebox top, and W/(m² K) that steam takes off it. */
  crown: 3.9e4,
  cools: 400,
  /** °C at which the lead plug in the firebox's top melts, and kg/s that it lets out onto the fire. */
  melts: 327,
  leaks: 6,
  coal: 3e7,
  air: 15.4,
  /** kg/s at most from the stoker; set: s until it glows and J/kg that its gas gives by then. */
  stoker: 1.4,
  kindles: 8,
  gives: 6e5,
  /** Set, kg/m² of grate: alight that leave no holes, and at which the air has a hard way. */
  covers: 11,
  chokes: 70,
  bricks: 1.6e5,
  /** Set: W/K from smoke to all tubes and the loops in them at a kilogram a second, and the part of that for the loops. */
  tubes: 3360,
  loops: 0.22,
  /** Set: kg/s of air for the root of a pascal; Pa of the warm chimney, m² over which the jets spread, N of the blower's and its kg/s. */
  draws: 0.2,
  chimney: 8,
  spreads: 0.35,
  blower: 130,
  blowerTakes: 0.25,
  whistle: 0.032,
  /** Set: the part of the coal's heat that gets into the water, for what it takes to fill the boiler up again. */
  keeps: 0.7,
} as const;

/** 0 to 1 each. */
export type MalletFireHands = {
  damper: number;
  blower: number;
  injector: number;
  whistle: number;
  stoker: number;
};

export const waterCells = 10;
export function createMalletBoiler(start: { bar: number; fire: number; bed: number }) {
  const its = malletBoiler,
    { area: grate } = firebox,
    from = firebox.back,
    each = (tubes.end - from) / waterCells,
    middle = (k: number) => from + (k + 0.5) * each,
    wide = Array.from(
      { length: waterCells },
      (_, k) => its.wide[middle(k) < locoSizes.shell.front ? 0 : 1] * each,
    ),
    surface = wide.reduce((sum, w) => sum + w, 0),
    way = Array.from({ length: waterCells - 1 }, (_, k) => {
      const x = from + (k + 1) * each;
      return its.ways[x < locoSizes.shell.front ? 0 : x < firebox.end ? 1 : 2];
    }),
    crownAt = (x: number) =>
      firebox.crown[0] +
      ((firebox.crown[1] - firebox.crown[0]) * (x - firebox.backTop)) / (firebox.end - firebox.backTop),
    /** m of the water's surface in each cell over its mean, and m³/s forward between them. */
    waves = new Float64Array(waterCells),
    runs = new Float64Array(waterCells - 1),
    under = Math.floor((dome.at - from) / each),
    state = {
      bar: start.bar,
      water: its.water as number,
      fire: start.fire,
      /** °C of the firebox's top, and m of water over its barest place, below 0 where it is dry. */
      crown: boilingAt(start.bar),
      covered: 0.2,
      plug: false,
      bed: start.bed,
      fresh: 0,
      blows: false,
      draught: 0,
      burns: 0,
      safety: 0,
      injector: 0,
      /** W into the water; °C and W/(m² K) round the superheater's loops, °C in the smokebox. */
      heat: 0,
      flue: 700,
      brushes: 10,
      smoke: 350,
      /** kg of water that goes along with each kg of steam. */
      mist: 0,
    },
    sums = { burnt: 0, thrown: 0, steam: 0, fed: 0, heat: 0, lost: 0 };
  let late = 0;
  /** J in the water beyond what the injectors would bring. */
  const stored = () => state.water * (waterHeat(boilingAt(state.bar)) - waterHeat(its.feed)),
    full = stored(),
    /** kg of coal that would bring pressure and water back to where they were at the start; below 0 where there is more now. */
    owes = () => (full - stored()) / (its.keeps * its.coal);
  /** m above the rail at which the water stands on the whole. */
  const mean = () => shell.water + (state.water - its.water) / (its.dense * surface),
    /** 0 to 1 in the glass, at the firebox's back. */
    level = () => (mean() + waves[0] - shell.glass[0]) / (shell.glass[1] - shell.glass[0]);

  /** The surface follows slope and pull like a shallow lake's: `leans` is the slope and what the train gains in g. */
  function slosh(seconds: number, leans: number) {
    for (let k = 0; k < waterCells - 1; k++) {
      runs[k] -= 9.81 * way[k] * ((waves[k + 1] - waves[k]) / each + leans) * seconds;
      runs[k] /= 1 + its.calms * seconds;
    }
    for (let k = 0; k < waterCells; k++) {
      waves[k] += (((runs[k - 1] ?? 0) - (runs[k] ?? 0)) / wide[k]) * seconds;
    }
    state.covered = 9;
    for (let k = 0; k < waterCells && middle(k) < firebox.end; k++) {
      state.covered = Math.min(state.covered, mean() + waves[k] - crownAt(middle(k)));
    }
    state.mist = its.carries * Math.max(0, Math.min(1, (mean() + waves[under] - its.lifts) / its.full));
  }

  /** Runs for so many seconds, while `steam` kg of steam and mist leave through the regulator with `heat` J, the loops take `loops` J from the smoke, and a jet of `blast` N goes up the chimney. */
  function run(
    seconds: number,
    hands: MalletFireHands,
    drawn: { mass: number; heat: number; loops: number },
    blast: number,
    leans: number,
  ) {
    late += seconds;
    if (late > 0.01) {
      slosh(late, leans);
      late = 0;
    }
    const boils = boilingAt(state.bar),
      hot = waterHeat(boils),
      pulls = its.chimney + (blast + hands.blower * its.blower) / its.spreads,
      air =
        (its.draws * (0.05 + 0.95 * hands.damper) * Math.sqrt(pulls)) /
        Math.sqrt(1 + (state.bed + state.fresh) / (its.chokes * grate)),
      whole = 1 - Math.exp(-state.bed / (its.covers * grate)),
      glows = Math.max(0, Math.min(1, (state.fire - 500) / 300)),
      burns = (air / its.air) * whole * glows,
      gas = air + burns,
      radiant = 0.8 * 5.67e-8 * grate * whole * ((state.fire + 273) ** 4 - (boils + 273) ** 4),
      passes = Math.exp(-(its.tubes * gas ** 0.8) / (gas * 1150)),
      taken = gas * 1150 * (state.fire - boils) * (1 - passes),
      kindled = Math.min(state.fresh, (state.fresh / its.kindles) * seconds),
      holds = its.bricks + 1000 * (state.bed + state.fresh),
      drowns = state.plug ? 0.4 * holds * Math.max(0, state.fire - 100) : 0,
      warms =
        burns * its.coal -
        gas * 1150 * (state.fire - 15) -
        radiant -
        drowns -
        (kindled / seconds) * (1000 * (state.fire - 15) - its.gives),
      thrown = hands.stoker * its.stoker * seconds;
    state.fire = Math.max(boils, state.fire + (warms * seconds) / holds);
    state.fresh += thrown - kindled;
    state.bed = Math.max(0, state.bed + kindled - burns * seconds);
    state.draught = air;
    state.burns = burns;
    state.smoke = boils + (state.fire - boils) * passes;
    // Between the hot end and the cold one, as the smoke cools.
    state.flue = 0.5 * (boils + (state.fire - boils) * Math.sqrt(passes) + state.smoke);
    state.brushes = (its.loops * its.tubes * gas ** 0.8) / 88;
    state.heat = Math.max(0, radiant) + Math.max(0, taken - drawn.loops / seconds);
    state.blows = state.bar > (state.blows ? its.reseats : its.safety);
    state.safety = state.blows ? its.blows : 0;
    state.injector = state.bar > its.needs ? hands.injector * its.injects : 0;
    const other =
        (state.safety + hands.blower * its.blowerTakes + hands.whistle * its.whistle * (state.bar - 1.013)) *
        seconds,
      leaks = state.plug && state.bar > 1.02 ? its.leaks * seconds : 0,
      fed = state.injector * seconds,
      into = state.heat * seconds,
      // Each kilogram that goes leaves the water's heat behind less what it takes.
      out =
        drawn.heat -
        drawn.mass * hot +
        other * (steamHeat(state.bar) - hot) +
        fed * (hot - waterHeat(its.feed)),
      steep = (boilingAt(state.bar * 1.001) - boils) / (0.001 * state.bar);
    state.bar = Math.max(1.013, state.bar + (into - out) / (state.water * 4400) / steep);
    state.water = Math.max(5000, state.water + fed - drawn.mass - other - leaks);
    const bare = Math.max(0, Math.min(1, -state.covered / 0.03));
    state.crown += bare
      ? ((bare * Math.max(0, radiant)) / grate / its.crown -
          (its.cools * (state.crown - boils)) / its.crown) *
        seconds
      : (boils - state.crown) * Math.min(1, seconds);
    state.plug ||= state.crown > its.melts;
    sums.burnt += burns * seconds;
    sums.thrown += thrown;
    sums.steam += drawn.mass + other + leaks;
    sums.fed += fed;
    sums.heat += into;
    sums.lost += out;
  }
  return { state, sums, waves, level, mean, owes, run };
}
