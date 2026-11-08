import { expect, test } from 'vite-plus/test';

import { validateEmitterProducer, type Complex, type EmitterProducer } from '../model/complex-field';
import {
  emitterField,
  emitterSignal,
  emitterSteadyField,
  emitterTimeIntegral,
  emitterTiming,
  hankel0,
  openSpaceSpeed,
  softenedRadius,
} from '../model/emitter';
import { hankel0Reference } from './fixtures/bessel-reference';

const c0 = openSpaceSpeed;
const emitter = (
  waveform: EmitterProducer['waveform'],
  patch: Partial<EmitterProducer> = {},
): EmitterProducer => ({
  kind: 'emitter',
  waveform,
  frequency: 1.3,
  amplitude: [0.8, -0.35],
  phaseRate: 0,
  start: 0,
  detail: 16,
  ...patch,
});
const steady = emitter({ kind: 'steady' });
const waveforms: readonly EmitterProducer[] = [
  steady,
  emitter({ kind: 'steady' }, { phaseRate: 1.1 }),
  emitter({ kind: 'pulse' }),
  emitter({ kind: 'pulse' }, { phaseRate: -2.4 }),
  emitter({ kind: 'burst', cycles: 3 }),
  emitter({ kind: 'burst', cycles: 2.7 }, { phaseRate: 0.9 }),
  emitter({ kind: 'chirp', endFrequency: 3.1, duration: 4 }),
  emitter({ kind: 'chirp', endFrequency: 0.6, duration: 6 }, { phaseRate: 0.5 }),
];
const abs = ([re, im]: Complex) => Math.hypot(re, im);
const minus = (a: Complex, b: Complex): Complex => [a[0] - b[0], a[1] - b[1]];
/** The closed form (i/4c0²)·H0(kR)·A·e^(−iωt) from the independent reference Bessel functions. */
function closedForm(e: EmitterProducer, radius: number, t: number): Complex {
  const omega = emitterTiming(e).omega,
    [j, y] = hankel0Reference((omega / c0) * radius),
    [a, b] = e.amplitude,
    // i·H0·A / 4c0²
    h: Complex = [(-y * a - j * b) / (4 * c0 * c0), (j * a - y * b) / (4 * c0 * c0)];
  return [
    h[0] * Math.cos(omega * t) + h[1] * Math.sin(omega * t),
    h[1] * Math.cos(omega * t) - h[0] * Math.sin(omega * t),
  ];
}

test('the emitter model admits the four waveforms and refuses a reversed carrier', () => {
  waveforms.forEach((e) => expect(() => validateEmitterProducer(e)).not.toThrow());
  expect(() =>
    validateEmitterProducer(emitter({ kind: 'steady' }, { phaseRate: 2 * Math.PI * 1.3 })),
  ).toThrow(/phase rate/);
  expect(() => validateEmitterProducer(emitter({ kind: 'burst', cycles: 33 }))).toThrow(/cycles/);
  expect(() => validateEmitterProducer(emitter({ kind: 'chirp', endFrequency: 9, duration: 4 }))).toThrow(
    /periods/,
  );
  // The caps count carrier cycles 2πf − ρ, which a negative phase rate raises above the frequency.
  const longChirp = emitter({ kind: 'chirp', endFrequency: 3, duration: 10 });
  expect(() => validateEmitterProducer(longChirp)).not.toThrow();
  expect(() => validateEmitterProducer({ ...longChirp, phaseRate: -Math.PI })).toThrow(/periods/);
  expect(() =>
    validateEmitterProducer(emitter({ kind: 'pulse' }, { frequency: 0.1, phaseRate: 100 })),
  ).toThrow(/phase rate/);
  expect(() => validateEmitterProducer(emitter({ kind: 'wobble' } as never))).toThrow(/waveform/);
});

test('every waveform has zero mean over time', () => {
  for (const e of waveforms) {
    const timing = emitterTiming(e),
      period = (2 * Math.PI) / timing.omega;
    // Steady: the running integral after the switch-on oscillates around its mean, which must be zero.
    const end = e.waveform.kind === 'steady' ? timing.window + 7 * period : timing.window,
      n = 400_000,
      dt = end / n;
    let re = 0,
      im = 0,
      magnitude = 0,
      meanRe = 0,
      meanIm = 0,
      meanCount = 0;
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) * dt,
        s = emitterSignal(e, t, timing);
      re += s[0] * dt;
      im += s[1] * dt;
      magnitude += abs(s) * dt;
      if (e.waveform.kind === 'steady' && t > end - 4 * period) {
        meanRe += re;
        meanIm += im;
        meanCount++;
      }
    }
    const mean = e.waveform.kind === 'steady' ? Math.hypot(meanRe, meanIm) / meanCount : Math.hypot(re, im);
    // Steady scale: the running integral's swing |A|/ω; others: the signal's own ∫|s|.
    const reference = e.waveform.kind === 'steady' ? abs(e.amplitude) / timing.omega : magnitude;
    expect(mean / reference, `${e.waveform.kind} ρ=${e.phaseRate}`).toBeLessThan(1e-5);
  }
});

test('the A&S Hankel fit matches the reference to 2e-7 relative', () => {
  for (let x = 0.05; x < 400; x *= 1.013) {
    expect(abs(minus(hankel0(x), hankel0Reference(x))) / abs(hankel0Reference(x)), `x=${x}`).toBeLessThan(
      2e-7,
    );
  }
});

test('the steady exact view is the closed form outside the softening radius and C1 across it', () => {
  for (const e of waveforms.filter((item) => item.waveform.kind === 'steady')) {
    const timing = emitterTiming(e),
      rs = timing.softening,
      wavelength = (2 * Math.PI * c0) / timing.omega;
    expect(rs / wavelength).toBeCloseTo(0.17, 10);
    const t = 40 + 0.37;
    for (const r of [rs, 1.0001 * rs, 0.5 * wavelength, wavelength, 7.3 * wavelength, 40 * wavelength]) {
      const value = emitterField(e, r, t, 16, timing);
      expect(abs(minus(value, closedForm(e, r, t))) / abs(closedForm(e, r, t)), `r=${r}`).toBeLessThan(3e-7);
    }
    // Inside r_s the radius flattens: value and radial slope are continuous at r_s, and the centre is finite.
    const h = 1e-6 * rs,
      at = (r: number) => emitterSteadyField(e, r, t, timing),
      slope = (a: number, b: number) => minus(at(b), at(a)).map((d) => d / (b - a));
    expect(abs(minus(at(rs - h), at(rs + h))) / abs(at(rs))).toBeLessThan(1e-5);
    const inner = slope(rs - 2 * h, rs - h),
      outer = slope(rs + h, rs + 2 * h);
    expect(
      abs(minus(inner as unknown as Complex, outer as unknown as Complex)) / abs(outer as unknown as Complex),
    ).toBeLessThan(1e-3);
    expect(Number.isFinite(abs(at(0)))).toBe(true);
    expect(softenedRadius(0, rs)).toBe(rs / 2);
  }
});

test('the switch-on time integral meets the steady formula at the hand-over seam', () => {
  for (const e of waveforms.filter((item) => item.waveform.kind === 'steady')) {
    const timing = emitterTiming(e),
      wavelength = (2 * Math.PI * c0) / timing.omega;
    for (const r of [
      0.5 * timing.softening,
      timing.softening,
      0.5 * wavelength,
      2 * wavelength,
      8 * wavelength,
    ]) {
      const radius = softenedRadius(r, timing.softening),
        t = radius / c0 + timing.window + 1e-9,
        integral = emitterTimeIntegral(e, r, t, 4096, timing),
        steadyValue = emitterSteadyField(e, r, t, timing);
      // research-exact-view.md item 3: the 2.5-period ramp leaves 0.12% two periods after it.
      expect(abs(minus(integral, steadyValue)) / abs(steadyValue), `r=${r} ρ=${e.phaseRate}`).toBeLessThan(
        2e-3,
      );
    }
  }
});

test('Detail 16 keeps the time integral within 1e-3 of a converged one', () => {
  const rows: string[] = [];
  for (const e of waveforms.filter((item) => item.waveform.kind !== 'steady')) {
    const timing = emitterTiming(e),
      wavelength = c0 / timing.topFrequency;
    for (const r of [2 * wavelength, 8 * wavelength]) {
      let peak = 0,
        worst8 = 0,
        worst16 = 0;
      const radius = softenedRadius(r, timing.softening);
      for (let i = 1; i <= 60; i++) {
        const t = radius / c0 + (i / 50) * (timing.window + 4 / timing.topFrequency),
          reference = emitterTimeIntegral(e, r, t, 2048, timing);
        peak = Math.max(peak, abs(reference));
        worst8 = Math.max(worst8, abs(minus(emitterTimeIntegral(e, r, t, 8, timing), reference)));
        worst16 = Math.max(worst16, abs(minus(emitterTimeIntegral(e, r, t, 16, timing), reference)));
      }
      rows.push(
        `${e.waveform.kind} ρ=${e.phaseRate} r=${(r / wavelength).toFixed(0)}λ: D8 ${(worst8 / peak).toExponential(1)} D16 ${(worst16 / peak).toExponential(1)}`,
      );
      expect(worst16 / peak, rows.at(-1)).toBeLessThan(1e-3);
    }
  }
  console.log(rows.join('\n'));
});
