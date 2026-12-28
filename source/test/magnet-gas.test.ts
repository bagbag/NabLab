import { expect, test } from 'vite-plus/test';

import { createMagnetGas } from '../model/magnet-gas';
import { createSolarWind, earthMoment, planeFront, planeMagnet, usualWind } from '../model/solar-wind';

test('the shock tube of Brio and Wu keeps its waves', () => {
  const columns = 400,
    gas = createMagnetGas(
      {
        columns,
        rows: 2,
        cell: 1 / columns,
        gamma: 2,
        resistivity: 0,
        wind: { density: 1, speed: 0, pressure: 1, field: 1 },
        background: () => [0.75, 0],
      },
      (x) => (x < 0.5 ? [1, 0, 0, 1] : [0.125, 0, 0, 0.1]),
      (x) => (x < 0.5 ? -x : x - 1),
    );
  gas.run(0.1);
  const at = (x: number) => gas.read(Math.floor(x * columns), 0);
  // Behind the left fan, on both sides of the contact, and before the slow shock: this model's own values on 3200 cells.
  for (const [x, density, u, v, pressure, by] of [
    [0.45, 0.6764, 0.6364, -0.2332, 0.4576, 0.5852],
    [0.53, 0.6969, 0.5987, -1.5832, 0.5158, -0.5341],
    [0.61, 0.2353, 0.5987, -1.5832, 0.5158, -0.5341],
    [0.68, 0.117, -0.2399, -0.167, 0.0876, -0.9025],
  ]) {
    const s = at(x);
    expect(Math.abs(s.density - density)).toBeLessThan(0.01);
    for (const [got, want] of [
      [s.u, u],
      [s.v, v],
      [s.pressure, pressure],
      [s.by, by],
    ]) {
      expect(Math.abs(got - want)).toBeLessThan(0.015);
    }
  }
});

test('a periodic vortex keeps its gas and energy, and stays physical', () => {
  // Orszag and Tang's, in Tóth's units (J. Comput. Phys. 161, 2000).
  const n = 40,
    gas = createMagnetGas(
      { columns: n, rows: n, cell: (2 * Math.PI) / n, gamma: 5 / 3, resistivity: 0 },
      (x, y) => [25 / 9, -Math.sin(y), Math.sin(x), 5 / 3],
      (x, y) => Math.cos(y) + Math.cos(2 * x) / 2,
    ),
    sum = (plane: Float32Array) => {
      let total = 0;
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          total += plane[gas.at(i, j)];
        }
      }
      return total;
    },
    { rho, energy } = gas.planes,
    before = [sum(rho), sum(energy)];
  gas.run(3.14);
  expect(sum(rho) / before[0]).toBeCloseTo(1, 6);
  expect(sum(energy) / before[1]).toBeCloseTo(1, 6);
  expect(gas.state.lifted).toBe(0);
});

test('B0 is the curl of A0', () => {
  const magnet = planeMagnet(earthMoment, 0.3),
    e = 1e-5,
    [bx, by] = magnet.field(0.7, -0.4);
  expect((magnet.potential(0.7, -0.4 + e) - magnet.potential(0.7, -0.4 - e)) / (2 * e)).toBeCloseTo(bx, 6);
  expect((magnet.potential(0.7 - e, -0.4) - magnet.potential(0.7 + e, -0.4)) / (2 * e)).toBeCloseTo(by, 6);
});

test('the day side front stands where the exact solution has it, at the fourth root of the pressure', () => {
  const cells = 8,
    front = (density: number) => {
      const gas = createSolarWind(cells, { ...usualWind, density }, 0);
      gas.run(7);
      // From the sun inwards, the last place where the gas presses harder than the field.
      let nose = 0,
        most = 0;
      for (let i = 0; i < (4 - 0.35) * cells; i++) {
        const s = gas.read(i, 4.5 * cells);
        most = Math.max(most, s.pressure);
        if (s.pressure > 0.5 * (s.bx ** 2 + s.by ** 2)) {
          nose = -(-4 + (i + 1) / cells);
        }
      }
      return { nose, exact: planeFront(earthMoment, most) };
    },
    usual = front(1),
    strong = front(6);
  for (const { nose, exact } of [usual, strong]) {
    expect(Math.abs(nose - exact)).toBeLessThan(1.2 / cells);
  }
  expect(strong.nose).toBeLessThan(usual.nose - 0.2);
});
