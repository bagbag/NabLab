import { expect, test } from 'vite-plus/test';

import { ANALYSIS_CELL_BUDGET, analysisLattice } from '../model/analysis-lattice';

const raster = { cssWidth: 800, cssHeight: 600, width: 1600, height: 1200 };

test('the grid spans the view on whole multiples of the density step', () => {
  const lattice = analysisLattice(17, false, { x: 0.5, y: 0.5, zoom: 1 }, [raster]);
  expect(lattice.h).toBe(1 / 16);
  // 600 css px is one world unit, so the window is 4/3 by 1 and the grid covers it with a cell to spare.
  expect(lattice.i0 * lattice.h).toBeLessThanOrEqual(0.5 - 2 / 3);
  expect((lattice.i0 + lattice.nx - 1) * lattice.h).toBeGreaterThanOrEqual(0.5 + 2 / 3);
  expect(lattice.j0 * lattice.h).toBeLessThanOrEqual(0);
  expect((lattice.j0 + lattice.ny - 1) * lattice.h).toBeGreaterThanOrEqual(1);
});

test('a pan moves the origin and never the shape or the step', () => {
  const base = analysisLattice(65, false, { x: 0.5, y: 0.5, zoom: 0.7 }, [raster]);
  for (let step = 0; step < 200; step++) {
    const panned = analysisLattice(
      65,
      false,
      { x: 0.5 + step * 0.00731, y: 0.5 - step * 0.0043, zoom: 0.7 },
      [raster],
    );
    expect([panned.nx, panned.ny, panned.h]).toEqual([base.nx, base.ny, base.h]);
  }
});

test('the cell size doubles in whole steps until the grid fits the budget', () => {
  const lattice = analysisLattice(1025, false, { x: 0.5, y: 0.5, zoom: 0.25 }, [raster]);
  expect(lattice.nx * lattice.ny).toBeLessThanOrEqual(ANALYSIS_CELL_BUDGET);
  expect(Math.log2(lattice.h * 1024)).toBeCloseTo(Math.round(Math.log2(lattice.h * 1024)), 12);
  expect(lattice.h).toBeGreaterThan(1 / 1024);
  const near = analysisLattice(1025, false, { x: 0.5, y: 0.5, zoom: 1 }, [raster]);
  expect(near.h).toBe(1 / 1024);
});

test('the fixed grid is the zoom 1 rectangle whatever the camera does', () => {
  const a = analysisLattice(33, true, { x: 0.5, y: 0.5, zoom: 1 }, [raster]);
  expect(analysisLattice(33, true, { x: 3, y: -2, zoom: 0.25 }, [raster])).toEqual(a);
  expect(a.i0 * a.h).toBeLessThanOrEqual(0.5 - 2 / 3);
  expect((a.i0 + a.nx - 1) * a.h).toBeGreaterThanOrEqual(0.5 + 2 / 3);
});

test('several views are spanned by their union and none is a valid empty set', () => {
  const small = { cssWidth: 100, cssHeight: 100, width: 100, height: 100 };
  const both = analysisLattice(17, false, { x: 0.5, y: 0.5, zoom: 1 }, [raster, small]);
  const one = analysisLattice(17, false, { x: 0.5, y: 0.5, zoom: 1 }, [raster]);
  expect(both.nx).toBeGreaterThanOrEqual(one.nx);
  expect(() => analysisLattice(17, false, { x: 0.5, y: 0.5, zoom: 1 }, [])).toThrow();
});
