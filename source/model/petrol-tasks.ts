/** The bench's tasks: each measures what the engine does over some seconds. A score counts only where the player had the
 * hand on what the task is about. */
import type { PetrolSettings, PetrolState } from './petrol-run';

/** `begins`: what choosing the task puts on the desk; `less`: a lower score is better. */
export const petrolTasks = [
  { task: 0, name: 'Free run', key: undefined, unit: '', less: false, begins: {} },
  {
    task: 1,
    name: 'Most power, no knock',
    key: 'power',
    unit: 'kW',
    less: false,
    begins: { brake: 1, speed: 3000, octane: 91, throttle: 1, spark_own: 1, mixture_own: 1, compression: 9 },
  },
  {
    task: 2,
    name: 'Least fuel for 5 kW',
    key: 'fuel',
    unit: 'g/kWh',
    less: true,
    begins: { brake: 1, speed: 3000, octane: 91, throttle: 0.4, spark_own: 1, mixture_own: 1 },
  },
  {
    task: 3,
    name: 'Idle under load',
    key: 'idle',
    unit: 'rpm',
    less: true,
    begins: { brake: 0, load: 0, idle_own: 1, throttle: 0.07 },
  },
] as const;

export const petrolGoals = {
  /** Seconds that a score is measured over. */
  holds: 5,
  power: { speed: 3000, octane: 91 },
  fuel: { speed: 3000, power: 5, within: 0.25 },
  /** Idle up to this; then this load for these seconds. */
  idle: { most: 1400, settles: 3, load: 9, lasts: 8 },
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

export function createPetrolTask(task: number) {
  const { holds, power, fuel, idle } = petrolGoals,
    one = petrolTasks[task] ?? petrolTasks[0];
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
    speeds = 0;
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
      return `Let the brake hold ${power.speed} rpm.`;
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
  return {
    /** N m that the task puts on the shaft now. */
    get load() {
      return task === 3 && loaded > 0 && loaded < idle.lasts ? idle.load : 0;
    },
    get state(): PetrolTaskState {
      const goal = [
        'Turn the throttle and the spark, and watch the loop.',
        'Change what you like and find the most power. No knock.',
        `Make ${fuel.power} kW with as little fuel as you can.`,
        'Set a low idle yourself. Then a load switches on.',
      ][task];
      return {
        task,
        line: line || goal,
        share: task === 3 ? (loaded ? loaded / idle.lasts : settled / idle.settles) : measured / holds,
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
      if (task !== 3 || state !== 'running') {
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
            ? 'Free the shaft: brake free, load 0.'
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
    /** The engine was stopped, or stopped by itself. */
    stopped(why: 'stalled' | 'no start' | undefined) {
      if (task === 3 && why === 'stalled' && loaded && loaded < idle.lasts) {
        line = 'It stalled under the load. Start it again.';
      } else {
        line = '';
      }
      begin();
      settled = speeds = loaded = 0;
    },
  };
}
