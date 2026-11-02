type AutoThresholdRule = 'otsu' | 'relative' | 'zero';
type AutoThresholdState = {
  level: number;
  bounds: { min: number; max: number };
  step: number;
  rule: AutoThresholdRule;
  fraction: number;
  target: number;
  analyzedAt: number;
  updatedAt: number;
  shrinkMinSince: number | null;
  shrinkMaxSince: number | null;
};

// Concatenate after ranges.ts. Keep the returned state; pass null on scene/edit/Auto reset.
// nowMs is a monotonic wall clock (not simulation time). Inputs and prior state stay untouched.
function updateAutoThreshold(previous: AutoThresholdState | null, field: number[][], nowMs: number, rule: AutoThresholdRule = 'otsu', fraction = 0.5): AutoThresholdState {
  if (!Number.isFinite(nowMs) || nowMs < 0 || (previous && nowMs < previous.updatedAt)) throw new Error('Auto threshold time must be finite, nonnegative and monotonic');
  if (rule !== 'otsu' && rule !== 'relative' && rule !== 'zero') throw new Error('Unknown Auto threshold rule');
  if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1) throw new Error('Auto threshold fraction must be between zero and one');
  const reset = !previous || previous.rule !== rule || previous.fraction !== fraction;
  const state = previous && !reset ? { ...previous, bounds: { ...previous.bounds } } : null;
  if (!state || nowMs - state.analyzedAt >= 32) {
    const observed = analyzeThresholdField(field);
    let min = observed.min, max = observed.max;
    if (rule === 'zero') { min = Math.min(0, min); max = Math.max(0, max); }
    // No absolute epsilon: a custom field with span 1e-8 has the same useful range as a unit field.
    const span = max - min;
    const padding = span > 0 ? span * 0.1 : Math.abs(min) * 0.1 || 1;
    const bounds = { min: min - padding, max: max + padding };
    const target = rule === 'zero' ? 0 : rule === 'relative' ? observed.min * (1 - fraction) + observed.max * fraction : observed.level;
    if (!state) return {
      level: target, bounds, step: thresholdStep(bounds.max - bounds.min), rule, fraction, target,
      analyzedAt: nowMs, updatedAt: nowMs, shrinkMinSince: null, shrinkMaxSince: null,
    };
    const margin = (state.bounds.max - state.bounds.min) * 0.15;
    for (const side of ['min', 'max'] as const) {
      const timer = side === 'min' ? 'shrinkMinSince' : 'shrinkMaxSince';
      const expands = side === 'min' ? min < state.bounds.min : max > state.bounds.max;
      const canShrink = side === 'min'
        ? bounds.min > state.bounds.min && min > state.bounds.min + margin
        : bounds.max < state.bounds.max && max < state.bounds.max - margin;
      if (expands) { state.bounds[side] = bounds[side]; state[timer] = null; }
      else if (!canShrink) state[timer] = null;
      else {
        state[timer] ??= nowMs;
        if (nowMs - state[timer]! >= 1000) { state.bounds[side] = bounds[side]; state[timer] = null; }
      }
    }
    // Ignore histogram-bin and sampling noise, without quantizing tiny physical values.
    if (Math.abs(target - state.target) > (state.bounds.max - state.bounds.min) * 0.01) state.target = target;
    state.analyzedAt = nowMs;
    state.step = thresholdStep(state.bounds.max - state.bounds.min);
  }
  const alpha = -Math.expm1(-(nowMs - state.updatedAt) / 60);
  state.level = rule === 'zero' ? 0 : state.level * (1 - alpha) + state.target * alpha;
  // An abrupt scale collapse must not leave the rendered contour outside its slider range.
  state.level = Math.max(state.bounds.min, Math.min(state.bounds.max, state.level));
  state.updatedAt = nowMs;
  return state;
}
