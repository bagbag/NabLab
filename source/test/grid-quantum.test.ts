import { expect, test } from 'vite-plus/test';

import {
  copyGridDefinition,
  defaultGridDefinition,
  gridBandCells,
  gridMediumRoles,
  gridOutputBlockWords,
  gridOutputPlane,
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

test('a quantum grid is valid by default and publishes the wave function, the hits and the average density through walls and a potential', () => {
  validateGridDefinition(quantum);
  expect(copyGridDefinition(bound(-10, 20))).toEqual(bound(-10, 20));
  expect(gridMediumRoles('quantum').map(({ key }) => key)).toEqual(['walls', 'potential']);
  // ψ (2 words a node), the hits and the average density, then the same again as spline coefficients.
  expect(gridOutputBlockWords(quantum, 100)).toBe(800);
  expect(gridOutputPlane(quantum, 100, 'density')).toEqual({
    word: 300,
    components: 1,
    coefficientWord: 700,
  });
  expect(quantum.edges).toBe('open');
  expect(() => validateGridDefinition({ ...quantum, params: { ...quantum.params, packetX: 2 } })).toThrow(
    'Packet x',
  );
});

test('the slice is the time step of 1 over the larger of the highest energy and the deepest well', () => {
  const kinetic = quantumKineticMax(quantum);
  expect(kinetic).toBeCloseTo((quantumHbarOverMass / 2) * (32 / 3) * 512 ** 2, 9);
  // Unbound: no potential.
  expect(quantumSlice(quantum)).toBeCloseTo(0.9 / kinetic, 12);
  // A barrier adds to the kinetic peak; a well of the same depth is the smaller bound, until it is deeper than that sum.
  expect(quantumSlice(bound(0, 100))).toBeCloseTo(0.9 / (kinetic + 100), 12);
  expect(quantumSlice(bound(-100, 0))).toBeCloseTo(0.9 / kinetic, 12);
  expect(quantumSlice(bound(-1e3, 0))).toBeCloseTo(0.9 / Math.max(kinetic, 1e3), 12);
  expect(quantumSlice({ ...bound(-20, 20), timeStep: 0.5 })).toBeCloseTo(0.5 / (kinetic + 20), 12);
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
      // The average density's weight per slice, 1 − e^(−dt / 10 s), and the screen's column: 0.9 of the 255 spans, 12
      // cells of band on.
      1 - Math.exp(-dt / 10),
      230,
      // No flux: the phase 2π flux and the cut's column and row (the solenoid's 0.5 of the 255 spans: 127.5 floors to 127).
      0,
      128,
      127,
    ].map(Math.fround),
  );
  expect(quantumSolver.pack(definition, 12)[9]).toBe(242);
  expect(quantumSolver.poke(definition, { x: 3, y: 4 }, 1)).toEqual([3, 4, 1, 0.04 * 256]);
});

test('the flux packs as its phase and the cut as state nodes of the solenoid, kept 3 nodes clear of both edges', () => {
  const flux = (params: Record<string, number>, band = 12) =>
    [
      ...quantumSolver.pack({ ...bound(-10, 20), size: 256, params: { ...quantum.params, ...params } }, band),
    ].slice(10);
  expect(flux({ flux: 0.25, solenoidX: 0.25, solenoidY: 0.5 })).toEqual(
    [Math.PI / 2, 12 + 64, 12 + 127].map(Math.fround),
  );
  expect(flux({ flux: -1.5 })[0]).toBe(Math.fround(-3 * Math.PI));
  expect(flux({ solenoidY: 0 }, 0)[2]).toBe(3);
  expect(flux({ solenoidY: 1 }, 0)[2]).toBe(256 - 5);
});

test('a hit is a one-cell dot at the screen column and the row; a launch fires the packet at its centre, by itself when repeating', () => {
  const definition = {
      ...quantum,
      size: 256,
      params: { ...quantum.params, packetX: 0.25, packetWidth: 0.04 },
    },
    screen = quantumSolver.screen!;
  expect(screen.hit(definition, 12, 100)).toEqual([242, 112, 1, -1]);
  const firing = { ...definition, params: { ...definition.params, fireRepeatedly: 1 } };
  expect([definition, firing].map(screen.repeats)).toEqual([false, true]);
  expect(screen.launch(firing, 12)).toEqual([0.25 * 255 + 12, 0.5 * 255 + 12, 1, 0.04 * 256]);
  expect(() => validateGridDefinition({ ...quantum, params: { ...quantum.params, screenX: 1.5 } })).toThrow(
    'Screen x',
  );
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
