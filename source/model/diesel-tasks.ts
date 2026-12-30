/** The diesel's tasks on the bench, measured like the petrol engine's (`model/petrol-tasks.ts`). */
import type { BenchCycle, BenchTask, PetrolSettings, PetrolState } from './petrol-run';
import type { PetrolTaskState } from './petrol-tasks';

/** `begins`: what choosing the task puts on the desk; `less`: a lower score is better; `machine`: the only engine that the
 * task's numbers are set for. */
export const dieselTasks = [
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
    name: 'Cold start',
    machine: 'small',
    key: 'diesel-cold',
    unit: 's of starter',
    less: true,
    digits: 1,
    begins: { brake: 0, load: 0, cold: 1, glow: 0, fuel: 0, idle_own: 0, start_own: 0, compression: 17 },
  },
  {
    task: 2,
    name: 'Most torque, no black smoke',
    machine: 'small',
    key: 'diesel-torque',
    unit: 'N m',
    less: false,
    digits: 1,
    begins: { brake: 1, speed: 2000, fuel: 18, injection: 800, start_own: 0, cold: 0, compression: 17 },
  },
  {
    task: 3,
    name: 'Least fuel for 5 kW',
    machine: 'small',
    key: 'diesel-fuel',
    unit: 'g/kWh',
    less: true,
    digits: 0,
    begins: { brake: 1, speed: 3000, fuel: 14, injection: 800, start: 10, start_own: 1, cold: 0 },
  },
] as const;

export const dieselGoals = {
  /** Seconds that a score is measured over, or that a cold engine has to go on running. */
  holds: 5,
  /** mg of soot in a m³ up to which the smoke is not seen. */
  soot: 100,
  torque: { speed: 2000 },
  fuel: { power: 5, within: 0.25 },
} as const;

export function createDieselTask(task: number): BenchTask {
  const { holds, soot, torque, fuel } = dieselGoals,
    one = dieselTasks[task] ?? dieselTasks[0];
  let measured = 0,
    /** Sums over the measurement: N m s or kW s, and g. */
    sum = 0,
    burnt = 0,
    score: number | undefined,
    line = '',
    /** Of the cold start: seconds of the starter and of running by itself, and whether the crank stood before it. */
    cranked = 0,
    ran = 0,
    stood = true;
  const begin = () => (measured = sum = burnt = 0),
    better = (next: number) => (score = score === undefined ? next : one.less ? min(score, next) : max(score, next)), // prettier-ignore
    { min, max } = Math;
  /** What keeps a cycle from counting. */
  function lacks({ rpm, power, soot: smoke, settings }: BenchCycle) {
    if (task === 2 && (!settings.hold || Math.abs(rpm - torque.speed) > 60)) {
      return `Let the generator hold ${torque.speed} rpm.`;
    }
    if (task === 3 && !settings.hold) {
      return 'Let the generator hold a speed of your choice.';
    }
    if (task === 3 && !settings.diesel!.startOwn) {
      return 'Take the injection start into your own hand.';
    }
    if (smoke > soot) {
      return `Black smoke: ${smoke.toFixed(0)} mg/m³, at most ${soot}.`;
    }
    return task === 3 && Math.abs(power - fuel.power) > fuel.within
      ? `Make ${fuel.power} kW: now ${power.toFixed(1)}.`
      : undefined;
  }
  return {
    load: 0,
    get state(): PetrolTaskState {
      const goal = [
        'Give fuel and watch the pressure and the smoke.',
        'Start the engine at −20 °C and keep it running.',
        'Find the most torque without black smoke.',
        `Make ${fuel.power} kW with as little fuel as you can.`,
      ][task]!;
      return { task, line: line || goal, share: (task === 1 ? ran : measured) / holds, score };
    },
    cycle(seconds: number, now: BenchCycle) {
      if (task !== 2 && task !== 3) {
        return;
      }
      const why = lacks(now);
      if (why) {
        begin();
        line = why;
        return;
      }
      measured = min(holds, measured + seconds);
      sum += (task === 2 ? now.torque : now.power) * seconds;
      burnt += now.fuel * seconds;
      line = 'Measuring: hold it.';
      if (measured >= holds) {
        const next = task === 2 ? sum / holds : (burnt * 3600) / sum;
        better(next);
        line = `Measured: ${next.toFixed(one.digits)} ${one.unit}.`;
        begin();
      }
    },
    tick(seconds: number, state: PetrolState, rpm: number, settings: PetrolSettings) {
      if (state === 'off') {
        stood = rpm === 0;
        return;
      }
      // Only a start from standstill is a cold one: a coasting crank would catch again at once.
      if (task !== 1 || ran >= holds || !stood || (state === 'running' && !cranked)) {
        return;
      }
      if (!settings.diesel!.cold) {
        line = 'Switch Cold start on.';
        cranked = ran = 0;
        return;
      }
      if (state === 'cranking') {
        cranked += seconds;
        ran = 0;
        line = 'The starter turns it.';
        return;
      }
      ran += seconds;
      line = 'It runs: let it go on.';
      if (ran >= holds) {
        better(cranked);
        line = `It caught after ${cranked.toFixed(1)} s of starter and runs.`;
      }
    },
    stopped(why) {
      stood = false;
      if (task === 1) {
        if (why === 'no start') {
          line = 'No start: the cold walls take the heat before the fuel lights. Help it.';
        } else if (ran < holds) {
          line = '';
        }
        cranked = ran = 0;
        return;
      }
      line = '';
      begin();
    },
  };
}
