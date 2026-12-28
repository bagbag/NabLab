/** One reading of a body's forces, as coefficients: force / (½ · wind² · length) per unit of depth, density 1. */
export type WindForce = Readonly<{
  id: string;
  /** What the readings belong to; another shape, size or wind starts them over. */
  key: string;
  /** What a measurement belongs to: a wing's tilt in degrees, a ball's spin in tenths, 1 behind another body and 0 alone. */
  setting: number;
  /**
   * Where things stand beside that: a point measured at the same setting elsewhere no longer holds. A wing has none, and its
   * quick turns are followed.
   */
  place?: string;
  /** The seconds the wind takes to pass the body. */
  passing: number;
  drag: number;
  lift: number;
  hold: WindHold;
}>;
/** How a point is measured: seconds without a change before it counts, and the seconds that its mean takes in. */
export type WindHold = Readonly<{ still: number; mean: number }>;
/**
 * The wing's lift settles within these seconds of a turn (measured at 60 degrees a second), a ball's and a car's wake beats
 * more slowly and gets a longer mean; those two are set, not worked out.
 */
export const windHolds = {
  wing: { still: 3, mean: 1 },
  ball: { still: 3, mean: 4 },
  cars: { still: 5, mean: 10 },
} as const satisfies Record<string, WindHold>;

export type WindCurvePoint = Readonly<{ setting: number; lift: number; drag: number }>;
/** The lift after a quick turn, by seconds from its end, as means over half a second. */
export type WindPull = Readonly<{
  from: number;
  to: number;
  trace: readonly Readonly<{ at: number; lift: number }>[];
  peak?: Readonly<{ at: number; lift: number }>;
  low?: Readonly<{ at: number; lift: number }>;
}>;
export type WindReading = Readonly<{
  id: string;
  setting: number;
  drag: number;
  lift: number;
  /** The beat of the wake, f · length / wind, once a few swings of the lift have been timed. */
  strouhal?: number;
  /** That beat in swings a second, and how far the lift swings to either side. */
  beat?: Readonly<{ turns: number; swing: number }>;
  /** What has been measured so far, in order of the setting: one point for each time it was held still. */
  curve: readonly WindCurvePoint[];
  /** How far the measurement at this setting has come, 1 once its point stands. */
  measured: number;
  /** The last quick turn, and the highest that any has lifted. */
  pull?: WindPull;
  bestPull?: number;
}>;

type Sum = { from: number; lift: number; drag: number; count: number };
type Body = {
  key: string;
  time: number;
  drag: number;
  lift: number;
  last: number;
  mean: number;
  swing: number;
  above: boolean;
  crossings: number[];
  since: number;
  setting: number;
  place?: string;
  /** Since when nothing has changed, and what it was before that. */
  still: number;
  before: number;
  /** The mean that runs now, the one before it, and all since the hold began to count. */
  window?: Sum;
  earlier?: Readonly<{ lift: number; drag: number }>;
  all: Sum;
  measured: boolean;
  points: (WindCurvePoint & Readonly<{ place?: string }>)[];
  /** The lift since the end of the last quick turn. */
  after: { at: number; lift: number }[];
  pull?: WindPull;
  bestPull?: number;
};

/** The body lengths of wind that pass before a beat is timed: the wake starts with quick wobbles that are no beat. */
const starting = 12;
/** Seconds after a start before anything is measured: the wind has to come up and the first swirl to leave the tunnel. */
const settling = 7;
/** Two means in a row this close make a point: a wing that was pulled up still falls back three seconds later. */
const steady = 0.05,
  least = 0.03;
/** Where the wake never gives two such means, one over this many of them counts. */
const enough = 10;
/** Settings closer together than this are one point. */
const same = 0.3;
/** A turn by this many degrees makes a pull, followed this many seconds; its peak is a mean over so many. */
const pulls = 8,
  followed = 6,
  peakSeconds = 0.5;

const fresh = (time: number): Sum => ({ from: time, lift: 0, drag: 0, count: 0 });
const add = (sum: Sum, lift: number, drag: number) => {
  sum.lift += lift;
  sum.drag += drag;
  sum.count++;
};
const meanOf = ({ lift, drag, count }: Sum) => ({ lift: lift / count, drag: drag / count });

function follow(body: Body, time: number, lift: number, from: number) {
  const at = time - body.still;
  if (at > followed) {
    return;
  }
  const last = body.after.length ? body.pull : undefined;
  body.after.push({ at, lift });
  const near = body.after.filter((sample) => sample.at > at - peakSeconds),
    mean = near.reduce((sum, sample) => sum + sample.lift, 0) / near.length,
    whole = at >= peakSeconds,
    here = { at, lift: mean },
    peak = whole && (!last?.peak || mean > last.peak.lift) ? here : last?.peak,
    low = peak === here ? undefined : whole && (!last?.low || mean < last.low.lift) ? here : last?.low;
  body.pull = {
    from,
    to: body.setting,
    trace: [...(last?.trace ?? []), here],
    ...(peak && { peak }),
    ...(low && { low }),
  };
  if (peak) {
    body.bestPull = Math.max(body.bestPull ?? 0, peak.lift);
  }
}

/** Follows bodies in the wind: eases the shown forces, measures them at every setting that is held, and times the wake's beat. */
export function createWindGauge() {
  const bodies = new Map<string, Body>();
  return (time: number, { id, key, setting, place, passing, drag, lift, hold }: WindForce): WindReading => {
    let body = bodies.get(id);
    if (!body || body.key !== key || time < body.time) {
      body = {
        key,
        time,
        drag,
        lift,
        last: lift,
        mean: lift,
        swing: 0,
        above: false,
        crossings: [],
        since: time,
        setting,
        place,
        still: time,
        before: setting,
        all: fresh(time),
        measured: false,
        points: [],
        after: [],
      };
      bodies.set(id, body);
    }
    const elapsed = time - body.time;
    const ease = (seconds: number) => 1 - Math.exp(-elapsed / seconds);
    const before = body.last;
    body.last = lift;
    body.lift += (lift - body.lift) * ease(0.4 * passing);
    body.drag += (drag - body.drag) * ease(0.4 * passing);
    body.mean += (lift - body.mean) * ease(8 * passing);
    body.swing += (Math.abs(lift - body.mean) - body.swing) * ease(8 * passing);
    // An upward crossing counts once the lift has been clearly below the mean since the last one.
    if (body.above && lift < body.mean - 0.3 * body.swing) {
      body.above = false;
    } else if (!body.above && lift > body.mean) {
      body.above = true;
      const share = (body.mean - before) / Math.max(lift - before, 1e-9);
      if (time - body.since > starting * passing) {
        body.crossings.push(body.time + elapsed * Math.min(1, Math.max(0, share)));
        body.crossings = body.crossings.slice(-6);
      }
    }
    if (Math.abs(setting - body.setting) > 1e-3 || place !== body.place) {
      if (body.still < body.time) {
        // It stood still until now, so a turn starts here.
        body.before = body.setting;
      }
      body.setting = setting;
      body.place = place;
      body.points = body.points.filter(
        (point) => Math.abs(point.setting - setting) > same || point.place === place,
      );
      body.still = time;
      body.measured = false;
      body.window = undefined;
      body.earlier = undefined;
      body.after = [];
    }
    body.time = time;
    if (place === undefined && time > body.still && setting - body.before >= pulls) {
      follow(body, time, lift, body.before);
    }
    const from = Math.max(body.still + hold.still, body.since + settling);
    if (time >= from && !body.measured) {
      if (!body.window) {
        body.window = fresh(from);
        body.all = fresh(from);
      }
      add(body.window, lift, drag);
      add(body.all, lift, drag);
      const { window, earlier, all } = body;
      if (time - window.from >= hold.mean) {
        const mean = meanOf(window),
          near = (a: number, b: number) => Math.abs(a - b) <= Math.max(least, steady * Math.abs(a)),
          whole = time - all.from >= enough * hold.mean,
          // A mean as long as the slow wakes' own counts by itself.
          counts =
            hold.mean > 2 || (earlier && near(mean.lift, earlier.lift) && near(mean.drag, earlier.drag));
        if (counts || whole) {
          body.measured = true;
          body.points = [
            ...body.points.filter((point) => Math.abs(point.setting - setting) > same),
            { setting, ...(counts ? mean : meanOf(all)), ...(place !== undefined && { place }) },
          ].sort((a, b) => a.setting - b.setting);
        } else {
          body.earlier = mean;
          body.window = fresh(time);
        }
      }
    }
    const { crossings } = body;
    // The middle one of the last beats: a missed or doubled swing does not shift it.
    const beats = crossings.slice(1).map((at, k) => at - crossings[k]);
    const period = beats.length > 1 ? beats.toSorted((a, b) => a - b)[beats.length >> 1] : 0;
    const beating = period > 0 && body.swing > 0.01 && time - crossings.at(-1)! < 2.5 * period;
    return {
      id,
      setting,
      drag: body.drag,
      lift: body.lift,
      ...(beating && { strouhal: passing / period, beat: { turns: 1 / period, swing: body.swing } }),
      curve: body.points,
      // Two means in a row are the least it takes.
      measured: body.measured
        ? 1
        : Math.min(
            0.95,
            Math.max(0, time - body.still) /
              (from - body.still + (hold.mean > 2 ? hold.mean : 2 * hold.mean)),
          ),
      ...(body.pull && { pull: body.pull }),
      ...(body.bestPull !== undefined && { bestPull: body.bestPull }),
    };
  };
}

/**
 * The tilt that carries the most lift for its drag, of the points measured, and whether points on both sides of it carry less,
 * so that it is found.
 */
export function bestGlide(
  curve: readonly WindCurvePoint[],
): Readonly<{ setting: number; ratio: number; found: boolean }> | undefined {
  const ratios = curve
    .filter(({ lift, drag }) => lift > 0 && drag > 0)
    .map(({ setting, lift, drag }) => ({ setting, ratio: lift / drag }));
  if (!ratios.length) {
    return undefined;
  }
  const best = ratios.reduce((a, b) => (b.ratio > a.ratio ? b : a)),
    // A neighbour far away says little about where between them the best one lies.
    beside = (side: 1 | -1) =>
      curve.some(
        ({ setting }) => side * (setting - best.setting) > 0 && Math.abs(setting - best.setting) <= 2.5,
      );
  return { ...best, found: beside(1) && beside(-1) };
}
