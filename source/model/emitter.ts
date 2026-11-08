// CPU twin of fields/emitter.wgsl: the emitter signal, its timing and its exact open-space field. The shader
// mirrors every formula here; the tests hold both to the closed form (docs/field-experiments.md#grid-foundation).
import type { Complex, EmitterProducer } from './complex-field';
import type { Lattice } from './lattice';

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
}>;

export function emitterTiming(e: EmitterProducer): EmitterTiming {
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

const scale = ([re, im]: Complex, a: number, b: number): Complex => [re * a - im * b, re * b + im * a];

/**
 * Source strength s(t) at time t since the emitter started; the wave equation is u_tt − c0²∇²u = Re s(t)·δ.
 * Every waveform is the time derivative of a compact smooth function (or switches on over an odd number of
 * half-periods), so its mean over time is zero: a net impulse would leave a slow 2D wake.
 */
export function emitterSignal(e: EmitterProducer, t: number, timing = emitterTiming(e)): Complex {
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
    front = t - radius / openSpaceSpeed,
    covered = Math.min(front, timing.window);
  if (covered <= 0) {
    return [0, 0];
  }
  const hi = Math.acosh((openSpaceSpeed * t) / radius),
    lo = front <= timing.window ? 0 : Math.acosh((openSpaceSpeed * (t - covered)) / radius),
    n = Math.max(1, Math.ceil(detail * covered * timing.topFrequency)),
    step = (hi - lo) / n;
  let re = 0,
    im = 0;
  for (let i = 0; i < n; i++) {
    const [a, b] = emitterSignal(e, t - (radius / openSpaceSpeed) * Math.cosh(lo + (i + 0.5) * step), timing);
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
 * The exact view's lattices share this fixed node budget, deliberately apart from the analysis budget setting:
 * lowering that must not push emitters onto the slower per-point path.
 */
export const maxEmitterLatticeNodes = 2_000_000;

/**
 * The Detail lattice for an emitter's time integral within a world rectangle: nodes at whole multiples of the
 * spacing (shortest emitted wavelength / Detail), covering the rectangle clipped to the front plus two Catmull-Rom
 * taps. Undefined before the start, outside the front, and for a steady emitter once the whole rectangle is past
 * its hand-over.
 */
export function emitterLattice(
  e: EmitterProducer,
  position: Readonly<{ x: number; y: number }>,
  sinceStart: number,
  extent: Readonly<{ left: number; top: number; right: number; bottom: number }>,
  timing = emitterTiming(e),
): Lattice | undefined {
  const h = openSpaceSpeed / timing.topFrequency / e.detail,
    margin = 3 * h,
    outer = openSpaceSpeed * sinceStart + margin;
  if (sinceStart <= 0) {
    return undefined;
  }
  const left = Math.max(extent.left, position.x - outer),
    right = Math.min(extent.right, position.x + outer),
    top = Math.max(extent.top, position.y - outer),
    bottom = Math.min(extent.bottom, position.y + outer);
  if (left > right || top > bottom) {
    return undefined;
  }
  if (e.waveform.kind === 'steady') {
    const far = Math.hypot(
      Math.max(Math.abs(left - position.x), Math.abs(right - position.x)),
      Math.max(Math.abs(top - position.y), Math.abs(bottom - position.y)),
    );
    if (far < openSpaceSpeed * (sinceStart - timing.window) - margin) {
      return undefined;
    }
  }
  const i0 = Math.floor(left / h) - 2,
    j0 = Math.floor(top / h) - 2;
  return { i0, j0, nx: Math.ceil(right / h) + 3 - i0, ny: Math.ceil(bottom / h) + 3 - j0, h };
}
