import { expect, test } from 'vite-plus/test';

import {
  bendRadius,
  flyGamma,
  flyParticle,
  gammaOdds,
  type ParticleKind,
  type ParticleWorld,
  type Plate,
  type PlateMaterial,
  type Vector,
} from '../model/cloud-chamber-particles';
import { alcohol, chamberStep, mostRise } from '../model/cloud-chamber-vapour';
import { createChamber } from './cloud-chamber-reference';

/** Mulberry32: the same draws every run. */
function draws(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const random = draws(7),
  warmAir = 1.20479e-3, // g/cm³ at 20 °C, NIST
  wide: ParticleWorld = { size: [1e4, 1e4, 1e4], airDensity: warmAir, field: 0 },
  middle: Vector = [5e3, 5e3, 5e3];

/** The share of a level beam that comes out behind a plate, and the mean energy it has left. */
function through(
  material: PlateMaterial,
  thickness: number,
  kind: ParticleKind,
  energy: number,
  count: number,
) {
  const plate: Plate = { material, thickness, x: 5, y: 5e3, length: 9e3, angle: 0 },
    world: ParticleWorld = { size: [10, 1e4, 1e4], airDensity: 1e-9, field: 0, plates: [plate] };
  let passed = 0,
    left = 0;
  for (let n = 0; n < count; n++) {
    const end = flyParticle(kind, { at: [4, 5e3, 5e3], direction: [1, 0, 0], energy }, world, random);
    if (end.at[0] > 6) {
      passed++;
      left += end.energy;
    }
  }
  return { passed: passed / count, left: left / passed };
}

test.each([
  [2, 1.252e-3],
  [5.5, 5.01e-3],
])('an alpha of %f MeV flies as far through air as NIST says', (energy, projected) => {
  let far = 0;
  for (let n = 0; n < 60; n++) {
    far += flyParticle('alpha', { at: middle, direction: [1, 0, 0], energy }, wide, random).at[0] - middle[0];
  }
  expect(Math.abs((far / 60) * warmAir - projected) / projected).toBeLessThan(0.03);
});

test('an electron flies as long a way as NIST says and ends far closer', () => {
  let path = 0,
    far = 0;
  for (let n = 0; n < 60; n++) {
    const end = flyParticle('electron', { at: middle, direction: [1, 0, 0], energy: 0.1 }, wide, random);
    path += end.path / 60;
    far += (end.at[0] - middle[0]) / 60;
  }
  expect(Math.abs(path * warmAir - 1.623e-2) / 1.623e-2).toBeLessThan(0.04);
  expect(far / path).toBeLessThan(0.6);
});

test('aluminium stops electrons of 1 MeV at the range Katz and Penfold measured, 412 mg/cm²', () => {
  const at = (part: number) => through('aluminium', (part * 0.412) / 2.699, 'electron', 1, 300).passed;
  expect(at(0.4)).toBeGreaterThan(0.6);
  expect(at(0.9)).toBeLessThan(0.15);
  expect(at(1.1)).toBeLessThan(0.01);
});

test('a sheet of paper stops alphas and lets fast electrons through', () => {
  expect(through('paper', 0.01, 'alpha', 5.486, 40).passed).toBe(0);
  expect(through('paper', 0.01, 'electron', 1, 100).passed).toBeGreaterThan(0.95);
});

test("Anderson's positron of 63 MeV loses about two thirds in 6 mm of lead", () => {
  const { left } = through('lead', 0.6, 'positron', 63, 60);
  expect(left).toBeGreaterThan(14);
  expect(left).toBeLessThan(28);
});

test('a field turns electrons and positrons opposite ways, on the circle of their momentum', () => {
  const half = (kind: ParticleKind) =>
      flyParticle(
        kind,
        { at: [1e-6, 5e3, 5e3], direction: [1, 0, 0], energy: 1 },
        { ...wide, airDensity: 1e-12, field: 0.1 },
        random,
      ).at[1] - 5e3,
    across = 2 * bendRadius('electron', 1, 0.1);
  expect(across).toBeCloseTo(9.49, 1);
  // It leaves within its last step.
  expect(Math.abs(half('electron') / across - 1)).toBeLessThan(0.01);
  expect(Math.abs(half('positron') / -across - 1)).toBeLessThan(0.01);
});

test('a fast muon leaves tens of ion pairs per cm, an alpha tens of thousands', () => {
  const pairs = (kind: ParticleKind, energy: number, at: Vector) => {
    let sum = 0;
    const end = flyParticle(kind, { at, direction: [1, 0, 0], energy }, wide, random, (_x, _y, _z, n) => {
      sum += n;
    });
    return sum / end.path;
  };
  const muon = pairs('muon', 4000, [9900, 5e3, 5e3]),
    alpha = pairs('alpha', 5.486, middle);
  expect(muon).toBeGreaterThan(50);
  expect(muon).toBeLessThan(95);
  expect(alpha).toBeGreaterThan(35_000);
  expect(alpha).toBeLessThan(41_000);
});

test.each([
  ['lead', 0.6, 0.1248],
  ['lead', 10, 0.04972],
  ['aluminium', 0.6, 0.07802],
  ['air', 0.6, 0.08055],
] as const)('gamma rays in %s at %f MeV weaken as in the NIST tables', (material, energy, measured) => {
  const { compton, photo, pair } = gammaOdds(energy, material);
  expect(Math.abs((compton + photo + pair) / measured - 1)).toBeLessThan(0.08);
});

test('a hard gamma ray in lead makes an electron and a positron', () => {
  const kinds = new Set<ParticleKind>(),
    plate: Plate = { material: 'lead', thickness: 0.6, x: 8, y: 9, length: 18, angle: 0 };
  for (let n = 0; n < 40; n++) {
    flyGamma(
      { at: [2, 9, 2.5], direction: [1, 0, 0], energy: 60 },
      { size: [32, 18, 5], airDensity: 1.42e-3, field: 1.5, plates: [plate] },
      random,
      (_x, _y, _z, _n, kind) => kinds.add(kind),
    );
  }
  expect([...kinds].toSorted()).toEqual(['electron', 'positron']);
});

const chamber = (capacity = 2000) =>
  createChamber({ size: [2, 2, 5], cells: [10, 10, 20], floor: -30, lid: 30, capacity }, draws(3));
type Chamber = ReturnType<typeof chamber>;
const mass = ({ vapour }: Chamber) => (vapour.reduce((sum, c) => sum + c, 0) * 2 * 2 * 5) / 2000;
const line = (c: Chamber, pairs: number, kind: ParticleKind) => {
  for (let x = 0.005; x < 2; x += 0.01) {
    c.ion(x, 1, 1.6, pairs, kind);
  }
};
const run = (c: Chamber, seconds: number) => {
  for (let n = Math.round(seconds / chamberStep); n > 0; n--) {
    c.step(chamberStep);
  }
};
/** In µm; those of an alpha stand for more than one ion pair. */
function radii({ drops }: Chamber, kind: 'alpha' | 'muon' = 'muon') {
  const all: number[] = [];
  for (let d = 3; d < drops.length; d += 5) {
    if (drops[d] > 0 && drops[d + 1] > 1 === (kind === 'alpha')) {
      all.push(drops[d] * 1e4);
    }
  }
  return all;
}

test('the vapour at rest stays, and is ready for ions only in a layer near the floor', () => {
  const c = chamber(1),
    { rest, full, onIons } = c.levels,
    ready = Array.from(rest, (g, k) => g / full[k] > onIons[k]),
    before = c.vapour.slice();
  expect(ready.indexOf(true) * 0.25).toBeGreaterThan(0.2);
  expect(ready.lastIndexOf(true) * 0.25).toBeLessThan(3);
  expect(ready.filter(Boolean).length * 0.25).toBeGreaterThan(1);
  // The little mist that forms by itself warms the air a trace.
  run(c, 5);
  expect(Math.max(...c.vapour.map((g, i) => Math.abs(g / before[i] - 1)))).toBeLessThan(0.08);
  expect(Math.max(...c.rise.map(Math.abs))).toBeLessThan(1e-3);
});

test('droplets hold what the vapour lost, within 5%', () => {
  const c = chamber(30_000),
    calm = chamber(1);
  line(c, 450, 'alpha');
  run(c, 0.2);
  run(calm, 0.2);
  expect(c.liquid()).toBeGreaterThan(1e-7);
  expect((mass(calm) + calm.mist - mass(c) - c.mist) / c.liquid()).toBeCloseTo(1, 1);
});

test('droplets on a thin trail grow by the square root of time, far larger than on an alpha’s', () => {
  const thin = chamber(),
    thick = chamber();
  line(thin, 1, 'muon');
  line(thick, 450, 'alpha');
  run(thin, 0.1);
  const mean = (c: Chamber, kind?: 'alpha') =>
      radii(c, kind).reduce((sum, r, _n, all) => sum + r / all.length, 0),
    early = mean(thin);
  run(thin, 0.2);
  run(thick, 0.3);
  expect(mean(thin) / early).toBeGreaterThan(1.5);
  expect(mean(thin) / early).toBeLessThan(1.85);
  // Maxwell's growth in vapour that nobody else draws on is the most there can be.
  const k = 6,
    over = thin.levels.rest[k] - thin.levels.full[k];
  expect(mean(thin)).toBeLessThan(
    1e4 * Math.sqrt((2 * alcohol.diffusion * over * 0.3) / alcohol.density) * 1.05,
  );
  expect(mean(thin)).toBeGreaterThan(2.5 * mean(thick, 'alpha'));
});

test('a chamber crossed by many alphas shows no new trail until vapour has come down again', () => {
  const c = chamber(30_000),
    trail = () => {
      line(c, 1, 'muon');
      run(c, 0.2);
      return radii(c).filter((r) => r > 1).length;
    };
  for (let n = 0; n < 20; n++) {
    line(c, 450, 'alpha');
    run(c, 0.1);
  }
  run(c, 1);
  expect(trail()).toBeLessThan(50);
  run(c, 25);
  expect(trail()).toBeGreaterThan(150);
});

test('the air stays in bounds and calms down again, however hard it is stirred', () => {
  const c = chamber(1),
    most = (field: Float32Array) => Math.max(...field.map(Math.abs));
  // Far more than any trail does: one half 40 °C too warm, the other as much too cold.
  c.warmth.forEach((_, i) => (c.warmth[i] = i % 10 < 5 ? 40 : -40));
  let fastest = 0,
    hottest = 0,
    least = Infinity;
  for (let n = 0; n < 300; n++) {
    c.step(chamberStep);
    fastest = Math.max(fastest, most(c.rise));
    hottest = Math.max(hottest, most(c.warmth));
    least = Math.min(least, ...c.vapour);
  }
  expect(fastest).toBe(mostRise);
  expect(hottest).toBeLessThan(200);
  expect(least).toBeGreaterThan(0);
  expect(most(c.rise)).toBeLessThan(mostRise / 2);
});
