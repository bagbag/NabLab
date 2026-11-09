import { expect, test } from 'vite-plus/test';

import {
  copyGridDefinition,
  defaultGridDefinition,
  gridMediumRoles,
  gridOutputBlockWords,
  validateGridDefinition,
} from '../model/grid-field';
import { spinsSlice } from '../runtime/grid-solvers/spins';
import { isingEnergy, isingEnumerate, isingFlipEnergy, isingSweep } from './fixtures/ising-reference';

const n = 4;

test('Ising and XY grids are valid by default, wrap, and publish a spin or an angle as amplitude and Flow', () => {
  for (const solver of ['ising', 'xy'] as const) {
    const definition = defaultGridDefinition(solver);
    validateGridDefinition(definition);
    expect(copyGridDefinition(definition)).toEqual(definition);
    expect(definition.edges).toBe('wrap');
    expect(gridMediumRoles(solver).map(({ key }) => key)).toEqual(['initial', 'temperature', 'field']);
  }
  expect(gridOutputBlockWords(defaultGridDefinition('ising'), 100)).toBe(100);
  expect(gridOutputBlockWords(defaultGridDefinition('xy'), 100)).toBe(400);
  expect(() => validateGridDefinition({ ...defaultGridDefinition('ising'), edges: 'reflect' })).toThrow(
    'wrap',
  );
});

test('a sweep is one slice, so the sweeps per second set the time basis', () => {
  const definition = defaultGridDefinition('ising');
  expect(spinsSlice({ ...definition, params: { ...definition.params, sweeps: 250 } })).toBe(1 / 250);
});

test('Metropolis satisfies detailed balance on a 4x4 lattice against exact enumeration', () => {
  for (const [temperature, field] of [
    [2.269, 0],
    [1.5, 0.3],
    [4, -0.7],
  ]) {
    const exact = isingEnumerate(n, temperature, field),
      spins = new Int8Array(n * n);
    const accept = (energy: number) => Math.min(1, Math.exp(-energy / temperature));
    let worstEnergy = 0,
      worstBalance = 0;
    for (let state = 0; state < exact.states; state += 1) {
      for (let k = 0; k < n * n; k++) {
        spins[k] = (state >> k) & 1 ? 1 : -1;
      }
      for (let site = 0; site < n * n; site++) {
        const x = site % n,
          y = Math.floor(site / n);
        const around =
          spins[y * n + ((x + n - 1) % n)] +
          spins[y * n + ((x + 1) % n)] +
          spins[((y + n - 1) % n) * n + x] +
          spins[((y + 1) % n) * n + x];
        const flipped = state ^ (1 << site),
          delta = isingFlipEnergy(spins[site], around, field);
        // The local ΔE is the energy of the flipped state minus this one's.
        worstEnergy = Math.max(worstEnergy, Math.abs(exact.energy[flipped] - exact.energy[state] - delta));
        // π(s) P(s → s') = π(s') P(s' → s), with the same site chosen each way.
        worstBalance = Math.max(
          worstBalance,
          Math.abs((exact.weight[state] * accept(delta)) / (exact.weight[flipped] * accept(-delta)) - 1),
        );
      }
    }
    expect(worstEnergy).toBeLessThan(1e-9);
    expect(worstBalance).toBeLessThan(1e-9);
  }
});

test('the checkerboard sweeps reach the exact mean energy and magnetization of the 4x4 lattice', () => {
  const temperature = 2.5,
    field = 0.2,
    exact = isingEnumerate(n, temperature, field),
    spins = new Int8Array(n * n).fill(1),
    sweeps = 60000;
  let energy = 0,
    magnetization = 0;
  for (let sweep = 0; sweep < sweeps; sweep++) {
    isingSweep(spins, n, temperature, field, 7, sweep);
    if (sweep >= 100) {
      energy += isingEnergy(spins, n, field) / (n * n);
      magnetization += Math.abs(spins.reduce((sum, s) => sum + s, 0)) / (n * n);
    }
  }
  const taken = sweeps - 100;
  expect(energy / taken).toBeCloseTo(exact.meanEnergy, 1);
  expect(magnetization / taken).toBeCloseTo(exact.meanAbsMagnetization, 1);
});
