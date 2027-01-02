/** The bench's tasks: each measures what the engine does over some seconds. A score counts only where the player had the
 * hand on what the task is about. */
import type { PetrolSettings, PetrolState } from './petrol-run';

/** A power to beat with a dyno pull (`model/engine-pull.ts`), kW: no single change to the engine as it comes reaches it,
 * but the hot bulb's, which has one that counts (tried by runs; a pull's peak differs by some 3 % from the next). */
const beats = <T extends number, M extends string>(task: T, machine: M, kilowatts: number) =>
  ({
    task,
    name: `Beat ${kilowatts} kW`,
    machine,
    key: `${machine}-pull`,
    unit: 'kW',
    less: false,
    digits: 1,
    begins: {},
    beats: kilowatts,
  }) as const;

/** `begins`: what choosing the task puts on the desk; `less`: a lower score is better; `machine`: the only engine that the
 * task's numbers are set for. */
export const petrolTasks = [
  {
    task: 0,
    name: 'Free run',
    machine: undefined,
    key: undefined,
    unit: '',
    less: false,
    digits: 0,
    begins: {},
  },
  {
    task: 1,
    name: 'Most power, no knock',
    machine: 'small',
    key: 'power',
    unit: 'kW',
    less: false,
    digits: 2,
    begins: { brake: 1, speed: 3000, octane: 91, throttle: 1, spark_own: 1, mixture_own: 1, compression: 9 },
  },
  {
    task: 2,
    name: 'Least fuel for 5 kW',
    machine: 'small',
    key: 'fuel',
    unit: 'g/kWh',
    less: true,
    digits: 0,
    begins: { brake: 1, speed: 3000, octane: 91, throttle: 0.4, spark_own: 1, mixture_own: 1 },
  },
  {
    task: 3,
    name: 'Idle under load',
    machine: 'small',
    key: 'idle',
    unit: 'rpm',
    less: true,
    digits: 0,
    begins: { brake: 0, load: 0, idle_own: 1, throttle: 0.13 },
  },
  {
    task: 4,
    name: 'Slowest idle',
    machine: 'big',
    key: 'big-idle',
    unit: 'rpm',
    less: true,
    digits: 0,
    begins: { brake: 0, load: 0, idle_own: 1, throttle: 0.12, flywheel: 250 },
  },
  {
    task: 5,
    name: 'Load by flywheel alone',
    machine: 'big',
    key: 'big-flywheel',
    unit: 'kg m²',
    less: true,
    digits: 0,
    begins: { brake: 0, load: 0, idle_own: 1, throttle: 0.12, flywheel: 150 },
  },
  beats(6, 'small', 19),
  beats(7, 'big', 28),
  beats(8, 'bulb', 41),
  beats(9, 'wankel', 60),
] as const;

export const petrolGoals = {
  /** Seconds that a score is measured over. */
  holds: 5,
  power: { speed: 3000, octane: 91 },
  fuel: { speed: 3000, power: 5, within: 0.25 },
  /** Idle up to this; then this load for these seconds. */
  idle: { most: 1400, settles: 3, load: 9, lasts: 8 },
  /** The big engine: seconds of an even idle that count. Even: the two halves differ by no more than this share. */
  slowest: { most: 200, holds: 10 },
  flywheel: { most: 160, settles: 8, load: 120, lasts: 5, recovers: 3 },
  even: 0.07,
  /** A piston with no more harm than this counts as whole. */
  whole: 0.05,
} as const;

export type PetrolTaskState = Readonly<{
  task: number;
  line: string;
  /** 0 to 1 of the measurement. */
  share: number;
  /** Of the best measurement since the run began. */
  score: number | undefined;
}>;

type Cycle = Readonly<{ rpm: number; power: number; fuel: number; share: number; settings: PetrolSettings }>;

/** The mean speed of an idle once it has been even for these seconds; none before. */
function createEven(seconds: number) {
  let halves = [0, 0],
    times = [0, 0];
  const clear = () => ((halves = [0, 0]), (times = [0, 0]));
  return {
    clear,
    get share() {
      return (times[0]! + times[1]!) / seconds;
    },
    take(passed: number, rpm: number): number | undefined {
      const half = times[0]! < seconds / 2 ? 0 : 1;
      halves[half]! += rpm * passed;
      times[half]! += passed;
      if (times[1]! < seconds / 2) {
        return;
      }
      const [first, last] = [halves[0]! / times[0]!, halves[1]! / times[1]!];
      if (Math.abs(first - last) <= petrolGoals.even * last) {
        const mean = (first + last) / 2;
        clear();
        return mean;
      }
      // Still slowing down or speeding up: the later half is the earlier one of the next try.
      halves = [halves[1]!, 0];
      times = [times[1]!, 0];
    },
  };
}

export function createPetrolTask(task: number) {
  const { holds, power, fuel, idle, slowest, flywheel } = petrolGoals,
    one = petrolTasks[task] ?? petrolTasks[0],
    /** kW that a pull is to beat. */
    goal = 'beats' in one ? one.beats : undefined;
  let measured = 0,
    /** Sums over the measurement: kW s and g. */
    energy = 0,
    burnt = 0,
    score: number | undefined,
    line = '',
    /** Of the idle task: seconds it has idled, seconds under load, the speed it idled at. */
    settled = 0,
    loaded = 0,
    at = 0,
    speeds = 0,
    /** Of the big engine's tasks: the last even idle, and what stood on the desk as its load switched on. */
    evenAt = 0,
    hands = '';
  /** All that opens the throttle, and the wheel. */
  const touched = ({ throttle, flywheel, carburettor }: PetrolSettings) =>
    [throttle, flywheel, carburettor?.screw, carburettor?.choke].join();
  const even = createEven(task === 4 ? slowest.holds : flywheel.settles);
  const begin = () => (measured = energy = burnt = 0),
    better = (next: number) => (score = score === undefined ? next : one.less ? Math.min(score, next) : Math.max(score, next)); // prettier-ignore
  /** What keeps a cycle from counting. */
  function lacks({ rpm, power: gives, share, settings }: Cycle) {
    // A carburettor's mixture is nobody's to set.
    if (!settings.sparkOwn || !(settings.mixtureOwn || settings.carburettor)) {
      return settings.carburettor
        ? 'Take the ignition into your own hand.'
        : 'Take ignition and mixture into your own hand.';
    }
    if (!settings.hold || Math.abs(rpm - power.speed) > 60) {
      return `Let the generator hold ${power.speed} rpm.`;
    }
    if (task === 1) {
      return settings.octane !== power.octane
        ? `Fill up with ${power.octane} octane.`
        : share > 0.01
          ? 'It knocks.'
          : undefined;
    }
    return Math.abs(gives - fuel.power) > fuel.within
      ? `Make ${fuel.power} kW: now ${gives.toFixed(1)}.`
      : undefined;
  }
  /** The load that switches on in a task, and how long it stays. */
  const drop = task === 3 ? idle : task === 5 ? flywheel : undefined;
  /** The big engine's two tasks: an idle set by hand on a free shaft, and for the fifth a load on top of it. */
  function big(seconds: number, rpm: number, settings: PetrolSettings) {
    if (loaded) {
      const done = flywheel.lasts + flywheel.recovers;
      if (loaded >= done) {
        return;
      }
      if (hands !== touched(settings)) {
        even.clear();
        loaded = 0;
        line = 'By the flywheel alone: throttle and wheel stay as they are under load.';
        return;
      }
      loaded += seconds;
      line =
        loaded < flywheel.lasts
          ? `Load on: ${(flywheel.lasts - loaded).toFixed(0)} s to go.`
          : 'Load off: keep it running.';
      if (loaded >= done) {
        better(settings.flywheel);
        line = `${Math.round(settings.flywheel)} kg m² carried it. Stop, then try a lighter wheel.`;
      }
      return;
    }
    const { most } = task === 4 ? slowest : flywheel;
    // A light wheel's speed swings within each cycle: only the mean has to be low enough.
    if (!settings.idleOwn || settings.hold || settings.load > 0 || rpm > 1.3 * most) {
      even.clear();
      line = !settings.idleOwn
        ? 'Take the idle into your own hand.'
        : settings.hold || settings.load > 0
          ? 'Free the shaft: generator free, load 0.'
          : `Idle below ${most} rpm: now ${Math.round(rpm)}.`;
      return;
    }
    line =
      task === 5
        ? 'Idling: wait for the load.'
        : evenAt
          ? `It ran evenly at ${evenAt} rpm. Try slower.`
          : 'Idling: hold it even.';
    const mean = even.take(seconds, rpm);
    if (mean === undefined) {
      return;
    }
    if (mean > most) {
      line = `Idle below ${most} rpm: now ${Math.round(mean)}.`;
      return;
    }
    if (task === 4) {
      better((evenAt = Math.round(mean)));
      line = `It ran evenly at ${evenAt} rpm. Try slower.`;
    } else {
      hands = touched(settings);
      loaded = 1e-9;
    }
  }
  return {
    /** N m that the task puts on the shaft now. */
    get load() {
      return drop && loaded > 0 && loaded < drop.lasts ? drop.load : 0;
    },
    get state(): PetrolTaskState {
      const says = [
        'Turn the throttle and the spark, and watch the loop.',
        'Change what you like and find the most power. No knock.',
        `Make ${fuel.power} kW with as little fuel as you can.`,
        'Set a low idle yourself. Then a load switches on.',
        'Idle as slowly as it will run evenly. The flywheel helps.',
        `Idle under ${flywheel.most} rpm; a load drops on. Carry it with a light wheel.`,
      ][task];
      return {
        task,
        line:
          line ||
          says ||
          `Beat ${goal} kW in a dyno pull${one.machine === 'small' || one.machine === 'big' ? ', the piston whole' : ''}. Change what you like.`,
        share: goal
          ? Math.min(1, (score ?? 0) / goal)
          : drop
            ? loaded
              ? loaded / drop.lasts
              : task === 3
                ? settled / idle.settles
                : even.share
            : task === 4
              ? even.share
              : measured / holds,
        score,
      };
    },
    /** A whole cycle of this many seconds. */
    cycle(seconds: number, now: Cycle) {
      if (task !== 1 && task !== 2) {
        return;
      }
      const why = lacks(now);
      if (why) {
        begin();
        line = why;
        return;
      }
      measured = Math.min(holds, measured + seconds);
      energy += now.power * seconds;
      burnt += now.fuel * seconds;
      line = 'Measuring: hold it.';
      if (measured >= holds) {
        const mean = energy / (task === 1 ? holds : 1),
          next = task === 1 ? mean : (burnt * 3600) / energy;
        better(next);
        line = `Measured: ${next.toFixed(task === 1 ? 2 : 0)} ${one.unit}.`;
        begin();
      }
    },
    tick(seconds: number, state: PetrolState, rpm: number, settings: PetrolSettings) {
      if (task < 3 || goal || state !== 'running') {
        return;
      }
      if (task > 3) {
        big(seconds, rpm, settings);
        return;
      }
      if (loaded) {
        if (loaded >= idle.lasts) {
          return;
        }
        loaded += seconds;
        line = `Load on: ${Math.max(0, idle.lasts - loaded).toFixed(0)} s to go.`;
        if (loaded >= idle.lasts) {
          better(Math.round(at));
          line = `It held, from ${Math.round(at)} rpm. Stop and start to try lower.`;
        }
        return;
      }
      if (!settings.idleOwn || settings.hold || settings.load > 0 || rpm > idle.most) {
        settled = speeds = 0;
        line = !settings.idleOwn
          ? 'Take the idle into your own hand.'
          : settings.hold || settings.load > 0
            ? 'Free the shaft: generator free, load 0.'
            : `Idle below ${idle.most} rpm: now ${Math.round(rpm)}.`;
        return;
      }
      settled += seconds;
      speeds += rpm * seconds;
      line = 'Idling: wait for the load.';
      if (settled >= idle.settles) {
        at = speeds / settled;
        loaded = 1e-9;
      }
    },
    /** A dyno pull has come to its end: the most kW that it gave, and the piston's harm. */
    pulled(kilowatts: number, damage: number) {
      if (!goal) {
        return;
      }
      if (damage > petrolGoals.whole) {
        line = 'The piston is harmed: repair it and pull again.';
        return;
      }
      better(kilowatts);
      line =
        kilowatts > goal
          ? `${kilowatts.toFixed(1)} kW: beaten. Is there more?`
          : `${kilowatts.toFixed(1)} kW: ${(goal - kilowatts).toFixed(1)} short of ${goal}.`;
    },
    /** The engine was stopped, or stopped by itself. */
    stopped(why: 'stalled' | 'no start' | undefined) {
      if (why === 'stalled' && drop && loaded && loaded < drop.lasts + (task === 5 ? flywheel.recovers : 0)) {
        line = `It stalled under the load. ${task === 5 ? 'A heavier wheel carries more.' : 'Start it again.'}`;
      } else {
        line = '';
      }
      begin();
      even.clear();
      settled = speeds = loaded = evenAt = 0;
    },
  };
}
