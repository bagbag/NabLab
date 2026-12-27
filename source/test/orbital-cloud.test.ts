import { describe, expect, it } from 'vitest';

import type { OrbitalTerm, Vec3 } from '../model/complex-field';
import { measureCloud, type CloudState } from '../model/orbital-cloud';
import { orbitalReference } from './fixtures/orbital-reference';

const atom = ([n, l, m]: readonly [number, number, number], x = 0): CloudState => ({
  n,
  l,
  m,
  coefficient: [1, 0],
  origin: [-10 * x, 0, 0],
  dx: [10, 0, 0],
  dy: [0, -10, 0],
  dz: [0, 0, 10],
});

describe('the electron cloud', () => {
  it('puts 90 % of a 1s electron inside the radius the formula gives', () => {
    const { level, reach } = measureCloud([atom([1, 0, 0])]).skin([[1, 0]], 0.9),
      // 1 − e^(−2r)(1 + 2r + 2r²) = 0.9.
      radius = 2.6612;
    expect(-Math.log(level * Math.PI) / 2).toBeCloseTo(radius, 1);
    expect(10 * reach).toBeGreaterThan(radius);
    expect(10 * reach).toBeLessThan(1.4 * radius);
  });

  it('holds the share a fine grid counts, for a sum of states and at any moment', () => {
    const terms: readonly OrbitalTerm[] = [
        { n: 2, l: 1, m: 1, coefficient: [0.4, 0] },
        { n: 3, l: 2, m: 2, coefficient: [0, 0.6] },
        { n: 3, l: 1, m: 0, coefficient: [-0.5, 0.4] },
      ],
      states = terms.map(({ n, l, m, coefficient }) => ({ ...atom([n, l, m]), coefficient })),
      { level } = measureCloud(states).skin(
        terms.map(({ coefficient }) => coefficient),
        0.8,
      );
    let inside = 0,
      total = 0;
    for (let x = -30; x <= 30; x += 2) {
      for (let y = -30; y <= 30; y += 2) {
        for (let z = -30; z <= 30; z += 2) {
          let re = 0,
            im = 0;
          for (const { n, l, m, coefficient } of terms) {
            const [a, b] = orbitalReference([x, y, z] as Vec3, [n, l, m]);
            re += coefficient[0] * a - coefficient[1] * b;
            im += coefficient[0] * b + coefficient[1] * a;
          }
          const density = re * re + im * im;
          total += density;
          inside += density > level ? density : 0;
        }
      }
    }
    expect(inside / total).toBeCloseTo(0.8, 1.7);
  });

  it('holds its share around two nuclei, with the overlap between them', () => {
    for (const sign of [1, -1] as const) {
      // 1.5 a0 apart, as in the bonding and the antibonding scene.
      const { level } = measureCloud([atom([1, 0, 0], -0.075), atom([1, 0, 0], 0.075)]).skin(
        [
          [1, 0],
          [sign, 0],
        ],
        0.8,
      );
      let inside = 0,
        total = 0;
      const step = 0.2;
      for (let x = -8 + step / 2; x < 8; x += step) {
        // Rings around the line of the nuclei.
        for (let r = step / 2; r < 8; r += step) {
          const at = (centre: number) => Math.exp(-Math.hypot(x - centre, r)) / Math.sqrt(Math.PI),
            density = (at(-0.75) + sign * at(0.75)) ** 2;
          total += density * r;
          inside += density > level ? density * r : 0;
        }
      }
      expect(inside / total).toBeGreaterThan(0.78);
      expect(inside / total).toBeLessThan(0.82);
    }
  });

  it('is cut along the line of two nuclei, else along the atom’s own axis', () => {
    expect(measureCloud([atom([2, 1, 0])]).axis).toEqual([0, 0, 1]);
    const pair = measureCloud([atom([1, 0, 0], 0.2), atom([1, 0, 0], 0.6)]);
    expect(pair.axis[0]).toBeCloseTo(1);
    expect(pair.centre[0]).toBeCloseTo(0.4);
  });
});
