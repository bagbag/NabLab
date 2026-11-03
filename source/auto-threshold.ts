import { analyzeThresholdField, thresholdStep } from './ranges.ts';
export type AutoThresholdRule = 'otsu' | 'relative' | 'zero';
export type AutoThresholdConfig = { averagingSeconds: number };
export const defaultAutoThresholdConfig: Readonly<AutoThresholdConfig> = Object.freeze({
  averagingSeconds: 1,
});
export type AutoThresholdState = {
  level: number;
  bounds: { min: number; max: number };
  step: number;
  rule: AutoThresholdRule;
  fraction: number;
  target: number;
  targetBounds: { min: number; max: number };
  analyzedAt: number;
  updatedAt: number;
};

// Retain the returned state; pass null for immediate scene initialization.
// nowMs is a monotonic wall clock, independent of simulation time. No inputs are mutated.
export function updateAutoThreshold(
  previous: AutoThresholdState | null,
  field: number[][],
  nowMs: number,
  rule: AutoThresholdRule = 'otsu',
  fraction = 0.5,
  config: AutoThresholdConfig = defaultAutoThresholdConfig,
): AutoThresholdState {
  return updateAutoThresholdObservation(
    previous,
    analyzeThresholdField(field),
    nowMs,
    rule,
    fraction,
    config,
  );
}

export function updateAutoThresholdObservation(
  previous: AutoThresholdState | null,
  observed: { min: number; max: number; level: number },
  nowMs: number,
  rule: AutoThresholdRule = 'otsu',
  fraction = 0.5,
  config: AutoThresholdConfig = defaultAutoThresholdConfig,
): AutoThresholdState {
  if (
    ![observed?.min, observed?.max, observed?.level].every(Number.isFinite) ||
    observed.min > observed.max ||
    observed.level < observed.min ||
    observed.level > observed.max
  ) {
    throw new Error('Invalid Auto field observation');
  }
  if (!Number.isFinite(nowMs) || nowMs < 0 || (previous && nowMs < previous.updatedAt)) {
    throw new Error('Auto threshold time must be finite, nonnegative and monotonic');
  }
  if (rule !== 'otsu' && rule !== 'relative' && rule !== 'zero') {
    throw new Error('Unknown Auto threshold rule');
  }
  if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1) {
    throw new Error('Auto threshold fraction must be between zero and one');
  }
  if (
    !config ||
    !Number.isFinite(config.averagingSeconds) ||
    config.averagingSeconds < 0 ||
    config.averagingSeconds > 3
  ) {
    throw new Error('Auto averaging seconds must be in [0, 3]');
  }
  const state = previous
    ? { ...previous, bounds: { ...previous.bounds }, targetBounds: { ...previous.targetBounds } }
    : null;
  let min = observed.min,
    max = observed.max;
  if (rule === 'zero') {
    min = Math.min(0, min);
    max = Math.max(0, max);
  }
  const span = max - min;
  // Preserve tiny physical ranges; a previously narrow field becoming flat must not acquire huge padding.
  const padding =
    span > 0
      ? span * 0.1
      : state
        ? (state.targetBounds.max - state.targetBounds.min) * 0.5
        : Math.abs(min) * 0.1 || 1;
  const bounds = { min: min - padding, max: max + padding };
  const target =
    rule === 'zero'
      ? 0
      : rule === 'relative'
        ? observed.min * (1 - fraction) + observed.max * fraction
        : observed.level;
  if (!state) {
    return {
      level: target,
      bounds,
      step: thresholdStep(bounds.max - bounds.min),
      rule,
      fraction,
      target,
      targetBounds: { ...bounds },
      analyzedAt: nowMs,
      updatedAt: nowMs,
    };
  }
  state.targetBounds = bounds;
  state.target = target;
  state.analyzedAt = nowMs;
  state.rule = rule;
  state.fraction = fraction;
  const elapsed = nowMs - state.updatedAt;
  const alpha =
    config.averagingSeconds === 0
      ? 1
      : elapsed === 0
        ? 0
        : -Math.expm1(-elapsed / (config.averagingSeconds * 1000));
  state.level =
    rule === 'zero' ? 0 : alpha === 1 ? state.target : state.level + (state.target - state.level) * alpha;
  for (const side of ['min', 'max'] as const) {
    state.bounds[side] =
      alpha === 1
        ? state.targetBounds[side]
        : state.bounds[side] + (state.targetBounds[side] - state.bounds[side]) * alpha;
  }
  // A rule change to exact zero may introduce zero outside the previous one-sided controls.
  state.bounds.min = Math.min(state.bounds.min, state.level);
  state.bounds.max = Math.max(state.bounds.max, state.level);
  state.step = thresholdStep(state.bounds.max - state.bounds.min);
  state.updatedAt = nowMs;
  return state;
}
