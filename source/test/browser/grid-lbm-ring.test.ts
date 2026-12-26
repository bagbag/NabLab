// The LBM scenes' wake travels downstream instead of breathing at the tunnel's quarter-wave period (fx-825c1): a point
// velocity of the real scenes at two wake stations, read through the session each 1/100 s.
import { afterEach, expect, test } from 'vite-plus/test';

import { descendants } from '../../app/output-choices';
import type { GridFieldObject } from '../../model/field-document';
import { createFieldScene } from '../../model/field-scenes';
import { FieldSession, type FieldSessionCommit } from '../../runtime/field-session';
import { lbmStepsPerSecond } from '../../runtime/grid-solvers/lbm';

const sessions: FieldSession[] = [];
afterEach(() => sessions.splice(0).forEach((session) => session.dispose()));

const dt = 0.01;
/** Samples after the warm-up: 8 s, and three times as many for the wing, whose wake is irregular. */
const count = (id: string) => (id === 'grid-lbm-wind-tunnel' ? 2400 : 800);
/** Quarter-wave period of the scene's tunnel at its steps a second: 4 · length · √3 / steps s. */
const ringPeriod = (id: Parameters<typeof createFieldScene>[0]) => {
  const { grid } = descendants(createFieldScene(id).document.root).find(
    (node): node is GridFieldObject => node.kind === 'grid',
  )!;
  return (4 * grid.extent.width * grid.size * Math.sqrt(3)) / lbmStepsPerSecond(grid);
};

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
  let commit: FieldSessionCommit = await session.replace(document, workspace);
  commit = await session.advance(2);
  const descriptor = commit.outputs.find((item) => item.descriptor.ref.object === `${id}-grid`)!.descriptor,
    series = points.map(() => ({ u: [] as number[], v: [] as number[] }));
  for (let k = 0; k < count(id); k++) {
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

/** The strongest period of 0.3-4 s in 0.01 s steps. */
function dominant(series: readonly number[]) {
  let best = { period: 0, power: 0 };
  for (let period = 0.3; period <= 4; period += 0.01) {
    const p = power(series, period);
    if (p > best.power) {
      best = { period, power: p };
    }
  }
  return best;
}

/** The delay in seconds, up to 1.5 either way, at which the far series repeats the near one best: 0 for a standing wave. */
function delay(near: readonly number[], far: readonly number[]) {
  const most = 1.5 / dt;
  let best = { shift: 0, match: -Infinity };
  for (let shift = -most; shift <= most; shift++) {
    let match = 0;
    for (let k = most; k < near.length - most; k++) {
      match += near[k] * far[k + shift];
    }
    if (match > best.match) {
      best = { shift, match };
    }
  }
  return best.shift * dt;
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
      // Above the wake: a standing wave fills the whole height.
      [0.5, 0.1],
      [1.2, 0.1],
    ],
  ],
  [
    'grid-lbm-wind-tunnel',
    [
      [0.7, 0.5],
      [0.9, 0.5],
    ],
  ],
] as const;

for (const [id, points] of scenes) {
  test(`${id} has no standing pressure wave at the tunnel's quarter-wave period`, async () => {
    const [near, far] = await stations(id, points),
      period = ringPeriod(id),
      reading = `ring u ${power(near.u, period).toFixed(1)} / ${power(far.u, period).toFixed(1)}, dominant ${dominant(near.u).period.toFixed(2)} s`;
    // Before the fix the wake's u held 71-210 here at both stations (a peak at 0.87-0.89 s, phase about 0).
    // A standing wave of one height adds up with the samples.
    const limit = (15 * count(id)) / 800;
    expect(power(near.u, period), reading).toBeLessThan(limit);
    expect(power(far.u, period), reading).toBeLessThan(limit);
    expect(Math.abs(dominant(far.u).period - period), reading).toBeGreaterThan(0.05);
  }, 300_000);
}

test('the wing sheds a street whose v travels between two wake stations', async () => {
  const [near, far] = await stations('grid-lbm-wind-tunnel', [
      [0.7, 0.5],
      [0.9, 0.5],
    ]),
    late = delay(near.v, far.v);
  // The stations are 0.2 apart, half a second at the wind's 0.42; the wake lags behind the wind.
  expect(late, `delay ${late.toFixed(2)} s`).toBeGreaterThan(0.4);
  expect(late, `delay ${late.toFixed(2)} s`).toBeLessThan(0.8);
}, 300_000);
