/**
 * The two-stroke of `model/hot-bulb-engine.ts` on the bench of `model/petrol-run.ts`: its governor, the hand that swings
 * its flywheel, the blowlamp, and what the bench reads and keeps of it.
 */
import { dieselBench, dieselStandIn } from './diesel-cylinder';
import { createAbout } from './engine-chance';
import { pistonAt } from './engine-crank';
import { hotBulb, sizesOf } from './engine-machine';
import { bulbEngine, bulbFriction, createHotBulbEngine } from './hot-bulb-engine';
import { outside, petrolBench, type Bench, type Cylinder, type PetrolReading } from './petrol-run';
import { createPetrolTask } from './petrol-tasks';

/** What is kept of this engine beside the bench's `samples`, for each of its angles: Pa in the crankcase, mg of fuel on
 * the bulb and of its vapour, W of the burning, kg/s through the air flaps and the share of the stroke's fuel that has
 * burnt, and of the cylinder and of the bulb behind its neck the share of burnt gas, and kg in the bulb. The bench's `intake` is the flow through the transfer port. */
export const bulbChannels = [
  'crankcase',
  'film',
  'vapor',
  'rate',
  'flap',
  'burnt',
  'share',
  'within',
  'inside',
] as const;
export type BulbChannel = (typeof bulbChannels)[number];

/** The idle control's shares of the most fuel (set). The quantity it learns is the pump's short stroke at idle. Below
 * the idle speed it gives more for the moment: a hot bulb lights early in a slow engine, and with the learnt quantity
 * alone it sags to some 200 rpm for the first minute and a half after a start. A bulb that goes cold misses with either,
 * and the speed hunts. */
const idleMost = 0.14,
  liftMost = 0.22;

const { PI, min, max } = Math,
  cycle = 2 * PI,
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

export function createHotBulbCylinder(bench: Bench): Cylinder {
  const { speeds, dose, swing } = hotBulb,
    { area, swept } = sizesOf(hotBulb),
    engine = createHotBulbEngine(),
    about = createAbout();
  let reading = still,
    kept = new Float32Array(bench.samples * bulbChannels.length),
    /** The governor: its idle quantity and what it asks for now, both as shares of the most. Set: its gains. */
    idles = 0.15,
    opening = 0,
    /** Whether the crank turns backwards just now: it changes with every `turnBack`. */
    reversed = false,
    /** J out through the port in the cycle under way, and their kg: the exhaust's heat. */
    left = { mass: 0, heat: 0 };
  const set = () => bench.settings().bulb!;

  /** What the engine gets now. */
  function hands() {
    const { throttle, idleOwn } = bench.settings(),
      state = bench.state(),
      least = idleOwn ? 0 : state === 'cranking' ? dose.starting / dose.most : opening,
      // Starting, the hand pumps only as it swings the wheel against the wished way, up onto the compression: the early
      // fire then throws it back the way it is wished.
      held = state === 'off' || bench.limited() || (state === 'cranking' && reversed === set().backwards),
      share = held ? 0 : min(max(throttle, least), bench.governed());
    engine.hands.fuel = dose.most * share;
    engine.hands.lamp = set().lamp;
  }

  return {
    starter: swing,
    limit: speeds.limit,
    governs: speeds.governs,
    cycle,
    speeds,
    task: () => createPetrolTask(0),
    angle: () => engine.angle,
    turnBack() {
      reversed = !reversed;
      engine.turnBack();
    },
    wanted: () => set().backwards,
    step(by, speed) {
      hands();
      engine.hands.speed = max(speeds.stands / 4, speed);
      engine.step(by);
      const out = engine.flows.exhaust * (by / ((engine.hands.speed * PI) / 30));
      if (out > 0) {
        left.mass += out;
        left.heat += out * engine.gas.heat;
      }
    },
    torque: (speed) => engine.torque() - bulbFriction(speed) / cycle,
    exhaust: () => engine.flows.exhaust,
    line: engine.line,
    unburnt: () => 0,
    heat: () => engine.gas.heat,
    pressure: () => engine.gas.pressure,
    rings: () => 0,
    below: () => engine.crankcase.burnt / engine.crankcase.mass,
    row: (at) => ({ bulb: kept.slice(at * bulbChannels.length, (at + 1) * bulbChannels.length) }),
    sample(samples, at) {
      const { gas, flows, shot, bulb, crankcase } = engine,
        both = (key: 'mass' | 'burnt' | 'vapor') => gas[key] + bulb.gas[key];
      const burnt = shot.paid > 0 ? min(1, shot.released / shot.paid) : 0;
      kept.set(
        [
          crankcase.pressure,
          1e6 * bulb.film,
          1e6 * both('vapor'),
          shot.rate,
          flows.flap,
          burnt,
          gas.burnt / gas.mass,
          bulb.gas.burnt / bulb.gas.mass,
          bulb.gas.mass,
        ],
        at * bulbChannels.length,
      );
      samples.set(
        [
          gas.pressure,
          engine.rooms.clearance + area * pistonAt(hotBulb.crank, engine.angle),
          flows.intake,
          flows.exhaust,
          gas.heat,
          gas.heat,
          0,
          0,
          0,
          0,
          clamp(1 - (both('burnt') + both('vapor')) / both('mass'), 0, 1),
          0,
        ],
        at * bench.width,
      );
    },
    adopt() {
      hands();
      // Standing, nothing is left of the last run in the gas; the bulb keeps its heat.
      if (bench.state() === 'off') {
        engine.rest();
      }
      engine.line.reshape(bench.settings().pipes);
    },
    stands(seconds) {
      engine.hands.lamp = set().lamp;
      engine.stands(seconds);
    },
    begin() {
      engine.line.reshape(bench.settings().pipes);
      // Set, as in the four-strokes: no two injections are alike, nor how a charge mixes, lights and burns.
      engine.varies.fuel = about(dieselBench.differs.fuel);
      engine.varies.delay = about(dieselBench.differs.delay);
      engine.varies.stirs = about(petrolBench.differs.stirs);
      engine.begin();
      left = { mass: 0, heat: 0 };
    },
    turn(long, _exhaust, _unburnt, _belt) {
      const speed = long > 0 ? (cycle / long) * (30 / PI) : bench.rpm(),
        result = engine.result(max(speeds.stands, speed)),
        torque = result.torque,
        power = (torque * speed * PI) / 30 / 1000,
        fuel = (1000 * result.paid) / bulbEngine.fuel.heat / long,
        exhaustHeat = left.mass > 0 ? left.heat / left.mass : reading.exhaustHeat,
        mix = reading === still ? 1 : 1 - Math.exp(-long / 0.25),
        eased = (was: number, now: number) => was + mix * (now - was),
        next = {
          torque: eased(reading.torque, torque),
          power: eased(reading.power, power),
          fuel: eased(reading.fuel, fuel),
          exhaustHeat: eased(reading.exhaustHeat, exhaustHeat),
          unburnt: eased(reading.unburnt, result.paid > 0 ? min(1, result.unburnt / result.paid) : 0),
          filling: eased(reading.filling, result.air / (swept * outside)),
          peak: eased(reading.peak, result.peak.bar),
          knock: 0,
          knockShare: 0,
          misfires: eased(reading.misfires, +(result.paid > 0 && result.released < 0.5 * result.paid)),
        },
        heats = next.fuel * bulbEngine.fuel.heat * 1e-6;
      reading = {
        ...next,
        efficiency: heats > 0 ? max(0, next.power / heats) : 0,
        consumption: next.power > 0.5 ? (next.fuel * 3600) / next.power : undefined,
      };
      const done = {
        hands: { ...dieselStandIn, speed },
        exhaustHeat,
        spark: result.paid > 0 ? (hotBulb.nozzle.before * 180) / PI : undefined,
        knock: undefined,
        bang: undefined,
        bulb: kept,
      };
      kept = new Float32Array(kept.length);
      if (bench.state() === 'running') {
        const short = speeds.idle - speed;
        // It learns its quantity only while it is what feeds the engine.
        if (short > -100 || opening > bench.settings().throttle) {
          idles = clamp(idles + 4e-4 * short * long, 0, idleMost);
        }
        opening = clamp(idles + 2e-3 * short, 0, liftMost);
      }
      return { cycle: done, now: { rpm: speed, torque, power, fuel, share: 0, soot: 0 } };
    },
    caught: () => engine.caught,
    runs: () => (opening = dose.starting / dose.most),
    stops() {
      opening = 0;
    },
    still() {
      reading = { ...still, exhaustHeat: reading.exhaustHeat };
    },
    repair() {},
    reading: () => reading,
    moment: () => ({
      spark: 0,
      mixture: 0,
      throttle: engine.hands.fuel / dose.most,
      retard: 0,
      damage: 0,
      diesel: undefined,
      // Which way it turns is the bench's to say.
      bulb: { heat: engine.bulb.heat, lamp: set().lamp, backwards: false },
    }),
  };
}
