import { expect, test } from 'vite-plus/test';

import {
  copyGridDefinition,
  defaultGridDefinition,
  gridBandCells,
  gridMediumRoles,
  gridOutputBlockWords,
  quantumHbarOverMass,
  validateGridDefinition,
} from '../model/grid-field';
import {
  quantumBandRate,
  quantumKineticMax,
  quantumSlice,
  quantumSolver,
} from '../runtime/grid-solvers/quantum';

const quantum = defaultGridDefinition('quantum');
const bound = (min: number, max: number, size = 512) => ({
  ...quantum,
  size,
  inputs: { potential: { object: 'potential', mapping: { scale: 1, min, max } } },
});

test('a quantum grid is valid by default and publishes one complex output through walls and a potential', () => {
  validateGridDefinition(quantum);
  expect(copyGridDefinition(bound(-10, 20))).toEqual(bound(-10, 20));
  expect(gridMediumRoles('quantum').map(({ key }) => key)).toEqual(['walls', 'potential']);
  expect(gridOutputBlockWords(quantum, 100)).toBe(200);
  expect(quantum.edges).toBe('open');
  expect(() => validateGridDefinition({ ...quantum, params: { ...quantum.params, packetX: 2 } })).toThrow(
    'Packet x',
  );
});

test('the slice is the time step of 2 over the larger of the highest energy and the deepest well', () => {
  const kinetic = quantumKineticMax(quantum);
  expect(kinetic).toBeCloseTo((quantumHbarOverMass / 2) * (32 / 3) * 512 ** 2, 9);
  // Unbound: no potential.
  expect(quantumSlice(quantum)).toBeCloseTo((0.9 * 2) / kinetic, 12);
  // A barrier adds to the kinetic peak; a well of the same depth is the smaller bound, until it is deeper than that sum.
  expect(quantumSlice(bound(0, 100))).toBeCloseTo((0.9 * 2) / (kinetic + 100), 12);
  expect(quantumSlice(bound(-100, 0))).toBeCloseTo((0.9 * 2) / kinetic, 12);
  expect(quantumSlice(bound(-1e3, 0))).toBeCloseTo((0.9 * 2) / Math.max(kinetic, 1e3), 12);
  expect(quantumSlice({ ...bound(-20, 20), timeStep: 0.5 })).toBeCloseTo((0.5 * 2) / (kinetic + 20), 12);
  expect(quantumSlice(bound(-20, 20, 1024))).toBeLessThan(quantumSlice(bound(-20, 20)) / 3.9);
});

test('the kernel gets α dt / 2h², dt, the band rate, the packet in cells and its wavenumber per cell; a launch is a packet', () => {
  const definition = {
    ...bound(-10, 20),
    size: 256,
    params: {
      ...quantum.params,
      packetX: 0.25,
      packetY: 0.5,
      packetWidth: 0.04,
      momentumX: 80,
      momentumY: -40,
    },
  };
  const dt = quantumSlice(definition);
  expect([...quantumSolver.pack(definition, 0)]).toEqual(
    [
      (quantumHbarOverMass * dt * 256 ** 2) / 2,
      dt,
      0,
      0.25 * 255,
      0.5 * 255,
      0.04 * 256,
      80 / 256,
      -40 / 256,
    ].map(Math.fround),
  );
  expect(quantumSolver.poke(definition, { x: 3, y: 4 }, 1)).toEqual([3, 4, 1, 0.04 * 256]);
});

test('the open band is 1.5 de Broglie wavelengths by default and damps at 12.5 v over its width', () => {
  const definition = { ...quantum, size: 256 };
  // k = 100: wavelength 0.0628, band 0.0942 = 24.1 cells.
  expect(gridBandCells(definition)).toBe(Math.ceil(1.5 * ((2 * Math.PI) / 100) * 256));
  const band = gridBandCells(definition);
  expect(quantumBandRate(definition, band)).toBeCloseTo((12.5 * quantumHbarOverMass * 100 * 256) / band, 9);
  // At rest the packet's own spread 1/σ sizes the band, and reflecting edges have none.
  const still = { ...definition, params: { ...definition.params, momentumX: 0 } };
  expect(gridBandCells(still)).toBe(Math.ceil(1.5 * 2 * Math.PI * 0.05 * 256));
  expect(gridBandCells({ ...definition, edges: 'reflect' })).toBe(0);
  expect(quantumBandRate({ ...definition, edges: 'reflect' }, 0)).toBe(0);
});
