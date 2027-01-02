/**
 * The Wankel of `model/wankel-engine.ts` on the bench of `model/petrol-run.ts`: its idle control, its mixture, its distributor's map of
 * the spark, the limiter, and what the bench reads and keeps of it.
 */
import { createAbout, createChance } from './engine-chance';
import { machines, sizesOf, wankel } from './engine-machine';
import { burnable, createExhaustFire } from './exhaust-fire';
import { petrol } from './petrol-engine';
import { createEasing, lateAtLaunch, outside, petrolBench, type Bench, type Cylinder, type PetrolReading, type PetrolSettings } from './petrol-run'; // prettier-ignore
import { createPetrolTask } from './petrol-tasks';
import { createWankelEngine, flameSpan, wankelRubs } from './wankel-engine';
import { swept, wankelVolume } from './wankel-geometry';

/** What is kept of each of the three chambers, one after the other, beside the bench's `samples`: Pa; K of its gas in the
 * mean and of its burnt gas; the share of its gas burnt by the fire; where the flame's two fronts stand, of the chord
 * from the trailing apex; the share that is fresh; kg/s in from the intake and out to the exhaust. */
export const wankelChannels = [
  'pressure', 'heat', 'hot', 'burnt', 'from', 'to', 'fresh', 'intake', 'exhaust',
] as const; // prettier-ignore
export type WankelChannel = (typeof wankelChannels)[number];
/** Numbers kept at each sample. */
export const wankelWide = 3 * wankelChannels.length;

const { PI, min, max } = Math,
  smallSwept = sizesOf(machines.small).swept,
  cycle = 6 * PI,
  /** A chamber goes through its cycle in three turns of the shaft, a piston in two: so many more degrees are as late. */
  slower = 1.5,
  clamp = (value: number, from: number, to: number) => max(from, min(to, value)),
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
  };

export function createWankelCylinder(bench: Bench, boost: PetrolSettings['boost']): Cylinder {
  const { speeds } = wankel,
    engine = createWankelEngine({ throttle: 0 }, {}, undefined, boost === 'none' ? undefined : boost),
    easing = createEasing(),
    about = createAbout(),
    lies = createAbout(),
    fire = createExhaustFire(swept / smallSwept, -PI, createChance(), () => engine.line.after);
  let reading = still,
    kept = new Float32Array(bench.samples * wankelWide),
    /** Whether most charges of the last cycle burnt. */
    lit = false,
    rings = 0,
    knocked: { at: number; swing: number; share: number }[] = [],
    time = 0,
    /** The idle control: the throttle it has learnt that idling takes, and what it asks for now. */
    idles = 0.15,
    opening = 0.15,
    /** Degrees that the controller holds the spark back for knocking. */
    retard = 0,
    /** K, the hottest gas in the exhaust's passage in this cycle: of its three blows one may light what the others leave. */
    hottest = 0;
  // Set, as in the four-strokes: no two charges are alike in their eddies and in how the petrol has mixed.
  engine.vary = () => ({
    stirs: about(petrolBench.differs.stirs),
    mixture: about(petrolBench.differs.mixture),
    stale: lies(petrolBench.differs.stale),
  });

  /** The distributor: earlier with the speed, by its weights, and with a thin charge, by the vacuum (set). */
  function spark(speed: number) {
    const { behind, air } = engine.line;
    return (
      5 +
      20 * clamp((speed - speeds.idle) / 3000, 0, 1) +
      10 * max(0, 1 - behind.side(1).pressure / air.pressure)
    );
  }
  function asks() {
    const { throttle, idleOwn } = bench.settings(),
      state = bench.state();
    return idleOwn || state === 'off'
      ? throttle
      : max(throttle, state === 'cranking' ? petrolBench.starts : opening);
  }
  function hands(speed: number) {
    const settings = bench.settings(),
      state = bench.state();
    Object.assign(engine.hands, {
      octane: settings.octane,
      spark: settings.sparkOwn
        ? settings.spark
        : lateAtLaunch(settings, speed)
          ? -slower * petrolBench.launch.late
          : spark(speed) - retard,
      // As the bench's controller sets it for the four-strokes' injectors.
      mixture: settings.mixtureOwn
        ? settings.mixture
        : state === 'cranking'
          ? 1.2
          : engine.hands.throttle > 0.8
            ? 1.1
            : 1,
      speed: max(speeds.stands, speed),
    });
    engine.ignition.cut = state === 'off' || bench.limited();
  }
  /** The chamber between bottom and bottom about the plug: one of the three always is. */
  const fires = () =>
    engine.chambers[[0, 1, 2].find((k) => (engine.angle + 2 * k * PI + PI + cycle) % cycle < 2 * PI) ?? 0]!;

  return {
    starter: wankel.starter,
    limit: speeds.limit,
    governs: 0,
    cycle,
    speeds,
    task: createPetrolTask,
    angle: () => engine.angle,
    step(by, speed) {
      hands(speed);
      const seconds = by / ((engine.hands.speed * PI) / 30);
      engine.hands.throttle +=
        (asks() - engine.hands.throttle) * (1 - Math.exp(-seconds / petrolBench.follows));
      engine.step(by);
      fire.step(seconds, engine.angle);
      hottest = max(hottest, engine.outlet.heat);
      time += seconds;
      rings = max(rings, fires().rings);
    },
    torque: (speed) => engine.torque() - wankelRubs(speed) / (2 * PI),
    exhaust: () => max(0, engine.line.flows.exhaust),
    line: engine.line,
    // As far as the air beside it can burn it.
    unburnt: () => {
      const { mass, burnt, fuel } = engine.outlet,
        air = max(1e-9, mass - burnt - fuel);
      return ((air + fuel) / mass) * burnable((fuel * petrol.fuel.air) / air);
    },
    heat: () => engine.outlet.heat,
    // Only the sound asks: all three chambers shake the same housing, and their sum goes on without a step.
    pressure: () => engine.chambers.reduce((sum, chamber) => sum + chamber.pressure, -2 * 1.013e5),
    rings: () => fires().rings,
    row: (at) => ({ rotary: kept.slice(at * wankelWide, (at + 1) * wankelWide) }),
    sample(samples, at) {
      const one = engine.chambers[0]!,
        burning = one.lit && one.share < 1,
        fired = (engine.angle + (engine.hands.spark * PI) / 180 + cycle) % (2 * PI);
      engine.chambers.forEach((chamber, k) => {
        const burns = chamber.lit,
          span = burns ? flameSpan(chamber, engine.angle + 2 * k * PI) : [0, 0],
          was = clamp(chamber.burnt / chamber.mass, 0, 1),
          burnt = chamber.lit ? chamber.share : 0;
        kept.set(
          [
            chamber.pressure,
            chamber.heat,
            chamber.lit ? chamber.hot : chamber.heat,
            burnt,
            span[0]!,
            span[1]!,
            chamber.lit ? (1 - chamber.stale) * (1 - burnt) : 1 - was,
            chamber.into,
            chamber.out,
          ],
          at * wankelWide + k * wankelChannels.length,
        );
      });
      samples.set(
        [
          one.pressure,
          wankelVolume(engine.angle),
          engine.flows.intake,
          engine.flows.exhaust,
          one.heat,
          one.lit ? one.hot : one.heat,
          0,
          +burning,
          one.lit ? one.share : 0,
          0,
          clamp(1 - one.burnt / one.mass, 0, 1),
          +(!engine.ignition.cut && fired < 0.14),
        ],
        at * bench.width,
      );
    },
    adopt() {
      hands(0);
      // Standing, nothing is left of the last run in the gas.
      if (bench.state() === 'off') {
        engine.rest();
      }
      engine.line.reshape(bench.settings().pipes, bench.settings().turbo);
    },
    begin() {
      engine.line.reshape(bench.settings().pipes, bench.settings().turbo);
      engine.begin();
      rings = 0;
    },
    turn(long, exhaust, out) {
      const speed = long > 0 ? (cycle / long) * (30 / PI) : bench.rpm(),
        result = engine.result(max(speeds.stands, speed)),
        torque = result.torque,
        power = (torque * speed * PI) / 30 / 1000,
        fuel = (1000 * result.paid) / petrol.fuel.heat / long,
        share = result.knock?.share ?? 0,
        exhaustHeat = exhaust ?? reading.exhaustHeat,
        mix = reading === still ? 1 : 1 - Math.exp(-long / 0.25),
        eased = (was: number, now: number) => was + mix * (now - was);
      if (share > 0) {
        knocked.push({ at: time, swing: rings, share });
      }
      knocked = knocked.filter(({ at }) => time - at < 1);
      // As in the four-strokes: the spark is taken back as it knocks, and comes again slowly, a tenth of a degree for
      // each charge: three have fired since the last time. Set: the sensor hears it from a swing of 0.5 bar, from where
      // the desk calls it knock.
      const knocks = share > 0.02 && rings > 0.5e5;
      easing.turn(long, knocks, retard >= petrolBench.retards, bench.settings());
      retard = knocks ? min(petrolBench.retards, retard + 2) : max(0, retard - 0.3);
      const next = {
          torque: eased(reading.torque, torque),
          power: eased(reading.power, power),
          fuel: eased(reading.fuel, max(0, fuel)),
          exhaustHeat: eased(reading.exhaustHeat, exhaustHeat),
          unburnt: eased(
            reading.unburnt,
            result.paid > 0 ? clamp(1 - result.released / result.paid, 0, 1) : 0,
          ),
          filling: eased(reading.filling, result.trapped / (swept * outside)),
          peak: eased(reading.peak, result.peak.bar),
          misfires: eased(reading.misfires, result.lit ? clamp(1 - result.whole / result.lit, 0, 1) : 0),
          knock: max(0, ...knocked.map((one) => one.swing)) / 1e5,
          knockShare: max(0, ...knocked.map((one) => one.share)),
          leak: eased(reading.leak ?? 0, result.in > 0 ? result.leaked / result.in : 0),
        },
        heats = next.fuel * petrol.fuel.heat * 1e-6;
      reading = {
        ...next,
        efficiency: heats > 0 ? max(0, next.power / heats) : 0,
        consumption: next.power > 0.5 ? (next.fuel * 3600) / next.power : undefined,
      };
      const banged = fire.turn({ heat: hottest, fuel: out.fuel });
      hottest = 0;
      lit = result.lit > 0 && result.whole >= 0.5 * result.lit;
      if (bench.state() === 'running') {
        const short = speeds.idle - speed;
        // It learns only while it is what feeds the engine (set: its gains).
        if (short > -300 || opening > bench.settings().throttle) {
          idles = clamp(idles + 5e-5 * clamp(short, -300, 300) * long, 0.05, petrolBench.idles);
        }
        opening = clamp(idles + 3e-4 * short, 0.05, petrolBench.idles);
      }
      const done = {
        hands: {
          spark: engine.hands.spark,
          throttle: engine.hands.throttle,
          compression: wankel.compression,
          octane: engine.hands.octane,
          mixture: engine.hands.mixture,
          speed,
        },
        exhaustHeat,
        spark: result.lit ? engine.hands.spark : undefined,
        knock: undefined,
        bang: banged,
        rotary: kept,
      };
      kept = new Float32Array(kept.length);
      return { cycle: done, now: { rpm: speed, torque, power, fuel, share, soot: 0 } };
    },
    caught: () => lit,
    runs: () => (opening = idles),
    eases: easing.by,
    stops() {
      easing.stops();
      lit = false;
    },
    still() {
      reading = { ...still, exhaustHeat: reading.exhaustHeat };
      knocked = [];
    },
    repair() {},
    reading: () => reading,
    moment: () => ({
      spark: engine.hands.spark,
      mixture: engine.hands.mixture,
      throttle: engine.hands.throttle,
      retard: bench.settings().sparkOwn ? 0 : retard,
      damage: 0,
      diesel: undefined,
      rotary: true,
    }),
  };
}
