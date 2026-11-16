// The LBM scenes' wake travels downstream instead of breathing at the tunnel's quarter-wave period (fx-825c1): a point
// velocity of the real scenes at two wake stations, read through the session each 1/100 s.
import { afterEach, expect, test } from 'vite-plus/test';

import { createFieldScene } from '../../model/field-scenes';
import { FieldSession, type FieldSessionCommit } from '../../runtime/field-session';

const sessions: FieldSession[] = [];
afterEach(() => sessions.splice(0).forEach((session) => session.dispose()));

const dt = 0.01;
/** Samples after the warm-up: 8 s. */
const count = 800;
/** Quarter-wave period of a tunnel 384 nodes long at 3000 steps a second: 4 · 384 · √3 / 3000 s. */
const ringPeriod = (4 * 384 * Math.sqrt(3)) / 3000;

/** The two stations' (u, v) series after a warm-up of 2 s. */
async function stations(id: string, points: readonly [readonly [number, number], readonly [number, number]]) {
  const { document, workspace } = createFieldScene(id as 'grid-lbm-karman'),
    canvas = window.document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  window.document.body.append(canvas);
  const session = new FieldSession(canvas, {});
  sessions.push(session);
  await session.ready;
  let commit: FieldSessionCommit = await session.replace(document, workspace, false);
  commit = await session.advance(2);
  const descriptor = commit.outputs.find((item) => item.descriptor.ref.object === `${id}-grid`)!.descriptor,
    series = points.map(() => ({ u: [] as number[], v: [] as number[] }));
  for (let k = 0; k < count; k++) {
    commit = await session.advance(dt);
    const observed = await session.observe(
      {
        view: 0,
        kind: 'samples',
        output: descriptor.ref,
        latticeId: descriptor.lattice.id,
        policyRevision: 0,
        geometryRevision: 0,
        points: [...points],
      },
      commit.generation.document,
    );
    if (observed.kind !== 'samples') {
      throw Error('Missing samples');
    }
    observed.samples.forEach((sample, at) => {
      series[at].u.push(sample.components[0]);
      series[at].v.push(sample.components[1]);
    });
  }
  return series;
}

/** The discrete Fourier coefficient of a mean-free series at `period` seconds. */
function coefficient(series: readonly number[], period: number): [number, number] {
  const mean = series.reduce((total, x) => total + x, 0) / series.length;
  let re = 0,
    im = 0;
  series.forEach((x, k) => {
    const angle = (2 * Math.PI * k * dt) / period;
    re += (x - mean) * Math.cos(angle);
    im -= (x - mean) * Math.sin(angle);
  });
  return [re, im];
}
const power = (series: readonly number[], period: number) => Math.hypot(...coefficient(series, period));

/** The strongest period of 0.3-3 s in 0.01 s steps. */
function dominant(series: readonly number[]) {
  let best = { period: 0, power: 0 };
  for (let period = 0.3; period <= 3; period += 0.01) {
    const p = power(series, period);
    if (p > best.power) {
      best = { period, power: p };
    }
  }
  return best;
}

/** Phase of the far series against the near one at `period`, in (−π, π]: zero for a standing wave, away from it for a wake that travels. */
function phase(near: readonly number[], far: readonly number[], period: number) {
  const [ar, ai] = coefficient(near, period),
    [br, bi] = coefficient(far, period);
  return Math.atan2(ar * bi - ai * br, ar * br + ai * bi);
}

const scenes = [
  [
    'grid-lbm-karman',
    [
      [0.45, 0.5],
      [0.65, 0.5],
    ],
  ],
  [
    'grid-lbm-car',
    [
      [0.58, 0.66],
      [0.78, 0.66],
    ],
  ],
  [
    'grid-lbm-wind-tunnel',
    [
      [0.5, 0.5],
      [0.7, 0.5],
    ],
  ],
] as const;

for (const [id, points] of scenes) {
  test(`${id} has no standing pressure wave at the tunnel's quarter-wave period`, async () => {
    const [near, far] = await stations(id, points),
      reading = `ring u ${power(near.u, ringPeriod).toFixed(1)} / ${power(far.u, ringPeriod).toFixed(1)}, dominant ${dominant(near.u).period.toFixed(2)} s`;
    // Before the fix the wake's u held 71-210 here at both stations (a peak at 0.87-0.89 s, phase about 0).
    expect(power(near.u, ringPeriod), reading).toBeLessThan(15);
    expect(power(far.u, ringPeriod), reading).toBeLessThan(15);
    expect(Math.abs(dominant(far.u).period - ringPeriod), reading).toBeGreaterThan(0.05);
  }, 300_000);
}

test('the wing sheds a street whose v travels between two wake stations', async () => {
  const [near, far] = await stations('grid-lbm-wind-tunnel', [
      [0.5, 0.5],
      [0.7, 0.5],
    ]),
    period = dominant(near.v).period,
    lag = phase(near.v, far.v, period),
    reading = `period ${period.toFixed(2)} s, ${dominant(far.v).period.toFixed(2)} s, phase ${lag.toFixed(2)}`;
  expect(Math.abs(period - dominant(far.v).period), reading).toBeLessThan(0.05);
  expect(Math.abs(period - ringPeriod), reading).toBeGreaterThan(0.2);
  expect(Math.abs(lag), reading).toBeGreaterThan(0.5);
}, 300_000);
