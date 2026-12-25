import { expect, test } from 'vite-plus/test';

import {
  copyGridDefinition,
  defaultGridDefinition,
  gridOutputBlockWords,
  gridOutputPlane,
  validateGridDefinition,
  type GridDefinition,
} from '../model/grid-field';
import {
  fluidBuoyantSpeed,
  fluidSequence,
  fluidSlice,
  fluidSolver,
  fluidSpeedBound,
} from '../runtime/grid-solvers/fluid';

const fluid = (
  patch: { size?: number; timeStep?: number; params?: Record<string, number> } = {},
): GridDefinition => {
  const base = defaultGridDefinition('fluid');
  return { ...base, ...patch, params: { ...base.params, ...patch.params } };
};

test('the fluid row validates, copies and publishes a vector velocity then the dye', () => {
  const definition = fluid();
  validateGridDefinition(definition);
  expect(copyGridDefinition(definition)).toEqual(definition);
  expect(definition.edges).toBe('reflect');
  expect(() => validateGridDefinition(fluid({ params: { pressureIterations: 201 } }))).toThrow(
    /between 1 and 200/,
  );
  expect(() => validateGridDefinition(fluid({ params: { buoyancy: 4.5 } }))).toThrow(/between -4 and 4/);
  expect(() => validateGridDefinition(fluid({ timeStep: 4.5 }))).toThrow(/between 0.1 and 4/);
  // Velocity first, two components interleaved, then the dye's plane.
  expect(gridOutputPlane(definition, 100, 'velocity')).toEqual({ word: 0, components: 2 });
  expect(gridOutputPlane(definition, 100, 'value')).toEqual({ word: 200, components: 1 });
  expect(gridOutputBlockWords(definition, 100)).toBe(300);
});

test('the step reads the authored speeds and the current Buoyancy, never a drag', () => {
  const unit = fluid({ params: { inflow: 0.5, stirSpeed: 1 } }),
    cells = unit.timeStep / unit.size;
  // Stir only: Buoyancy 0 adds no speed, so the slice comes from the stir cap.
  expect(fluidBuoyantSpeed(unit)).toBe(0);
  expect(fluidSpeedBound(unit)).toBe(1);
  expect(fluidSlice(unit)).toBeCloseTo(cells / 1, 12);
  // Mid: 1.2·sqrt(1·1) = 1.2 is ahead of the stir cap 1; the range end gives 2.4 as before; the sign does not matter.
  const mid = fluid({ params: { inflow: 0.5, stirSpeed: 1, buoyancy: 1 } }),
    max = fluid({ params: { inflow: 0.5, stirSpeed: 1, buoyancy: 4 } });
  expect(fluidBuoyantSpeed(mid)).toBeCloseTo(1.2, 12);
  expect(fluidSlice(mid)).toBeCloseTo(cells / 1.2, 12);
  expect(fluidBuoyantSpeed(max)).toBeCloseTo(2.4, 12);
  expect(fluidSlice(max)).toBeCloseTo(cells / 2.4, 12);
  expect(fluidSlice(fluid({ params: { inflow: 0.5, stirSpeed: 1, buoyancy: -4 } }))).toBe(fluidSlice(max));
  // The grid height scales it: H 4 doubles the speed.
  expect(fluidBuoyantSpeed({ ...max, extent: { width: 1, height: 4 } })).toBeCloseTo(4.8, 12);
  // A faster authored speed takes over: cells per step at it stays the time step.
  expect(fluidSlice(fluid({ params: { stirSpeed: 4 } }))).toBeCloseTo(cells / 4, 12);
  // The inflow counts under open edges only.
  expect(fluidSlice(fluid({ params: { inflow: 3 } }))).toBeCloseTo(cells / 1, 12);
  expect(fluidSlice({ ...fluid({ params: { inflow: 3 } }), edges: 'open' })).toBeCloseTo(cells / 3, 12);
  // A fan faster than every other speed takes over while it is bound.
  const vents = { object: 'ac', mapping: { speed: 2, direction: 90, supply: -1 } };
  expect(fluidSlice({ ...unit, inputs: { vents } })).toBeCloseTo(cells / 2, 12);
  // Refine keeps the cells per step.
  expect(fluidSlice(fluid({ size: 1024 })) * 1024).toBeCloseTo(fluidSlice(unit) * unit.size, 12);
});

test('a slice lists the passes, the last iteration landing in the buffer the projection reads', () => {
  for (const [iterations, last, project] of [
    [1, 'fluid_jacobi_ab', 'fluid_project_b'],
    [2, 'fluid_jacobi_ba', 'fluid_project_a'],
    [40, 'fluid_jacobi_ba', 'fluid_project_a'],
    [41, 'fluid_jacobi_ab', 'fluid_project_b'],
  ] as const) {
    const sequence = fluidSequence(fluid({ params: { pressureIterations: iterations } }));
    expect(sequence).toHaveLength(iterations + 4);
    expect(sequence.slice(0, 2)).toEqual(['fluid_advect', 'fluid_divergence']);
    expect(sequence.at(-3)).toBe(last);
    expect(sequence.slice(-2)).toEqual([project, 'fluid_boundary']);
  }
});

test('a slice names only the step or extra entries of the record', () => {
  const known = [fluidSolver.entries.step, ...(fluidSolver.entries.extra ?? [])];
  for (const iterations of [1, 2, 40]) {
    for (const name of fluidSequence(fluid({ params: { pressureIterations: iterations } }))) {
      expect(known).toContain(name);
    }
  }
});

test('a stir carries your drag velocity up to Stir speed and a dye drop carries none', () => {
  const definition = fluid({ params: { stirSpeed: 1 } }),
    cell = { x: 10, y: 20 };
  const flick = fluidSolver.poke(definition, cell, 0, { x: 6, y: 8 });
  expect(flick.slice(0, 2)).toEqual([10, 20]);
  expect(Math.hypot(flick[4], flick[5])).toBeCloseTo(1, 12);
  expect(flick[4] / flick[5]).toBeCloseTo(0.75, 12);
  expect(flick[6]).toBe(1);
  const slow = fluidSolver.poke(definition, cell, 0, { x: 0.03, y: 0.04 });
  expect([slow[4], slow[5]]).toEqual([0.03, 0.04]);
  const drop = fluidSolver.poke(definition, cell, 2);
  expect([drop[2], drop[4], drop[5], drop[6]]).toEqual([2, 0, 0, 0]);
});
