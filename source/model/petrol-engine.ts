import { leverOf, pistonAt } from './engine-crank';

/**
 * A four-stroke petrol engine with one cylinder on a test bench, at the speed it is given (what drives it, brake and
 * flywheel: `model/petrol-run.ts`). Metres, kilograms, seconds,
 * kelvins and pascals; the crank's angle in radians, 0 at the top where it fires, 4 pi a cycle.
 *
 * All gas has one pressure. While it burns there are two parts, burnt and unburnt, and between them a ball of flame that
 * grows from the plug until roof, wall and piston cut it off (Keck, Turbulent flame structure and speed in spark-ignition
 * engines, 19th Symp. on Combustion, 1982). Why that is enough, and when it is not: `model/petrol-knock.ts`.
 */
export const petrol = {
  bore: 0.096,
  crank: { radius: 0.0345, rod: 0.12 },
  /** Height of the round roof over the bore's rim. The plug's gap is this far under its top. */
  roof: 0.01,
  plug: 0.0025,
  /** Opens and shuts, radians from the top where it fires; its head and how far it lifts; the share of its gap that flows. */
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
  /** Between throttle and valve: m³, the open throttle's m², and the share of it that leaks past the shut one (set: an
      unloaded engine settles below its idle speed, so that the idle control has to open). */
  pipe: { volume: 1.5e-3, throat: 7e-4, shut: 0.004 },
  /** Outside, warmed on its way in, and in the exhaust pipe. */
  air: { pressure: 1.013e5, heat: 325, back: 1.06e5 },
  /** K: roof and piston, cylinder. */
  walls: { hot: 480, cool: 400 },
  /** Of the mixture and of what it burns to: J/(kg K), and the ratio of the specific heats (set: means over their ranges). */
  fresh: { gas: 274, gamma: 1.34 },
  burnt: { gas: 289, gamma: 1.24 },
  /** J a kg of fuel, and kg of air that burn one. */
  fuel: { heat: 4.4e7, air: 14.7 },
  /** Turbulence at the top as a share of the piston's mean speed: 0.5 in open chambers, more with a port that makes the
      air tumble (set). */
  stirs: 1,
  /** The flame goes out where eddies stretch it this many times too hard for how fast it burns: after Abdel-Gayed and
   * Bradley 1985 (from memory, not looked up). It puts the lean limit at 24 kg of gas a kg of fuel at 2000 rpm; measured
   * are 24 to 26 (SAE 2000-01-1208). */
  quench: 1.5,
  /** Between the hottest and the coolest places of the unburnt gas and its mean, K (set). */
  uneven: 20,
} as const;
export type PetrolHands = {
  /** Degrees before the top. */
  spark: number;
  /** 0 to 1. */
  throttle: number;
  compression: number;
  octane: number;
  /** Fuel by what the air can burn. */
  mixture: number;
  /** Turns a minute, held by the brake. */
  speed: number;
};
export const petrolStart: PetrolHands = {
  spark: 18,
  throttle: 1,
  compression: 9.5,
  octane: 91,
  mixture: 1,
  speed: 3000,
};
/** For the tests that know the answer: no heat to the walls; all burns at once at the top; nothing passes the valves. */
export type PetrolIdeal = Readonly<{
  insulated?: boolean;
  instant?: boolean;
  sealed?: boolean;
  quiet?: boolean;
}>;

const { PI } = Math,
  cycle = 4 * PI,
  { bore, crank, roof, fresh, burnt, walls, air, pipe, fuel } = petrol,
  area = (PI * bore * bore) / 4,
  swept = 2 * crank.radius * area,
  dome = (PI * roof * (0.75 * bore * bore + roof * roof)) / 6,
  /** Radius of the ball that the roof is cut from. */
  ball = (bore * bore) / 8 / roof + roof / 2,
  cvFresh = fresh.gas / (fresh.gamma - 1),
  cvBurnt = burnt.gas / (burnt.gamma - 1),
  /** Rays from the plug's gap, evenly by the solid angle they stand for. */
  rays = Array.from({ length: 96 }, (_, k) => {
    const down = 1 - (2 * (k + 0.5)) / 96;
    return [Math.sqrt(1 - down * down), down] as const;
  }),
  rises = (from: number, to: number, angle: number) =>
    angle > from && angle < to ? Math.sin((PI * (angle - from)) / (to - from)) ** 2 : 0;
/** Pockets of unburnt gas from the hottest to the coolest: each ignites by itself when its own time has come. */
export const pockets = Array.from({ length: 12 }, (_, k) => 1 - (2 * (k + 0.5)) / 12);

/** Mass through a hole a unit of area and time, from gas at rest: an ideal nozzle, choked where the pressure falls enough. */
export function nozzle(density: number, pressure: number, beyond: number, gamma: number) {
  const least = (2 / (gamma + 1)) ** (gamma / (gamma - 1)),
    ratio = Math.max(least, Math.min(1, beyond / pressure));
  return (
    ratio ** (1 / gamma) *
    Math.sqrt(((2 * gamma) / (gamma - 1)) * pressure * density * (1 - ratio ** ((gamma - 1) / gamma)))
  );
}

/** J a cycle that bearings, rings and valves take at this many turns a minute: Barnes-Moss 1975, in bar. */
export function frictionWork(speed: number) {
  const thousands = speed / 1000;
  return (0.97 + 0.15 * thousands + 0.05 * thousands * thousands) * 1e5 * swept;
}

/** Metres that a valve is open. */
export function valveLift(
  { opens, shuts, lift }: typeof petrol.intake | typeof petrol.exhaust,
  angle: number,
) {
  return (
    lift *
    Math.max(
      rises(opens, shuts, angle),
      rises(opens, shuts, angle + cycle),
      rises(opens, shuts, angle - cycle),
    )
  );
}
/** Metres between the piston's crown at its top and the rim of the roof: a test engine's head is moved to set its compression. */
export const gapOf = (compression: number) => (swept / (compression - 1) - dome) / area;
/** Laminar burning speed of iso-octane, m/s: Metghalchi and Keck 1982; what burnt gas in it takes away, Rhodes and Keck 1985. */
export function laminarSpeed(mixture: number, heat: number, pressure: number, stale: number) {
  const first = 0.263 - 0.847 * (mixture - 1.13) ** 2,
    slows = Math.max(0, 1 - 2.06 * Math.max(0, stale) ** 0.77);
  return (
    Math.max(1e-3, first) *
    (heat / 298) ** (2.18 - 0.8 * (mixture - 1)) *
    (pressure / 1.013e5) ** (-0.16 + 0.22 * (mixture - 1)) *
    slows
  );
}
/** Seconds after which unburnt gas ignites by itself: Douaud and Eyzat, SAE 780080. */
export const ignitesAfter = (octane: number, heat: number, pressure: number) =>
  0.01768 * (octane / 100) ** 3.402 * (pressure / 1.013e5) ** -1.7 * Math.exp(3800 / heat);

/** How far each ray from the plug gets before roof, wall or piston; `under` is how far the crown is below the roof's rim. */
function reaches(under: number) {
  const high = roof - petrol.plug,
    middle = roof - ball;
  return rays.map(([out, down]) => {
    // The way is (out, -down) from (0, high); the roof is a ball round (0, middle).
    const b = -down * (high - middle),
      toRoof = -b + Math.sqrt(b * b + ball * ball - (high - middle) ** 2),
      toWall = bore / 2 / Math.max(1e-6, out),
      toPiston = down > 1e-6 ? (high + under) / down : Infinity;
    return Math.min(toWall, high - down * toWall > 0 || down <= 0 ? toRoof : Infinity, toPiston);
  });
}
/** Volume and front of a ball of flame this large, cut off by those. */
function flameIn(reach: readonly number[], radius: number) {
  let volume = 0,
    front = 0;
  for (const far of reach) {
    volume += Math.min(far, radius) ** 3 / 3;
    front += radius < far ? radius * radius : 0;
  }
  const each = (4 * PI) / reach.length;
  return { volume: volume * each, front: front * each };
}

export type PetrolEngine = ReturnType<typeof createPetrolEngine>;
export function createPetrolEngine(asked: Partial<PetrolHands> = {}, ideal: PetrolIdeal = {}) {
  const hands: PetrolHands = { ...petrolStart, ...asked },
    /** In the cylinder: kg in all, share of it that was burnt before this cycle, J of heat. */
    gas = { mass: 0, stale: 0, energy: 0, pressure: 0, volume: 0 },
    manifold = { pressure: air.pressure as number, stale: 0 },
    flame = {
      lit: false,
      out: false,
      /** It has gone out before it was through: the front stands, and what it left goes out with the exhaust. */
      dead: false,
      /** How hard the eddies stretch it beside how fast it burns. */
      stretched: 0,
      /** Kg it has taken in, and of them kg burnt. */
      taken: 0,
      burnt: 0,
      radius: 0,
      front: 0,
      heat: 0,
      /** m/s: laminar, and at which it takes in eddies. */
      slow: 0,
      fast: 0,
      eddy: 0,
      /** kg/m³ of what it was lit in. */
      density: 1,
    },
    /** Of the unburnt gas while it burns: K, and each pocket's way to igniting by itself, 0 to 1;
     * `rings`: Pa, about how far the pressure swings once some have. */
    rest = { heat: 0, near: pockets.map(() => 0), mass: 0, burst: pockets.map(() => false), rings: 0 },
    /** Joules over a cycle, from one bottom before it fires to the next. */
    sums = { work: 0, pumping: 0, lost: 0, released: 0, paid: 0, trapped: 0 },
    /** Since the intake opened: kg/m³ of what came in, J of its fuel. */
    inlet = { density: 1.1, fuel: 0 },
    /** kg/s in and out through both valves now. */
    flows = { intake: 0, exhaust: 0 };
  /** No spark while set: the engine is off, or the rev limiter holds it back. */
  const ignition = { cut: false };
  /** How this cycle differs from the mean one: its eddies, and the mixture where the flame begins. */
  const varies = { stirs: 1, mixture: 1 };
  let angle = -PI,
    knock: { angle: number; rest: number; share: number } | undefined,
    top = { pressure: 0, angle: 0 },
    marks: number[] = [],
    wasPressure = 0;
  const volumeAt = (at: number) => swept / (hands.compression - 1) + area * pistonAt(crank, at),
    gammaOf = (stale: number) => 1 + gasOf(stale) / cvOf(stale),
    cvOf = (stale: number) => stale * cvBurnt + (1 - stale) * cvFresh,
    gasOf = (stale: number) => stale * burnt.gas + (1 - stale) * fresh.gas,
    fill = (pressure: number, heat: number, stale: number) => {
      gas.volume = volumeAt(angle);
      gas.stale = stale;
      gas.pressure = pressure;
      gas.mass = (pressure * gas.volume) / (gasOf(stale) * heat);
      gas.energy = gas.mass * cvOf(stale) * heat;
    },
    /** J a kg of fresh mixture gives; beyond what the air burns, fuel gives none and takes some for itself. */
    gives = () => {
      const share = hands.mixture / (hands.mixture + fuel.air),
        burns = Math.min(1, 1 / hands.mixture) * (hands.mixture > 1 ? 1 - 0.12 * (hands.mixture - 1) : 1);
      return share * fuel.heat * burns;
    },
    heatNow = () => gas.energy / (gas.mass * cvOf(gas.stale));
  fill(1e5, 340, 0.06);
  if (ideal.sealed) {
    fill(1e5, 340, 0);
  }

  /** Woschni 1967: W/(m² K); a ringing wave sweeps the walls' cooler gas away, which at worst lets some three times as much
   * through (set: 1 + 3 swing/pressure). `motored` is what the pressure would be without fire. */
  const start = { pressure: 1e5, volume: 1, heat: 340 };
  function passes(heat: number) {
    const { pressure, volume } = gas,
      piston = (4 * crank.radius * hands.speed) / 60,
      motored = start.pressure * (start.volume / volume) ** 1.32,
      open = valveLift(petrol.intake, angle) + valveLift(petrol.exhaust, angle) > 0,
      w =
        (open ? 6.18 : 2.28) * piston +
        (open || !flame.lit
          ? 0
          : ((3.24e-3 * swept * start.heat) / (start.pressure * start.volume)) *
            Math.max(0, pressure - motored));
    return (
      129.8 *
      bore ** -0.2 *
      (pressure / 1e5) ** 0.8 *
      heat ** -0.55 *
      w ** 0.8 *
      (1 + (3 * rest.rings) / pressure)
    );
  }
  /** W from gas of this heat that covers this share of the walls. */
  function loses(heat: number, share: number) {
    if (ideal.insulated) {
      return 0;
    }
    const side = (PI * bore * (gas.volume - dome)) / area;
    return passes(heat) * share * (2.12 * area * (heat - walls.hot) + side * (heat - walls.cool));
  }

  function breathe(seconds: number) {
    flows.intake = flows.exhaust = 0;
    if (ideal.sealed) {
      return;
    }
    const heat = heatNow(),
      kinds = [
        {
          valve: petrol.intake,
          pressure: manifold.pressure,
          heat: air.heat as number,
          stale: manifold.stale,
        },
        { valve: petrol.exhaust, pressure: air.back as number, heat: 900, stale: 1 },
      ];
    kinds.forEach(({ valve, pressure, heat: outside, stale }, k) => {
      const open =
        Math.min(PI * valve.head * valveLift(valve, angle), 0.2 * PI * valve.head ** 2) * valve.flows;
      if (open <= 0) {
        return;
      }
      const inward = pressure > gas.pressure,
        [high, low] = inward ? [pressure, gas.pressure] : [gas.pressure, pressure],
        mixed = inward ? stale : gas.stale,
        warm = inward ? outside : heat,
        gamma = gammaOf(mixed),
        // No more than evens both out in a step.
        most = (0.5 * (high - low) * gas.volume) / (gamma * gasOf(mixed) * warm),
        mass =
          Math.min(most, open * nozzle(high / (gasOf(mixed) * warm), high, low, gamma) * seconds) *
          (inward ? 1 : -1);
      gas.energy += mass * (cvOf(mixed) + gasOf(mixed)) * warm;
      gas.stale = inward ? (gas.stale * gas.mass + stale * mass) / (gas.mass + mass) : gas.stale;
      gas.mass += mass;
      if (k) {
        flows.exhaust = -mass / seconds;
        return;
      }
      flows.intake = mass / seconds;
      if (inward) {
        inlet.fuel += (((1 - stale) * mass * hands.mixture) / (hands.mixture + fuel.air)) * fuel.heat;
      }
      // The pipe behind it, filled through the throttle.
      manifold.stale = inward
        ? manifold.stale
        : Math.min(1, manifold.stale - (mass * (gas.stale - manifold.stale)) / pipeHolds());
      manifold.pressure -= (mass * 1.35 * gasOf(manifold.stale) * air.heat) / pipe.volume;
    });
    const throat = pipe.throat * (pipe.shut + (1 - pipe.shut) * hands.throttle ** 2),
      density = air.pressure / (fresh.gas * air.heat),
      gap = Math.max(0, air.pressure - manifold.pressure),
      came = Math.min(
        (0.5 * gap * pipe.volume) / (1.35 * fresh.gas * air.heat),
        throat * nozzle(density, air.pressure, manifold.pressure, 1.4) * seconds,
      );
    manifold.stale *= 1 - came / pipeHolds();
    manifold.pressure += (came * 1.35 * fresh.gas * air.heat) / pipe.volume;
  }
  const pipeHolds = () => (manifold.pressure * pipe.volume) / (fresh.gas * air.heat);

  function light() {
    const density = gas.mass / gas.volume;
    flame.lit = true;
    flame.density = density;
    flame.out = flame.dead = false;
    flame.radius = 1e-3;
    flame.taken = (4 / 3) * PI * flame.radius ** 3 * density * 0.25;
    flame.burnt = 0;
    sums.paid = inlet.fuel;
    inlet.density = manifold.pressure / (fresh.gas * air.heat);
    rest.heat = heatNow();
    sums.trapped = gas.mass;
    release(flame.taken);
    settle();
  }
  /** Burns until this much of the mass is burnt gas. */
  function release(next: number) {
    const more = (next - flame.burnt) * (1 - gas.stale),
      heat = more * gives();
    // Both kinds count their heat from 0 K; the fuel's is what it gives at 298 K.
    gas.energy += heat + more * (cvBurnt - cvFresh) * 298;
    sums.released += heat;
    flame.burnt = next;
  }

  /** The unburnt part follows the pressure by itself; the burnt one has what is left of energy and room. */
  function settle() {
    if (!flame.lit) {
      gas.pressure = (gas.energy * (gammaOf(gas.stale) - 1)) / gas.volume;
      return;
    }
    const own = gammaOf(gas.stale),
      mass = Math.max(0, gas.mass - flame.burnt),
      was = gas.pressure,
      before = rest.heat;
    for (let k = 0; k < 3; k++) {
      rest.heat = before * (gas.pressure / was) ** ((own - 1) / own);
      gas.pressure =
        (gas.energy * (burnt.gamma - 1) +
          mass * rest.heat * (gasOf(gas.stale) - cvOf(gas.stale) * (burnt.gamma - 1))) /
        gas.volume;
    }
    rest.mass = mass;
    flame.heat =
      (gas.pressure * gas.volume - mass * gasOf(gas.stale) * rest.heat) / (flame.burnt * burnt.gas);
  }

  function burn(seconds: number) {
    if (flame.out) {
      rest.rings *= Math.exp(-seconds / 1e-3);
      return;
    }
    const mass = gas.mass,
      density = gas.pressure / (gasOf(gas.stale) * rest.heat),
      reach = reaches(gapOf(hands.compression) + pistonAt(crank, angle)),
      holds =
        flame.burnt / Math.max(1e-9, gas.pressure / (burnt.gas * flame.heat)) +
        (flame.taken - flame.burnt) / density;
    // The ball that holds what is in it.
    let { radius } = flame;
    for (let k = 0; k < 6; k++) {
      const { volume, front } = flameIn(reach, radius);
      radius = Math.max(5e-4, Math.min(0.12, radius + (holds - volume) / Math.max(front, 2e-4)));
    }
    flame.radius = radius;
    flame.front = flameIn(reach, radius).front;
    flame.slow = laminarSpeed(hands.mixture * varies.mixture, rest.heat, gas.pressure, gas.stale);
    // It goes with the piston's mean speed, as measured; the fire squeezes and so quickens it.
    flame.fast =
      varies.stirs *
      petrol.stirs *
      ((4 * crank.radius * hands.speed) / 60) *
      (density / flame.density) ** (1 / 3);
    // Eddies half as large as the valve's gap, squeezed with the gas; they burn across their finest sheets, which more
    // turbulence brings closer together (Tabaczynski, Ferguson and Radhakrishnan, SAE 770647).
    const large = 0.5 * petrol.intake.lift * (density / inlet.density) ** (-1 / 3),
      stirred = (flame.fast * large * density) / (3.3e-7 * rest.heat ** 0.7);
    flame.eddy = large * Math.min(1, Math.sqrt(15 / Math.max(1, stirred)));
    rest.rings *= Math.exp(-seconds / 1e-3);
    const felt = flame.fast * (1 - Math.exp(-radius / large));
    flame.stretched = (0.157 * (felt / Math.max(1e-3, flame.slow)) ** 2) / Math.sqrt(Math.max(1, stirred));
    if (flame.stretched > petrol.quench && !ideal.instant) {
      flame.dead = true;
    }
    const lasts = flame.eddy / Math.max(1e-3, flame.slow),
      runs = flame.dead ? 0 : density * flame.front;
    flame.taken = Math.min(
      mass,
      flame.taken + runs * (flame.fast * (1 - Math.exp(-radius / large)) + flame.slow) * seconds,
    );
    let next = Math.min(
      flame.taken,
      flame.burnt + (flame.dead ? 0 : runs * flame.slow + (flame.taken - flame.burnt) / lasts) * seconds,
    );
    // What is left of the unburnt gas ignites by itself, the hottest pockets first.
    const left = mass - flame.taken;
    if (!ideal.quiet && left > 1e-3 * mass) {
      pockets.forEach((warmer, k) => {
        if (rest.burst[k]) {
          return;
        }
        rest.near[k] +=
          seconds / ignitesAfter(hands.octane, rest.heat + petrol.uneven * warmer, gas.pressure);
        if (rest.near[k] >= 1) {
          const still = rest.burst.filter((gone) => !gone).length,
            own = (mass - flame.taken) / still;
          rest.burst[k] = true;
          flame.taken += own;
          rest.rings += (own * (1 - gas.stale) * gives() * (burnt.gamma - 1)) / gas.volume;
          next += own;
          knock ??= { angle, rest: left, share: left / mass };
        }
      });
    }
    if (ideal.instant) {
      flame.taken = next = mass;
    }
    next = Math.min(mass, next);
    release(next);
    const share = next / mass;
    [0.1, 0.5, 0.9].forEach((part, k) => {
      if (marks.length === k && share >= part) {
        marks.push(angle);
      }
    });
    if (next > 0.9995 * mass) {
      flame.out = true;
    }
  }

  /** The crank on by this angle; everything else follows. */
  function step(by: number) {
    const seconds = by / ((hands.speed * PI) / 30),
      sparks = (-hands.spark * PI) / 180,
      was = angle;
    if (!ignition.cut && was < sparks && was + by >= sparks) {
      light();
    }
    if (flame.lit) {
      burn(seconds);
    }
    const warm = flame.lit ? undefined : heatNow(),
      lost =
        seconds *
        (warm === undefined
          ? loses(flame.heat, Math.min(1, (flame.burnt / gas.mass) ** 0.5)) +
            (flame.out ? 0 : loses(rest.heat, 1 - Math.min(1, (flame.burnt / gas.mass) ** 0.5)))
          : loses(warm, 1));
    if (warm === undefined && rest.mass > 1e-9 * gas.mass && !flame.out && !ideal.insulated) {
      rest.heat -=
        (seconds * loses(rest.heat, 1 - Math.min(1, (flame.burnt / gas.mass) ** 0.5))) /
        (rest.mass * (cvOf(gas.stale) + gasOf(gas.stale)));
    }
    gas.energy -= lost;
    sums.lost += lost;
    wasPressure = gas.pressure;
    angle += by;
    const next = volumeAt(angle),
      room = next - gas.volume;
    // The mean of the pressures before and after.
    gas.volume = next;
    const kept = gas.energy,
      keptHeat = rest.heat;
    gas.energy = kept - wasPressure * room;
    settle();
    const work = 0.5 * (wasPressure + gas.pressure) * room;
    gas.energy = kept - work;
    rest.heat = keptHeat;
    gas.pressure = wasPressure;
    settle();
    const inside = angle > -PI && angle < PI;
    sums[inside ? 'work' : 'pumping'] += work - air.pressure * room;
    if (gas.pressure > top.pressure) {
      top = { pressure: gas.pressure, angle };
    }
    // Gone out, what little had burnt mixes into the rest.
    const mixes = flame.dead && (flame.burnt < 0.02 * gas.mass || flame.heat < 1.1 * rest.heat);
    if (flame.lit && (mixes || (angle >= petrol.exhaust.opens && !ideal.sealed))) {
      // One gas again; what has not burnt by now goes out with it.
      gas.stale = (flame.burnt + (gas.mass - flame.burnt) * gas.stale) / gas.mass;
      flame.lit = false;
    }
    if (!flame.lit) {
      breathe(seconds);
      settle();
    }
    if (was < petrol.intake.opens && angle >= petrol.intake.opens) {
      inlet.fuel = 0;
    }
    if (was < petrol.intake.shuts - cycle && angle >= petrol.intake.shuts - cycle) {
      start.pressure = gas.pressure;
      start.volume = gas.volume;
      start.heat = heatNow();
    }
    if (angle >= 3 * PI) {
      angle -= cycle;
    }
  }
  const begin = () => {
    Object.assign(sums, { work: 0, pumping: 0, lost: 0, released: 0 });
    knock = undefined;
    top = { pressure: 0, angle: 0 };
    marks = [];
    rest.near.fill(0);
    rest.burst.fill(false);
    rest.rings = 0;
  };

  /** What the cycle since `begin` gave. `speed` is its mean, where that is not what it is now. */
  function result(speed = hands.speed) {
    const work = sums.work + sums.pumping,
      rubs = frictionWork(speed),
      degrees = (value = Number.NaN) => (value * 180) / PI;
    return {
      /** J a cycle: on the piston over all four strokes, and what is left for the brake. */
      work,
      brake: work - rubs,
      /** N m and kW at the brake. */
      torque: (work - rubs) / cycle,
      power: ((work - rubs) * speed) / 120 / 1000,
      paid: sums.paid,
      lost: sums.lost,
      released: sums.released,
      trapped: sums.trapped,
      stale: gas.stale,
      peak: { bar: top.pressure / 1e5, angle: degrees(top.angle) },
      burns: { from: degrees(marks[0]), half: degrees(marks[1]), to: degrees(marks[2]) },
      knock: knock && { ...knock, angle: degrees(knock.angle) },
    };
  }

  /** A whole cycle from where the mixture begins to be squeezed; what it gave. `each` sees every step. */
  function run(each?: () => void, by = PI / 1800) {
    const steps = Math.round(cycle / by),
      energy = gas.energy;
    begin();
    for (let k = 0; k < steps; k++) {
      step(by);
      each?.();
    }
    return { ...result(), drift: gas.energy - energy };
  }

  /** New settings between two cycles. Where the head moves, the same gas keeps its pressure and heat in the new room. */
  function adopt(next: Partial<PetrolHands>) {
    Object.assign(hands, next);
    const grows = volumeAt(angle) / gas.volume;
    gas.volume *= grows;
    gas.mass *= grows;
    gas.energy *= grows;
  }
  return {
    hands,
    gas,
    manifold,
    flame,
    rest,
    flows,
    inlet,
    sums,
    ignition,
    varies,
    run,
    step,
    begin,
    result,
    adopt,
    /** J that a kg of fresh mixture gives when it burns. */
    gives,
    get angle() {
      return angle;
    },
    /** N m on the crank now, from the gas and the piston's other side. */
    torque: () => (gas.pressure - air.pressure) * area * leverOf(crank, angle),
    heat: () => (flame.lit ? flame.heat : heatNow()),
  };
}
