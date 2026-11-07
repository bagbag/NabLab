// Auto policy math on scene time. No bindings, dispatch, clock, or observation ownership in this helper.
//
// Per scalar output: an envelope remembers the field's range (it follows a new extreme at once, keeps it for
// `hold` seconds, then lets go over `memory` seconds) and an age-weighted 64-bin histogram of recent frames
// (weights decay over `memory`). The level comes from that histogram (Otsu) or from the remembered range; the
// result then eases over `attack` seconds. memory 0 with attack 0 is the moment-by-moment fit: at memory 0 the
// envelope and the histogram are the current frame alone.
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
  // The remembered field range itself (no padding, no zero), eased like the rest: what Fit field colors use.
  fieldMinimum: f32,
  fieldMaximum: f32,
}

// Otsu on non-negative bin weights over [minimum, maximum].
fn auto_analyze(histogram: array<f32,64>, minimum: f32, maximum: f32) -> AutoObservation {
  if (minimum == maximum) {
    return AutoObservation(minimum, maximum, minimum, 1u);
  }
  var count = 0.0;
  var totalSum = 0.0;
  for (var i = 0u; i < 64u; i++) {
    count += histogram[i];
    totalSum += f32(i) * histogram[i];
  }
  var scores: array<f32,63>;
  var weight = 0.0;
  var sum = 0.0;
  var bestScore = -1.0;
  for (var i = 0u; i < 63u; i++) {
    scores[i] = -1.0;
    weight += histogram[i];
    sum += f32(i) * histogram[i];
    if (weight <= 0.0 || weight >= count) { continue; }
    let difference = sum / weight - (totalSum - sum) / (count - weight);
    let score = weight * (count - weight) * difference * difference;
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

// Attack stage. rule: 0=otsu, 1=relative, 2=zero. `observed` is the remembered range and its level;
// alpha is the share of the way to it that this step covers (1 = at once).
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
                         targetLevel, targetMinimum, targetMaximum,
                         observed.minimum, observed.maximum);
  }
  var level = previous.level + (targetLevel - previous.level) * alpha;
  var low = previous.minimum + (targetMinimum - previous.minimum) * alpha;
  var high = previous.maximum + (targetMaximum - previous.maximum) * alpha;
  var fieldLow = previous.fieldMinimum + (observed.minimum - previous.fieldMinimum) * alpha;
  var fieldHigh = previous.fieldMaximum + (observed.maximum - previous.fieldMaximum) * alpha;
  if (alpha == 1.0) {
    level = targetLevel;
    low = targetMinimum;
    high = targetMaximum;
    fieldLow = observed.minimum;
    fieldHigh = observed.maximum;
  }
  if (rule == 2u) { level = 0.0; }
  low = min(low, level);
  high = max(high, level);
  return AutoMathState(level, low, high, auto_step(high - low),
                       targetLevel, targetMinimum, targetMaximum, fieldLow, fieldHigh);
}

// Query-private state; this is not the published view-policy buffer layout.
// `elapsed` is scene time since the last usable frame; `minimumHeld` and `maximumHeld` are the scene time
// since the envelope last took a new low or high. `weights` is binned over [remembered minimum, maximum].
struct AutoSceneState {
  math: AutoMathState,
  elapsed: f32,
  initialized: u32,
  rememberedMinimum: f32,
  rememberedMaximum: f32,
  minimumHeld: f32,
  maximumHeld: f32,
  weights: array<f32,64>,
}

fn auto_bin(value: f32, minimum: f32, maximum: f32) -> u32 {
  if (maximum <= minimum) { return 0u; }
  let at = clamp((value - minimum) / (maximum - minimum), 0.0, 0.99999994);
  return min(u32(floor(at * 64.0)), 63u);
}

// Moves bin weights from [fromMinimum, fromMaximum] to [toMinimum, toMaximum] by bin centre, scaled.
fn auto_rebin(into: ptr<function, array<f32,64>>, weights: array<f32,64>, scale: f32,
              fromMinimum: f32, fromMaximum: f32, toMinimum: f32, toMaximum: f32) {
  for (var i = 0u; i < 64u; i++) {
    if (weights[i] == 0.0) { continue; }
    let value = fromMinimum + (fromMaximum - fromMinimum) * ((f32(i) + 0.5) / 64.0);
    (*into)[auto_bin(value, toMinimum, toMaximum)] += weights[i] * scale;
  }
}

// One scene step. Only call with usable=true for a finite frame with 1..4096 histogram samples; an unusable
// frame passes its time on to the next usable one. Settings changes do not reset the state; a snap does.
fn auto_advance(previous: AutoSceneState, frame: array<u32,64>, frameMinimum: f32, frameMaximum: f32,
                usable: bool, sceneSeconds: f32, rule: u32, fraction: f32,
                attackSeconds: f32, holdSeconds: f32, memorySeconds: f32) -> AutoSceneState {
  var next = previous;
  next.elapsed += sceneSeconds;
  if (!usable) { return next; }
  let seconds = next.elapsed;
  let initialized = previous.initialized != 0u;
  var frameCount = 0.0;
  for (var i = 0u; i < 64u; i++) { frameCount += f32(frame[i]); }

  var low = frameMinimum;
  var high = frameMaximum;
  var weights: array<f32,64>;
  next.minimumHeld = 0.0;
  next.maximumHeld = 0.0;
  if (memorySeconds <= 0.0) {
    // Raw counts, so this reproduces the moment-by-moment fit exactly.
    for (var i = 0u; i < 64u; i++) { weights[i] = f32(frame[i]); }
  } else {
    // Weights sum to 1 so frames with different valid counts weigh the same.
    var frameWeights: array<f32,64>;
    for (var i = 0u; i < 64u; i++) { frameWeights[i] = f32(frame[i]) / frameCount; }
    if (!initialized) {
      weights = frameWeights;
    } else {
      var lowHeld = previous.minimumHeld + seconds;
      var highHeld = previous.maximumHeld + seconds;
      let release = 1.0 - exp(-seconds / memorySeconds);
      low = previous.rememberedMinimum;
      high = previous.rememberedMaximum;
      if (frameMaximum >= high) { high = frameMaximum; highHeld = 0.0; }
      else if (highHeld > holdSeconds) { high += (frameMaximum - high) * release; }
      if (frameMinimum <= low) { low = frameMinimum; lowHeld = 0.0; }
      else if (lowHeld > holdSeconds) { low += (frameMinimum - low) * release; }
      next.minimumHeld = lowHeld;
      next.maximumHeld = highHeld;
      var previousSum = 0.0;
      for (var i = 0u; i < 64u; i++) { previousSum += previous.weights[i]; }
      let keep = exp(-seconds / memorySeconds);
      auto_rebin(&weights, previous.weights, keep / previousSum,
                 previous.rememberedMinimum, previous.rememberedMaximum, low, high);
      auto_rebin(&weights, frameWeights, 1.0 - keep, frameMinimum, frameMaximum, low, high);
    }
  }
  next.rememberedMinimum = low;
  next.rememberedMaximum = high;
  next.weights = weights;

  let observed = auto_analyze(weights, low, high);
  var alpha = 1.0;
  if (attackSeconds != 0.0) {
    alpha = 0.0;
    if (seconds != 0.0) {
      // WGSL has no expm1; ordinary Float32 tolerances cover this equivalent form.
      alpha = 1.0 - exp(-seconds / attackSeconds);
    }
  }
  next.math = auto_update(previous.math, initialized, observed, rule, fraction, alpha);
  next.initialized = 1u;
  next.elapsed = 0.0;
  return next;
}
