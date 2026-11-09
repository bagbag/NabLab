import { expect, test } from 'vite-plus/test';

import type { EmitterProducer } from '../model/complex-field';
import {
  emitterDopplerField,
  emitterField,
  emitterSignal,
  emitterTiming,
  openSpaceSpeed as c0,
  type EmitterSample,
} from '../model/emitter';
import {
  advanceEmitterHistory,
  emitterWindow,
  seedEmitterHistory,
  shiftEmitterHistory,
  type EmitterHistory,
} from '../runtime/emitter-history';

type V = [number, number];
type Path = (t: number) => V;
const frequency = 3.1,
  lambda = c0 / frequency;
const emitter = (waveform: EmitterProducer['waveform']): EmitterProducer => ({
  kind: 'emitter',
  waveform,
  frequency,
  amplitude: [1, 0],
  phaseRate: 0,
  start: 0,
  detail: 32,
});
const waveforms: [string, EmitterProducer][] = [
  ['steady', emitter({ kind: 'steady' })],
  ['pulse', emitter({ kind: 'pulse' })],
  ['burst', emitter({ kind: 'burst', cycles: 3 })],
  ['chirp', emitter({ kind: 'chirp', endFrequency: 6, duration: 1.5 })],
];

/** The latest root of c0 (t − τ) = |x − p(τ)|. */
function retarded(p: Path, x: V, t: number): number {
  const gap = (tau: number) => c0 * (t - tau) - Math.hypot(x[0] - p(tau)[0], x[1] - p(tau)[1]);
  let hi = t,
    lo = t - 1;
  while (gap(lo) < 0) {
    lo = t - 2 * (t - lo);
  }
  for (let k = 0; k < 100; k++) {
    const mid = (lo + hi) / 2;
    if (gap(mid) >= 0) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return (lo + hi) / 2;
}

/** The 2D retarded Green's integral over the whole path: u = (1/2πc0)∫ s(τ) dτ / √(c0²(t−τ)² − |x−p(τ)|²), τ = τ_ret − w². */
function exact(e: EmitterProducer, p: Path, x: V, t: number, steps = 60000): V {
  const tau = retarded(p, x, t),
    timing = emitterTiming(e);
  if (tau <= 0) {
    return [0, 0];
  }
  const high = Math.sqrt(tau),
    low = e.waveform.kind === 'steady' ? 0 : Math.sqrt(Math.max(0, tau - timing.window)),
    dw = (high - low) / steps;
  let re = 0,
    im = 0;
  for (let i = 0; i < steps; i++) {
    const w = low + (i + 0.5) * dw,
      at = tau - w * w,
      q = p(at),
      d = (c0 * (t - at)) ** 2 - (x[0] - q[0]) ** 2 - (x[1] - q[1]) ** 2;
    if (d > 0) {
      const [a, b] = emitterSignal(e, at, timing),
        f = (2 * w * dw) / Math.sqrt(d);
      re += f * a;
      im += f * b;
    }
  }
  const k = 1 / (2 * Math.PI * c0);
  return [re * k, im * k];
}

/** The path recorded every `step` scene seconds back from `now`, as the window hands it to the solve. */
const recorded = (p: Path, now: number, reach: number, step = 1 / 60): EmitterSample[] =>
  Array.from({ length: Math.ceil(reach / step) + 1 }, (_, i) => {
    const [x, y] = p(now - i * step);
    return { age: i * step, x, y };
  });

/** Worst error over emission times, relative to the peak exact field there. */
function worstError(e: EmitterProducer, p: Path, x: V, emits: number[], reach: number): number {
  const rows = emits.map((tau) => {
    const q = p(tau),
      t = tau + Math.hypot(x[0] - q[0], x[1] - q[1]) / c0,
      truth = exact(e, p, x, t),
      got = emitterDopplerField(e, recorded(p, t, reach), x[0], x[1], t);
    return { truth, error: Math.hypot(got[0] - truth[0], got[1] - truth[1]) };
  });
  return Math.max(...rows.map((r) => r.error)) / Math.max(...rows.map((r) => Math.hypot(...r.truth)));
}

const sweep = (name: string, window: number): number[] =>
  name === 'steady'
    ? [39.5, 39.7, 39.95]
    : Array.from({ length: 7 }, (_, i) => (window * (i + 0.5)) / 6 + (i === 6 ? 0.5 : 0));

test.each([0.3, 0.8])(
  'a straight path to %s c0 matches the exact retarded integral for every waveform',
  (m) => {
    const v = m * c0;
    for (const [name, e] of waveforms) {
      const { window } = emitterTiming(e),
        // The emitter passes the origin while it emits.
        shift = name === 'steady' ? 40 : window / 2,
        p: Path = (t) => [v * (t - shift), 0];
      for (const x of [[6 * lambda, 0] as V, [-6 * lambda, 0] as V, [0, 6 * lambda] as V]) {
        expect(worstError(e, p, x, sweep(name, window), 14), `${name} at ${x}`).toBeLessThan(2e-4);
      }
    }
  },
);

test.each([0.3, 0.5])('a circular orbit at %s c0 matches the exact retarded integral within 5e-3', (m) => {
  const radius = 2 * lambda,
    turn = (m * c0) / radius,
    p: Path = (t) => [radius * Math.cos(turn * t), radius * Math.sin(turn * t)];
  for (const [name, e] of waveforms) {
    const { window } = emitterTiming(e);
    const emits = name === 'steady' ? [30, 30.13, 30.29] : sweep(name, window).slice(0, 4);
    for (const x of [[6 * lambda, 0] as V, [-6 * lambda, 0] as V]) {
      expect(worstError(e, p, x, emits, 8), `${name} at ${x}`).toBeLessThan(5e-3);
    }
  }
});

test('a path older than its record is held still there', () => {
  const e = waveforms[0][1],
    samples: EmitterSample[] = [
      { age: 0, x: 0.1, y: 0 },
      { age: 1, x: 0, y: 0 },
    ],
    far = 2,
    // Points 2 world units away need 8 s of travel: beyond the record the emitter sat at its oldest pose.
    got = emitterDopplerField(e, samples, far, 0, 20),
    still = emitterField(e, far, 20);
  expect(got).toEqual(still);
});

/** An orbit advanced in `step` slices through the history rule, 12 s long. */
function played(step: number, radius: number, turn: number) {
  const p: Path = (t) => [0.5 + radius * Math.cos(turn * t), 0.5 + radius * Math.sin(turn * t)];
  let history: EmitterHistory = seedEmitterHistory(0, new Map([['a', { x: p(0)[0], y: p(0)[1] }]]));
  let now = 0;
  for (let i = 1; i <= Math.round(12 / step); i++) {
    now = i * step;
    history = advanceEmitterHistory(history, now, new Map([['a', { x: p(now)[0], y: p(now)[1] }]]));
  }
  return { p, history, now };
}
const extent = { left: 0, top: 0, right: 1, bottom: 1 };

test.each([
  ['Speed 1 at 60 Hz', 1 / 60],
  ['Speed 0.25 at 120 Hz', 1 / 480],
])('a history played at %s keeps a path within 5e-3 of the smooth one', (_, step) => {
  const e = waveforms[0][1],
    timing = emitterTiming(e),
    { p, history, now } = played(step, 0.1, 0.75),
    window = emitterWindow(history.get('a')!, now, { x: p(now)[0], y: p(now)[1] }, extent, timing)!;
  // Decimated to the 1/60 s rule, not collapsed to one sample per advance.
  expect(history.get('a')!.length).toBeGreaterThan(12 * 60 - 2);
  expect(history.get('a')!.length).toBeLessThan(12 * 60 + 2);
  let worst = 0;
  for (let i = 0; i < 20; i++) {
    const x: V = [0.5 + 0.25 * Math.cos(i), 0.5 + 0.25 * Math.sin(2.3 * i)],
      truth = exact(e, p, x, now, 20000),
      got = emitterDopplerField(e, window.samples, x[0], x[1], now);
    worst = Math.max(worst, Math.hypot(got[0] - truth[0], got[1] - truth[1]) / Math.hypot(...truth));
  }
  expect(worst).toBeLessThan(5e-3);
});

test('the history rule: advances append and drop, seeks and edits do not', () => {
  const at = (x: number) => new Map([['a', { x, y: 0 }]]);
  let history = seedEmitterHistory(0, at(0));
  history = advanceEmitterHistory(history, 0.01, at(0.1));
  expect(history.get('a')).toHaveLength(1);
  history = advanceEmitterHistory(history, 0.02, at(0.2));
  expect(history.get('a')!.map((pose) => pose.time)).toEqual([0, 0.02]);
  // Playing on from a scrubbed point drops the newer poses.
  history = advanceEmitterHistory(history, 0.01, at(0.15));
  expect(history.get('a')!.map((pose) => pose.time)).toEqual([0]);
  history = advanceEmitterHistory(history, 5, at(1));
  history = advanceEmitterHistory(history, 70, at(2));
  expect(history.get('a')!.map((pose) => pose.time)).toEqual([70]);
  // An edit moves the past with the emitter.
  const shifted = shiftEmitterHistory(history, new Map([['a', { dx: 1, dy: -1 }]]));
  expect(shifted.get('a')).toEqual([{ time: 70, x: 3, y: -1 }]);
});

test('the window: a still emitter has none, a moving one reaches the front, the newer poses are ignored', () => {
  const timing = emitterTiming(waveforms[0][1]);
  const ring = Array.from({ length: 1200 }, (_, i) => ({ time: i / 60, x: 0.5 + (i / 60) * 0.05, y: 0.5 }));
  const now = 20,
    current = { x: 0.5 + now * 0.05, y: 0.5 };
  expect(
    emitterWindow(
      ring.map((pose) => ({ ...pose, x: 0.5 })),
      now,
      { x: 0.5, y: 0.5 },
      extent,
      timing,
    ),
  ).toBeUndefined();
  const window = emitterWindow(ring, now, current, extent, timing)!;
  expect(window.samples[0]).toEqual({ age: 0, ...current });
  expect(window.fast).toBe(false);
  // Back to the first pose whose age puts the farthest corner within the front, one more sample past.
  const far = ({ x, y }: EmitterSample) => Math.hypot(Math.max(x, 1 - x), Math.max(y, 1 - y));
  const last = window.samples[window.samples.length - 1];
  expect(c0 * last.age).toBeGreaterThanOrEqual(far(last));
  window.samples.slice(0, -1).forEach((sample) => expect(c0 * sample.age).toBeLessThan(far(sample)));
  // A backward seek ignores the newer poses: the current pose is still sample 0.
  const back = emitterWindow(ring, 10, { x: 0.5 + 10 * 0.05, y: 0.5 }, extent, timing)!;
  expect(back.samples.every((sample) => sample.age >= 0)).toBe(true);
  expect(back.samples[1].age).toBeGreaterThan(0);
  // Faster than the waves.
  const fast = ring.map((pose) => ({ ...pose, x: 0.5 + pose.time * 0.4 }));
  expect(emitterWindow(fast, now, { x: 0.5 + now * 0.4, y: 0.5 }, extent, timing)!.fast).toBe(true);
});
