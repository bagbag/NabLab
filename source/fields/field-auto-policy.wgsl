// Validated 64-bin summary inputs: ordered finite bounds, 1..4096 endpoint samples.
// No bindings, dispatch, clock, or observation ownership in this math helper.
struct AutoObservation {
  minimum: f32,
  maximum: f32,
  level: f32,
  flat: u32,
}

struct AutoMathState {
  level: f32,
  minimum: f32,
  maximum: f32,
  step: f32,
  targetLevel: f32,
  targetMinimum: f32,
  targetMaximum: f32,
}

fn auto_analyze(histogram: array<u32,64>, minimum: f32, maximum: f32) -> AutoObservation {
  if (minimum == maximum) {
    return AutoObservation(minimum, maximum, minimum, 1u);
  }
  var count = 0u;
  var totalSum = 0.0;
  for (var i = 0u; i < 64u; i++) {
    count += histogram[i];
    totalSum += f32(i * histogram[i]);
  }
  var scores: array<f32,63>;
  var weight = 0u;
  var sum = 0.0;
  var bestScore = -1.0;
  for (var i = 0u; i < 63u; i++) {
    scores[i] = -1.0;
    weight += histogram[i];
    sum += f32(i * histogram[i]);
    if (weight == 0u || weight == count) { continue; }
    let difference = sum / f32(weight) - (totalSum - sum) / f32(count - weight);
    let score = f32(weight * (count - weight)) * difference * difference;
    scores[i] = score;
    if (score > bestScore) { bestScore = score; }
  }
  var start = 0u;
  var end = 0u;
  var longest = 0u;
  var i = 0u;
  loop {
    if (i >= 63u) { break; }
    if (scores[i] != bestScore) { i++; continue; }
    let first = i;
    loop {
      if (i + 1u >= 63u) { break; }
      if (scores[i + 1u] != bestScore) { break; }
      i++;
    }
    if (i - first + 1u > longest) {
      start = first;
      end = i;
      longest = i - first + 1u;
    }
    i++;
  }
  let fraction = f32(start + end + 2u) / 128.0;
  var level = minimum + (maximum - minimum) * fraction;
  if (level <= minimum || level > maximum) { level = maximum; }
  return AutoObservation(minimum, maximum, level, 0u);
}

fn auto_step(span: f32) -> f32 {
  if (span >= 0.5) { return 0.01; }
  return pow(10.0, floor(log(span / 50.0) / log(10.0)));
}

// rule: 0=otsu, 1=relative, 2=zero. Caller validates config/time and supplies alpha.
// Timestamps, rule, fraction remain CPU metadata; GPU retains these seven scalars.
fn auto_update(previous: AutoMathState, initialized: bool, observed: AutoObservation,
               rule: u32, fraction: f32, alpha: f32) -> AutoMathState {
  var minimum = observed.minimum;
  var maximum = observed.maximum;
  if (rule == 2u) {
    minimum = min(0.0, minimum);
    maximum = max(0.0, maximum);
  }
  let span = maximum - minimum;
  var padding = span * 0.1;
  if (span <= 0.0) {
    if (initialized) {
      padding = (previous.targetMaximum - previous.targetMinimum) * 0.5;
    } else {
      padding = abs(minimum) * 0.1;
      if (padding == 0.0) { padding = 1.0; }
    }
  }
  let targetMinimum = minimum - padding;
  let targetMaximum = maximum + padding;
  var targetLevel = observed.level;
  if (rule == 2u) { targetLevel = 0.0; }
  else if (rule == 1u) {
    targetLevel = observed.minimum * (1.0 - fraction) + observed.maximum * fraction;
  }
  if (!initialized) {
    return AutoMathState(targetLevel, targetMinimum, targetMaximum,
                         auto_step(targetMaximum - targetMinimum),
                         targetLevel, targetMinimum, targetMaximum);
  }
  var level = previous.level + (targetLevel - previous.level) * alpha;
  var low = previous.minimum + (targetMinimum - previous.minimum) * alpha;
  var high = previous.maximum + (targetMaximum - previous.maximum) * alpha;
  if (alpha == 1.0) {
    level = targetLevel;
    low = targetMinimum;
    high = targetMaximum;
  }
  if (rule == 2u) { level = 0.0; }
  low = min(low, level);
  high = max(high, level);
  return AutoMathState(level, low, high, auto_step(high - low),
                       targetLevel, targetMinimum, targetMaximum);
}

// Query-private state; this is not the published view-policy buffer layout.
struct AutoDeltaState {
  math: AutoMathState,
  elapsedMs: f32,
  initialized: u32,
}

// deltaMs is elapsed monotonic CPU wall time since the previous call, including
// unusable observations. Policy changes do not reset math or elapsedMs.
// Only pass usable=true for a finite observation with 1..4096 histogram samples.
fn auto_advance(previous: AutoDeltaState, observed: AutoObservation, usable: bool,
                deltaMs: f32, rule: u32, fraction: f32, averagingSeconds: f32) -> AutoDeltaState {
  var next = previous;
  next.elapsedMs += deltaMs;
  if (!usable) { return next; }
  var alpha = 1.0;
  if (averagingSeconds != 0.0) {
    alpha = 0.0;
    if (next.elapsedMs != 0.0) {
      // WGSL has no expm1; ordinary Float32 tolerances cover this equivalent form.
      alpha = 1.0 - exp(-next.elapsedMs / (averagingSeconds * 1000.0));
    }
  }
  next.math = auto_update(previous.math, previous.initialized != 0u, observed,
                          rule, fraction, alpha);
  next.initialized = 1u;
  next.elapsedMs = 0.0;
  return next;
}
