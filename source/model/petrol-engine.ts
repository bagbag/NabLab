import type { BoostKind } from './engine-boost';
import { leverOf, pistonAt } from './engine-crank';
import { valveArea, woschni } from './engine-gas';
import { machines, sizesOf, type Machine } from './engine-machine';
import { exhaustStart } from './exhaust-line';
import { createGasLine, gasLine, sweeping, type GasRoom } from './gas-line';
import { directInjection, type DirectInjection } from './injection';
import { createValveTrain } from './valve-train';

/**
 * A four-stroke petrol engine with one cylinder on a test bench, at the speed it is given (what drives it, generator and
 * flywheel: `model/petrol-run.ts`). Metres, kilograms, seconds,
 * kelvins and pascals; the crank's angle in radians, 0 at the top where it fires, 4 pi a cycle.
 *
 * All gas has one pressure. While it burns there are two parts, burnt and unburnt, and between them a ball of flame that
 * grows from the plug until roof, wall and piston cut it off (Keck, Turbulent flame structure and speed in spark-ignition
 * engines, 19th Symp. on Combustion, 1982). Why that is enough, and when it is not: `model/petrol-knock.ts`.
 */
export const petrol = {
  /** Outside. */
  air: { pressure: gasLine.air },
  /** K: roof and piston, cylinder. */
  walls: { hot: 480, cool: 400 },
  /** Of the mixture and of what it burns to: J/(kg K), and the ratio of the specific heats (set: means over their ranges). */
  fresh: { gas: 274, gamma: 1.34 },
  burnt: { gas: 289, gamma: 1.24 },
  /** J/(kg K) of air alone and of petrol's vapour: together the fresh mixture's at mixture 1. */
  apart: { air: 287, vapor: 83 },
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
  /** Turns a minute, held by the generator. */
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
  { fresh, burnt, walls, air, fuel } = petrol,
  cvFresh = fresh.gas / (fresh.gamma - 1),
  cvBurnt = burnt.gas / (burnt.gamma - 1),
  /** Rays from the plug's gap, evenly by the solid angle they stand for. */
  rays = Array.from({ length: 96 }, (_, k) => {
    const down = 1 - (2 * (k + 0.5)) / 96;
    return [Math.sqrt(1 - down * down), down] as const;
  });
/** Pockets of unburnt gas from the hottest to the coolest: each ignites by itself when its own time has come. */
export const pockets = Array.from({ length: 12 }, (_, k) => 1 - (2 * (k + 0.5)) / 12);

/** J a kg of fresh mixture gives; beyond what the air burns, fuel gives none and takes some for itself. */
export function chargeHeat(mixture: number) {
  const { fuel } = petrol,
    share = mixture / (mixture + fuel.air),
    burns = Math.min(1, 1 / mixture) * (mixture > 1 ? Math.max(0, 1 - 0.12 * (mixture - 1)) : 1);
  return share * fuel.heat * burns;
}

/** Of the open throttle's m², the share that is open at this throttle. */
export const throttleShare = (throttle: number) => gasLine.shut + (1 - gasLine.shut) * throttle ** 2;

/** J a cycle that bearings, rings and valves take at this many turns a minute: Barnes-Moss 1975, in bar. */
export function frictionWork(speed: number, machine: Machine = machines.small) {
  const thousands = speed / 1000;
  return (0.97 + 0.15 * thousands + 0.05 * thousands * thousands) * 1e5 * sizesOf(machine).swept;
}

/** Metres between the piston's crown at its top and the rim of the roof: a test engine's head is moved to set its compression. */
export function gapOf(compression: number, machine: Machine = machines.small) {
  const { area, swept, dome } = sizesOf(machine);
  return (swept / (compression - 1) - dome) / area;
}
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
function reaches({ bore, roof, plug }: Machine, ball: number, under: number) {
  const high = roof - plug,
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
/** What mixes petrol into the pipe's air. */
export type PetrolMixes = Readonly<{
  /** What it leaves open of the throttle's m²; without it all of it. */
  passes?: (gate: number) => number;
  /** The mixture: from kg/s that came in, Pa and kg in the pipe, kg/s that went on into the cylinder; and the mixture
   * there, which comes back while that is below 0. */
  step: (seconds: number, came: number, behind: number, holds: number, gone: number, back?: number) => number;
  /** Share of the petrol that comes into the cylinder liquid and does not burn; without it none. */
  wasted?: () => number;
}>;
export function createPetrolEngine(
  asked: Partial<PetrolHands> = {},
  ideal: PetrolIdeal = {},
  /** Without it and `direct` the mixture is as asked, all of it vapour in the air. */
  mixes?: PetrolMixes,
  machine: Machine = machines.small,
  /** The petrol goes straight into the cylinder: the pipes then hold air alone. */
  direct?: DirectInjection,
  /** What fills its pipes beyond the air's pressure, if anything. */
  boost?: BoostKind,
) {
  let liquid = 0;
  const { bore, crank } = machine,
    { area, swept, dome, ball } = sizesOf(machine),
    hands: PetrolHands = { ...petrolStart, ...asked },
    valves = createValveTrain(machine, () => gapOf(hands.compression, machine), -PI),
    /** In the cylinder: kg in all, share of it that was burnt before this cycle, J of heat. */
    gas = { mass: 0, stale: 0, energy: 0, pressure: 0, volume: 0 },
    line = createGasLine(
      machine.pipes,
      exhaustStart,
      direct && { gas: petrol.apart.air, gamma: gasLine.fresh.gamma },
      boost && { kind: boost, sizes: machine.boost, swept },
    ),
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
    /** Joules over a cycle, from one bottom before it fires to the next. `paid`: of all the petrol in the charge as it
     * lit, of which the share `waste` could not burn; `potential`: of the rest, if every bit of it burnt whole. */
    sums = { work: 0, pumping: 0, lost: 0, released: 0, paid: 0, waste: 0, potential: 0, trapped: 0 },
    /** The kg of air that the cylinder had drawn as the intake last shut, and what the direct injector's controller goes
     * by: `dense` what counted of the pipe's kg/m³ as it last asked, and `per` kg of air for each kg/m³ of that. */
    meter = { air: 0, dense: 1.18, per: 0.85 * swept },
    /** Since the intake opened: kg/m³ of what came in, J of its fuel. */
    inlet = { density: 1.1, fuel: 0 },
    /** Since then, kg of the pipe's gas that came in, and of them kg of petrol's vapour. */
    drew = { mass: 0, fuel: 0, net: 0 },
    /** kg/s in and out through both valves now. */
    flows = { intake: 0, exhaust: 0 };
  /** No spark while set: the engine is off, or the rev limiter holds it back. */
  const ignition = { cut: false };
  /** How this cycle differs from the mean one: its eddies, and the mixture and the share of burnt gas that its flame meets:
   * only where that lies, not how much there is. */
  const varies = { stirs: 1, mixture: 1, stale: 1 };
  let angle = -PI,
    knock: { angle: number; rest: number; share: number } | undefined,
    top = { pressure: 0, angle: 0 },
    marks: number[] = [],
    wasPressure = 0;
  const volumeAt = (at: number) => swept / (hands.compression - 1) + area * pistonAt(crank, at),
    gammaOf = (stale: number) => 1 + gasOf(stale) / cvOf(stale),
    cvOf = (stale: number) => stale * cvBurnt + (1 - stale) * cvFresh,
    /** Of the fresh part: a mixture's, unless the petrol comes by itself; then by how much of its vapour is there. */
    freshGas = () => {
      if (!direct) {
        return fresh.gas;
      }
      const share = Math.min(1, direct.state.vapor / Math.max(1e-9, gas.mass * (1 - gas.stale)));
      return petrol.apart.air + share * (petrol.apart.vapor - petrol.apart.air);
    },
    gasOf = (stale: number) => stale * burnt.gas + (1 - stale) * freshGas(),
    fill = (pressure: number, heat: number, stale: number) => {
      gas.volume = volumeAt(angle);
      gas.stale = stale;
      gas.pressure = pressure;
      gas.mass = (pressure * gas.volume) / (gasOf(stale) * heat);
      gas.energy = gas.mass * cvOf(stale) * heat;
    },
    gives = (mixture = hands.mixture) => chargeHeat(mixture),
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
      { open } = valves,
      w =
        (open ? 6.18 : 2.28) * piston +
        (open || !flame.lit
          ? 0
          : ((3.24e-3 * swept * start.heat) / (start.pressure * start.volume)) *
            Math.max(0, pressure - motored));
    return woschni(bore, pressure, heat, w) * (1 + (3 * rest.rings) / pressure);
  }
  /** W from gas of this heat that covers this share of the walls. */
  function loses(heat: number, share: number) {
    if (ideal.insulated) {
      return 0;
    }
    const side = (PI * bore * (gas.volume - dome)) / area;
    return passes(heat) * share * (2.12 * area * (heat - walls.hot) + side * (heat - walls.cool));
  }

  /** J that the burnt gas loses in so many seconds. A new flame is so small that it would cool to the walls in less than a
   * step of a slow engine: it loses no more than what it is warmer. */
  function ballLoses(seconds: number) {
    const lost = seconds * loses(flame.heat, Math.min(1, (flame.burnt / gas.mass) ** 0.5)),
      most = flame.burnt * (cvBurnt + burnt.gas) * (flame.heat - walls.cool);
    return lost > 0 && most > 0 ? most * (1 - Math.exp(-lost / most)) : 0;
  }

  /** The share of all the gas that is burnt, by this cycle's fire too. */
  const staleNow = () =>
    flame.lit ? (flame.burnt + (gas.mass - flame.burnt) * gas.stale) / gas.mass : gas.stale;
  /** Past a valve that does not seal while it burns: out goes some of all there is, with its heat and what pushes it; what
   * comes in joins the unburnt gas. */
  function leaks(mass: number, heat: number, stale: number) {
    if (mass < 0) {
      const left = Math.max(1e-3, 1 + mass / gas.mass);
      gas.energy += mass * ((gas.energy + gas.pressure * gas.volume) / gas.mass);
      flame.taken *= left;
      flame.burnt *= left;
    } else {
      const unburnt = gas.mass - flame.burnt;
      gas.energy += mass * (cvOf(stale) + gasOf(stale)) * heat;
      gas.stale = (gas.stale * unburnt + stale * mass) / (unburnt + mass);
    }
    gas.mass += mass;
    settle();
  }

  /** m³ that the piston went in the step under way. */
  let swung = 0;
  const room: GasRoom = {
    side: (left) => {
      const stale = staleNow(),
        own = gasOf(stale);
      return sweeping(
        {
          pressure: gas.pressure,
          heat: flame.lit ? (gas.pressure * gas.volume) / (gas.mass * own) : heatNow(),
          gas: own,
          gamma: gammaOf(stale),
          share: stale,
        },
        gas.volume / (gas.volume - left * swung),
      );
    },
    moves(mass, heat, stale, by) {
      if (flame.lit) {
        leaks(mass, heat, stale);
        return;
      }
      // What comes in by the intake is the pipe's gas.
      const own =
        direct && by === 'intake' && mass > 0
          ? stale * burnt.gas + (1 - stale) * petrol.apart.air
          : gasOf(stale);
      gas.energy += mass * (cvOf(stale) + own) * heat;
      if (direct) {
        if (mass < 0) {
          direct.leaves(Math.min(1, -mass / gas.mass), by === 'intake');
        } else if (by === 'intake') {
          direct.returns();
        }
      }
      gas.stale = mass > 0 ? (gas.stale * gas.mass + stale * mass) / (gas.mass + mass) : gas.stale;
      gas.mass += mass;
      drew.net += by === 'intake' ? mass : 0;
      if (by === 'intake' && mass > 0) {
        drew.mass += mass;
        drew.fuel += (mass * hands.mixture) / (hands.mixture + fuel.air);
        inlet.fuel += (((1 - stale) * mass * hands.mixture) / (hands.mixture + fuel.air)) * fuel.heat;
      }
      settle();
    },
  };
  /** The gas in the pipes goes on at all times; the cylinder takes part while a valve is open. */
  function breathe(seconds: number) {
    if (ideal.sealed) {
      return;
    }
    const gate = machine.pipes.throttle * throttleShare(hands.throttle),
      throttle = mixes?.passes?.(gate) ?? gate;
    if (line.boost) {
      line.boost.set.crank = (hands.speed * PI) / 30;
    }
    line.step(
      seconds,
      {
        throttle,
        intake: valveArea(machine.intake, valves.intake.lift),
        exhaust: valveArea(machine.exhaust, valves.exhaust.lift),
      },
      room,
    );
    flows.intake = line.flows.intake;
    flows.exhaust = line.flows.exhaust;
    if (mixes) {
      const came = Math.max(0, line.flows.throttle),
        // What burns, and what is blown back, is the mean of all that came in.
        mean = drew.mass ? (drew.fuel * fuel.air) / (drew.mass - drew.fuel) : undefined,
        now = mixes.step(
          seconds,
          came,
          line.behind.side(-1).pressure,
          line.behind.holds(),
          flows.intake,
          mean,
        );
      hands.mixture = flows.intake > 0 ? now : (mean ?? now);
    }
  }

  function light() {
    const density = gas.mass / gas.volume;
    flame.lit = true;
    flame.density = density;
    flame.out = flame.dead = false;
    flame.radius = 1e-3;
    flame.taken = (4 / 3) * PI * flame.radius ** 3 * density * 0.25;
    flame.burnt = 0;
    if (direct) {
      const { dose, vapor, unmixed } = direct.state,
        /** What has evaporated and mixed burns; all else of the dose does not. */
        mixed = Math.max(0, vapor - unmixed);
      hands.mixture = (mixed * fuel.air) / Math.max(1e-9, gas.mass * (1 - gas.stale) - vapor);
      sums.paid = dose * fuel.heat;
      sums.waste = dose > 0 ? Math.max(0, 1 - mixed / dose) : 0;
      liquid = dose > 0 ? Math.max(0, 1 - vapor / dose) : 0;
    } else {
      sums.waste = liquid = mixes?.wasted?.() ?? 0;
      sums.paid = inlet.fuel / (1 - sums.waste);
    }
    sums.potential = gas.mass * (1 - gas.stale) * (hands.mixture / (hands.mixture + fuel.air)) * fuel.heat;
    inlet.density = line.behind.density.at(-1)!;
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
      reach = reaches(machine, ball, gapOf(hands.compression, machine) + pistonAt(crank, angle)),
      holds =
        flame.burnt / Math.max(1e-9, gas.pressure / (burnt.gas * flame.heat)) +
        (flame.taken - flame.burnt) / density;
    // The ball that holds what is in it.
    let { radius } = flame;
    for (let k = 0; k < 6; k++) {
      const { volume, front } = flameIn(reach, radius);
      radius = Math.max(
        5e-4,
        Math.min(bore + 2 * crank.radius, radius + (holds - volume) / Math.max(front, 2e-4)),
      );
    }
    flame.radius = radius;
    flame.front = flameIn(reach, radius).front;
    flame.slow = laminarSpeed(
      hands.mixture * varies.mixture,
      rest.heat,
      gas.pressure,
      Math.min(1, gas.stale * varies.stale),
    );
    // It goes with the piston's mean speed, as measured; the fire squeezes and so quickens it.
    flame.fast =
      varies.stirs *
      petrol.stirs *
      ((4 * crank.radius * hands.speed) / 60) *
      (density / flame.density) ** (1 / 3);
    // Eddies half as large as the valve's gap, squeezed with the gas; they burn across their finest sheets, which more
    // turbulence brings closer together (Tabaczynski, Ferguson and Radhakrishnan, SAE 770647).
    const large = 0.5 * machine.intake.lift * (density / inlet.density) ** (-1 / 3),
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

  /** The kg of air that a cycle now takes, by what the last one took and how dense the pipe's gas is now: of it, what
   * the burnt gas left at the top holds back (by the outside's pressure in the exhaust) does not fill the cylinder. */
  const takes = () => {
    meter.dense = Math.max(0.1, line.behind.density.at(-1)! - 1.1 / hands.compression);
    return meter.per * meter.dense;
  };
  /** The direct injector's petrol on by this step: what evaporates joins the gas, cold, and takes its heat from it. */
  function sprays(seconds: number) {
    const { drops, film } = direct!.step(
        seconds,
        { heat: flame.lit ? rest.heat : heatNow(), pressure: gas.pressure, density: gas.mass / gas.volume },
        gapOf(hands.compression, machine) + pistonAt(crank, angle),
        hands.speed,
      ),
      more = drops + film;
    if (more > 0) {
      const air = gas.mass * (1 - gas.stale);
      // Off the metal it comes at the gas's heat, which the metal paid.
      gas.energy +=
        drops * (cvFresh * directInjection.liquid.heat - directInjection.liquid.latent) +
        film * cvFresh * heatNow();
      gas.mass += more;
      gas.stale = 1 - (air + more) / gas.mass;
      settle();
    }
  }

  /** The crank on by this angle; everything else follows. */
  function step(by: number) {
    const seconds = by / ((hands.speed * PI) / 30),
      sparks = (-hands.spark * PI) / 180,
      was = angle;
    if (direct && was < direct.at() && was + by >= direct.at()) {
      direct.begin(takes());
    }
    // In the flame nothing more evaporates: what is liquid then goes out with the exhaust.
    if (direct && !flame.lit) {
      sprays(seconds);
    }
    if (!ignition.cut && was < sparks && was + by >= sparks) {
      light();
    }
    if (flame.lit) {
      burn(seconds);
    }
    const warm = flame.lit ? undefined : heatNow(),
      lost =
        warm === undefined
          ? ballLoses(seconds) +
            (flame.out ? 0 : seconds * loses(rest.heat, 1 - Math.min(1, (flame.burnt / gas.mass) ** 0.5)))
          : seconds * loses(warm, 1);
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
    swung = room;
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
    if (flame.lit && (mixes || (angle >= machine.exhaust.opens && !ideal.sealed))) {
      // One gas again; what has not burnt by now goes out with it.
      gas.stale = (flame.burnt + (gas.mass - flame.burnt) * gas.stale) / gas.mass;
      flame.lit = false;
      direct?.leaves(Math.min(1, flame.burnt / gas.mass), false);
    }
    if (direct && was < machine.exhaust.opens && angle >= machine.exhaust.opens) {
      direct.clear();
    }
    valves.step(angle, by, seconds, {
      intake: line.behind.side(1).pressure - gas.pressure,
      exhaust: line.after.side(-1).pressure - gas.pressure,
    });
    breathe(seconds);
    if (was < machine.intake.opens && angle >= machine.intake.opens) {
      inlet.fuel = 0;
      drew.mass = drew.fuel = drew.net = 0;
    }
    if (was < machine.intake.shuts - cycle && angle >= machine.intake.shuts - cycle) {
      start.pressure = gas.pressure;
      start.volume = gas.volume;
      start.heat = heatNow();
      meter.air = Math.max(0, drew.net) * (direct ? 1 : fuel.air / (hands.mixture + fuel.air));
      // Set: half of what it has learnt anew, or a cycle's error would come back turned round in the next. A throttle
      // that opened after the metering reads as more air for each kg/m³ than any cylinder takes: not learnt beyond that.
      meter.per += 0.5 * (Math.min(1.3 * swept, meter.air / meter.dense) - meter.per);
      // The charge is known now; what it gets after this still has the whole compression to evaporate in. Where the
      // injection for this charge has yet to begin, there is nothing to make up.
      if (direct && (direct.at() > PI || direct.at() < angle)) {
        direct.tops(meter.air);
      }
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
      rubs = frictionWork(speed, machine),
      degrees = (value = Number.NaN) => (value * 180) / PI;
    return {
      /** J a cycle: on the piston over all four strokes, and what is left for the shaft. */
      work,
      brake: work - rubs,
      /** N m and kW at the shaft. */
      torque: (work - rubs) / cycle,
      power: ((work - rubs) * speed) / 120 / 1000,
      paid: sums.paid,
      /** Share of the charge's petrol, by its heat, that did not burn. */
      unburnt:
        sums.paid > 0
          ? sums.waste + (1 - sums.waste) * (1 - Math.min(1, sums.released / Math.max(1e-9, sums.potential)))
          : 0,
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
    machine,
    hands,
    valves,
    staleNow,
    gas,
    line,
    flame,
    rest,
    flows,
    inlet,
    drew,
    sums,
    ignition,
    varies,
    meter,
    takes,
    direct,
    /** kg of petrol that has come for the charge under way, also where nothing lit it. */
    /** Share of the last cycle's petrol that was still liquid as its spark came. */
    liquid: () => liquid,
    fed: () => (direct ? direct.state.dose : inlet.fuel / fuel.heat / (1 - (mixes?.wasted?.() ?? 0))),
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
