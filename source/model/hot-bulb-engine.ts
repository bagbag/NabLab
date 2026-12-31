/**
 * The two-stroke with a hot bulb (`hotBulb` in `model/engine-machine.ts`): the piston opens the ports, its back and the
 * crankcase are the pump that fills the cylinder, and fuel sprayed on an uncooled bulb in the head boils off it, mixes
 * and lights by the bulb's and the compression's heat. Metres, kilograms, seconds, kelvins and pascals; the crank's angle
 * in radians, 0 with the piston at the top, 2 pi a cycle, counted in the direction of turning: ports and piston are even
 * about the top, so backwards is the same engine.
 *
 * Cylinder and bulb have one pressure and one temperature, the crankcase has its own. What comes into the cylinder mixes
 * with what is there at once: the perfect-mixing model of scavenging (Hopkinson 1914; Benson and Brandham 1969). Not
 * worked out: the piston's nose and the flow it steers, the bulb's gas by itself, its neck. "Set" marks a value that is
 * chosen, not derived; "tuned" one chosen so that the engine behaves as published ones do.
 */
import { dieselDelay } from './diesel-engine';
import { leverOf, pistonAt } from './engine-crank';
import { woschni } from './engine-gas';
import { hotBulb, sizesOf } from './engine-machine';
import { createGasLine, gasLine, sweeping, type GasRoom } from './gas-line';
import { gasThrough } from './gas-pipe';
import { petrol } from './petrol-engine';

export const bulbEngine = {
  fresh: { gas: 287, gamma: 1.38 },
  burnt: petrol.burnt,
  /** K of the air at the mouth, and of liner and head, which water cools (set). */
  air: 300,
  walls: 420,
  /** Gas oil: J/kg, air by it, kg/m³, K where it boils (half of a diesel fuel has distilled by 230 to 280 °C;
   * sciencedirect.com/topics/engineering/distillation-temperature), J/kg that takes and J/(kg K) that warms it. */
  fuel: { heat: 4.25e7, air: 14.5, density: 830, boils: 530, latent: 2.5e5, holds: 2000 },
  /** The nozzle's share of the ideal flow (set). */
  nozzle: 0.7,
  /** kg of iron, J/(kg K); m² that the fire and the air reach (set). The bulb warms and cools `quicker` times faster
   * than such iron would, or one would wait minutes (set). */
  bulb: { mass: 6, holds: 500, inside: 0.06, outside: 0.05, quicker: 6 },
  /** The blowlamp: K of its flame, and W that the iron takes from it for each K that it is colder (set: some 20 s to
   * where it starts, and no hotter than about 1100 K with the lamp left under it). */
  lamp: { flame: 1400, gives: 11 },
  /** Of the heat that burns, the share that the flame, which begins in the bulb, leaves in its iron beside what the
   * mean gas passes to it (tuned: it glows by itself at its rated load and goes cold at long idle). */
  flame: 0.019,
  /** Pa of mean pressure that rings and roller bearings take, and Pa more for each m/s of the piston (set: about four
   * fifths of the piston's work reach the shaft at the rated load). */
  rubs: { rest: 0.35e5, speed: 0.03e5 },
  /** How far the gas that lights gets from its own temperature to the bulb's (tuned: it lights near the top). */
  share: 0.4,
  /** s in which the film on a bulb 300 K above the boiling point boils off (set); crank degrees in which vapour mixes
   * with the air (set); s in which mixed vapour burns once lit (set). */
  boils: 4e-3,
  mixes: 40,
  burns: 1.5e-3,
} as const;

export type BulbHands = {
  /** mg a cycle. */
  fuel: number;
  /** Turns a minute. */
  speed: number;
  lamp: boolean;
};

const { PI, min, max } = Math,
  turn = 2 * PI,
  { fresh, fuel, bulb: iron } = bulbEngine,
  { burnt } = petrol,
  cvFresh = fresh.gas / (fresh.gamma - 1),
  cvBurnt = burnt.gas / (burnt.gamma - 1),
  cvOf = (share: number) => share * cvBurnt + (1 - share) * cvFresh,
  gasOf = (share: number) => share * burnt.gas + (1 - share) * fresh.gas,
  ratioOf = (share: number) => 1 + gasOf(share) / cvOf(share);

/** J a turn that rings and bearings take at this many turns a minute. */
export const bulbFriction = (speed: number) =>
  (bulbEngine.rubs.rest + (bulbEngine.rubs.speed * 4 * hotBulb.crank.radius * speed) / 60) *
  sizesOf(hotBulb).swept;

export type HotBulbEngine = ReturnType<typeof createHotBulbEngine>;
/** `start`: K of the bulb to begin with. */
export function createHotBulbEngine(asked: Partial<BulbHands> = {}, start: number = 293) {
  const { bore, crank, ports, crankcase, pipes, compression } = hotBulb,
    { area, swept } = sizesOf(hotBulb),
    hands: BulbHands = { fuel: 0, speed: hotBulb.speeds.full, lamp: false, ...asked },
    /** Metres that the piston has uncovered of a port that opens so long before the bottom. */
    stroke = 2 * crank.radius,
    uncovered = (before: number, at: number) => max(0, pistonAt(crank, at) - pistonAt(crank, PI - before)),
    /** The room left over the piston with it at the top, from the room as the exhaust port shuts. */
    clearance = (area * pistonAt(crank, PI - ports.exhaust.before)) / (compression - 1),
    volumeAt = (at: number) => clearance + area * pistonAt(crank, at),
    /** The crankcase with its pipes to the port; it is smallest with the piston at the bottom. */
    least = swept / (crankcase.ratio - 1),
    caseAt = (at: number) => least + area * (stroke - pistonAt(crank, at)),
    /** kg in all, of them burnt gas and fuel's vapour; of the vapour what has mixed with the air. J of heat. */
    gas = { mass: 0, burnt: 0, vapor: 0, mixed: 0, energy: 0, heat: 0, pressure: 0, volume: 0 },
    sump = { mass: 0, burnt: 0, energy: 0, heat: 0, pressure: 0, volume: 0 },
    /** K of the bulb's iron, and kg of fuel that lies on it. */
    bulb = { heat: start, film: 0 },
    line = createGasLine(pipes, undefined, fresh),
    /** kg/s now: from the crankcase into the cylinder, and out of its exhaust port. */
    flows = { intake: 0, exhaust: 0, flap: 0 },
    /** Since the pump last began: kg of fuel it gave and J of heat released of it; `near`: how far to lighting by itself,
     * 0 to 1; where it lit (radians), and W released now. */
    shot = { paid: 0, released: 0, near: 0, at: undefined as number | undefined, rate: 0 },
    flame = { lit: false },
    /** How this cycle differs from the mean one: its fuel, how long that takes to light, and how briskly the charge
     * mixes and burns. */
    varies = { fuel: 1, delay: 1, stirs: 1 },
    /** Over a cycle, from one bottom to the next, J: `work` on the piston by the cylinder over the air's pressure,
     * `pumping` what the crankcase takes; heat into walls and, net, bulb; `paid` of the fuel given, `released`;
     * `exhausted`: enthalpy out through the port less what came back; `unburnt`: fuel that left. kg: of air in at the
     * crankcase (`drawn`), of it into the cylinder (`delivered`, all gas that came through the transfer port). */
    sums = { work: 0, pumping: 0, walls: 0, bulb: 0, paid: 0, released: 0, gained: 0, came: 0, exhausted: 0, unburnt: 0, drawn: 0, delivered: 0, out: 0, boiled: 0 }; // prettier-ignore
  let angle = -PI,
    /** kg that the pump has yet to give. */
    pumps = 0,
    /** As the exhaust port last shut: kg in the cylinder, of it fresh air, and of the air that came through the transfer
     * port for this filling the share that stayed. */
    shut = { mass: 0, air: 0, trapping: 0, ratio: 0 },
    /** Since the transfer port last opened: kg of fresh air through it, and of that what is still in the cylinder. */
    scavenge = { delivered: 0, stays: 0, open: false },
    /** Pa, the highest of the cycle, of cylinder and crankcase, and the least of the crankcase. */
    top = { pressure: 0, angle: 0, case: 0, least: Infinity };

  const share = () => gas.burnt / gas.mass;
  function settle() {
    const part = share();
    gas.heat = gas.energy / (gas.mass * cvOf(part));
    gas.pressure = (gas.mass * gasOf(part) * gas.heat) / gas.volume;
    const other = sump.burnt / sump.mass;
    sump.heat = sump.energy / (sump.mass * cvOf(other));
    sump.pressure = (sump.mass * gasOf(other) * sump.heat) / sump.volume;
  }
  /** Still air everywhere. */
  function rest() {
    for (const [room, volume] of [
      [gas, volumeAt(angle)],
      [sump, caseAt(angle)],
    ] as const) {
      room.volume = volume;
      room.mass = (gasLine.air * volume) / (fresh.gas * bulbEngine.air);
      room.burnt = 0;
      room.energy = room.mass * cvFresh * bulbEngine.air;
    }
    gas.vapor = gas.mixed = 0;
    pumps = 0;
    flame.lit = false;
    shot.rate = shot.paid = shot.released = 0;
    flows.intake = flows.exhaust = flows.flap = 0;
    line.rest();
    settle();
  }
  line.air.heat = bulbEngine.air;
  rest();

  /** `kg` into the cylinder (positive) or out, of gas of this heat and burnt share. */
  function moves(kg: number, heat: number, part: number) {
    const enthalpy = kg * (cvOf(part) + gasOf(part)) * heat;
    if (kg < 0) {
      const goes = min(1, -kg / gas.mass);
      sums.unburnt += goes * gas.vapor * fuel.heat;
      gas.vapor *= 1 - goes;
      gas.mixed *= 1 - goes;
      scavenge.stays *= 1 - goes;
    }
    gas.energy += enthalpy;
    gas.burnt = max(0, gas.burnt + kg * part);
    gas.mass += kg;
  }
  /** The same of the crankcase. */
  function fills(kg: number, heat: number, part: number) {
    sump.energy += kg * (cvOf(part) + gasOf(part)) * heat;
    sump.burnt = max(0, sump.burnt + kg * part);
    sump.mass += kg;
  }
  /** m³ that the piston went in the step under way. */
  let swung = 0;
  const cylinder: GasRoom = {
      side: (left) =>
        sweeping(
          {
            pressure: gas.pressure,
            heat: gas.heat,
            gas: gasOf(share()),
            gamma: ratioOf(share()),
            share: share(),
          },
          gas.volume / (gas.volume - left * swung),
        ),
      moves(kg, heat, part) {
        sums.exhausted -= kg * (cvOf(part) + gasOf(part)) * heat;
        sums.out -= kg;
        moves(kg, heat, part);
        settle();
      },
    },
    inlet: GasRoom = {
      flap: true,
      side: (left) => {
        const part = sump.burnt / sump.mass;
        return sweeping(
          { pressure: sump.pressure, heat: sump.heat, gas: gasOf(part), gamma: ratioOf(part), share: part },
          sump.volume / (sump.volume + left * swung),
        );
      },
      moves(kg, heat, part) {
        sums.drawn += kg;
        sums.came += kg * (cvOf(part) + gasOf(part)) * heat;
        fills(kg, heat, part);
        settle();
      },
    };

  /** Through the transfer port, m² open: an ideal nozzle between the two rooms, never beyond where their pressures meet. */
  function transfers(seconds: number, open: number) {
    flows.intake = 0;
    if (open <= 0) {
      return;
    }
    const steps = Math.ceil(seconds / 2e-4),
      by = seconds / steps;
    for (let k = 0; k < steps; k++) {
      const one = sump.burnt / sump.mass,
        other = share(),
        flow = gasThrough(
          open,
          { pressure: sump.pressure, heat: sump.heat, gas: gasOf(one), gamma: ratioOf(one) },
          { pressure: gas.pressure, heat: gas.heat, gas: gasOf(other), gamma: ratioOf(other) },
        ),
        [heat, part] = flow > 0 ? [sump.heat, one] : [gas.heat, other],
        meets = Math.abs(sump.pressure - gas.pressure) / (ratioOf(part) * gasOf(part) * heat) / (1 / gas.volume + 1 / sump.volume), // prettier-ignore
        kg = Math.sign(flow) * min(Math.abs(flow) * by, meets);
      moves(kg, heat, part);
      fills(-kg, heat, part);
      if (kg > 0) {
        scavenge.delivered += kg * (1 - part);
        scavenge.stays += kg * (1 - part);
      }
      settle();
      sums.delivered += kg;
      flows.intake += kg / seconds;
    }
  }

  /** The bulb's iron over so many s: what comes in by W, what the air and the glow take. */
  function glows(seconds: number, joules: number) {
    const holds = (iron.mass * iron.holds) / iron.quicker,
      { heat } = bulb,
      lost = iron.outside * (12 * (heat - 293) + 0.8 * 5.67e-8 * (heat ** 4 - 293 ** 4));
    bulb.heat +=
      (joules +
        seconds * ((hands.lamp ? bulbEngine.lamp.gives * max(0, bulbEngine.lamp.flame - heat) : 0) - lost)) /
      holds;
  }

  /** The pump's spray, the film on the bulb, what boils off it, mixes, lights and burns. */
  function burns(seconds: number) {
    shot.rate = 0;
    if (pumps > 0) {
      const { nozzle: hole } = hotBulb,
        rate = bulbEngine.nozzle * (PI / 4) * hole.holes * hole.across ** 2 * Math.sqrt(2 * fuel.density * max(1e5, hole.pressure * 1e5 - gas.pressure)), // prettier-ignore
        kg = min(pumps, rate * seconds);
      pumps -= kg;
      bulb.film += kg;
      shot.paid += kg;
      sums.paid += kg * fuel.heat;
    }
    // What a cold bulb cannot boil runs out of it; more than two full strokes' worth does not stay.
    const spills = max(0, bulb.film - 2e-6 * hotBulb.dose.most);
    bulb.film -= spills;
    sums.unburnt += spills * fuel.heat;
    const over = bulb.heat - fuel.boils;
    let takes = 0;
    if (over > 0 && bulb.film > 0) {
      const kg = bulb.film * (1 - Math.exp((-seconds * over) / (bulbEngine.boils * 300)));
      bulb.film -= kg;
      gas.vapor += kg;
      gas.mass += kg;
      gas.energy += kg * cvFresh * fuel.boils;
      sums.gained += kg * cvFresh * fuel.boils;
      takes = kg * (fuel.latent + fuel.holds * (fuel.boils - 320));
      sums.boiled += takes;
    }
    gas.mixed +=
      max(0, gas.vapor - gas.mixed) *
      (1 - Math.exp((-seconds * 6 * hands.speed * varies.stirs) / bulbEngine.mixes));
    if (!flame.lit && gas.mixed > 1e-6) {
      const lights = gas.heat + bulbEngine.share * (bulb.heat - gas.heat);
      shot.near += seconds / varies.delay / dieselDelay(lights, gas.pressure);
      if (shot.near >= 1) {
        flame.lit = true;
        shot.at = angle;
      }
    }
    if (flame.lit) {
      const air = max(0, gas.mass - gas.burnt - gas.vapor),
        kg = min(gas.mixed, air / fuel.air) * (1 - Math.exp((-seconds * varies.stirs) / bulbEngine.burns)),
        made = kg * (1 + fuel.air);
      gas.mixed -= kg;
      gas.vapor -= kg;
      gas.burnt += made;
      // Both kinds count their heat from 0 K; the fuel's is what it gives at 298 K.
      gas.energy += kg * fuel.heat + made * (cvBurnt - cvFresh) * 298;
      sums.gained += kg * fuel.heat + made * (cvBurnt - cvFresh) * 298;
      shot.released += kg * fuel.heat;
      shot.rate = (kg * fuel.heat) / seconds;
      sums.released += kg * fuel.heat;
    }
    return takes;
  }

  /** The crank on by this angle; everything else follows. */
  function step(by: number) {
    const seconds = by / ((hands.speed * PI) / 30),
      was = angle,
      begins = hotBulb.nozzle.before;
    if (hands.fuel > 0 && was < -begins && was + by >= -begins) {
      pumps = hands.fuel * 1e-6 * varies.fuel;
      shot.paid = shot.released = shot.near = 0;
      shot.at = undefined;
      flame.lit = false;
    }
    settle();
    const takes = burns(seconds);
    settle();
    // Heat into liner, head and crown, and into or out of the bulb.
    const passes = woschni(bore, gas.pressure, gas.heat, (2.28 * 4 * crank.radius * hands.speed) / 60),
      side = (PI * bore * gas.volume) / area,
      walls = seconds * passes * (2 * area + side) * (gas.heat - bulbEngine.walls),
      fire = bulbEngine.flame * shot.rate * seconds,
      into = seconds * passes * iron.inside * (gas.heat - bulb.heat) + fire;
    gas.energy -= walls + into;
    sums.walls += walls;
    sums.bulb += into;
    glows(seconds, into - takes);
    settle();
    // The piston: the mean of the pressures before and after, in the cylinder and behind it.
    angle += by;
    const next = volumeAt(angle),
      room = next - gas.volume;
    swung = room;
    for (const [one, volume, sum] of [
      [gas, next, 'work'],
      [sump, caseAt(angle), 'pumping'],
    ] as const) {
      const held = one.pressure,
        kept = one.energy,
        wider = volume - one.volume;
      one.volume = volume;
      one.energy = kept - held * wider;
      settle();
      const work = 0.5 * (held + one.pressure) * wider;
      one.energy = kept - work;
      settle();
      sums[sum] += (sum === 'work' ? 1 : -1) * (work - gasLine.air * wider);
    }
    if (gas.pressure > top.pressure) {
      top.pressure = gas.pressure;
      top.angle = angle;
    }
    top.case = max(top.case, sump.pressure);
    top.least = min(top.least, sump.pressure);
    const open = (port: 'exhaust' | 'transfer') =>
      uncovered(ports[port].before, angle) * ports[port].wide * ports.flows;
    const opens = open('transfer');
    if (opens > 0 && !scavenge.open) {
      scavenge.delivered = scavenge.stays = 0;
    }
    scavenge.open = opens > 0;
    transfers(seconds, opens);
    line.step(
      seconds,
      { throttle: pipes.throttle, intake: crankcase.flap, exhaust: open('exhaust') },
      cylinder,
      inlet,
    );
    flows.exhaust = line.flows.exhaust;
    // Through the air flaps into the crankcase.
    flows.flap = line.flows.intake;
    // The port shuts: what is in the cylinder now stays for the fire.
    const shuts = -PI + ports.exhaust.before;
    if (was < shuts && angle >= shuts) {
      shut = {
        mass: gas.mass,
        air: max(0, gas.mass - gas.burnt - gas.vapor),
        trapping: scavenge.delivered > 0 ? scavenge.stays / scavenge.delivered : 0,
        ratio: scavenge.delivered / gas.mass,
      };
    }
    if (was < PI - ports.exhaust.before && angle >= PI - ports.exhaust.before) {
      flame.lit = false;
      shot.rate = 0;
    }
    if (angle >= PI - 1e-9) {
      angle -= turn;
    }
  }

  function begin() {
    for (const key of Object.keys(sums) as (keyof typeof sums)[]) {
      sums[key] = 0;
    }
    top = { pressure: 0, angle: 0, case: 0, least: Infinity };
  }

  /** What the cycle since `begin` gave. `speed` is its mean, where that is not what it is now. */
  function result(speed = hands.speed) {
    const work = sums.work - sums.pumping,
      brake = work - bulbFriction(speed),
      kg = sums.paid / fuel.heat,
      /** kg of the outside's air that the stroke would hold. */
      full = (swept * gasLine.air) / (fresh.gas * bulbEngine.air);
    return {
      /** J a cycle: on the piston less what the pump takes, and what is left for the shaft. */
      work,
      brake,
      pumping: sums.pumping,
      torque: brake / turn,
      power: (brake * speed) / 60 / 1000,
      efficiency: sums.paid > 0 ? max(0, brake / sums.paid) : 0,
      consumption: brake > 0 && kg > 0 ? (3.6e9 * kg) / brake : undefined,
      paid: sums.paid,
      released: sums.released,
      unburnt: sums.unburnt,
      walls: sums.walls,
      bulb: sums.bulb,
      boiled: sums.boiled,
      /** J of heat that came into the gas (fuel burnt and its vapour), of enthalpy in at the crankcase and out through
       * the exhaust port. */
      gained: sums.gained,
      came: sums.came,
      exhausted: sums.exhausted,
      drawn: sums.drawn,
      out: sums.out,
      delivery: sums.delivered / full,
      /** Of the gas as the exhaust port shut, the share that is fresh air; of the air that came through the transfer
       * port for that filling, what stayed. */
      scavenging: shut.mass > 0 ? shut.air / shut.mass : 0,
      trapping: shut.trapping,
      /** kg of that air by the kg in the cylinder as the port shut. */
      ratio: shut.ratio,
      air: shut.air,
      peak: { bar: top.pressure / 1e5, angle: (top.angle * 180) / PI },
      crankcase: { most: top.case / 1e5, least: top.least / 1e5 },
      /** Degrees from the top where it lit, none where it did not. */
      lit: shot.at === undefined ? undefined : (shot.at * 180) / PI,
      bulbHeat: bulb.heat,
    };
  }

  /** A whole cycle from the bottom; what it gave. `each` sees every step. */
  function run(each?: () => void, by = PI / 360) {
    begin();
    for (let k = 0; k < Math.round(turn / by); k++) {
      step(by);
      each?.();
    }
    return result();
  }

  return {
    hands,
    gas,
    crankcase: sump,
    bulb,
    line,
    flows,
    flame,
    shot,
    varies,
    run,
    step,
    begin,
    result,
    rest,
    /** A standing engine's bulb over so many seconds. */
    stands(seconds: number) {
      for (let left = seconds; left > 0; left -= 0.5) {
        glows(min(0.5, left), 0);
      }
    },
    /** The crank is thrown back: from here on the angle counts the other way. */
    turnBack() {
      angle = -angle;
    },
    /** Most of the last stroke's fuel has burnt. */
    get caught() {
      return shot.paid > 0 && shot.released > 0.5 * shot.paid * fuel.heat;
    },
    get angle() {
      return angle;
    },
    /** m³ over the piston with it at the top, and as the exhaust port shuts. */
    rooms: { clearance, trapped: volumeAt(PI - ports.exhaust.before) },
    /** N m on the crank now, from the gas over the piston and behind it. */
    torque: () => (gas.pressure - sump.pressure) * area * leverOf(crank, angle),
  };
}
