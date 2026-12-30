import { leverOf, pistonAt } from './engine-crank';
import { nozzle, valveArea, valveLift, woschni } from './engine-gas';

/**
 * A four-stroke diesel with one cylinder of the petrol engine's size, direct injection and no throttle, at the speed it is
 * given. Metres, kilograms, seconds, kelvins and pascals; the crank's angle in radians, 0 at the top where it fires, 4 pi
 * a cycle.
 *
 * All gas has one pressure and one mean temperature. The fuel leaves the nozzle in parcels; each flies, takes in air,
 * boils off its droplets and burns what has both evaporated and found air (Hiroyasu, Kadota and Arai, Bull. JSME 26, 1983).
 * Nothing lights before the delay is over, so what mixed until then burns at once: the diesel's knock. Fuel that waits for
 * air in the flame makes soot, which hot gas with air left burns away again. "Set" marks a value that is chosen, not
 * derived; "tuned" one chosen so that the engine's numbers come out as published ones.
 *
 * Penetration, spread and the two soot rates as given in Lakshminarayanan and Aghav, Modelling Diesel Combustion,
 * Springer 2010 (equations 15.23 and 16.1 to 16.4).
 *
 * Only drawn, not worked out: the jet meeting the bowl's wall (its distance flown just goes on).
 */
export const diesel = {
  bore: 0.096,
  crank: { radius: 0.0345, rod: 0.12 },
  /** In the piston's crown under a flat head; the gap above the crown sets the compression. The petrol engine's domed roof
      is by itself larger than the room left above a diesel's piston. Set. */
  bowl: { volume: 18e-6, across: 0.054 },
  intake: {
    opens: (350 * Math.PI) / 180,
    shuts: (590 * Math.PI) / 180,
    head: 0.039,
    lift: 0.0095,
    flows: 0.7,
  },
  exhaust: {
    opens: (130 * Math.PI) / 180,
    shuts: (372 * Math.PI) / 180,
    head: 0.033,
    lift: 0.009,
    flows: 0.7,
  },
  /** How often the gas turns round the cylinder while the crank turns once (set, usual for direct injection). */
  swirl: 2,
  /** Outside and in the exhaust pipe, Pa; crankcase behind the rings, Pa, and the m² of the gap past them when warm; a
      cold engine, its rings not yet bedded in oil, has `cold` times that (both tuned: where cold starts fail). */
  air: { pressure: 1.013e5, back: 1.06e5 },
  leak: { pressure: 1.013e5, gap: 3e-7, cold: 1.6 },
  /** Holes of the nozzle, m across each, share of the ideal flow; all set, usual for this size. Droplets: their mean size
      at 1000 bar (set), K where they boil, J/kg that takes and J/(kg K) that warms them (diesel fuel, middle of its
      range). */
  nozzle: { holes: 6, across: 1.3e-4, flows: 0.8 },
  fuel: { heat: 4.25e7, air: 14.5, density: 830, drop: 2e-5, boils: 500, latent: 2.5e5, holds: 2000 },
  /** Glow plug: K of its tip, and how far the gas that the jet carries past it gets from its own temperature to the
      tip's (tuned: cold starts). */
  glow: { heat: 1150, share: 0.25 },
  /** Crank degrees in which the gas's swirl and the jet's own turbulence bring the missing air, at 1000 bar (tuned); no
      parcel gets more than `most` times the air it can burn, since the jets do not reach everywhere (tuned). */
  mixing: { degrees: 65, most: 1.5 },
  /** s in which mixed and evaporated fuel burns once lit (tuned: rise of the pressure), and no less than this share of the
      time it took to light, since the places where it lights are that far apart in time (tuned: cranking). The flame
      takes as long to reach its full pace. */
  burns: 4e-4,
  spread: 0.15,
  /** Soot forms from fuel in the flame that has no air yet, and burns away: two Arrhenius rates, their activation
      temperatures from Nishida and Hiroyasu, SAE 890269 (12500 and 14000 cal/mol), their factors tuned. */
  soot: { forms: 32, formsAt: 6290, burns: 100, burnsAt: 7050 },
} as const;

export type DieselHands = {
  /** mg a cycle. */
  fuel: number;
  /** Start of injection, degrees before the top. */
  start: number;
  /** Bar in the rail. */
  injection: number;
  compression: number;
  /** Turns a minute. */
  speed: number;
  /** °C of the engine's coolant and walls, and of the air outside. */
  engine: number;
  air: number;
  glow: boolean;
};
export const dieselStart: DieselHands = {
  fuel: 18,
  start: 10,
  injection: 800,
  compression: 17,
  speed: 2000,
  engine: 90,
  air: 20,
  glow: false,
};
/** For the tests that know the answer: constant gas of ratio 1.4; no heat to the walls; nothing passes valves or rings;
 * the fuel's heat comes in from the top on so that the pressure stays. */
export type DieselIdeal = Readonly<{
  constant?: boolean;
  insulated?: boolean;
  sealed?: boolean;
  isobaric?: boolean;
}>;

/** A share of the injected fuel that left the nozzle together, of all holes at once. */
export type DieselParcel = {
  /** kg of fuel, and of it evaporated and burnt. */
  fuel: number;
  vapor: number;
  burnt: number;
  /** kg of fresh air it has taken in, including what it has used. */
  air: number;
  soot: number;
  /** s since it left, and m it has flown. */
  age: number;
  reach: number;
  /** The droplets' surface by what it was: 1 whole, 0 gone. */
  drop: number;
};

const { PI } = Math,
  cycle = 4 * PI,
  { bore, crank, bowl, fuel, nozzle: holes, mixing, soot, glow } = diesel,
  area = (PI * bore * bore) / 4,
  swept = 2 * crank.radius * area,
  clamp = (value: number, from: number, to: number) => Math.max(from, Math.min(to, value)),
  /** Parcels that one injection is cut into. */
  cuts = 24;

/** Seconds after which diesel fuel in gas of this state lights: Wolfer, VDI-Forschungsheft 392, 1938, measured at 8 to 48
 * bar and 590 to 780 K and used beyond that; constants as in https://scielo.org.za/pdf/rd/v19/09.pdf. */
export const dieselDelay = (heat: number, pressure: number) =>
  0.44e-3 * (pressure / 1e5) ** -1.19 * Math.exp(4650 / heat);

/** J a cycle that rings, bearings and pumps take, by the pressure's peak (Pa): Chen and Flynn, SAE 650733; constants set. */
export function dieselFriction(speed: number, peak: number) {
  const piston = (4 * crank.radius * speed) / 60;
  return (0.4e5 + 0.005 * peak + 0.09e5 * piston + 90 * piston * piston) * swept;
}

/** Metres between the piston's crown at its top and the head. */
export const dieselGap = (compression: number) => (swept / (compression - 1) - bowl.volume) / area;

export type DieselEngine = ReturnType<typeof createDieselEngine>;
export function createDieselEngine(asked: Partial<DieselHands> = {}, ideal: DieselIdeal = {}) {
  const hands: DieselHands = { ...dieselStart, ...asked },
    /** In the cylinder: kg in all, of them burnt gas, J of heat. */
    gas = { mass: 0, burnt: 0, energy: 0, heat: 0, pressure: 0, volume: 0 },
    /** kg/s in and out through both valves now. */
    flows = { intake: 0, exhaust: 0 },
    /** What burns now: W released, and of it from fuel mixed before it lit; K in the flame and the share of free air. */
    flame = { lit: false, rate: 0, premixed: 0, heat: 0, oxygen: 1 },
    /** Joules over a cycle. `gone`: enthalpy out through valves and rings less what came in; `formed`: what the products'
     * other heat capacity adds to the heat released. */
    sums = { work: 0, pumping: 0, lost: 0, released: 0, paid: 0, gone: 0, formed: 0 },
    parcels: DieselParcel[] = [];
  let angle = -PI,
    /** kg still to come, kg/s, Pa across the nozzle, kg in all, and the jet's full opening in radians. */
    spray = { left: 0, rate: 0, drop: 0, dose: 0, cone: 0 },
    /** Since injection began: s, the two ways to lighting by itself (0 to 1) and at the glow plug. */
    delay = { time: 0, near: 0, plug: 0, angle: 0 },
    lit: { delay: number; time: number; heat: number; pressure: number; premix: number } | undefined,
    /** Premixed fuel not yet burnt, kg. */
    pool = 0,
    /** kg of soot and of unburnt fuel that left, kg that were trapped, and kg of air among them. */
    out = { soot: 0, unburnt: 0, trapped: 0, air: 0 },
    exhaust = { mass: 0, heat: 0, last: 600 },
    top = { pressure: 0, angle: 0 },
    /** Kg of fresh air as the fuel was injected. */
    breathed = 0,
    rise = 0,
    marks: number[] = [];

  const volumeAt = (at: number) => swept / (hands.compression - 1) + area * pistonAt(crank, at),
    /** Of gas with this share burnt: cv = a + c T in J/(kg K) (set: fitted to air and to lean burnt gas, 300 to 2500 K),
     * and the gas constant. */
    a = (share: number) => (ideal.constant ? 287 / 0.4 : 680 + 40 * share),
    c = (share: number) => (ideal.constant ? 0 : 0.15 + 0.06 * share),
    gasOf = (share: number) => (ideal.constant ? 287 : 287 + 2 * share),
    inner = (heat: number, share: number) => a(share) * heat + 0.5 * c(share) * heat * heat,
    ratioOf = (heat: number, share: number) => 1 + gasOf(share) / (a(share) + c(share) * heat),
    /** J a kg that burnt gas holds more than air at 298 K. */
    formation = ideal.constant ? 0 : 40 * 298 + 0.03 * 298 * 298,
    /** How warm a running engine is, 0 cold to 1. */
    warmth = () => clamp((hands.engine - 20) / 70, 0, 1),
    share = () => gas.burnt / gas.mass;

  /** Temperature and pressure from mass, energy and volume. */
  function settle() {
    const part = share(),
      own = gas.energy / gas.mass,
      slope = c(part);
    gas.heat = slope ? (Math.sqrt(a(part) ** 2 + 2 * slope * own) - a(part)) / slope : own / a(part);
    gas.pressure = (gas.mass * gasOf(part) * gas.heat) / gas.volume;
  }
  gas.volume = volumeAt(angle);
  gas.mass = (1e5 * gas.volume) / (287 * 340);
  gas.energy = gas.mass * inner(340, 0);
  settle();
  /** As the intake shut: what Woschni's formula compares with. */
  const shut = { pressure: gas.pressure, volume: gas.volume, heat: gas.heat };

  function walls(seconds: number) {
    if (ideal.insulated) {
      return;
    }
    const piston = (4 * crank.radius * hands.speed) / 60,
      { pressure, volume, heat } = gas,
      open = valveLift(diesel.intake, angle) + valveLift(diesel.exhaust, angle) > 0,
      motored = shut.pressure * (shut.volume / volume) ** 1.32,
      // Woschni's two numbers for the piston's speed and for the swirl's.
      turned = (diesel.swirl * PI * bore * hands.speed) / 60,
      stirred =
        (open ? 6.18 * piston + 0.417 * turned : 2.28 * piston + 0.308 * turned) +
        (open || !flame.lit
          ? 0
          : ((3.24e-3 * swept * shut.heat) / (shut.pressure * shut.volume)) *
            Math.max(0, pressure - motored)),
      cool = 273 + hands.engine + 10 * warmth(),
      hot = cool + 110 * warmth(),
      // Head and bowled crown, then the liner down to the piston.
      lost =
        seconds *
        woschni(bore, pressure, heat, stirred) *
        (2.2 * area * (heat - hot) + ((PI * bore * volume) / area) * (heat - cool));
    gas.energy -= lost;
    sums.lost += lost;
  }

  /** `kg` in (positive) or out, of gas of this state. */
  function moves(kg: number, heat: number, part: number) {
    const enthalpy = kg * (inner(heat, part) + gasOf(part) * heat);
    gas.energy += enthalpy;
    gas.burnt = Math.max(0, gas.burnt + kg * part);
    gas.mass += kg;
    sums.gone -= enthalpy;
  }

  function breathe(seconds: number) {
    flows.intake = flows.exhaust = 0;
    if (ideal.sealed) {
      return;
    }
    const behind = [
      {
        valve: diesel.intake,
        pressure: diesel.air.pressure as number,
        heat: 273 + hands.air + 30 * warmth(),
        part: 0,
      },
      { valve: diesel.exhaust, pressure: diesel.air.back as number, heat: exhaust.last, part: share() },
    ];
    behind.forEach(({ valve, pressure, heat, part }, k) => {
      const open = valveArea(valve, angle);
      if (open <= 0) {
        return;
      }
      const inward = pressure > gas.pressure,
        [high, low] = inward ? [pressure, gas.pressure] : [gas.pressure, pressure],
        mixed = inward ? part : share(),
        warm = inward ? heat : gas.heat,
        ratio = ratioOf(warm, mixed),
        // No more than evens both out in a step.
        most = (0.5 * (high - low) * gas.volume) / (ratio * gasOf(mixed) * warm),
        kg =
          Math.min(most, open * nozzle(high / (gasOf(mixed) * warm), high, low, ratio) * seconds) *
          (inward ? 1 : -1);
      if (k && !inward) {
        exhaust.mass -= kg;
        exhaust.heat -= kg * warm;
      }
      moves(kg, warm, mixed);
      settle();
      flows[k ? 'exhaust' : 'intake'] = (k ? -kg : kg) / seconds;
    });
    if (gas.pressure > diesel.leak.pressure) {
      const kg =
        diesel.leak.gap *
        (diesel.leak.cold - (diesel.leak.cold - 1) * warmth()) *
        nozzle(gas.mass / gas.volume, gas.pressure, diesel.leak.pressure, ratioOf(gas.heat, share())) *
        seconds;
      moves(-kg, gas.heat, share());
      settle();
    }
  }

  function injects() {
    const across = Math.max(1e6, hands.injection * 1e5 - gas.pressure),
      speed = Math.sqrt((2 * across) / fuel.density),
      dose = hands.fuel * 1e-6;
    spray = {
      left: dose,
      dose,
      cone: spray.cone,
      drop: across,
      rate: (holes.holes * holes.flows * PI * holes.across ** 2 * fuel.density * speed) / 4,
    };
    delay = { time: 0, near: 0, plug: 0, angle };
    breathed = gas.mass - gas.burnt;
  }

  const unburnt = () => parcels.reduce((all, one) => all + one.fuel - one.burnt, 0),
    /** kg of air in the cylinder that has burnt nothing yet, and of it what no parcel has taken. */
    fresh = () => Math.max(0, gas.mass - gas.burnt - unburnt()),
    free = () =>
      Math.max(
        0,
        parcels.reduce((left, one) => left - one.air + one.burnt * fuel.air, fresh()),
      );

  function sprays(seconds: number) {
    flame.rate = flame.premixed = 0;
    if (spray.left > 0) {
      const kg = Math.min(spray.left, spray.rate * seconds),
        last = parcels.at(-1);
      spray.left -= kg;
      gas.mass += kg;
      gas.energy += kg * inner(350, 0);
      sums.gone -= kg * inner(350, 0);
      sums.paid += kg * fuel.heat;
      if (last && last.fuel < spray.dose / cuts) {
        last.fuel += kg;
      } else {
        parcels.push({ fuel: kg, vapor: 0, burnt: 0, air: 0, soot: 0, age: 0, reach: 0, drop: 1 });
      }
    }
    if (!parcels.length) {
      return;
    }
    const { pressure, heat } = gas,
      density = gas.mass / gas.volume,
      drop = spray.drop,
      // Hiroyasu and Arai, SAE 900475: the jet holds its speed until it breaks up, then slows by the root of the time.
      breaks = (28.65 * fuel.density * holes.across) / Math.sqrt(density * drop),
      mouth = 0.39 * Math.sqrt((2 * drop) / fuel.density),
      // Droplets boil by the d² law (Godsave, Spalding); in the flame they see at least 1200 K (set).
      around = flame.lit ? Math.max(heat, 1200) : heat,
      boiling = Math.log(1 + (1100 * Math.max(0, around - fuel.boils)) / fuel.latent),
      shrinks = (8 * 0.026 * (around / 300) ** 0.8 * boiling) / (fuel.density * 1100),
      size = fuel.drop * (hands.injection / 1000) ** -0.135,
      // Turbulence follows the swirl, which follows the speed, and the jet's speed.
      stirs = (mixing.degrees / (6 * hands.speed)) * Math.sqrt(1000 / hands.injection);
    let air = free();
    const clean = air / Math.max(1e-12, air + gas.burnt);
    // The same authors' opening of the jet, in degrees, with the gas's viscosity at about 900 K.
    spray.cone = (0.05 * PI * ((holes.across ** 2 * density * drop) / 4e-5 ** 2) ** 0.25) / 180;
    delay.time += seconds;
    // It lights in the jet, which its own droplets cool: by what warming and boiling them takes from the air that
    // burns them (the fuel comes at the engine's heat).
    const chill =
        (fuel.latent + fuel.holds * Math.max(0, fuel.boils - 273 - hands.engine)) / (1050 * (1 + fuel.air)),
      jet = heat - chill;
    delay.near += seconds / dieselDelay(jet, pressure);
    if (hands.glow) {
      delay.plug += seconds / dieselDelay(jet + glow.share * Math.max(0, glow.heat - jet), pressure);
    }
    if (!flame.lit && Math.max(delay.near, delay.plug) >= 1) {
      flame.lit = true;
      pool = parcels.reduce((all, one) => all + Math.min(one.vapor, one.air / fuel.air), 0);
      lit = {
        delay: ((angle - delay.angle) * 180) / PI,
        time: delay.time,
        heat,
        pressure,
        premix: pool,
      };
    }
    // The unburnt gas is squeezed on by what burns; the flame is that much hotter than it (set: 1900 K, at most 2700).
    flame.heat = lit ? Math.min(2700, lit.heat * (pressure / lit.pressure) ** 0.27 + 1900) : heat;
    flame.oxygen = fresh() / gas.mass;
    const forms = soot.forms * Math.sqrt(pressure / 1e5) * Math.exp(-soot.formsAt / flame.heat),
      takes = Math.max(diesel.burns, diesel.spread * (lit?.time ?? 0)),
      under = lit ? clamp((delay.time - lit.time + seconds) / takes, 0, 1) : 0,
      burnsAway =
        soot.burns * flame.oxygen * (pressure / 1e5) ** 1.8 * Math.exp((-2 * soot.burnsAt) / (flame.heat + heat)); // prettier-ignore
    let burnt = 0;
    for (const one of parcels) {
      const was = one.age;
      one.age += seconds;
      one.reach =
        one.age < breaks
          ? mouth * one.age
          : 2.95 * (drop / density) ** 0.25 * Math.sqrt(holes.across * one.age);
      // Momentum: what was thrown in at the mouth's speed now moves with the air it took (kg of air a kg of fuel).
      const took = (age: number) => (age < breaks ? 0 : 2 * Math.sqrt(age / breaks) - 1),
        room = Math.max(0, mixing.most * fuel.air * one.fuel - one.air),
        wants = one.fuel * (took(one.age) - took(was)) + room * (1 - Math.exp(-seconds / stirs)),
        taken = Math.min(air, room, clean * wants);
      one.air += taken;
      air -= taken;
      one.drop = Math.max(0, one.drop - (shrinks * seconds) / (size * size));
      const boiled = Math.max(0, one.fuel * (1 - one.drop ** 1.5) - one.vapor);
      one.vapor += boiled;
      gas.energy -= boiled * fuel.latent;
      sums.gone += boiled * fuel.latent;
      if (!flame.lit) {
        continue;
      }
      const ready = Math.max(0, Math.min(one.vapor, one.air / fuel.air) - one.burnt),
        now = ready * (1 - Math.exp((-under * seconds) / takes)),
        rich = Math.max(0, one.vapor - Math.max(one.burnt, one.air / fuel.air));
      one.burnt += now;
      burnt += now;
      one.soot = (one.soot + forms * rich * seconds) * Math.exp(-burnsAway * seconds);
    }
    if (burnt > 0) {
      const made = burnt * (1 + fuel.air);
      gas.burnt += made;
      gas.energy += burnt * fuel.heat + made * formation;
      sums.released += burnt * fuel.heat;
      sums.formed += made * formation;
      const early = Math.min(pool, burnt);
      pool -= early;
      flame.rate = (burnt * fuel.heat) / seconds;
      flame.premixed = (early * fuel.heat) / seconds;
    }
    const all = parcels.reduce((sum, one) => sum + one.fuel, 0),
      done = parcels.reduce((sum, one) => sum + one.burnt, 0);
    [0.1, 0.5, 0.9].forEach((part, k) => {
      if (marks.length === k && spray.left <= 0 && done >= part * all) {
        marks.push(angle);
      }
    });
  }

  /** The exhaust opens: what the jets left goes out with the gas. */
  function ends() {
    out = {
      soot: parcels.reduce((all, one) => all + one.soot, 0),
      unburnt: unburnt(),
      trapped: gas.mass,
      air: breathed,
    };
    parcels.length = 0;
    spray.left = 0;
    flame.lit = false;
    flame.rate = flame.premixed = 0;
  }

  /** The crank on by this angle; everything else follows. */
  function step(by: number) {
    const seconds = by / ((hands.speed * PI) / 30),
      begins = (-hands.start * PI) / 180,
      was = angle,
      before = gas.pressure;
    if (!ideal.isobaric && hands.fuel > 0 && was < begins && was + by >= begins) {
      injects();
      lit = undefined;
    }
    sprays(seconds);
    angle += by;
    const next = volumeAt(angle),
      room = next - gas.volume;
    settle();
    const held = gas.pressure;
    if (ideal.isobaric && was >= -1e-9) {
      const ratio = 1.4,
        heat = Math.min(hands.fuel * 1e-6 * fuel.heat - sums.released, (held * room * ratio) / (ratio - 1));
      gas.energy += heat;
      sums.released += heat;
      sums.paid += heat;
    }
    walls(seconds);
    // The mean of the pressures before and after.
    gas.volume = next;
    const kept = gas.energy;
    gas.energy = kept - held * room;
    settle();
    const work = 0.5 * (held + gas.pressure) * room;
    gas.energy = kept - work;
    settle();
    sums[angle > -PI && angle < PI ? 'work' : 'pumping'] += work - diesel.air.pressure * room;
    if (gas.pressure > top.pressure) {
      top = { pressure: gas.pressure, angle };
    }
    if (angle > -PI / 2 && angle < PI / 2) {
      rise = Math.max(rise, (gas.pressure - before) / ((by * 180) / PI));
    }
    if (parcels.length && angle >= diesel.exhaust.opens) {
      ends();
    }
    breathe(seconds);
    if (was < diesel.intake.shuts - cycle && angle >= diesel.intake.shuts - cycle) {
      Object.assign(shut, { pressure: gas.pressure, volume: gas.volume, heat: gas.heat });
    }
    if (angle >= 3 * PI - 1e-9) {
      angle -= cycle;
    }
  }

  function begin() {
    // What the last cycle let out is what comes back through the exhaust valve.
    if (exhaust.mass > 0) {
      exhaust.last = exhaust.heat / exhaust.mass;
    }
    Object.assign(sums, { work: 0, pumping: 0, lost: 0, released: 0, paid: 0, gone: 0, formed: 0 });
    lit = undefined;
    out = { soot: 0, unburnt: 0, trapped: 0, air: 0 };
    exhaust.mass = exhaust.heat = 0;
    top = { pressure: 0, angle: 0 };
    rise = 0;
    marks = [];
  }

  /** What the cycle since `begin` gave. `speed` is its mean, where that is not what it is now. */
  function result(speed = hands.speed) {
    const work = sums.work + sums.pumping,
      brake = work - dieselFriction(speed, top.pressure),
      power = (brake * speed) / 120,
      degrees = (value = Number.NaN) => (value * 180) / PI;
    return {
      /** J a cycle: on the piston over all four strokes, and what is left for the brake. */
      work,
      brake,
      /** N m and kW at the brake, brake work by the fuel's heat, and g of fuel for each kWh. */
      torque: brake / cycle,
      power: power / 1000,
      efficiency: sums.paid > 0 ? Math.max(0, brake / sums.paid) : 0,
      consumption: brake > 0 && sums.paid > 0 ? (3.6e9 * sums.paid) / fuel.heat / brake : undefined,
      paid: sums.paid,
      released: sums.released,
      lost: sums.lost,
      /** J that went out with the gas, as heat, and as fuel that did not burn. */
      exhausted: sums.gone - sums.formed,
      unburnt: out.unburnt * fuel.heat,
      peak: { bar: top.pressure / 1e5, angle: degrees(top.angle) },
      /** Steepest rise of the pressure, bar a degree. */
      rise: rise / 1e5,
      /** How long the fuel took to light: none where it never did. `premixed`: share of the fuel mixed by then. */
      delay: lit && { angle: lit.delay, ms: 1000 * lit.time },
      premixed: lit && sums.paid > 0 ? (lit.premix * fuel.heat) / sums.paid : 0,
      burns: { from: degrees(marks[0]), half: degrees(marks[1]), to: degrees(marks[2]) },
      /** Mean °C of what left through the exhaust valve. */
      exhaustHeat: exhaust.mass > 0 ? exhaust.heat / exhaust.mass - 273 : undefined,
      /** mg of soot in a m³ of exhaust at 0 °C and 1 bar (1.29 kg). */
      soot: out.trapped > 0 ? (out.soot * 1e6) / (out.trapped / 1.29) : 0,
      /** Air by what the fuel needs. */
      lambda: sums.paid > 0 ? out.air / ((sums.paid / fuel.heat) * fuel.air) : Infinity,
      trapped: out.trapped,
    };
  }

  /** A whole cycle from the bottom before it fires; what it gave. `each` sees every step. */
  function run(each?: () => void, by = PI / 360) {
    const steps = Math.round(cycle / by),
      energy = gas.energy;
    begin();
    for (let k = 0; k < steps; k++) {
      step(by);
      each?.();
    }
    return { ...result(), drift: gas.energy - energy };
  }

  /** A standing engine's gas takes the engine's own heat and the outside's pressure: nothing is left of the last run. */
  function rest() {
    const heat = 273 + hands.engine;
    gas.volume = volumeAt(angle);
    gas.mass = (diesel.air.pressure * gas.volume) / (gasOf(0) * heat);
    gas.burnt = 0;
    gas.energy = gas.mass * inner(heat, 0);
    exhaust.last = heat;
    exhaust.mass = exhaust.heat = 0;
    parcels.length = 0;
    spray.left = 0;
    flame.lit = false;
    flame.rate = flame.premixed = 0;
    settle();
    Object.assign(shut, { pressure: gas.pressure, volume: gas.volume, heat: gas.heat });
  }

  /** New settings between two cycles. Where the head moves, the same gas keeps its pressure and heat in the new room. */
  function adopt(next: Partial<DieselHands>) {
    Object.assign(hands, next);
    const grows = volumeAt(angle) / gas.volume;
    gas.volume *= grows;
    gas.mass *= grows;
    gas.burnt *= grows;
    gas.energy *= grows;
  }
  return {
    hands,
    gas,
    flows,
    flame,
    /** The fuel in flight, oldest first; empty from the exhaust's opening to the next injection. */
    parcels,
    sums,
    run,
    step,
    begin,
    result,
    adopt,
    rest,
    get angle() {
      return angle;
    },
    /** The full opening of each jet, radians. */
    get cone() {
      return spray.cone;
    },
    /** Whether the nozzle is open. */
    get injecting() {
      return spray.left > 0;
    },
    /** N m on the crank now, from the gas and the piston's other side. */
    torque: () => (gas.pressure - diesel.air.pressure) * area * leverOf(crank, angle),
    heat: () => gas.heat,
  };
}
