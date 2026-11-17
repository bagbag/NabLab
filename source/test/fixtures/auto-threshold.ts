// CPU oracle for fields/field-auto-policy.wgsl: the same mechanism in Float64, so the GPU tests have
// something to compare against. Runtime code does not import it.
import type { AutoThresholdRule } from '../../auto-threshold';

export type AutoTimes = Readonly<{ attackSeconds: number; holdSeconds: number; memorySeconds: number }>;
/** Today's moment-by-moment fit, with no easing. */
export const instantAutoTimes: AutoTimes = Object.freeze({
  attackSeconds: 0,
  holdSeconds: 0,
  memorySeconds: 0,
});

/** One frame's summary: its range and the 64-bin histogram over it. */
export type AutoFrame = Readonly<{ min: number; max: number; bins: ArrayLike<number> }>;

export type AutoOracleState = {
  level: number;
  bounds: { min: number; max: number };
  step: number;
  target: number;
  targetBounds: { min: number; max: number };
  /** The eased remembered range Fit field colors use. */
  field: { min: number; max: number };
  remembered: { min: number; max: number };
  minimumHeld: number;
  maximumHeld: number;
  weights: number[];
};

/** The slider step the policy shader's auto_step (fields/field-auto-policy.wgsl) computes for a span. */
export function thresholdStep(span: number): number {
  if (!Number.isFinite(span) || span <= 0) {
    throw new Error('Threshold span must be finite and positive');
  }
  if (span >= 0.5) {
    return 0.01;
  }
  const target = span / 50;
  const step = target > 0 ? 10 ** Math.floor(Math.log10(target)) : 0;
  return step > 0 ? step : Number.MIN_VALUE;
}

const binOf = (value: number, min: number, max: number) =>
  max <= min
    ? 0
    : Math.min(63, Math.floor(Math.min(0.99999994, Math.max(0, (value - min) / (max - min))) * 64));

/** Otsu on bin weights over [min, max]; the longest maximizing plateau is centered. */
export function weightedOtsu(weights: readonly number[], min: number, max: number) {
  if (min === max) {
    return min;
  }
  let count = 0,
    totalSum = 0;
  weights.forEach((weight, i) => {
    count += weight;
    totalSum += i * weight;
  });
  const scores = Array.from({ length: 63 }, () => -1);
  let weight = 0,
    sum = 0,
    best = -1;
  for (let i = 0; i < 63; i++) {
    weight += weights[i];
    sum += i * weights[i];
    if (weight <= 0 || weight >= count) {
      continue;
    }
    const difference = sum / weight - (totalSum - sum) / (count - weight);
    scores[i] = weight * (count - weight) * difference * difference;
    best = Math.max(best, scores[i]);
  }
  let start = 0,
    end = 0,
    longest = 0;
  for (let i = 0; i < 63; i++) {
    if (scores[i] !== best) {
      continue;
    }
    const first = i;
    while (i + 1 < 63 && scores[i + 1] === best) {
      i++;
    }
    if (i - first + 1 > longest) {
      [start, end, longest] = [first, i, i - first + 1];
    }
  }
  const level = min + (max - min) * ((start + end + 2) / 128);
  return level <= min || level > max ? max : level;
}

/**
 * One scene step. `sceneSeconds` is the scene time since the previous call; for frames the GPU found unusable,
 * pass their time along with the next usable one. Pass null to snap to this frame.
 */
export function stepAuto(
  previous: AutoOracleState | null,
  frame: AutoFrame,
  sceneSeconds: number,
  rule: AutoThresholdRule = 'otsu',
  fraction = 0.5,
  times: AutoTimes = instantAutoTimes,
): AutoOracleState {
  const { attackSeconds, holdSeconds, memorySeconds } = times;
  let low = frame.min,
    high = frame.max,
    minimumHeld = 0,
    maximumHeld = 0,
    weights = Array.from(frame.bins, Number);
  if (memorySeconds > 0) {
    const count = weights.reduce((a, b) => a + b, 0);
    weights = weights.map((weight) => weight / count);
    if (previous) {
      minimumHeld = previous.minimumHeld + sceneSeconds;
      maximumHeld = previous.maximumHeld + sceneSeconds;
      const release = 1 - Math.exp(-sceneSeconds / memorySeconds);
      low = previous.remembered.min;
      high = previous.remembered.max;
      if (frame.max >= high) {
        [high, maximumHeld] = [frame.max, 0];
      } else if (maximumHeld > holdSeconds) {
        high += (frame.max - high) * release;
      }
      if (frame.min <= low) {
        [low, minimumHeld] = [frame.min, 0];
      } else if (minimumHeld > holdSeconds) {
        low += (frame.min - low) * release;
      }
      const keep = Math.exp(-sceneSeconds / memorySeconds),
        previousSum = previous.weights.reduce((a, b) => a + b, 0),
        blended = Array.from({ length: 64 }, () => 0);
      const rebin = (from: readonly number[], scale: number, fromMin: number, fromMax: number) =>
        from.forEach((weight, i) => {
          if (weight !== 0) {
            blended[binOf(fromMin + (fromMax - fromMin) * ((i + 0.5) / 64), low, high)] += weight * scale;
          }
        });
      rebin(previous.weights, keep / previousSum, previous.remembered.min, previous.remembered.max);
      rebin(weights, 1 - keep, frame.min, frame.max);
      weights = blended;
    }
  }
  const observedLevel = weightedOtsu(weights, low, high);
  let min = low,
    max = high;
  if (rule === 'zero') {
    min = Math.min(0, min);
    max = Math.max(0, max);
  }
  const span = max - min;
  // Preserve tiny physical ranges; a previously narrow field becoming flat must not acquire huge padding.
  const padding =
    span > 0
      ? span * 0.1
      : previous
        ? (previous.targetBounds.max - previous.targetBounds.min) * 0.5
        : Math.abs(min) * 0.1 || 1;
  const targetBounds = { min: min - padding, max: max + padding };
  const target =
    rule === 'zero' ? 0 : rule === 'relative' ? low * (1 - fraction) + high * fraction : observedLevel;
  const alpha =
    !previous || attackSeconds === 0
      ? 1
      : sceneSeconds === 0
        ? 0
        : 1 - Math.exp(-sceneSeconds / attackSeconds);
  const ease = (from: number, to: number) => (alpha === 1 ? to : from + (to - from) * alpha);
  const level = rule === 'zero' ? 0 : previous ? ease(previous.level, target) : target;
  const bounds = {
    min: previous ? ease(previous.bounds.min, targetBounds.min) : targetBounds.min,
    max: previous ? ease(previous.bounds.max, targetBounds.max) : targetBounds.max,
  };
  // A rule change to exact zero may introduce zero outside the previous one-sided controls.
  bounds.min = Math.min(bounds.min, level);
  bounds.max = Math.max(bounds.max, level);
  return {
    level,
    bounds,
    step: thresholdStep(bounds.max - bounds.min),
    target,
    targetBounds,
    field: {
      min: previous ? ease(previous.field.min, low) : low,
      max: previous ? ease(previous.field.max, high) : high,
    },
    remembered: { min: low, max: high },
    minimumHeld,
    maximumHeld,
    weights,
  };
}
