// Emitter signal and exact open-space field (docs/field-experiments.md#grid-foundation). Concatenate after
// orbital.wgsl (ho_phase, ho_multiply). model/emitter.ts is the CPU twin of every function here; keep them in step.
const EM_C0 = 0.25; // open-space wave speed, world units per scene second
const EM_RAMP_PERIODS = 2.5;
const EM_SOFTENING_WAVELENGTHS = 0.17;
const EM_TABLE_NEAR = 8.0; // spacings around the emitter that skip the distance table (emitterTableNear)
const EM_WAKE_SECONDS = 60.0; // repeatWakeSeconds: how long a finished pulse still adds its wake
const EM_PI = 3.141592653589793;
const EM_TAU = 6.283185307179586;

// Host-derived by emitterTiming (model/emitter.ts) and packed by runtime/complex-plan.ts.
struct Emitter {
  waveform: u32, // 0 steady, 1 pulse, 2 burst, 3 chirp
  amplitude: vec2<f32>,
  omega: f32, // carrier, phase rate included (chirp: its start); a pulse's peak 2π·frequency
  omegaEnd: f32, // chirp end carrier; omega otherwise
  phaseRate: f32, // read only by the pulse, whose phase it turns
  window: f32, // signal length; steady: ramp plus hand-over periods
  softening: f32, // r_s, 0.17 shortest emitted wavelengths
  repeat: f32, // scene seconds between pulse starts; 0 sends one
  wake: vec3<f32>, // wake bound moments in units of the f32 error (EmitterWake.moments); read only by a non-steady emitter
}

// t within its own pulse (pulseTime in model/emitter.ts): the repeat folds it, so the signal is the sum of the shifted pulses.
fn emitter_pulse_time(e: Emitter, t: f32) -> f32 {
  return select(t, t - e.repeat * floor(t / e.repeat), e.repeat > 0.0 && t > 0.0);
}

// Whether a pulse's wake at softened radius a·c0 (a in seconds), t since its start, is still above the f32 error of the
// time integral (emitterWakeLive in model/emitter.ts).
fn emitter_wake_live(e: Emitter, a: f32, t: f32) -> bool {
  let centre = t - 0.5 * e.window;
  let gap = t - e.window;
  if (e.waveform == 0u || gap <= a) { return true; }
  let qc = centre * centre - a * a;
  let qg = gap * gap - a * a;
  let bound = e.wake.x * centre / (qc * sqrt(qc))
    + e.wake.y * (2.0 * centre * centre + a * a) / (qc * qc * sqrt(qc))
    + e.wake.z * 3.0 * gap * (2.0 * gap * gap + 3.0 * a * a) / (qg * qg * qg * sqrt(qg));
  return bound >= 1.0;
}

// One pulse's source strength at time t since the emitter started: u_tt − c0²∇²u = Re s(t)·δ. Every waveform has zero mean
// over time (a derivative of a compact smooth function, or an odd number of half-periods of switch-on).
fn emitter_signal(e: Emitter, t: f32) -> vec2<f32> {
  if (t <= 0.0 || (e.waveform != 0u && t >= e.window)) { return vec2<f32>(0.0); }
  if (e.waveform == 0u) {
    let ramp = EM_RAMP_PERIODS * EM_TAU / e.omega;
    let envelope = select(0.5 - 0.5 * cos(EM_PI * t / ramp), 1.0, t >= ramp);
    return envelope * ho_multiply(e.amplitude, ho_phase(-e.omega * t));
  }
  if (e.waveform == 1u) {
    let f = e.omega / EM_TAU;
    let u = EM_PI * f * (t - 0.5 * e.window);
    let g = exp(-u * u);
    let value = g * vec2<f32>(1.0 - 2.0 * u * u + e.phaseRate * e.phaseRate / (2.0 * EM_PI * EM_PI * f * f),
      2.0 * e.phaseRate * u / (EM_PI * f));
    return ho_multiply(e.amplitude, ho_multiply(value, ho_phase(e.phaseRate * (t - 0.5 * e.window))));
  }
  let rate = (e.omegaEnd - e.omega) / e.window;
  let slope = e.omega + rate * t;
  let envelope = 0.5 - 0.5 * cos(EM_TAU * t / e.window);
  let envelopeSlope = EM_PI / e.window * sin(EM_TAU * t / e.window);
  let value = vec2<f32>(envelope, envelopeSlope / slope - envelope * rate / (slope * slope));
  return ho_multiply(e.amplitude, ho_multiply(value, ho_phase(-(e.omega * t + 0.5 * rate * t * t))));
}

// C1 softening: exact from r_s outward, finite and flat at the centre.
fn emitter_radius(e: Emitter, r: f32) -> f32 {
  return select((r * r + e.softening * e.softening) / (2.0 * e.softening), r, r >= e.softening);
}

// (i/4c0²)·H0⁽¹⁾(kR)·A·e^(−iω·carrierTime), H0 by A&S 9.4.1–9.4.3. carrierTime is time wrapped by the carrier
// period on the host; the large-argument phase x + θ0 − ω·carrierTime is reduced before sin/cos.
fn emitter_steady(e: Emitter, radius: f32, carrierTime: f32) -> vec2<f32> {
  let x = e.omega / EM_C0 * radius;
  var h: vec2<f32>;
  if (x <= 3.0) {
    let y = (x / 3.0) * (x / 3.0);
    let j = ((((((0.00021 * y - 0.0039444) * y + 0.0444479) * y - 0.3163866) * y + 1.2656208) * y - 2.2499997) * y + 1.0);
    let q = ((((((-0.00024846 * y + 0.00427916) * y - 0.04261214) * y + 0.25300117) * y - 0.74350384) * y + 0.60559366) * y + 0.36746691);
    h = ho_multiply(vec2<f32>(j, 0.63661977 * log(x / 2.0) * j + q), ho_phase(-e.omega * carrierTime));
  } else {
    let z = 3.0 / x;
    let f = ((((((0.00014476 * z - 0.00072805) * z + 0.00137237) * z - 0.00009512) * z - 0.0055274) * z - 0.00000077) * z + 0.79788456);
    let theta = ((((((0.00013558 * z - 0.00029333) * z - 0.00054125) * z + 0.00262573) * z - 0.00003954) * z - 0.04166397) * z - 0.78539816);
    h = f / sqrt(x) * ho_phase(x + theta - e.omega * carrierTime);
  }
  return ho_multiply(e.amplitude, vec2<f32>(-h.y, h.x)) / (4.0 * EM_C0 * EM_C0);
}

// (1/2πc0²)∫ s(t − (R/c0)·cosh θ) dθ: the 2D Green's function under τ = (R/c0)·cosh θ. Midpoint in θ with detail
// samples per shortest emitted period of the signal window the integral covers.
fn emitter_time_integral(e: Emitter, radius: f32, t: f32, detail: f32) -> vec2<f32> {
  let arrival = radius / EM_C0;
  if (e.repeat <= 0.0) {
    if (!emitter_wake_live(e, arrival, t)) { return vec2<f32>(0.0); }
    return emitter_pulse_integral(e, radius, t, detail);
  }
  // Each pulse is finite: the newest first, down to the pulses whose front has not reached the point or whose wake is
  // below the f32 error (older ones are further past it).
  var sum = vec2<f32>(0.0);
  for (var n = ceil((t - arrival) / e.repeat) - 1.0; n >= 0.0; n -= 1.0) {
    if (!emitter_wake_live(e, arrival, t - n * e.repeat)) { break; }
    sum += emitter_pulse_integral(e, radius, t - n * e.repeat, detail);
  }
  return sum;
}

// Keep small positive differences when 1+x or exp(x) rounds to 1.
fn arrival_log1p(x: f32) -> f32 {
  if (x < 0.03125) {
    return x * (1.0 + x * (-0.5 + x * (1.0 / 3.0 + x * (-0.25 + x * 0.2))));
  }
  return log(1.0 + x);
}

fn arrival_expm1(x: f32) -> f32 {
  if (x < 0.125) {
    return x * (1.0 + x * (0.5 + x * (1.0 / 6.0 + x * (1.0 / 24.0 + x / 120.0))));
  }
  return exp(x) - 1.0;
}

fn emitter_pulse_integral(e: Emitter, radius: f32, t: f32, detail: f32) -> vec2<f32> {
  let arrival = radius / EM_C0;
  let front = t - arrival;
  let covered = min(front, e.window);
  if (covered <= 0.0) { return vec2<f32>(0.0); }
  // Rationalize the angle span, then sample back from its upper endpoint to retain small signal ages.
  let lower = front - covered;
  let upperRoot = sqrt(front) * sqrt(2.0 * arrival + front);
  let lowerRoot = sqrt(lower) * sqrt(2.0 * arrival + lower);
  let lowerEndpoint = arrival + lower + lowerRoot;
  let relativeSpan = (covered / lowerEndpoint)
    * (1.0 + (2.0 * arrival + front + lower) / (upperRoot + lowerRoot));
  let span = arrival_log1p(relativeSpan);
  let upperEndpoint = arrival + front + upperRoot;
  let reciprocalEndpoint = arrival * (arrival / upperEndpoint);
  let topFrequency = EM_SOFTENING_WAVELENGTHS * EM_C0 / e.softening;
  let n = max(1u, u32(ceil(detail * covered * topFrequency)));
  let step = span / f32(n);
  var sum = vec2<f32>(0.0);
  for (var i = 0u; i < n; i++) {
    let distanceBehindUpper = (f32(n - i) - 0.5) * step;
    let v = arrival_expm1(distanceBehindUpper);
    let signalTime = (v / (1.0 + v)) * (upperRoot - 0.5 * reciprocalEndpoint * v);
    sum += emitter_signal(e, signalTime);
  }
  return sum * step / (EM_TAU * EM_C0 * EM_C0);
}

// The exact view at distance r: the steady formula once a steady emitter's switch-on has settled there, else the
// time integral. t is time since the emitter started; carrierTime is t wrapped by the carrier period.
fn emitter_field(e: Emitter, r: f32, t: f32, carrierTime: f32, detail: f32) -> vec2<f32> {
  let radius = emitter_radius(e, r);
  if (e.waveform == 0u && t - radius / EM_C0 > e.window) { return emitter_steady(e, radius, carrierTime); }
  return emitter_time_integral(e, radius, t, detail);
}

// A moving emitter's field at offset d from its retarded position, left by an emitter then moving at v (zero at or
// above c0) and `age` ago: the still field at R' = (R − d·v/c0)/(1 − M²) and time τ + R'/c0, over √(1 − M²). Exact for
// uniform motion, any waveform. t is time since the emitter started; the carrier time shifts with it.
fn emitter_doppler(e: Emitter, d: vec2<f32>, v: vec2<f32>, age: f32, t: f32, carrierTime: f32, detail: f32) -> vec2<f32> {
  let m2 = dot(v, v) / (EM_C0 * EM_C0);
  let mapped = (length(d) - dot(d, v) / EM_C0) / (1.0 - m2);
  let shift = mapped / EM_C0 - age;
  return emitter_field(e, mapped, t + shift, carrierTime + shift, detail) / sqrt(1.0 - m2);
}
