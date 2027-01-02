/**
 * What boosts the engine inside its gas line (`model/gas-line.ts`): a compressor that fills a tank before the throttle,
 * driven by a turbine in the exhaust (turbo) or by a belt off the crank (Roots). SI units; the shaft in radians a second.
 * The turbo's compressor is after Gravdahl and Egeland (Centrifugal compressor surge and speed control, IEEE TCST 7,
 * 1999): Euler's work with slip, less what friction and a wrong angle of the flow at the inlet lose (their eq. 17); the
 * gas in its passage has inertia, so that it surges by itself where pipe and tank let it. "Set" marks a value that is chosen, not known.
 */
import type { Machine } from './engine-machine';
import { turboBuilt, turboStart, type TurboBuilt } from './engine-machine';
import { roundArea } from './exhaust-line';
import { gasThrough, gasWave, type GasSide } from './gas-pipe';

const { PI, abs, max, min, sqrt, tan, exp } = Math;

export type BoostKind = 'turbo' | 'belt';

export const boosting = {
  /** The tank by what a stroke sweeps: Buchman, Ramanujan and Winter's for a single (MIT, SAE Int. J. Engines 11(4),
   * 2018, doi 10.4271/03-11-04-0028). */
  tank: 7,
  /** The compressor wheel, of no dimension and so the same at any size: its blades (slip after Stanitz), their angle at
   * the inlet from the rim's direction, their sweep back at the rim, the air's density there by that at the inlet, the
   * share of the leaving swirl's head that the diffuser turns into pressure beyond the rim, friction by the inlet's
   * dynamic head, and what flow going backwards meets, as a hole of this share of the inlet. Angle, sweep, `recovers` and
   * `rubs` are fitted to Garrett's map of the GT0632SZ (homemodelenginemachinist.com, 89657-Garrett-GT0632SZ.pdf): from 120 000 to
   * 240 000 rpm the ratio is within 4 % of it, and the curve tops where the map's surge line is. Blades and density are set. */
  blades: 12,
  angle: (24 * PI) / 180,
  sweep: (40 * PI) / 180,
  thicker: 1.3,
  recovers: 0.14,
  rubs: 2.6,
  backwards: 0.6,
  /** The cooler between compressor and tank, always there: the share of the heat above the outside's air, which blows
   * through it, that it takes from the charge (set, an air-to-air cooler's). Without it a boosted petrol engine
   * knocks so that it pulls less at 4000 rpm than without boost. */
  cools: 0.7,
  /** The turbine (set): its best efficiency, at this much of the rim's speed by the speed of the jet. */
  turbine: { efficiency: 0.65, best: 0.7 },
  /** Pa over which the spring lets wastegate or bypass open beyond the limit, and s it takes (set). */
  spring: { over: 1e4, takes: 0.03 },
  /** The lift-off valve's piston has the tank's pressure on its face, and the throttle's far side and a spring on its back.
   * Pa between both from where it begins to open (`spring` of the engine's fittings) to where it has opened, and s that it
   * takes (set). */
  lifts: { over: 2e4, takes: 0.015 },
  /** Of the belt's: Pa that its bearings, gears and rotors take as if pushed against (set). Its bypass stands open with
   * the lever shut, and where the throttle holds back so much that behind it less than this share of the tank's
   * pressure is left (set): the compressor would only work against the plate. */
  drags: 1e4,
  holds: 0.75,
  /** What the desk says of the compressor's wheel (set): that it surges, when gas has run backwards for more than this
   * share of the last moment; that it is too small, when less than this share of its work becomes pressure. */
  tells: { surges: 0.04, yields: 0.35 },
} as const;

/** The compressor wheel's pressure ratio, J its shaft gives a kg of gas, and N m it takes, at this shaft speed with `flow`
 * kg/s of gas of `density` kg/m³ and `heat` K before it. */
export function compressorAt(
  { inducer, hub, exducer, tip }: Machine['boost']['wheel'],
  speed: number,
  flow: number,
  density: number,
  heat: number,
  cp: number,
  gamma: number,
) {
  const { blades, angle, sweep, thicker, recovers, rubs, backwards } = boosting,
    inlet = (PI / 4) * (inducer ** 2 - hub ** 2),
    /** m/s of the blades where half the inlet's flow comes in, and at the rim. */
    near = (speed * sqrt((inducer ** 2 + hub ** 2) / 2)) / 2,
    rim = (speed * exducer) / 2,
    slips = 1 - (0.63 * PI) / blades,
    comes = flow / density / inlet,
    leaves = max(0, flow) / (thicker * density * PI * exducer * tip),
    work = max(0, rim * (slips * rim - tan(sweep) * leaves)),
    swirls = 0.5 * (1 - recovers) * (work / max(rim, 1e-9)) ** 2,
    head =
      flow >= 0
        ? work - swirls - 0.5 * (near - comes / tan(angle)) ** 2 - 0.5 * rubs * comes ** 2
        : slips * rim * rim - swirls - 0.5 * near ** 2 + 0.5 * (comes / backwards) ** 2;
  return {
    ratio: max(0.3, 1 + head / (cp * heat)) ** (gamma / (gamma - 1)),
    head,
    work: flow >= 0 ? work : slips * rim * rim,
    torque: (abs(flow) * (exducer / 2) * (flow >= 0 ? work : slips * rim * rim)) / max(rim, 1e-9),
  };
}

/** N m that the turbine gives at this shaft speed with `flow` kg/s through its nozzle from `before` Pa to `beyond` Pa,
 * and the J it takes from each kg. */
export function turbineAt(
  wheel: number,
  speed: number,
  flow: number,
  before: number,
  beyond: number,
  heat: number,
  cp: number,
  gamma: number,
) {
  const { efficiency, best } = boosting.turbine,
    falls = cp * heat * (1 - min(1, beyond / before) ** ((gamma - 1) / gamma));
  if (flow <= 0 || falls <= 0) {
    return { torque: 0, work: 0 };
  }
  const jet = sqrt(2 * falls),
    by = (speed * wheel) / 2 / jet / best,
    torque = (flow * efficiency * falls * (2 - by) * wheel) / 2 / best / jet;
  return { torque, work: (torque * speed) / flow };
}

export type Boost = ReturnType<typeof createBoost>;
/** `swept`: m³ of the engine's stroke; `fresh` what the intake carries; `air` what the mouth meets, warmed by the
 * engine; `outside`: K of the air that cools the charge. */
export function createBoost(
  kind: BoostKind,
  own: Machine['boost'],
  swept: number,
  fresh: Readonly<{ gas: number; gamma: number }>,
  air: Readonly<{ pressure: number; heat: number }>,
  outside: number,
) {
  const volume = boosting.tank * swept,
    { gas, gamma } = fresh,
    cp = (gamma * gas) / (gamma - 1),
    cv = gas / (gamma - 1),
    /** The tank: kg, J, and of the kg the marked ones. */
    tank = { mass: 0, energy: 0, marked: 0 },
    state = {
      /** kg/s through the compressor, and rad/s of the turbo's shaft. */
      flow: 0,
      speed: 0,
      /** How far wastegate or bypass stand open, 0 to 1. */
      opens: 0,
      /** Pa behind the throttle and in the tank, and K there, as a gauge would follow them. */
      behind: air.pressure,
      pressure: air.pressure,
      heat: air.heat,
      /** How far the lift-off valve stands open, 0 to 1. */
      lifts: 0,
      /** Share of the shaft's work on the gas that has become pressure, and of the time that gas ran backwards through the
       * wheel, both as of the last third of a second. */
      yields: 0.5,
      surges: 0,
    },
    /** s since the lever passed its middle, and the s that it took from there until the tank was nearly at its limit. */
    spool = { since: 0, lag: undefined as number | undefined },
    /** Pa of gauge at which wastegate or bypass open; the desk's lever, 0 to 1; rad/s of the crank. */
    set = { limit: 5e4, lever: 0, crank: 0 },
    /** N m that the belt takes from the crank now, J it has taken since asked, and kg/s back through its bypass. */
    belt = { torque: 0, work: 0, returns: 0 },
    /** What the lift-off valve lets out of the tank: m² that stand open, kg/s, and whether it goes back to the inlet. */
    vent = { open: 0, flow: 0, back: false };
  let built = turboStart,
    sizes = own;
  /** W that the shaft puts into the gas of the step under way. */
  let gives = 0;

  const heat = () => tank.energy / (tank.mass * cv),
    pressure = () => (tank.energy * (gamma - 1)) / volume,
    side = (): GasSide & { share: number } => ({
      pressure: pressure(),
      heat: heat(),
      gas,
      gamma,
      share: tank.marked / tank.mass,
    });
  function rest() {
    tank.mass = (air.pressure * volume) / (gas * air.heat);
    tank.energy = tank.mass * cv * air.heat;
    tank.marked = 0;
    Object.assign(state, {
      flow: 0,
      speed: 0,
      opens: 0,
      behind: air.pressure,
      pressure: air.pressure,
      heat: air.heat,
      lifts: 0,
      yields: 0.5,
      surges: 0,
    });
    Object.assign(spool, { since: 0, lag: undefined }); // prettier-ignore
    vent.open = vent.flow = 0;
    belt.torque = belt.work = belt.returns = 0;
    gives = 0;
  }
  rest();
  /** The lift-off valve of a turbo on by some s. What it lets back to the inlet meets there the pipe's end with the
   * compressor drawing on it. */
  function lets(seconds: number, inlet: GasSide) {
    const { over, takes } = boosting.lifts,
      { valve, spring } = own.fittings,
      wants = max(0, min(1, (pressure() - state.behind - spring) / over));
    state.lifts += (wants - state.lifts) * (1 - exp(-seconds / takes));
    vent.back = built.liftOff === 'back';
    vent.open = state.lifts > 1e-4 ? roundArea(valve) * state.lifts : 0;
    const draws = (state.flow * inlet.gas * inlet.heat) / inlet.pressure / inlet.area!;
    vent.flow = gasThrough(vent.open, side(), vent.back ? { ...inlet, speed: (inlet.speed ?? 0) - draws } : { ...air, gas, gamma }); // prettier-ignore
  }

  return {
    kind,
    vent,
    /** Another turbo in its place: its rim goes on as fast as the old one's. */
    build(next: TurboBuilt) {
      if (next.liftOff === 'none') {
        state.lifts = vent.open = vent.flow = 0;
      }
      state.speed *= built.wheels / next.wheels;
      built = next;
      sizes = turboBuilt(own, next);
    },
    set,
    state,
    spool,
    belt,
    side,
    rest,
    /** kg in the tank, and its m³. */
    holds: () => tank.mass,
    volume,
    /** Why the tank is short of the set limit, as far as this can tell: nothing where it is there, or where wastegate or
     * bypass stand open for it. */
    short(): 'shut' | 'throttle' | 'blower' | 'exhaust' | 'surge' | 'small' | undefined {
      if (set.lever < 0.02) {
        return 'shut';
      }
      if (kind === 'turbo' && state.surges > boosting.tells.surges) {
        return 'surge';
      }
      if (state.pressure - air.pressure >= set.limit - 5e3) {
        return undefined;
      }
      if (kind === 'turbo') {
        return state.opens > 0.05 ? undefined : state.yields < boosting.tells.yields ? 'small' : 'exhaust';
      }
      return state.behind < boosting.holds * state.pressure ? 'throttle' : 'blower';
    },
    /** On by some s: what now leaves the mouth's pipe, `inlet` at its end, towards the tank. */
    draws(seconds: number, inlet: GasSide & { share: number }) {
      const wave = gasWave(inlet),
        there = pressure(),
        { spring, holds } = boosting,
        over = (there - air.pressure - set.limit) / spring.over,
        idle = kind === 'belt' && (set.lever < 0.02 || state.behind < holds * state.pressure),
        wants = idle ? 1 : max(0, min(1, over));
      state.opens += (wants - state.opens) * (1 - exp(-seconds / spring.takes));
      let flow: number;
      if (kind === 'turbo') {
        if (built.liftOff !== 'none') {
          lets(seconds, inlet);
        }
        const returns = vent.back ? vent.flow : 0,
          before = wave.still - wave.each * (state.flow - returns),
          // What comes back from the tank goes into the wheel with what the pipe brings.
          warm = returns > 0 && state.flow > returns ? inlet.heat + (returns / state.flow) * (heat() - inlet.heat) : returns > 0 ? heat() : inlet.heat, // prettier-ignore
          { ratio, torque, head, work } = compressorAt(
            sizes.wheel,
            state.speed,
            state.flow,
            before / gas / warm,
            warm,
            cp,
            gamma,
          ),
          by = seconds / sizes.duct,
          lately = 1 - exp(-seconds / 0.3);
        state.yields += (max(-1, head / max(work, 1)) - state.yields) * lately;
        state.surges += (+(state.flow < 0) - state.surges) * lately;
        gives = torque * state.speed;
        state.speed -= (seconds * torque) / sizes.inertia;
        state.flow += (by * (before * ratio - there)) / (1 + by * wave.each * ratio);
        flow = state.flow - returns;
        belt.torque = 0;
      } else {
        const turns = (sizes.belt.turn * sizes.belt.ratio) / (2 * PI),
          moves = turns * set.crank,
          back = side(),
          area = sizes.belt.bypass * state.opens;
        /** kg/s out of the pipe's end, to the rotors less back through the bypass, at this pressure there. */
        const passes = (before: number) => {
          const density = before / gas / inlet.heat,
            falls = there - before;
          state.flow = density * moves - Math.sign(falls) * sizes.belt.leak * sqrt(2 * density * abs(falls));
          // The bypass opens onto that same end: the pipe's waves are in `before` already.
          belt.returns = gasThrough(area, back, { pressure: before, heat: inlet.heat, gas, gamma });
          return state.flow - belt.returns;
        };
        // Rotors and bypass send one wave into the pipe, so its pressure and both flows are found together. With the
        // bypass's flow taken at a pressure without the rotors' wave, tank and pipe rang on without being fed.
        let low = 0.3 * wave.still,
          high = 2 * wave.still;
        for (let k = 0; k < 24; k++) {
          const middle = 0.5 * (low + high);
          if (middle > wave.still - wave.each * passes(middle)) {
            high = middle;
          } else {
            low = middle;
          }
        }
        const before = 0.5 * (low + high);
        flow = passes(before);
        gives = moves * (there - before);
        belt.torque = set.crank > 0 ? turns * (there - before + boosting.drags) : 0;
        belt.work += belt.torque * set.crank * seconds;
      }
      return flow >= 0 ? { flow, heat: inlet.heat, share: inlet.share } : { flow, heat: heat(), share: tank.marked / tank.mass }; // prettier-ignore
    },
    /** The tank after that step: `came` kg/s and `power` W of enthalpy out of the mouth's pipe, `goes` kg/s on through
     * the throttle from the tank, or back from `beyond`. */
    fills(
      seconds: number,
      came: number,
      power: number,
      share: number,
      goes: number,
      beyond: GasSide & { share: number },
    ) {
      // prettier-ignore
      const own = tank.marked / tank.mass,
        warm = heat(),
        inward = came >= 0 ? power : came * cp * warm,
        outward = goes >= 0 ? goes * cp * warm : goes * cp * beyond.heat;
      // What the lift-off valve lets out; through the cooler goes also what comes back from it by way of the inlet.
      const back = vent.back ? vent.flow : 0,
        out = vent.back ? 0 : vent.flow,
        lost = out * cp * (out >= 0 ? warm : air.heat),
        pumped = came + back,
        brings =
          came > 0 ? inward + (back > 0 ? back * cp * warm : (back * inward) / came) : pumped * cp * warm,
        cooled = pumped > 0 ? boosting.cools * max(0, brings + gives - pumped * cp * outside) : 0;
      tank.energy += seconds * (inward + gives - outward - lost - cooled);
      tank.marked += seconds * (came * (came >= 0 ? share : own) - goes * (goes >= 0 ? own : beyond.share) - max(0, out) * own); // prettier-ignore
      tank.mass += seconds * (came - goes - out);
      const follows = 1 - exp(-seconds / 0.05);
      state.pressure += (pressure() - state.pressure) * follows;
      state.heat += (heat() - state.heat) * follows;
      state.behind += (beyond.pressure - state.behind) * follows;
      if (set.lever < 0.5) {
        Object.assign(spool, { since: 0, lag: undefined });
      } else if (spool.lag === undefined) {
        spool.since += seconds;
        if (state.pressure - air.pressure > 0.9 * set.limit) {
          spool.lag = spool.since;
        }
      }
    },
    /** The turbine and its wastegate between the scroll and what follows: the kg/s through both, and
     * the W that the turbine takes from it. `alone`: the wastegate leads elsewhere. */
    drives(seconds: number, scroll: GasSide, beyond: GasSide, alone = false) {
      const { turbine } = sizes,
        gate = alone ? 0 : turbine.gate * state.opens,
        open = turbine.area + gate,
        flow = gasThrough(open, scroll, beyond),
        one = gasWave(scroll),
        other = gasWave(beyond),
        part = (flow * turbine.area) / open,
        { torque, work } = turbineAt(turbine.wheel, state.speed, part, one.still - one.each * flow, other.still + other.each * flow, scroll.heat, (scroll.gamma * scroll.gas) / (scroll.gamma - 1), scroll.gamma), // prettier-ignore
        { bearings } = sizes,
        drags = state.speed > 0 ? bearings.rest + bearings.by * state.speed : 0;
      state.speed = max(0, state.speed + (seconds * (torque - drags)) / sizes.inertia);
      return { flow, power: part * work };
    },
    /** m² of the wastegate now. */
    gate: () => sizes.turbine.gate * state.opens,
    save: () => ({ ...tank, ...state, ...set, returns: belt.returns }),
    load(saved: BoostSaved) {
      Object.assign(tank, { mass: saved.mass, energy: saved.energy, marked: saved.marked });
      for (const key of Object.keys(state) as (keyof typeof state)[]) {
        state[key] = saved[key];
      }
      Object.assign(set, { limit: saved.limit, lever: saved.lever, crank: saved.crank });
      belt.returns = saved.returns;
    },
  };
}
export type BoostSaved = Readonly<Record<'mass' | 'energy' | 'marked' | 'flow' | 'speed' | 'opens' | 'behind' | 'pressure' | 'heat' | 'lifts' | 'yields' | 'surges' | 'limit' | 'lever' | 'crank' | 'returns', number>>; // prettier-ignore
