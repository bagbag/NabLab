/**
 * The petrol engine of `model/petrol-engine.ts` as it runs on its bench: the crank with its flywheel, what brakes it, the
 * starter, what the bench's controller does where one leaves it to it, the damage that knocking does and the tasks. All in
 * true time. Seconds, turns a minute, N m.
 */
import { pistonAt } from './engine-crank';
import type { PetrolDrive, PetrolDriveReading, PetrolDriveTaskState } from './petrol-drive';
import { createPetrolEngine, frictionWork, petrol, petrolStart, type PetrolHands } from './petrol-engine';
import { createPetrolTask, type PetrolTaskState } from './petrol-tasks';

/** What the desk asks for. `own`: one has it in one's own hand; else the controller sets it. */
export type PetrolSettings = Readonly<{
  throttle: number;
  spark: number;
  sparkOwn: boolean;
  mixture: number;
  mixtureOwn: boolean;
  idleOwn: boolean;
  compression: number;
  octane: number;
  /** The brake holds the speed; else its torque grows with the speed, and that and the engine's decide the speed. */
  hold: boolean;
  speed: number;
  /** N m that the free brake takes at 3000 turns a minute. */
  load: number;
  /** 0 none, else the task (`model/petrol-tasks.ts`). */
  task: number;
}>;
export const petrolSettings: PetrolSettings = {
  throttle: 0,
  spark: petrolStart.spark,
  sparkOwn: false,
  mixture: 1,
  mixtureOwn: false,
  idleOwn: false,
  compression: petrolStart.compression,
  octane: petrolStart.octane,
  hold: false,
  speed: 3000,
  load: 25,
  task: 0,
};
export type PetrolOrder = 'crank' | 'stop' | 'repair';

/** Set: kg m² of crank and flywheel, what the starter pushes at rest and the speed at which it no longer does, the speeds
 * of idle and of the rev limiter, N m of drag of a wholly damaged piston, and how fast the holding brake moves the speed. */
export const petrolBench = {
  inertia: 0.2,
  starter: { torque: 130, to: 500, gives: 5 },
  idle: 900,
  limit: 6500,
  damageDrag: 10,
  holds: 1500,
  /** How far from the mean a cycle's eddies and its mixture at the plug are about. */
  differs: { stirs: 0.15, mixture: 0.02 },
} as const;
/** The crank's angle a step, and the steps between two samples of a kept cycle. */
const by = Math.PI / 360,
  every = 4;
export const petrolSamples = (4 * Math.PI) / (by * every);
/** What is kept of every sample of a cycle, in this order. */
export const petrolChannels = [
  'pressure', 'volume', 'intake', 'exhaust', 'heat', 'burntHeat', 'radius', 'burning', 'burnt', 'fine', 'fresh', 'spark',
] as const; // prettier-ignore
export type PetrolChannel = (typeof petrolChannels)[number];

/** All that the cylinder held where a cycle began, from which it can be worked out again (`model/petrol-waves.ts`). */
export type PetrolSnapshot = Readonly<{
  hands: PetrolHands;
  gas: Readonly<{ mass: number; stale: number; energy: number; pressure: number; volume: number }>;
  manifold: Readonly<{ pressure: number; stale: number }>;
  inlet: Readonly<{ density: number; fuel: number }>;
  varies: Readonly<{ stirs: number; mixture: number }>;
}>;
/** One whole cycle that the engine has run. `samples`: `petrolChannels` for each of `petrolSamples` angles, from 0 at the
 * top where it fires to 4 pi. */
export type PetrolCycle = Readonly<{
  /** Counts up. */
  number: number;
  hands: PetrolHands;
  samples: Float32Array<ArrayBuffer>;
  exhaustHeat: number;
  /** Degrees before the top where the spark jumped; none where it did not. */
  spark: number | undefined;
  /** The share of the mixture that ignited by itself, where on the circle of 4 pi it began, the pressure's swing in Pa. */
  knock: Readonly<{ share: number; angle: number; swing: number; from: PetrolSnapshot }> | undefined;
  /** What had left unburnt lit in the hot pipe: where on the circle of 4 pi, and kg of fuel. */
  bang: Readonly<{ angle: number; fuel: number }> | undefined;
}>;

/** What the bench reads, over the last whole cycles. */
export type PetrolReading = Readonly<{
  torque: number;
  /** kW at the brake. */
  power: number;
  /** Power at the brake by the heat of the fuel. */
  efficiency: number;
  /** g/s of fuel, and g for each kWh at the brake; none while it gives no power. */
  fuel: number;
  consumption: number | undefined;
  /** Bar of the pressure's swing and share of the mixture that ignited by itself, of the worst of the last second. */
  knock: number;
  knockShare: number;
  exhaustHeat: number;
  peak: number;
  /** Share of the last cycles that were lit and burnt less than half. */
  misfires: number;
}>;
export type PetrolState = 'off' | 'cranking' | 'running';
export type PetrolMoment = Readonly<{
  /** Seconds since the start of the run. */
  time: number;
  state: PetrolState;
  /** What ended the last run. */
  ended: 'stalled' | 'no start' | undefined;
  rpm: number;
  /** On the crank's circle of 4 pi. */
  angle: number;
  reading: PetrolReading;
  /** As they are, whoever set them. */
  spark: number;
  mixture: number;
  throttle: number;
  /** The spark is held back for the engine's sake: degrees of it for knocking, and at the rev limiter. */
  retard: number;
  limited: boolean;
  /** 0 to 1. */
  damage: number;
  /** N m of a task's load on the shaft, beside the brake. */
  load: number;
  task: PetrolTaskState;
  /** The vehicle behind the crank, where the brake is set to drive. */
  drive: Readonly<{ reading: PetrolDriveReading; task: PetrolDriveTaskState }> | undefined;
}>;

const { PI } = Math,
  cycle = 4 * PI,
  area = (PI * petrol.bore ** 2) / 4,
  swept = 2 * petrol.crank.radius * area,
  clamp = (value: number, from: number, to: number) => Math.max(from, Math.min(to, value)),
  round = (angle: number) => ((angle % cycle) + cycle) % cycle,
  still: PetrolReading = {
    torque: 0,
    power: 0,
    efficiency: 0,
    fuel: 0,
    consumption: undefined,
    knock: 0,
    knockShare: 0,
    exhaustHeat: 293,
    peak: 1,
    misfires: 0,
  };

export type PetrolRun = ReturnType<typeof createPetrolRun>;
export function createPetrolRun(first: PetrolSettings = petrolSettings) {
  let settings = first,
    engine = createPetrolEngine({ throttle: first.throttle, compression: first.compression }),
    task = createPetrolTask(first.task),
    state: PetrolState = 'off',
    ended: PetrolMoment['ended'],
    time = 0,
    owed = 0,
    /** Radians a second. */
    turns = 0,
    cranked = 0,
    damage = 0,
    reading = still,
    /** The controller: ignition as the burning asks for it, what knocking takes off it, and its idle opening. */
    advance = 15,
    retard = 0,
    idles = 0.05,
    opening = 0,
    limited = false,
    /** Of the cycle under way: seconds, whether it began at its beginning, exhaust mass and mass times heat. */
    long = 0,
    whole = false,
    left = { mass: 0, heat: 0, fuel: 0 },
    /** kg of unburnt fuel in the exhaust, what it takes to light, and a row of chances that is the same in every run. */
    pooled = 0,
    needs = 5e-6,
    seed = 1,
    /** Pa, the widest swing of the pressure in the cycle under way. */
    rings = 0,
    from: PetrolSnapshot | undefined,
    steps = 0,
    number = 0,
    samples = new Float32Array(petrolSamples * petrolChannels.length),
    done: PetrolCycle | undefined,
    knocked: { at: number; swing: number; share: number }[] = [],
    /** The vehicle on the crank where the brake is set to "Drive", and whether one has switched the ignition off. */
    drive: PetrolDrive | undefined,
    keyOff = false;
  const chance = () => (seed = (seed * 48271) % 2147483647) / 2147483647,
    /** Off 1 by about this much, seldom by over twice of it. */
    about = (much: number) => 1 + much * 1.4 * (chance() + chance() + chance() - 1.5);
  const rpm = () => (turns * 30) / PI;
  const snapshot = (): PetrolSnapshot => ({
    hands: { ...engine.hands },
    gas: { ...engine.gas },
    manifold: { ...engine.manifold },
    inlet: { ...engine.inlet },
    varies: { ...engine.varies },
  });

  /** Degrees that the controller lights later where the engine pulls hard at low speed and would knock: known before it does. */
  const lugs = (throttle: number) =>
    16 * clamp((throttle - 0.25) / 0.35, 0, 1) * clamp((2800 - rpm()) / 1600, 0, 1);

  /** What the engine gets for the next cycle. */
  function hands(): PetrolHands {
    const cranking = state === 'cranking',
      // Barely turning, a charge has time to knock: the controller lights late until the engine is away.
      slow = cranking || rpm() < 700,
      throttle = (drive || !settings.hold) && !settings.idleOwn && state !== 'off' ? Math.max(settings.throttle, opening) : settings.throttle; // prettier-ignore
    return {
      throttle,
      compression: settings.compression,
      octane: settings.octane,
      spark: settings.sparkOwn
        ? settings.spark
        : clamp((slow ? 2 : advance - lugs(throttle)) - retard, -10, 50),
      mixture: settings.mixtureOwn ? settings.mixture : cranking ? 1.2 : throttle > 0.8 ? 1.1 : 1,
      speed: Math.max(150, rpm()),
    };
  }

  function sample() {
    const at = Math.round(round(engine.angle) / (by * every)) % petrolSamples,
      { flame, gas, flows, rest, hands: used } = engine,
      burning = flame.lit && !flame.out && !flame.dead,
      share = flame.lit ? Math.min(1, flame.burnt / gas.mass) : 0,
      spark = round(engine.angle + (used.spark * PI) / 180),
      heat = engine.heat(),
      stale = flame.lit ? (flame.burnt + (gas.mass - flame.burnt) * gas.stale) / gas.mass : gas.stale;
    samples.set(
      [
        gas.pressure,
        swept / (used.compression - 1) + area * pistonAt(petrol.crank, engine.angle),
        flows.intake,
        flows.exhaust,
        flame.lit ? (flame.burnt > 0 ? share * flame.heat + (1 - share) * rest.heat : rest.heat) : heat,
        flame.lit ? flame.heat : heat,
        flame.lit ? flame.radius : 0,
        +burning,
        share,
        flame.lit ? flame.eddy : 0,
        clamp(1 - stale, 0, 1),
        +(!engine.ignition.cut && (spark < 0.14 || spark > cycle - 0.04)),
      ],
      at * petrolChannels.length,
    );
  }

  /** The crank has come round: what the cycle gave, and what the next one is given. */
  function turn() {
    const speed = long > 0 ? (cycle / long) * (30 / PI) : rpm(),
      result = engine.result(Math.max(150, speed)),
      fired = result.released > 1,
      drag = damage * petrolBench.damageDrag,
      torque = (result.work - frictionWork(speed)) / cycle - drag,
      power = (torque * speed * PI) / 30 / 1000,
      burnt = fired ? result.paid / petrol.fuel.heat : engine.inlet.fuel / petrol.fuel.heat,
      fuel = (1000 * burnt) / long,
      share = result.knock?.share ?? 0,
      swing = rings;
    if (!whole) {
      return;
    }
    number++;
    if (share > 0) {
      knocked.push({ at: time, swing, share });
    }
    knocked = knocked.filter(({ at }) => time - at < 1);
    // A quarter of what lay in the pipe is blown out; enough of it lights where a hot charge follows and meets it.
    pooled = 0.75 * pooled + left.fuel;
    const lights = pooled > needs && left.mass > 0 && left.heat / left.mass > 750,
      bang = lights
        ? { angle: petrol.exhaust.opens + (0.12 + 0.3 * chance()) * PI, fuel: pooled }
        : undefined;
    if (lights) {
      pooled = 0;
      needs = 3e-6 + 8e-6 * chance();
    }
    const exhaustHeat = left.mass > 0 ? left.heat / left.mass : reading.exhaustHeat,
      mix = reading === still ? 1 : 1 - Math.exp(-long / 0.25),
      eased = (was: number, now: number) => was + mix * (now - was),
      next = {
        torque: eased(reading.torque, torque),
        power: eased(reading.power, power),
        fuel: eased(reading.fuel, fuel),
        exhaustHeat: eased(reading.exhaustHeat, exhaustHeat),
        peak: eased(reading.peak, result.peak.bar),
        misfires: eased(
          reading.misfires,
          +(
            result.paid > 0 &&
            !engine.ignition.cut &&
            result.released < 0.5 * result.trapped * engine.gives()
          ),
        ),
        knock: Math.max(0, ...knocked.map((one) => one.swing)) / 1e5,
        knockShare: Math.max(0, ...knocked.map((one) => one.share)),
      },
      heats = next.fuel * petrol.fuel.heat * 1e-6;
    reading = {
      ...next,
      efficiency: heats > 0 ? Math.max(0, next.power / heats) : 0,
      consumption: next.power > 0.2 ? (next.fuel * 3600) / next.power : undefined,
    };
    done = {
      number,
      hands: { ...engine.hands, speed },
      samples: samples.slice(),
      exhaustHeat,
      spark: fired ? engine.hands.spark : undefined,
      knock:
        result.knock && from
          ? { share, swing, angle: round((result.knock.angle * PI) / 180), from }
          : undefined,
      bang,
    };
    // Set: heavy knocking scuffs the crown, a share of the mixture beyond a tenth over some thousand cycles.
    damage = Math.min(1, damage + 0.0006 * Math.max(0, share - 0.08));

    // The controller: it lets half of the mixture burn a little after the top, and takes the spark back when it knocks.
    if (share > 0.02) {
      retard = Math.min(30, retard + 2);
    } else {
      retard = Math.max(0, retard - 0.1);
    }
    if (
      fired &&
      !retard &&
      !lugs(engine.hands.throttle) &&
      state === 'running' &&
      !settings.sparkOwn &&
      Number.isFinite(result.burns.half)
    ) {
      advance = clamp(advance + clamp(0.3 * (result.burns.half - 9), -1.5, 1.5), 0, 50);
    }
    if (state === 'running') {
      const short = petrolBench.idle - speed;
      idles = clamp(idles + 6e-5 * short * long, 0, 0.3);
      opening = clamp(idles + 1.2e-4 * short, 0, 0.35);
    }
    task.cycle(long, { rpm: speed, power, fuel, share, settings });
  }

  /** A new cycle begins here. */
  function begin() {
    engine.adopt(hands());
    // Set: no two cycles are alike in their eddies and in how the petrol has mixed.
    engine.varies.stirs = about(petrolBench.differs.stirs);
    engine.varies.mixture = about(petrolBench.differs.mixture);
    engine.begin();
    from = snapshot();
    long = 0;
    left = { mass: 0, heat: 0, fuel: 0 };
    rings = 0;
    whole = true;
  }

  /** The vehicle takes and gives at the crank. Rolled fast enough with the ignition on, the engine runs again. */
  function roll(vehicle: PetrolDrive, seconds: number, free: number) {
    const next = vehicle.step(seconds, free, { state, throttle: settings.throttle, burns: reading.fuel });
    if (state === 'off' && !keyOff && (next * 30) / PI > petrolBench.starter.to) {
      state = 'running';
      ended = undefined;
      idles = Math.max(idles, 0.04);
    }
    return next;
  }

  function off(why?: PetrolMoment['ended']) {
    state = 'off';
    ended = why;
    turns = drive ? turns : 0;
    opening = 0;
    reading = { ...still, exhaustHeat: reading.exhaustHeat };
    knocked = [];
    done = undefined;
    task.stopped(why);
  }

  /** One step of the crank; the seconds it took. */
  function step() {
    const seconds = by / turns,
      was = engine.angle,
      speed = rpm();
    limited = speed > petrolBench.limit || (limited && speed > petrolBench.limit - 200);
    engine.ignition.cut = state === 'off' || limited;
    engine.hands.speed = Math.max(150, speed);
    engine.step(by);
    long += seconds;
    time += seconds;
    rings = Math.max(rings, engine.rest.rings);
    if (engine.flows.exhaust > 0) {
      left.mass += engine.flows.exhaust * seconds;
      left.heat += engine.flows.exhaust * seconds * engine.heat();
      left.fuel +=
        (engine.flows.exhaust * seconds * (1 - engine.gas.stale) * engine.hands.mixture) /
        (engine.hands.mixture + petrol.fuel.air);
    }
    if (++steps % every === 0) {
      sample();
    }
    const holding = !drive && settings.hold && state === 'running';
    if (holding) {
      const reach = (petrolBench.holds * PI * seconds) / 30;
      turns += clamp((settings.speed * PI) / 30 - turns, -reach, reach);
    } else {
      const { torque, to } = petrolBench.starter,
        starts = state === 'cranking' ? torque * Math.max(0, 1 - speed / to) : 0,
        brakes = settings.hold || drive ? 0 : (settings.load * speed) / 3000,
        sum =
          engine.torque() +
          starts -
          frictionWork(speed) / cycle -
          damage * petrolBench.damageDrag -
          (state === 'cranking' ? 0 : brakes + task.load);
      turns = Math.sqrt(
        Math.max(0, turns * turns + (2 * sum * by) / (drive?.inertia ?? petrolBench.inertia)),
      );
    }
    if (drive) {
      turns = roll(drive, seconds, turns);
    }
    if (engine.angle < was) {
      turn();
      begin();
    }
    if (state === 'cranking') {
      cranked += seconds;
      if (rpm() > petrolBench.starter.to + 50) {
        state = 'running';
        idles = Math.max(idles, 0.04);
      } else if (cranked > petrolBench.starter.gives) {
        off('no start');
      }
    } else if (state === 'running' && rpm() < 250) {
      off('stalled');
    } else if (state === 'off' && (drive ? !turns : rpm() < 150)) {
      // It comes to rest.
      turns = 0;
      reading = { ...still, exhaustHeat: reading.exhaustHeat };
      knocked = [];
    }
    return seconds;
  }

  return {
    /** Sets the brake to "Drive" with this vehicle, or back. */
    couple(vehicle: PetrolDrive | undefined) {
      drive = vehicle;
    },
    set(next: PetrolSettings) {
      if (next.task !== settings.task) {
        task = createPetrolTask(next.task);
      }
      settings = next;
    },
    order(order: PetrolOrder) {
      if (order === 'crank' && state === 'off') {
        state = 'cranking';
        keyOff = false;
        ended = undefined;
        cranked = 0;
        turns = Math.max(turns, 1);
        whole = false;
      } else if (order === 'stop' && state !== 'off') {
        state = 'off';
        keyOff = true;
        opening = 0;
        task.stopped(undefined);
      } else if (order === 'repair') {
        damage = 0;
      }
    },
    /** Runs on by this much true time. */
    advance(seconds: number) {
      // What a slow machine cannot work out within reason is dropped: the engine then runs behind, and never halts.
      owed = Math.min(owed + seconds, 0.5);
      while (owed > 0) {
        if (turns > 0) {
          owed -= step();
          continue;
        }
        // Standing, only the vehicle moves on.
        const stands = drive ? Math.min(owed, 0.002) : owed;
        time += stands;
        owed -= stands;
        if (drive) {
          turns = roll(drive, stands, 0);
        }
        if (state === 'off') {
          engine.adopt(hands());
        }
      }
      task.tick(seconds, state === 'running', rpm(), settings);
    },
    /** The last whole cycle, if a new one is there since it was asked. */
    take(): PetrolCycle | undefined {
      const taken = done;
      done = undefined;
      return taken;
    },
    get moment(): PetrolMoment {
      const used = turns > 0 ? engine.hands : hands();
      return {
        time,
        state,
        ended,
        rpm: rpm(),
        angle: round(engine.angle),
        reading,
        spark: used.spark,
        mixture: used.mixture,
        throttle: used.throttle,
        retard: settings.sparkOwn ? 0 : retard,
        limited,
        damage,
        load: task.load,
        task: task.state,
        drive: drive && { reading: drive.reading, task: drive.task },
      };
    },
  };
}
