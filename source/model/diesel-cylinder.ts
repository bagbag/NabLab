import { createDieselEngine, diesel, dieselFriction, dieselStart, type DieselHands } from './diesel-engine';
/**
 * The diesel of `model/diesel-engine.ts` on the bench of `model/petrol-run.ts`: what its governor and the automatic start
 * of injection do where one leaves it to them, how it warms from a cold start, and what the bench reads and keeps of it.
 */
import { createDieselTask } from './diesel-tasks';
import type { BoostKind } from './engine-boost';
import { createAbout } from './engine-chance';
import { pistonAt } from './engine-crank';
import { sizesOf, type Machine } from './engine-machine';
import type { PetrolHands } from './petrol-engine';
import { outside, type Bench, type Cylinder, type PetrolReading } from './petrol-run';

/** What is kept of the diesel beside the bench's `samples`, for each of its angles. */
export const dieselChannels = ['fuel', 'vapor', 'burnt', 'soot', 'reach', 'rate'] as const;
export type DieselChannel = (typeof dieselChannels)[number];
export type DieselCycle = Readonly<{
  hands: DieselHands;
  /** `dieselChannels` at each sample: mg in the cylinder of fuel injected, evaporated and burnt and of soot; m that the
   * leading fuel has flown, also past the bowl's wall, which is not worked out; W of the burning. All 0 once the exhaust
   * has opened. */
  samples: Float32Array<ArrayBuffer>;
  /** On the circle of 4 pi, where the nozzle opened and shut; none without fuel. */
  injection: Readonly<{ from: number; to: number }> | undefined;
  /** The full opening of each jet, radians. */
  cone: number;
}>;

/** Set: °C of a cold start and of a warm engine, and seconds in which it warms. */
export const dieselBench = {
  cold: -20,
  warm: 90,
  warms: 60,
  /** Seconds in which the fire warms head, crown and rings. */
  skins: 12,
  /** How far from the mean a cycle's fuel and the time it takes to light are about. */
  differs: { fuel: 0.03, delay: 0.06 },
  /** The air that a stroke draws without boost, by what it holds of the air outside (as these diesels do, 0.86 to 0.89). */
  breathes: 0.88,
} as const;

/** What stands where the petrol engine's settings are asked for: an open intake and no petrol in the air. The diesel's
 * own are in `DieselCycle`. */
export const dieselStandIn: PetrolHands = {
  spark: 0,
  throttle: 1,
  compression: 9.5,
  octane: 91,
  mixture: 0,
  speed: 0,
};

const { PI, min, max } = Math,
  cycle = 4 * PI,
  clamp = (value: number, from: number, to: number) => max(from, min(to, value)),
  round = (angle: number) => ((angle % cycle) + cycle) % cycle,
  still: PetrolReading = {
    torque: 0,
    power: 0,
    efficiency: 0,
    fuel: 0,
    consumption: undefined,
    unburnt: 0,
    filling: 0,
    knock: 0,
    knockShare: 0,
    exhaustHeat: 293,
    peak: 1,
    misfires: 0,
    diesel: { soot: 0, lambda: Infinity, rise: 0 },
  };

export function createDieselCylinder(bench: Bench, machine: Machine, boost?: BoostKind): Cylinder {
  const { speeds, dose } = machine,
    { area, swept } = sizesOf(machine),
    engine = createDieselEngine({ fuel: 0 }, {}, machine, boost);
  let reading = still,
    kept = new Float32Array(bench.samples * dieselChannels.length),
    /** The governor: its idle quantity and what it asks for now, both as shares of the most. */
    idles = 0.14,
    opening = 0,
    /** The automatic start of injection, degrees before the top. */
    advance = 10,
    cold: boolean | undefined,
    heat: number = dieselBench.warm,
    skin: number = dieselStart.skin,
    /** Whether the last whole cycle burnt most of its fuel. A crank that bounces off its compression does not run. */
    fired = false,
    /** Pa, of the last cycle: what rubs depends on it. */
    peak = 40e5,
    injection: { from: number; to: number } | undefined;
  const about = createAbout();
  /** How much more air than without boost the last cycles drew, at least 1: the most fuel a stroke follows it, as the
   * boost stop on a pump does, so that it does not smoke more. */
  const richer = () => (engine.line.boost ? max(1, reading.filling / dieselBench.breathes) : 1);

  /** What the engine gets for the next cycle. */
  function hands(): DieselHands {
    const settings = bench.settings(),
      own = settings.diesel!,
      state = bench.state();
    if (own.cold !== cold) {
      cold = own.cold;
      heat = cold ? dieselBench.cold : dieselBench.warm;
      skin = cold ? 0 : dieselStart.skin;
    }
    const governs = !settings.idleOwn && (state === 'cranking' || state === 'running'),
      least = !governs ? 0 : state === 'cranking' ? dose.starting / dose.most : opening;
    return {
      fuel: dose.most * Math.min(max(settings.throttle, least), bench.governed() * richer()),
      // Barely turning, the air is squeezed slowly and loses its heat: fuel given late still finds it hot.
      start: own.startOwn ? own.start : state === 'cranking' || bench.rpm() < speeds.slow ? 5 : advance,
      injection: own.injection,
      compression: own.compression,
      speed: max(speeds.stands, bench.rpm()),
      engine: heat,
      skin,
      air: cold ? dieselBench.cold : 20,
      glow: own.glow,
    };
  }

  return {
    starter: machine.starter.diesel,
    limit: speeds.limit.diesel,
    governs: speeds.governs.diesel,
    cycle,
    speeds,
    task: createDieselTask,
    richer,
    angle: () => engine.angle,
    step(by, speed) {
      // Switched off or at the governed top, the pump gives nothing from this moment on.
      if (bench.state() === 'off' || bench.limited()) {
        engine.hands.fuel = 0;
      }
      engine.hands.speed = max(speeds.stands, speed);
      const was = round(engine.angle);
      engine.step(by);
      if (engine.injecting) {
        injection = { from: injection?.from ?? was, to: round(engine.angle) };
      }
    },
    torque: (speed) =>
      engine.torque() - dieselFriction(speed, peak, machine) / cycle - (engine.line.boost?.belt.torque ?? 0),
    exhaust: () => engine.flows.exhaust,
    line: engine.line,
    valves: engine.valves,
    // Nothing of its fuel lights in the pipe.
    unburnt: () => 0,
    heat: () => engine.heat(),
    pressure: () => engine.gas.pressure,
    rings: () => 0,
    sample(samples, at) {
      const { gas, flows, flame, parcels, hands: used } = engine,
        own = [0, 0, 0, 0, 0, flame.rate];
      for (const one of parcels) {
        own[0] += 1e6 * one.fuel;
        own[1] += 1e6 * one.vapor;
        own[2] += 1e6 * one.burnt;
        own[3] += 1e6 * one.soot;
        own[4] = max(own[4]!, one.reach);
      }
      kept.set(own, at * dieselChannels.length);
      samples.set(
        [
          gas.pressure,
          swept / (used.compression - 1) + area * pistonAt(machine.crank, engine.angle),
          flows.intake,
          flows.exhaust,
          gas.heat,
          flame.lit ? flame.heat : gas.heat,
          // No ball of flame, so no share of it, no wrinkles and no spark.
          0,
          0,
          0,
          0,
          clamp(1 - gas.burnt / gas.mass, 0, 1),
          0,
        ],
        at * bench.width,
      );
    },
    adopt() {
      engine.adopt(hands());
      engine.line.reshape(bench.settings().pipes, bench.settings().turbo);
      if (bench.state() === 'off') {
        // Standing, it takes the outside's heat again where the start is to be cold.
        heat = cold ? dieselBench.cold : dieselBench.warm;
        skin = cold ? 0 : dieselStart.skin;
        engine.hands.engine = heat;
        engine.hands.skin = skin;
        engine.rest();
      }
    },
    begin() {
      engine.adopt(hands());
      engine.line.reshape(bench.settings().pipes, bench.settings().turbo);
      // Set: no two injections and no two sprays are alike.
      engine.varies.fuel = about(dieselBench.differs.fuel);
      engine.varies.delay = about(dieselBench.differs.delay);
      engine.begin();
      injection = undefined;
    },
    turn(long, exhaust, _out, belt) {
      const settings = bench.settings(),
        speed = long > 0 ? (cycle / long) * (30 / PI) : bench.rpm(),
        result = engine.result(max(speeds.stands, speed)),
        torque = result.brake / cycle - belt,
        power = (torque * speed * PI) / 30 / 1000,
        fuel = (1000 * result.paid) / diesel.fuel.heat / long,
        exhaustHeat = exhaust ?? reading.exhaustHeat,
        mix = reading === still ? 1 : 1 - Math.exp(-long / 0.25),
        eased = (was: number, now: number) =>
          Number.isFinite(was) && Number.isFinite(now) ? was + mix * (now - was) : now,
        next = {
          torque: eased(reading.torque, torque),
          power: eased(reading.power, power),
          fuel: eased(reading.fuel, fuel),
          exhaustHeat: eased(reading.exhaustHeat, exhaustHeat),
          unburnt: eased(reading.unburnt, result.paid > 0 ? result.unburnt / result.paid : 0),
          filling: eased(reading.filling, result.air / (swept * outside)),
          peak: eased(reading.peak, result.peak.bar),
          knock: 0,
          knockShare: 0,
          // Fuel went in and never lit.
          misfires: eased(reading.misfires, +(result.paid > 0 && !result.delay)),
          diesel: {
            soot: eased(reading.diesel!.soot, result.soot),
            lambda: eased(reading.diesel!.lambda, result.lambda),
            rise: eased(reading.diesel!.rise, result.rise),
          },
        },
        heats = next.fuel * diesel.fuel.heat * 1e-6;
      reading = {
        ...next,
        efficiency: heats > 0 ? max(0, next.power / heats) : 0,
        consumption: next.power > 0.2 ? (next.fuel * 3600) / next.power : undefined,
      };
      peak = result.peak.bar * 1e5;
      fired = result.released > 0.5 * result.paid && result.paid > 0;
      // What was injected: at the governed top the pump is shut again before the cycle ends.
      const used = { ...engine.hands, speed, fuel: (1e6 * result.paid) / diesel.fuel.heat },
        done = {
          hands: { ...dieselStandIn, speed },
          exhaustHeat,
          spark: injection ? used.start : undefined,
          knock: undefined,
          bang: undefined,
          diesel: { hands: used, samples: kept, injection, cone: engine.cone },
        };
      kept = new Float32Array(kept.length);

      // The automatic start lets half of the fuel burn a little after the top; the governor holds the idle.
      if (bench.state() === 'running') {
        if (!settings.diesel!.startOwn && speed >= speeds.slow && Number.isFinite(result.burns.half)) {
          advance = clamp(advance + clamp(0.3 * (result.burns.half - 10), -1.5, 1.5), 5, 25);
        }
        // As if it idled at 900, whatever its own idle is.
        const short = 900 * (1 - speed / speeds.idle);
        // It learns its quantity only while it is what feeds the engine: running down, that would fall to nothing and
        // stall it after.
        if (short > -300 || opening > settings.throttle) {
          idles = clamp(idles + 8e-5 * short * long, 0, 0.6);
        }
        opening = clamp(idles + 1.2e-3 * short, 0, 0.8);
        heat += (dieselBench.warm - heat) * (1 - Math.exp(-long / dieselBench.warms));
        skin += (+fired * dieselStart.skin - skin) * (1 - Math.exp(-long / dieselBench.skins));
      }
      return {
        cycle: done,
        now: { rpm: speed, torque, power, fuel, share: 0, soot: result.soot },
      };
    },
    caught: () => fired,
    // Until it has come round once, it gets what it was started with.
    runs: () => (opening = dose.starting / dose.most),
    stops() {
      opening = 0;
      fired = false;
    },
    still() {
      fired = false;
      reading = { ...still, exhaustHeat: reading.exhaustHeat };
    },
    repair: () => engine.valves.repair(),
    reading: () => reading,
    moment(turning) {
      const used = turning ? engine.hands : hands();
      return {
        spark: 0,
        mixture: 0,
        throttle: turning ? used.fuel / dose.most : bench.settings().throttle,
        retard: 0,
        damage: 0,
        diesel: {
          fuel: turning ? used.fuel : dose.most * bench.settings().throttle,
          start: used.start,
          injection: used.injection,
          compression: used.compression,
          glow: used.glow ? diesel.glow.heat : 273 + used.engine,
          engine: used.engine,
          // The lever asks for more than the air drawn can burn.
          ...(engine.line.boost &&
            bench.settings().throttle > richer() + 0.01 && { allows: dose.most * richer() }),
        },
      };
    },
  };
}
