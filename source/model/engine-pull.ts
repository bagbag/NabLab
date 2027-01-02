/**
 * A dyno pull: the engine on the bench at full throttle, and its own brake lets it climb from a low speed to the top. What
 * it gives is read off the brake: the work that the brake took through each cycle and what the flywheel gained meanwhile,
 * over the angle it turned. So the curve is what the brake would read with the engine held at each of these speeds, but
 * for what is slower than the climb: a turbo's shaft, the heat before its turbine, the controller's spark.
 */

/** rpm where a pull begins, s that it stays there first at full throttle and rpm a second that it then climbs. All set:
 * over in some 10 s, and slow enough that the flywheel that the engine comes with leaves the brake a part of the torque. */
export const pulls = {
  small: { from: 2000, settles: 2, climbs: 400 },
  diesel: { from: 1500, settles: 2, climbs: 250 },
  // It fires only 1.25 times a second there.
  big: { from: 150, settles: 5, climbs: 9 },
  bulb: { from: 300, settles: 2, climbs: 30 },
  wankel: { from: 1500, settles: 2, climbs: 450 },
} as const;
export type PullName = keyof typeof pulls;

/** All set: the lever goes up below `opens` times the speed where the pull begins, that speed is kept within the share
 * `near`, and the brake's set speed runs at most `leads` s of climbing ahead of an engine that cannot follow. One that
 * for `waits` s climbs at less than the share `creeps` of that, or falls back by the share `falls` (a bent valve), no
 * longer pulls. The curve has a point each `points`-th of the way, the mean of the cycles within `wide` of them on both
 * sides, the nearer the more. */
const does = {
  opens: 1.15,
  near: 0.05,
  leads: 1,
  waits: 3,
  creeps: 0.02,
  falls: 0.05,
  points: 50,
  wide: 5,
} as const;

/** Torque at the shaft in N m and power in kW over rpm, and the most of each with its speed. */
export type PullCurve = Readonly<{
  rpm: readonly number[];
  torque: readonly number[];
  power: readonly number[];
  most: Readonly<Record<'torque' | 'power', Readonly<{ rpm: number; value: number }>>>;
}>;
/** `starts`: the starter turns it first; `settles`: to the speed where it begins; `done`: to the end, by itself. */
export type Pull = Readonly<{
  /** Counts up through a run of the engine. */
  number: number;
  state: 'starts' | 'settles' | 'climbs' | 'done';
  /** rpm that the brake holds now, and the lever, 0 to 1, of a boosted diesel more. */
  speed: number;
  lever: number;
  curve: PullCurve | undefined;
}>;

/** rpm at which a pull ends: where a governor begins to take throttle or fuel back (it lets go a little under the limit,
 * `model/petrol-run.ts`), else at the limiter. */
export const topOf = (limit: number, governs: number) => (governs ? 0.98 * limit - governs : limit);
/** Whether a pull is under way. */
export const pulling = ({ pull }: Readonly<{ pull?: Pull | undefined }>) => !!pull && pull.state !== 'done';

/** One pull, up to `top` rpm, or `unlimited`, without rev limiter or governor, until the engine gets no faster. */
export function createPull(name: PullName, top: number, unlimited = false) {
  const { from, settles, climbs } = pulls[name],
    apart = (top - from) / does.points,
    bins: { rpm: number; torque: number; cycles: number }[] = [];
  let state: 'settles' | 'climbs' | 'done' = 'settles',
    speed: number = from,
    /** The lever is up. An engine that is faster first comes down with it shut: at full throttle it would knock on the way, and
     * the spark would still be held back for that in the curve. */
    opens = false,
    settled = 0,
    /** The nearest that it has come to where it is to go, rpm, and s since. */
    best = -Infinity,
    /** The fastest cycle of the climb, rpm. */
    fastest = 0,
    waited = 0;
  return {
    get speed() {
      return speed;
    },
    get state() {
      return state;
    },
    get opens() {
      return opens;
    },
    /** On by these seconds; whether the lever goes up now; `felt`: the speed without each stroke's swing; `limited`: the rev limiter cuts in. */
    step(seconds: number, felt: number, limited: boolean) {
      const shut = !opens;
      opens ||= felt < does.opens * from;
      const gets = state === 'settles' ? -Math.abs(felt - from) : felt;
      if (gets > best + (state === 'settles' ? 0.002 * from : does.creeps * climbs * does.waits)) {
        best = gets;
        waited = 0;
      } else {
        waited += seconds;
      }
      if (state === 'settles') {
        if (-gets < does.near * from) {
          waited = 0;
          settled += seconds;
        } else {
          settled = 0;
        }
        if (settled >= settles) {
          state = 'climbs';
        } else if (waited > does.waits) {
          state = 'done';
        }
        return shut && opens;
      }
      speed = Math.min(speed + climbs * seconds, felt + climbs * does.leads);
      if (limited || (!unlimited && felt >= top) || waited > does.waits) {
        state = 'done';
      }
      return shut && opens;
    },
    /** A whole cycle: its speed, and the mean N m that the engine gave. */
    cycle(at: number, torque: number) {
      const bin = Math.floor((at - from) / apart);
      if (state !== 'climbs' || !(bin >= 0)) {
        return;
      }
      // By whole cycles: within one a big engine swings by more.
      fastest = Math.max(fastest, at);
      if (at < (1 - does.falls) * fastest) {
        state = 'done';
        return;
      }
      const into = (bins[bin] ??= { rpm: 0, torque: 0, cycles: 0 });
      into.rpm += at;
      into.torque += torque;
      into.cycles++;
    },
    get curve(): PullCurve | undefined {
      const points: { rpm: number; torque: number; power: number }[] = [];
      for (let k = 0; k < bins.length; k++) {
        let rpm = 0,
          torque = 0,
          cycles = 0;
        // As far to one side as to the other, or the ends would lean inwards.
        const wide = Math.min(does.wide, k, bins.length - 1 - k);
        for (let j = k - wide; j <= k + wide; j++) {
          const bin = bins[j],
            weighs = 1 - Math.abs(j - k) / (wide + 1);
          if (bin) {
            rpm += weighs * bin.rpm;
            torque += weighs * bin.torque;
            cycles += weighs * bin.cycles;
          }
        }
        if (bins[k]) {
          const at = rpm / cycles,
            pulled = torque / cycles;
          points.push({ rpm: at, torque: pulled, power: (pulled * at * Math.PI) / 3e4 });
        }
      }
      if (points.length < 2) {
        return undefined;
      }
      const most = (of: 'torque' | 'power') => {
        const peak = points.reduce((a, b) => (b[of] > a[of] ? b : a));
        return { rpm: peak.rpm, value: peak[of] };
      };
      return {
        rpm: points.map((one) => one.rpm),
        torque: points.map((one) => one.torque),
        power: points.map((one) => one.power),
        most: { torque: most('torque'), power: most('power') },
      };
    },
  };
}
