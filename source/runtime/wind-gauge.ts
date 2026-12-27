/** One reading of a body's forces, as coefficients: force / (½ · wind² · length) per unit of depth, density 1. */
export type WindForce = Readonly<{
  id: string;
  /** What the readings belong to; another shape, size or wind starts them over. */
  key: string;
  /** What the lift curve runs over, in its steps: a wing's tilt in degrees, a ball's spin in tenths. */
  setting: number;
  /** The seconds the wind takes to pass the body. */
  passing: number;
  drag: number;
  lift: number;
}>;
export type WindCurvePoint = Readonly<{ setting: number; lift: number; drag: number }>;
export type WindReading = Readonly<{
  id: string;
  setting: number;
  drag: number;
  lift: number;
  /** The beat of the wake, f · length / wind, once a few swings of the lift have been timed. */
  strouhal?: number;
  /** That beat in swings a second, and how far the lift swings to either side. */
  beat?: Readonly<{ turns: number; swing: number }>;
  /** The lift and drag averaged around every whole setting tried so far, in order. */
  curve: readonly WindCurvePoint[];
}>;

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
  sums: Map<number, WindCurvePoint & { count: number }>;
};

/** The body lengths of wind that pass before the averages begin. */
const settling = 3;
/** Those that pass before a beat is timed: the wake starts with quick wobbles that are no beat. */
const starting = 12;
/** The settings on each side that a point of the curve is averaged with, so swirls passing during a tilt leave no zigzag. */
const blur = 1.8;
/** Readings beyond which a setting weighs no more: one held for long must not pull its neighbours to it. */
const enough = 40;

function averaged(sums: readonly (WindCurvePoint & { count: number })[]): WindCurvePoint[] {
  return sums
    .map(({ setting }) => {
      let weight = 0,
        lift = 0,
        drag = 0;
      for (const near of sums) {
        const share =
          Math.min(1, enough / near.count) * Math.exp(-0.5 * ((near.setting - setting) / blur) ** 2);
        weight += share * near.count;
        lift += share * near.lift;
        drag += share * near.drag;
      }
      return { setting, lift: lift / weight, drag: drag / weight };
    })
    .sort((a, b) => a.setting - b.setting);
}

/** Follows bodies in the wind: eases the shown forces, averages them around each setting and times the wake's beat. */
export function createWindGauge() {
  const bodies = new Map<string, Body>();
  return (time: number, { id, key, setting, passing, drag, lift }: WindForce): WindReading => {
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
        sums: new Map(),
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
    body.time = time;
    // The wind first has to start and settle around the body.
    if (time - body.since > settling * passing) {
      const step = Math.round(setting);
      const at = body.sums.get(step) ?? { setting: step, lift: 0, drag: 0, count: 0 };
      body.sums.set(step, {
        setting: step,
        lift: at.lift + lift,
        drag: at.drag + drag,
        count: at.count + 1,
      });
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
      curve: averaged([...body.sums.values()]),
    };
  };
}
