// CPU twin of fields/emitter.wgsl: the emitter signal, its timing and its exact open-space field. The shader
// mirrors every formula here; the tests hold both to the closed form (docs/field-experiments.md#grid-foundation).
import type { Complex, EmitterProducer, EmitterWaveform } from './complex-field';

/** Open-space wave speed c0, world units per scene second; the wave grid's model shares it. */
export const openSpaceSpeed = 0.25;
/** A half-cosine switch-on of an odd number of half-periods nulls the 2D tail. */
export const steadyRampPeriods = 2.5;
/** Periods after the ramp before a point hands over from the time integral to the steady formula. */
export const handOverPeriods = 2;
/** The softening radius in shortest emitted wavelengths. */
export const softeningWavelengths = 0.17;
/** Ricker support in peak periods; e^(−(1.5π)²) ≈ 2e-10 at its ends. */
export const pulsePeriods = 3;
/** Default Detail: exact-view samples per shortest emitted wavelength and period. */
export const defaultEmitterDetail = 16;

const tau = 2 * Math.PI;

/** Scene seconds between pulse starts; 0 sends one (steady has none). */
export const emitterRepeat = (e: EmitterProducer): number =>
  e.waveform.kind === 'steady' ? 0 : (e.waveform.repeat ?? 0);

/** `t` within its own pulse: the repeat folds it, so the signal is the sum of the shifted pulses (they do not overlap). */
export const pulseTime = (repeat: number, t: number): number => (repeat > 0 && t > 0 ? t % repeat : t);

export type EmitterTiming = Readonly<{
  /** Carrier angular frequency, phase rate included (chirp: its start); a pulse's is its peak 2π·frequency. */
  omega: number;
  /** Chirp end carrier; equals omega for the other waveforms. */
  omegaEnd: number;
  /** Signal length in scene seconds; for a steady emitter the ramp plus the hand-over periods. */
  window: number;
  /** Highest frequency the signal carries within about 3% of its peak. */
  topFrequency: number;
  softening: number;
  /** The wake bound of a non-steady waveform (`emitterWakeLive`); a steady emitter has none. */
  wake?: EmitterWake;
}>;

export function emitterTiming(e: EmitterProducer): EmitterTiming {
  const timing = pulseTiming(e);
  return e.waveform.kind === 'steady' ? timing : { ...timing, wake: wakeOf(e, timing) };
}

function pulseTiming(e: EmitterProducer): EmitterTiming {
  const w = e.waveform;
  const omega = w.kind === 'pulse' ? tau * e.frequency : tau * e.frequency - e.phaseRate;
  const omegaEnd = w.kind === 'chirp' ? tau * w.endFrequency - e.phaseRate : omega;
  const window =
    w.kind === 'steady'
      ? ((steadyRampPeriods + handOverPeriods) * tau) / omega
      : w.kind === 'pulse'
        ? pulsePeriods / e.frequency
        : w.kind === 'burst'
          ? (w.cycles * tau) / omega
          : w.duration;
  // A Hann envelope's main lobe reaches 2/window past the carrier; a Ricker falls to 3% at 2.5× its peak.
  const topFrequency =
    w.kind === 'steady'
      ? omega / tau
      : w.kind === 'pulse'
        ? 2.5 * e.frequency + Math.abs(e.phaseRate) / tau
        : Math.max(omega, omegaEnd) / tau + 2 / window;
  return {
    omega,
    omegaEnd,
    window,
    topFrequency,
    softening: (softeningWavelengths * openSpaceSpeed) / topFrequency,
  };
}

/**
 * A pulse's wake bound (fx-pfj87), in units of the f32 error of the time integral: the first moments of its signal
 * about the window centre, μ1, μ2/2 and ν3/6 (μj = ∫s·uʲ, ν3 = ∫|s||u|³; the net μ0 is zero by construction),
 * over `integralF32Error`·∫|s|. `error` is that error for the unit amplitude.
 */
export type EmitterWake = Readonly<{ moments: readonly [number, number, number]; error: number }>;

/** The f32 error of the time integral relative to ∫|s|/(2π·c0²): 7e-7 against 0.27 on the pulse scene (fx-pfj87). */
const integralF32Error = 2.6e-6;
const wakeByProducer = new WeakMap<EmitterProducer, EmitterWake>();
const wakeByShape = new Map<string, EmitterWake>();

function wakeOf(e: EmitterProducer, timing: EmitterTiming): EmitterWake {
  let wake = wakeByProducer.get(e);
  if (!wake) {
    // The wake and its error are both linear in the amplitude, and the repeat does not shape a pulse.
    const { repeat: _, ...shape } = e.waveform as EmitterWaveform & { repeat?: number },
      key = JSON.stringify([shape, e.frequency, e.phaseRate]);
    wake = wakeByShape.get(key);
    if (!wake) {
      wake = measureWake(e, timing);
      if (wakeByShape.size >= 32) {
        wakeByShape.clear();
      }
      wakeByShape.set(key, wake);
    }
    wakeByProducer.set(e, wake);
  }
  return wake;
}

function measureWake(e: EmitterProducer, timing: EmitterTiming): EmitterWake {
  const unit: EmitterProducer = { ...e, amplitude: [1, 0] },
    centre = timing.window / 2,
    n = Math.min(20000, Math.max(2000, Math.ceil(32 * timing.window * timing.topFrequency))),
    dt = timing.window / n,
    mu = [
      [0, 0],
      [0, 0],
    ];
  let l1 = 0,
    nu3 = 0;
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) * dt,
      u = t - centre,
      s = pulseSignal(unit, t, timing),
      size = Math.hypot(s[0], s[1]) * dt;
    l1 += size;
    nu3 += size * Math.abs(u) ** 3;
    mu[0][0] += s[0] * u * dt;
    mu[0][1] += s[1] * u * dt;
    mu[1][0] += s[0] * u * u * dt;
    mu[1][1] += s[1] * u * u * dt;
  }
  const unitError = integralF32Error * l1;
  return {
    moments: [
      Math.hypot(...mu[0]) / unitError,
      Math.hypot(...mu[1]) / (2 * unitError),
      nu3 / (6 * unitError),
    ],
    error: unitError / (tau * openSpaceSpeed ** 2),
  };
}

/** The wake bound at time `t` since a pulse's start, at softened radius `a`·c0, in units of the f32 error. */
function wakeBound({ moments }: EmitterWake, window: number, a: number, t: number): number {
  const centre = t - window / 2,
    gap = t - window,
    qc = centre * centre - a * a,
    qg = gap * gap - a * a;
  return (
    (moments[0] * centre) / (qc * Math.sqrt(qc)) +
    (moments[1] * (2 * centre * centre + a * a)) / (qc * qc * Math.sqrt(qc)) +
    (moments[2] * 3 * gap * (2 * gap * gap + 3 * a * a)) / (qg * qg * qg * Math.sqrt(qg))
  );
}

/**
 * Whether a pulse's wake at softened radius `a`·c0 (`a` in seconds), `t` since its start, is still above the f32
 * error of the time integral: the exact view skips it otherwise. A bound on the wake from the signal's moments, so
 * it depends on time and distance only: scrubbing back, Loop and edits bring the wake back where it is above it.
 * fields/emitter.wgsl's emitter_wake_live mirrors this.
 */
export function emitterWakeLive(timing: EmitterTiming, a: number, t: number): boolean {
  return !timing.wake || t - timing.window <= a || wakeBound(timing.wake, timing.window, a, t) >= 1;
}

/** The wake bound in the field's units for the emitter's amplitude; tests hold it against the exact wake. */
export function emitterWakeBound(e: EmitterProducer, radius: number, t: number): number {
  const timing = emitterTiming(e),
    wake = timing.wake!;
  return (
    wakeBound(wake, timing.window, softenedRadius(radius, timing.softening) / openSpaceSpeed, t) *
    wake.error *
    Math.hypot(...e.amplitude)
  );
}

/** The smallest `a` (seconds) at which a pulse `t` after its start is live: every nearer point is past its wake. */
function wakeLiveFrom(timing: EmitterTiming, t: number): number {
  let lo = 0,
    hi = Math.max(0, t - timing.window);
  if (emitterWakeLive(timing, lo, t)) {
    return 0;
  }
  for (let i = 0; i < 60; i++) {
    const mid = 0.5 * (lo + hi);
    if (emitterWakeLive(timing, mid, t)) {
      hi = mid;
    } else {
      lo = mid;
    }
  }
  return hi;
}

const scale = ([re, im]: Complex, a: number, b: number): Complex => [re * a - im * b, re * b + im * a];

/**
 * Source strength s(t) at time t since the emitter started; the wave equation is u_tt − c0²∇²u = Re s(t)·δ.
 * Every waveform is the time derivative of a compact smooth function (or switches on over an odd number of
 * half-periods), so its mean over time is zero: a net impulse would leave a slow 2D wake.
 */
export function emitterSignal(e: EmitterProducer, t: number, timing = emitterTiming(e)): Complex {
  return pulseSignal(e, pulseTime(emitterRepeat(e), t), timing);
}

/** One pulse of the signal, `t` since its start. */
function pulseSignal(e: EmitterProducer, t: number, timing: EmitterTiming): Complex {
  const w = e.waveform,
    { omega, omegaEnd, window } = timing;
  if (t <= 0 || (w.kind !== 'steady' && t >= window)) {
    return [0, 0];
  }
  if (w.kind === 'steady') {
    const ramp = (steadyRampPeriods * tau) / omega,
      envelope = t >= ramp ? 1 : 0.5 - 0.5 * Math.cos((Math.PI * t) / ramp);
    return scale(e.amplitude, envelope * Math.cos(omega * t), -envelope * Math.sin(omega * t));
  }
  if (w.kind === 'pulse') {
    // −1/(2π²f²)·d²/dt²[G(t)·e^(iρ(t−t0))], G the Gaussian whose second derivative is the Ricker.
    const f = e.frequency,
      rho = e.phaseRate,
      u = Math.PI * f * (t - window / 2),
      g = Math.exp(-u * u),
      re = g * (1 - 2 * u * u + (rho * rho) / (2 * Math.PI * Math.PI * f * f)),
      im = (g * 2 * rho * u) / (Math.PI * f),
      turn = rho * (t - window / 2);
    return scale(
      e.amplitude,
      re * Math.cos(turn) - im * Math.sin(turn),
      re * Math.sin(turn) + im * Math.cos(turn),
    );
  }
  // Burst and chirp: d/dt[(w/ψ')·e^(−iψ)]·i = (w + i(w/ψ')')·e^(−iψ), with a Hann envelope w.
  const rate = (omegaEnd - omega) / window,
    psi = omega * t + 0.5 * rate * t * t,
    slope = omega + rate * t,
    envelope = 0.5 - 0.5 * Math.cos((tau * t) / window),
    envelopeSlope = (Math.PI / window) * Math.sin((tau * t) / window),
    im = envelopeSlope / slope - (envelope * rate) / (slope * slope);
  return scale(
    e.amplitude,
    envelope * Math.cos(psi) + im * Math.sin(psi),
    im * Math.cos(psi) - envelope * Math.sin(psi),
  );
}

/** C1 softening: exact from r_s outward, finite and flat at the centre. */
export function softenedRadius(r: number, softening: number): number {
  return r >= softening ? r : (r * r + softening * softening) / (2 * softening);
}

/** H0⁽¹⁾(x) = J0 + iY0 for x > 0 by Abramowitz & Stegun 9.4.1–9.4.3 (error below 1.2e-7). */
export function hankel0(x: number): Complex {
  if (x <= 3) {
    const y = (x / 3) ** 2;
    let j = 0.00021;
    for (const c of [-0.0039444, 0.0444479, -0.3163866, 1.2656208, -2.2499997, 1]) {
      j = j * y + c;
    }
    let q = -0.00024846;
    for (const c of [0.00427916, -0.04261214, 0.25300117, -0.74350384, 0.60559366, 0.36746691]) {
      q = q * y + c;
    }
    return [j, 0.63661977 * Math.log(x / 2) * j + q];
  }
  const z = 3 / x;
  let f = 0.00014476;
  for (const c of [-0.00072805, 0.00137237, -0.00009512, -0.0055274, -0.00000077, 0.79788456]) {
    f = f * z + c;
  }
  let theta = 0.00013558;
  for (const c of [-0.00029333, -0.00054125, 0.00262573, -0.00003954, -0.04166397, -0.78539816]) {
    theta = theta * z + c;
  }
  const a = f / Math.sqrt(x);
  return [a * Math.cos(x + theta), a * Math.sin(x + theta)];
}

/** The steady field (i/4c0²)·H0(kR)·A·e^(−iωt) at distance r, t scene seconds since the emitter started. */
export function emitterSteadyField(
  e: EmitterProducer,
  r: number,
  t: number,
  timing = emitterTiming(e),
): Complex {
  const radius = softenedRadius(r, timing.softening),
    [j, y] = hankel0((timing.omega / openSpaceSpeed) * radius),
    k = 1 / (4 * openSpaceSpeed * openSpaceSpeed);
  // i·H0 = −Y0 + iJ0
  const field = scale(e.amplitude, -y * k, j * k);
  return scale(field, Math.cos(timing.omega * t), -Math.sin(timing.omega * t));
}

/**
 * u = (1/2πc0²)∫ s(t − (R/c0)·cosh θ) dθ over the signal's window, R the softened radius: the 2D Green's function
 * under τ = (R/c0)·cosh θ, which removes its 1/√(τ² − R²/c0²) singularity. Midpoint in θ with Detail samples per
 * shortest emitted period of the window covered.
 */
export function emitterTimeIntegral(
  e: EmitterProducer,
  r: number,
  t: number,
  detail = e.detail,
  timing = emitterTiming(e),
): Complex {
  const radius = softenedRadius(r, timing.softening),
    repeat = emitterRepeat(e);
  if (repeat <= 0) {
    return emitterWakeLive(timing, radius / openSpaceSpeed, t)
      ? pulseIntegral(e, radius, t, detail, timing)
      : [0, 0];
  }
  // Each pulse is finite: the newest first, down to the pulses whose front has not reached the point or whose wake is
  // below the f32 error (older ones are further past it).
  const arrival = radius / openSpaceSpeed,
    last = Math.ceil((t - arrival) / repeat) - 1;
  let re = 0,
    im = 0;
  for (let n = last; n >= 0 && emitterWakeLive(timing, arrival, t - n * repeat); n--) {
    const [a, b] = pulseIntegral(e, radius, t - n * repeat, detail, timing);
    re += a;
    im += b;
  }
  return [re, im];
}

/** The time integral of one pulse starting at time 0, at softened radius `radius`. */
function pulseIntegral(
  e: EmitterProducer,
  radius: number,
  t: number,
  detail: number,
  timing: EmitterTiming,
): Complex {
  const arrival = radius / openSpaceSpeed,
    front = t - arrival,
    covered = Math.min(front, timing.window);
  if (covered <= 0) {
    return [0, 0];
  }
  // Rationalize the angle span, then measure each midpoint back from the upper endpoint.
  // This avoids subtracting nearly equal absolute times at a distant front or on a late wake.
  const lower = front - covered,
    upperRoot = Math.sqrt(front) * Math.sqrt(2 * arrival + front),
    lowerRoot = Math.sqrt(lower) * Math.sqrt(2 * arrival + lower),
    lowerEndpoint = arrival + lower + lowerRoot,
    relativeSpan = (covered / lowerEndpoint) * (1 + (2 * arrival + front + lower) / (upperRoot + lowerRoot)),
    upperEndpoint = arrival + front + upperRoot,
    reciprocalEndpoint = arrival * (arrival / upperEndpoint),
    n = Math.max(1, Math.ceil(detail * covered * timing.topFrequency)),
    step = Math.log1p(relativeSpan) / n;
  let re = 0,
    im = 0;
  for (let i = 0; i < n; i++) {
    const v = Math.expm1((n - i - 0.5) * step),
      signalTime = (v / (1 + v)) * (upperRoot - 0.5 * reciprocalEndpoint * v),
      [a, b] = pulseSignal(e, signalTime, timing);
    re += a;
    im += b;
  }
  const weight = step / (tau * openSpaceSpeed * openSpaceSpeed);
  return [re * weight, im * weight];
}

/** The exact view: the steady formula once a steady emitter's switch-on has settled at this point, else the time integral. */
export function emitterField(
  e: EmitterProducer,
  r: number,
  t: number,
  detail = e.detail,
  timing = emitterTiming(e),
): Complex {
  const front = t - softenedRadius(r, timing.softening) / openSpaceSpeed;
  return e.waveform.kind === 'steady' && front > timing.window
    ? emitterSteadyField(e, r, t, timing)
    : emitterTimeIntegral(e, r, t, detail, timing);
}

/**
 * Points within this many table spacings of the emitter evaluate directly: the softening radius (0.17·Detail
 * spacings) bends the field there faster than Catmull-Rom follows (about 0.3% at Detail 16), and r_s plus two taps
 * stays inside it while Detail ≤ 32. fields/emitter.wgsl's EM_TABLE_NEAR mirrors it.
 */
export const emitterTableNear = 8;

/** An emitter's exact view over distance: node k holds the field at r = (first + k)·h, for k < count. */
export type EmitterTable = Readonly<{ first: number; count: number; h: number }>;

/**
 * A still emitter's field depends only on distance, so its exact view is a 1D table at spacing h = shortest emitted
 * wavelength / Detail, read by Catmull-Rom. It covers the distances a world rectangle spans from the emitter, past
 * the near zone and up to the front, plus the taps; for a steady emitter it starts at its hand-over, inside which
 * the steady formula applies directly. Undefined before the start and where no point of the rectangle needs it.
 */
export function emitterTable(
  e: EmitterProducer,
  position: Readonly<{ x: number; y: number }>,
  sinceStart: number,
  extent: Readonly<{ left: number; top: number; right: number; bottom: number }>,
  timing = emitterTiming(e),
): EmitterTable | undefined {
  if (sinceStart <= 0) {
    return undefined;
  }
  const h = openSpaceSpeed / timing.topFrequency / e.detail,
    dx = [extent.left - position.x, extent.right - position.x],
    dy = [extent.top - position.y, extent.bottom - position.y],
    nearest = Math.hypot(Math.max(0, dx[0], -dx[1]), Math.max(0, dy[0], -dy[1])),
    farthest = Math.hypot(Math.max(-dx[0], dx[1]), Math.max(-dy[0], dy[1])),
    inner = Math.max(
      nearest,
      emitterTableNear * h,
      e.waveform.kind === 'steady'
        ? openSpaceSpeed * (sinceStart - timing.window)
        : // The newest pulse's wake is the last to fall below the f32 error, from the emitter outward.
          openSpaceSpeed * wakeLiveFrom(timing, pulseTime(emitterRepeat(e), sinceStart)),
    ),
    outer = Math.min(farthest, openSpaceSpeed * sinceStart);
  if (inner > outer) {
    return undefined;
  }
  const first = Math.max(0, Math.floor(inner / h) - 1);
  return { first, count: Math.ceil(outer / h) + 3 - first, h };
}

/** One recorded pose of a moving emitter: world position `age` scene seconds before now. */
export type EmitterSample = Readonly<{ age: number; x: number; y: number }>;
/** Where a view point's wave left the emitter: its age, position and velocity then (at or above c0, zero). */
export type EmitterRetardedPoint = Readonly<{ age: number; x: number; y: number; vx: number; vy: number }>;

/**
 * The emitter's retarded point for a view point on its recorded path: `samples` newest first, strictly increasing age,
 * the first at age 0, the path linear between them. Binary search for the bracketing pair, then the segment's exact
 * root of c0·age = |x − p(age)|. Beyond the oldest sample the emitter is held still there. fp_emitter
 * (runtime/field-wgsl.ts) mirrors this.
 */
export function emitterRetarded(
  samples: readonly EmitterSample[],
  x: number,
  y: number,
): EmitterRetardedPoint {
  const c2 = openSpaceSpeed * openSpaceSpeed,
    gap = (i: number) => openSpaceSpeed * samples[i].age - Math.hypot(x - samples[i].x, y - samples[i].y),
    last = samples[samples.length - 1];
  if (gap(samples.length - 1) < 0) {
    return { age: Math.hypot(x - last.x, y - last.y) / openSpaceSpeed, x: last.x, y: last.y, vx: 0, vy: 0 };
  }
  let lo = 0,
    hi = samples.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (gap(mid) < 0) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const b = samples[lo],
    span = samples[hi].age - b.age,
    wx = (samples[hi].x - b.x) / span,
    wy = (samples[hi].y - b.y) / span,
    dx = x - b.x,
    dy = y - b.y,
    a = c2 - wx * wx - wy * wy,
    half = c2 * b.age + dx * wx + dy * wy,
    c = c2 * b.age * b.age - dx * dx - dy * dy,
    // The segment bracketed a root, so a real one lies in [0, span]; the clamp holds a supersonic segment to it.
    s = Math.min(span, Math.max(0, -c / Math.max(1e-12, half + Math.sqrt(Math.max(0, half * half - a * c))))),
    supersonic = wx * wx + wy * wy >= c2;
  return {
    age: b.age + s,
    x: b.x + wx * s,
    y: b.y + wy * s,
    vx: supersonic ? 0 : -wx,
    vy: supersonic ? 0 : -wy,
  };
}

/**
 * A moving emitter's exact view at a world point, `sinceStart` scene seconds into its signal: the field of a still
 * emitter at the mapped distance R' = (R − d·v/c0)/(1 − M²) and time τ + R'/c0, over √(1 − M²). R is measured from the
 * retarded position, v its velocity: exact for uniform motion, for every waveform. fields/emitter.wgsl's
 * emitter_doppler mirrors this.
 */
export function emitterDopplerField(
  e: EmitterProducer,
  samples: readonly EmitterSample[],
  x: number,
  y: number,
  sinceStart: number,
  detail = e.detail,
  timing = emitterTiming(e),
): Complex {
  const q = emitterRetarded(samples, x, y),
    dx = x - q.x,
    dy = y - q.y,
    m2 = (q.vx * q.vx + q.vy * q.vy) / (openSpaceSpeed * openSpaceSpeed),
    mapped = (Math.hypot(dx, dy) - (dx * q.vx + dy * q.vy) / openSpaceSpeed) / (1 - m2),
    [re, im] = emitterField(e, mapped, sinceStart - q.age + mapped / openSpaceSpeed, detail, timing),
    gain = 1 / Math.sqrt(1 - m2);
  return [re * gain, im * gain];
}
