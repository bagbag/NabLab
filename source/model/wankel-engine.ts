/**
 * The Wankel (`wankel` in `model/engine-machine.ts`, its room in `model/wankel-geometry.ts`): three chambers at once,
 * each a third of its cycle of 6 pi shaft radians from the next, on one intake and one exhaust pipe. Angles of the shaft
 * in radians, 0 where a chamber is smallest at the plug; the engine's `angle` is that of the first chamber, -pi to 5 pi.
 *
 * Each port has a small passage in the housing with gas of its own, which the pipe ends in and every chamber that the
 * port is open to shares; so a chamber that blows out into the passage drives what another one there draws. Gas passes
 * the seals at each apex into the neighbouring chamber. While it burns, two fronts go from the plug toward the chamber's
 * ends, each told by the share of the chamber's gas behind it: the rotor's squeezing of the gas from one end to the other
 * is then the gas moving with the room. Metres, kilograms, seconds, kelvins and pascals.
 */
import type { BoostKind } from './engine-boost';
import { nozzle, woschni } from './engine-gas';
import { wankel } from './engine-machine';
import { exhaustStart } from './exhaust-line';
import { createGasLine, gasLine, type GasRoom } from './gas-line';
import { gasThrough } from './gas-pipe';
import { chargeHeat, ignitesAfter, laminarSpeed, petrol, pockets, throttleShare, type PetrolMixes } from './petrol-engine'; // prettier-ignore
import {
  least,
  portArea,
  portShare,
  shapeOf,
  swept,
  wankelLever,
  wankelVolume,
  type Shape,
} from './wankel-geometry';

export const wankelBurn = {
  /** The gas's mean speed, m/s, for each turn a second of the shaft (set: two strokes of 84 mm, six times the
   * eccentricity, a turn). */
  moves: 0.168,
  /** Turbulent speed by that speed (tuned with the friction: 36 kW at 6000). */
  stirs: 2.6,
  /** How many times too hard for its speed eddies may stretch the flame before it goes out: the four-strokes' 1.5 put
   * it out in this chamber's faster gas (set). */
  quench: 3,
  /** m: half the eddies' size in the chamber at its smallest (set). */
  eddy: 3e-3,
  /** m that Woschni's formula takes as the bore (set: about the chamber's hydraulic width), K of rotor and housing. */
  across: 0.06,
  /** The housing has a hot side and a cool one, which the chamber passes by turns (set). */
  walls: { fired: 480, filling: 370 },
} as const;
/** Pa of mean pressure that seals, gears and bearings take at rest, and more for each thousand turns a minute and its
 * square (tuned with `stirs`). */
export const wankelFriction = { rest: 0.7e5, turns: 0.1e5, square: 0.012e5 } as const;

/** J a turn of the shaft that rubbing takes. */
export const wankelRubs = (speed: number) => {
  const thousands = speed / 1000;
  return (
    (wankelFriction.rest + wankelFriction.turns * thousands + wankelFriction.square * thousands ** 2) * swept
  );
};

export type WankelHands = {
  /** Degrees of the shaft before the top. */
  spark: number;
  throttle: number;
  octane: number;
  /** Fuel by what the air can burn: of what comes in. */
  mixture: number;
  /** Turns a minute of the shaft. */
  speed: number;
};
/** For the tests that know the answer: no heat to the walls, no gap at the apexes, no spark. */
export type WankelIdeal = Readonly<{ insulated?: boolean; sealed?: boolean }>;

const { PI, min, max, sqrt, exp } = Math,
  turn = 2 * PI,
  cycle = 3 * turn,
  { fresh, burnt, fuel } = petrol,
  air: number = gasLine.air,
  cvFresh = fresh.gas / (fresh.gamma - 1),
  cvBurnt = burnt.gas / (burnt.gamma - 1),
  cvOf = (share: number) => share * cvBurnt + (1 - share) * cvFresh,
  gasOf = (share: number) => share * burnt.gas + (1 - share) * fresh.gas,
  gammaOf = (share: number) => 1 + gasOf(share) / cvOf(share),
  /** An angle on the circle of the chamber's cycle, -pi to 5 pi. */
  round = (angle: number) => ((((angle + PI) % cycle) + cycle) % cycle) - PI;

/** A room with gas in it: kg in all, of it burnt gas, and of petrol that has not burnt; J of heat. */
type Gas = { mass: number; burnt: number; fuel: number; energy: number; volume: number; pressure: number; heat: number }; // prettier-ignore

function createChamber() {
  return {
    mass: 0,
    burnt: 0,
    fuel: 0,
    energy: 0,
    volume: least,
    pressure: air,
    heat: 300,
    /** While it burns: of the gas's mass, up to where the trailing front and the leading one have come, seen from the
     * trailing end, and how much of it has burnt. */
    lit: false,
    trailing: 0,
    leading: 0,
    share: 0,
    /** K of the unburnt and the burnt gas meanwhile. */
    cold: 300,
    hot: 300,
    near: pockets.map(() => 0),
    burst: pockets.map(() => false),
    rings: 0,
    /** Of the charge as it lit: fuel by what its air burns, and its share of burnt gas. */
    mixture: 1,
    stale: 0,
    density: 1,
    /** How this charge differs from the mean one. */
    stirs: 1,
    plug: 1,
    lies: 1,
    /** kg/s now, in from the intake's passage and out into the exhaust's. */
    into: 0,
    out: 0,
  };
}
export type WankelChamber = ReturnType<typeof createChamber>;

/** Where along the chamber a share of its room ends, seen from the trailing apex, and the m² of gap there. */
function slice({ gap, chord }: Shape, share: number) {
  const cells = gap.length - 1;
  let all = 0;
  for (let n = 0; n < cells; n++) {
    all += gap[n]! + gap[n + 1]!;
  }
  let left = min(1, max(0, share)) * all,
    n = 0;
  while (n < cells - 1 && left > gap[n]! + gap[n + 1]!) {
    left -= gap[n]! + gap[n + 1]!;
    n++;
  }
  const part = min(1, left / max(1e-12, gap[n]! + gap[n + 1]!));
  return {
    at: (chord * (n + part)) / cells,
    area: wankel.width * (gap[n]! + (gap[n + 1]! - gap[n]!) * part),
  };
}
/** The share of the room that lies behind this share of the chord. */
function behind({ gap }: Shape, place: number) {
  const cells = gap.length - 1;
  let all = 0,
    before = 0;
  for (let n = 0; n < cells; n++) {
    const part = gap[n]! + gap[n + 1]!;
    all += part;
    before += part * min(1, max(0, place * cells - n));
  }
  return before / all;
}

/** Of the chord from the trailing apex, where the trailing and the leading front stand in a burning chamber. */
export function flameSpan(one: WankelChamber, angle: number): readonly [from: number, to: number] {
  const shape = shapeOf(angle),
    room = one.mass / (one.pressure / (gasOf(one.stale) * one.cold)) / one.volume;
  return [
    slice(shape, one.trailing * room).at / shape.chord,
    slice(shape, 1 - (1 - one.leading) * room).at / shape.chord,
  ];
}

export type WankelEngine = ReturnType<typeof createWankelEngine>;
export function createWankelEngine(
  asked: Partial<WankelHands> = {},
  ideal: WankelIdeal = {},
  /** Without it the mixture is as asked, all of it vapour in the air. */
  mixes?: PetrolMixes,
  boost?: BoostKind,
) {
  const hands: WankelHands = { spark: 20, throttle: 1, octane: 91, mixture: 1, speed: 3000, ...asked },
    chambers = [createChamber(), createChamber(), createChamber()],
    /** The ports' passages, and what the pipes are. */
    inlet: Gas = { mass: 0, burnt: 0, fuel: 0, energy: 0, volume: wankel.ports.passage, pressure: air, heat: 300 },
    outlet: Gas = { ...inlet },
    line = createGasLine(
      wankel.pipes,
      exhaustStart,
      undefined,
      boost && { kind: boost, sizes: wankel.boost, swept },
    ),
    /** kg/s now: from the intake's passage into the chambers, and from them into the exhaust's; past the seals. */
    flows = { intake: 0, exhaust: 0, leak: 0 },
    ignition = { cut: false },
    /** Since `begin`, over all three chambers, J: `work` of the gas over the air's pressure; `lost` to the walls; fuel
     * drawn in (`paid`), burnt (`released`) and gone out of the exhaust unburnt; kg: past the seals, in at the intake's
     * pipe and out into the exhaust's; `came` and `went`: J of enthalpy through those two ends; `gained`: J that burning
     * put into the gas. `charges`: chambers that have closed on a fresh charge, their air, and how many lit. */
    sums = { work: 0, lost: 0, paid: 0, released: 0, unburnt: 0, leaked: 0, came: 0, went: 0, in: 0, out: 0, gained: 0, charges: 0, air: 0, lit: 0, whole: 0 }; // prettier-ignore
  /** What each chamber's charge gets to differ by, as it is lit. */
  let vary: () => Readonly<{ stirs: number; mixture: number; stale: number }> = () => ({
      stirs: 1,
      mixture: 1,
      stale: 1,
    }),
    angle = -PI,
    top = { pressure: 0, angle: 0 },
    marks: number[] = [],
    knock: { angle: number; share: number } | undefined,
    rings = 0;

  const share = (gas: Gas) => min(1, gas.burnt / gas.mass);
  function settle(gas: Gas) {
    const part = share(gas);
    gas.heat = gas.energy / (gas.mass * cvOf(part));
    gas.pressure = (gas.mass * gasOf(part) * gas.heat) / gas.volume;
  }
  /** A lit chamber's two parts have one pressure; the unburnt one follows it by itself. */
  function settleLit(one: WankelChamber) {
    const made = one.share * one.mass,
      cold = max(0, one.mass - made),
      own = gammaOf(one.stale),
      was = one.pressure,
      before = one.cold;
    if (made <= 1e-9 * one.mass) {
      settle(one);
      one.cold = one.hot = one.heat;
      return;
    }
    for (let k = 0; k < 3; k++) {
      one.cold = before * (one.pressure / was) ** ((own - 1) / own);
      one.pressure =
        (one.energy * (burnt.gamma - 1) +
          cold * one.cold * (gasOf(one.stale) - cvOf(one.stale) * (burnt.gamma - 1))) /
        one.volume;
    }
    one.hot = (one.pressure * one.volume - cold * gasOf(one.stale) * one.cold) / (made * burnt.gas);
    one.heat = (one.pressure * one.volume) / (one.mass * gasOf(one.stale * (1 - one.share) + one.share));
  }
  const settled = (one: WankelChamber) => (one.lit ? settleLit(one) : settle(one));

  /** Still air everywhere. */
  function rest() {
    const fill = (gas: Gas, volume: number, heat: number) => {
      gas.volume = volume;
      gas.mass = (air * volume) / (fresh.gas * heat);
      gas.burnt = gas.fuel = 0;
      gas.energy = gas.mass * cvFresh * heat;
      settle(gas);
    };
    chambers.forEach((one, k) => {
      one.lit = false;
      one.share = one.rings = 0;
      fill(one, wankelVolume(round(angle + k * turn)), 325);
    });
    fill(inlet, wankel.ports.passage, 325);
    fill(outlet, wankel.ports.passage, 500);
    flows.intake = flows.exhaust = flows.leak = 0;
    line.rest();
  }
  rest();

  /** `kg` of gas, `part` of it burnt and `petrols` of it petrol, at this enthalpy a kg, into a room; negative: out. */
  function gets(gas: Gas, kg: number, enthalpy: number, part: number, petrols: number) {
    gas.energy += kg * enthalpy;
    gas.burnt = max(0, gas.burnt + kg * part);
    gas.fuel = max(0, gas.fuel + kg * petrols);
    gas.mass += kg;
  }
  /** The burnt share of the gas as it leaves a room: while a chamber burns, its `burnt` holds only what was in it as it
   * was lit, and the fire's share is beside it. */
  function mixed(gas: Gas) {
    const one = gas as Partial<WankelChamber>;
    return one.lit ? one.stale! + one.share! * (1 - one.stale!) : share(gas);
  }
  /** From one room to another. */
  function passes(from: Gas, to: Gas, kg: number) {
    const part = mixed(from),
      petrols = from.fuel / from.mass,
      enthalpy = (cvOf(part) + gasOf(part)) * from.heat;
    // Out of a burning chamber goes its share of what was burnt before; the fire's share is a share of what is left.
    gets(
      from,
      -kg,
      enthalpy,
      (from as Partial<WankelChamber>).lit ? (from as WankelChamber).stale : part,
      petrols,
    );
    gets(to, kg, enthalpy, part, petrols);
    settled(from as WankelChamber);
    settled(to as WankelChamber);
  }
  /** Through a hole of `area` m² between two rooms: an ideal nozzle, never beyond where their pressures meet. */
  function between(one: Gas, other: Gas, area: number, seconds: number) {
    const side = (gas: Gas) => {
        const part = share(gas);
        return { pressure: gas.pressure, heat: gas.heat, gas: gasOf(part), gamma: gammaOf(part) };
      },
      flow = gasThrough(area, side(one), side(other)),
      [from, to] = flow > 0 ? [one, other] : [other, one],
      part = mixed(from),
      meets = Math.abs(one.pressure - other.pressure) / (gammaOf(part) * gasOf(part) * from.heat) / (1 / one.volume + 1 / other.volume), // prettier-ignore
      kg = min(Math.abs(flow) * seconds, meets, 0.5 * from.mass);
    if (kg > 0) {
      passes(from, to, kg);
    }
    return Math.sign(flow) * kg;
  }

  /** The pipes' ends at the passages. What comes in by the intake brings the mixture's petrol; what leaves by the exhaust
   * takes what petrol is in it. */
  const still = (gas: Gas) => () => {
      const part = share(gas);
      return { pressure: gas.pressure, heat: gas.heat, gas: gasOf(part), gamma: gammaOf(part), share: part };
    },
    intakeEnd: GasRoom = {
      side: still(inlet),
      moves(kg, heat, part) {
        const enthalpy = (cvOf(part) + gasOf(part)) * heat,
          petrols =
            kg > 0 ? ((1 - part) * hands.mixture) / (hands.mixture + fuel.air) : inlet.fuel / inlet.mass;
        gets(inlet, kg, enthalpy, part, petrols);
        sums.in += kg;
        sums.came += kg * enthalpy;
        sums.paid += kg * petrols * fuel.heat;
        settle(inlet);
      },
    },
    exhaustEnd: GasRoom = {
      side: still(outlet),
      moves(kg, heat, part) {
        const enthalpy = (cvOf(part) + gasOf(part)) * heat,
          petrols = kg < 0 ? outlet.fuel / outlet.mass : 0;
        gets(outlet, kg, enthalpy, part, petrols);
        sums.out -= kg;
        sums.went -= kg * enthalpy;
        sums.unburnt -= kg * petrols * fuel.heat;
        settle(outlet);
      },
    };

  /** The chambers and passages among each other, and the pipes, over one short time. */
  function breathe(seconds: number) {
    let drawn = 0,
      gone = 0,
      leaked = 0;
    // The chambers take the passages in turn, and the same way round as their angles: whichever is in the first third
    // of its cycle's turn goes first, so that all three see the same sequence.
    const first = chambers.findIndex((_, k) => round(angle + k * turn) < PI),
      served = chambers.map((_, k) => (first + k) % 3);
    for (const k of served) {
      const one = chambers[k]!,
        at = round(angle + k * turn),
        intake = portArea(at, wankel.ports.intake),
        exhaust = portArea(at, wankel.ports.exhaust);
      if (exhaust > 0 && one.lit) {
        // What has not burnt by now goes out with it.
        ends(one);
      }
      const in_ = intake > 0 ? between(inlet, one, intake * wankel.ports.flows, seconds) : 0,
        out = exhaust > 0 ? between(one, outlet, exhaust * wankel.ports.flows, seconds) : 0;
      one.into = in_ / seconds;
      one.out = out / seconds;
      drawn += in_;
      gone += out;
    }
    if (!ideal.sealed) {
      for (const k of served) {
        const a = chambers[k]!,
          c = chambers[(k + 1) % 3]!,
          [from, to] = a.pressure > c.pressure ? [a, c] : [c, a],
          gamma = gammaOf(mixed(from)),
          kg = min(
            wankel.leak *
              nozzle((from.mass / from.volume) as number, from.pressure, to.pressure, gamma) *
              seconds,
            (from.pressure - to.pressure) / (gamma * gasOf(mixed(from)) * from.heat) / (1 / from.volume + 1 / to.volume), // prettier-ignore
          );
        if (kg > 0) {
          passes(from, to, kg);
          leaked += kg;
        }
      }
    }
    const gate = wankel.pipes.throttle * throttleShare(hands.throttle),
      throttle = mixes?.passes?.(gate) ?? gate,
      open = (wankel.pipes.intake.port ** 2 * PI) / 4;
    line.step(seconds, { throttle, intake: open, exhaust: (wankel.pipes.exhaust.bore ** 2 * PI) / 4 }, exhaustEnd, intakeEnd); // prettier-ignore
    if (mixes) {
      const came = max(0, line.flows.throttle);
      hands.mixture = mixes.step(seconds, came, line.behind.side(-1).pressure, line.behind.holds(), line.flows.intake); // prettier-ignore
    }
    flows.intake = drawn / seconds;
    flows.exhaust = gone / seconds;
    flows.leak = leaked / seconds;
    sums.leaked += leaked;
  }

  function light(one: WankelChamber, at: number) {
    const differs = vary(),
      part = share(one),
      charge = one.mass - one.burnt - one.fuel;
    one.lit = true;
    one.stale = part;
    one.mixture = (one.fuel * fuel.air) / max(1e-9, charge) || 1e-9;
    one.stirs = differs.stirs;
    one.plug = differs.mixture;
    one.lies = differs.stale;
    one.density = one.mass / one.volume;
    one.cold = one.hot = one.heat;
    one.trailing = one.leading = behind(shapeOf(at), shapeOf(at).plug);
    one.share = 0;
    one.near.fill(0);
    one.burst.fill(false);
    sums.lit++;
    marks = [];
  }
  /** No flame any more: the chamber's gas is one again. */
  function ends(one: WankelChamber) {
    sums.whole += one.share >= 0.5 ? 1 : 0;
    one.burnt += one.share * (one.mass - one.burnt);
    one.lit = false;
    settle(one);
  }
  /** Of the unburnt charge, kg of it burns: its petrol's heat is set free, as far as its air lasts. */
  function releases(one: WankelChamber, kg: number) {
    const heat = min(one.fuel * fuel.heat, kg * (1 - one.stale) * chargeHeat(one.mixture)),
      more = kg * (1 - one.stale),
      joules = heat + more * (cvBurnt - cvFresh) * 298;
    one.fuel = max(0, one.fuel - heat / fuel.heat);
    one.energy += joules;
    sums.released += heat;
    sums.gained += joules;
  }

  function burns(one: WankelChamber, at: number, seconds: number) {
    one.rings *= exp(-seconds / 1e-3);
    const shape = shapeOf(at),
      density = one.pressure / (gasOf(one.stale) * one.cold),
      /** Of the room, what the unburnt gas behind each front takes up. */
      room = one.mass / density / one.volume,
      tail = slice(shape, one.trailing * room),
      head = slice(shape, 1 - (1 - one.leading) * room),
      slow = laminarSpeed(one.mixture * one.plug, one.cold, one.pressure, Math.min(1, one.stale * one.lies)),
      fast = one.stirs * wankelBurn.stirs * wankelBurn.moves * (hands.speed / 60) * (density / one.density) ** (1 / 3), // prettier-ignore
      large = wankelBurn.eddy * (density / one.density) ** (-1 / 3),
      stirred = (fast * large * density) / (3.3e-7 * one.cold ** 0.7),
      eddy = large * min(1, sqrt(15 / max(1, stirred))),
      // The flame is a ball until the gap stops it, then a ring in the gap until the sides do, then two fronts.
      gap = max(1e-4, (tail.area + head.area) / 2 / wankel.width),
      held = max(2e-9, ((one.leading - one.trailing) * one.mass) / density),
      radius = held < (PI * gap ** 3) / 6 ? Math.cbrt((3 * held) / (4 * PI)) : sqrt(held / (PI * gap)),
      grown = 1 - exp(-radius / large),
      /** Of each front, half of all of it. */
      front = (area: number) => min(area, 2 * PI * radius * radius, PI * radius * (area / wankel.width)),
      stretched = (0.157 * ((fast * grown) / max(1e-3, slow)) ** 2) / sqrt(max(1, stirred));
    // The flame goes out where eddies stretch it too hard: right after the spark, or with next to nothing left to burn.
    if (stretched > wankelBurn.quench) {
      ends(one);
      return;
    }
    const runs = (area: number) => (density * front(area) * (fast * grown + slow) * seconds) / one.mass,
      taken = () => one.leading - one.trailing;
    one.trailing = max(0, one.trailing - runs(tail.area));
    one.leading = min(1, one.leading + runs(head.area));
    let next = min(
      taken(),
      one.share +
        ((density * (front(tail.area) + front(head.area)) * slow) / one.mass + (taken() - one.share) / (eddy / max(1e-3, slow))) * seconds, // prettier-ignore
    );
    // What is left of the unburnt gas ignites by itself, the hottest pockets first.
    const left = 1 - taken();
    if (left > 1e-3) {
      pockets.forEach((warmer, k) => {
        if (one.burst[k]) {
          return;
        }
        // Burnt gas in the charge delays it as some more octane would: 3 % more for each tenth of the charge (Hoepke
        // and others, SAE 2012-01-0707, measured with exhaust gas led back; taken from the paper's abstract).
        const delay = ignitesAfter(hands.octane * (1 + 0.3 * one.stale), one.cold + petrol.uneven * warmer, one.pressure); // prettier-ignore
        one.near[k] = one.near[k]! + seconds / delay;
        if (one.near[k]! >= 1) {
          const end = 1 - taken(),
            own = end / one.burst.filter((gone) => !gone).length,
            back = (own * one.trailing) / max(1e-9, end);
          one.burst[k] = true;
          one.trailing -= back;
          one.leading += own - back;
          one.rings += (own * one.mass * (1 - one.stale) * chargeHeat(one.mixture) * (burnt.gamma - 1)) / one.volume; // prettier-ignore
          next += own;
          knock ??= { angle: at, share: end };
        }
      });
    }
    next = max(one.share, min(1, next));
    releases(one, (next - one.share) * one.mass);
    const before = one.share;
    one.share = next;
    [0.1, 0.5, 0.9].forEach((part, k) => {
      if (marks.length === k && next >= part && before < part) {
        marks.push(at);
      }
    });
    settleLit(one);
  }

  /** Woschni 1967: the walls get the gas's heat, the more the faster it moves and the more the fire squeezes it. */
  function cools(one: WankelChamber, at: number, seconds: number) {
    if (ideal.insulated) {
      return;
    }
    const cm = wankelBurn.moves * (hands.speed / 60),
      motored = air * ((least + swept) / one.volume) ** 1.32,
      /** From the spark until the exhaust opens, the flame out or not. */
      fired = at > (-hands.spark * PI) / 180 && at < PI && portShare(at, wankel.ports.exhaust) === 0,
      squeeze = fired ? (3.24e-3 * swept * 340) / (air * (least + swept)) * max(0, one.pressure - motored) : 0, // prettier-ignore
      { walls } = shapeOf(at),
      /** It takes its charge in and begins to squeeze it on the cool side. */
      wall = at > 2.5 * PI && at < 4.8 * PI ? wankelBurn.walls.filling : wankelBurn.walls.fired,
      from = (heat: number, part: number) =>
        seconds * woschni(wankelBurn.across, one.pressure, heat, 2.28 * cm + squeeze) * (1 + (3 * one.rings) / one.pressure) * part * walls * (heat - wall); // prettier-ignore
    if (!one.lit) {
      const joules = from(one.heat, 1);
      one.energy -= joules;
      sums.lost += joules;
      settle(one);
      return;
    }
    const covers = min(1, sqrt(one.share)),
      made = one.share * one.mass,
      // A new flame is so small that it would cool to the walls within a step: it loses no more than it is warmer.
      most = made * (cvBurnt + burnt.gas) * max(0, one.hot - wall),
      hot = most > 0 ? most * (1 - exp(-max(0, from(one.hot, covers)) / most)) : 0,
      cold = from(one.cold, 1 - covers);
    if (one.mass - made > 1e-9 * one.mass) {
      one.cold -= cold / ((one.mass - made) * (cvOf(one.stale) + gasOf(one.stale)));
    }
    one.energy -= hot + cold;
    sums.lost += hot + cold;
    settleLit(one);
  }

  /** The room on to `volume`: the mean of the pressures before and after does the work. */
  function moves(one: WankelChamber, volume: number) {
    const was = one.pressure,
      kept = one.energy,
      cold = one.cold,
      wider = volume - one.volume;
    one.volume = volume;
    one.energy = kept - was * wider;
    settled(one);
    const work = 0.5 * (was + one.pressure) * wider;
    one.energy = kept - work;
    one.cold = cold;
    one.pressure = was;
    settled(one);
    sums.work += work - air * wider;
  }

  /** The shaft on by this angle; everything else follows. */
  function step(by: number) {
    const seconds = by / ((hands.speed * PI) / 30),
      sparks = (-hands.spark * PI) / 180;
    chambers.forEach((one, k) => {
      const was = round(angle + k * turn),
        at = was + by;
      if (!ignition.cut && was < sparks && at >= sparks) {
        light(one, at);
      }
      if (one.lit) {
        burns(one, at, seconds);
      }
      cools(one, at, seconds);
      moves(one, wankelVolume(at));
      // The port shuts: the charge is in.
      if (portShare(was, wankel.ports.intake) > 0 && portShare(at, wankel.ports.intake) === 0) {
        sums.charges++;
        sums.air += one.mass - one.burnt - one.fuel;
      }
      if (one.pressure > top.pressure) {
        top = { pressure: one.pressure, angle: at };
      }
      rings = max(rings, one.rings);
    });
    angle += by;
    // A small passage fills and empties in a fraction of a millisecond.
    const parts = Math.ceil(seconds / 2e-5);
    for (let k = 0; k < parts; k++) {
      breathe(seconds / parts);
    }
    if (angle >= 5 * PI - 1e-9) {
      angle -= cycle;
    }
  }

  function begin() {
    for (const key of Object.keys(sums) as (keyof typeof sums)[]) {
      sums[key] = 0;
    }
    top = { pressure: 0, angle: 0 };
    marks = [];
    knock = undefined;
    rings = 0;
  }

  /** What the three turns since `begin` gave. `speed` is their mean, where that is not what it is now. */
  function result(speed = hands.speed) {
    const brake = sums.work - 3 * wankelRubs(speed),
      degrees = (value = Number.NaN) => (value * 180) / PI;
    return {
      ...sums,
      /** J: what is left for the shaft. */
      brake,
      torque: brake / cycle,
      power: ((brake / 3) * speed) / 60 / 1000,
      /** kg of air in a chamber as its intake shuts, the mean of them. */
      trapped: sums.charges ? sums.air / sums.charges : 0,
      peak: { bar: top.pressure / 1e5, angle: degrees(top.angle) },
      burns: { from: degrees(marks[0]), half: degrees(marks[1]), to: degrees(marks[2]) },
      knock: knock && { share: knock.share, angle: degrees(knock.angle) },
      rings,
    };
  }

  /** A whole cycle of 1080 degrees; what it gave. `each` sees every step. */
  function run(each?: () => void, by = PI / 360) {
    begin();
    for (let k = 0; k < Math.round(cycle / by); k++) {
      step(by);
      each?.();
    }
    return result();
  }

  /** kg, and J of heat, in the chambers and passages. */
  const holds = () =>
    [...chambers, inlet, outlet].reduce(
      (all, gas) => ({ mass: all.mass + gas.mass, energy: all.energy + gas.energy }),
      { mass: 0, energy: 0 },
    );

  return {
    hands,
    chambers,
    inlet,
    outlet,
    line,
    flows,
    ignition,
    sums,
    set vary(next: typeof vary) {
      vary = next;
    },
    holds,
    rest,
    step,
    begin,
    result,
    run,
    get angle() {
      return angle;
    },
    /** N m on the shaft from the gas and the housing's other side. */
    torque: () =>
      chambers.reduce((all, one, k) => all + (one.pressure - air) * wankelLever(round(angle + k * turn)), 0),
  };
}
