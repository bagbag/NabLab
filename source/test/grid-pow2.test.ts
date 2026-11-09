import { expect, test } from 'vite-plus/test';

import {
  defaultGridDefinition,
  gridExtentRange,
  gridSizeRange,
  gridSolverRows,
  snapExtent,
  validateGridDefinition,
} from '../model/grid-field';

const nodes = (extent: number, size: number) => Math.round(extent * size);

test('snapExtent lands on the nearest power of two of nodes, in log2', () => {
  expect(nodes(snapExtent(1, 512), 512)).toBe(512);
  expect(nodes(snapExtent(0.9, 512), 512)).toBe(512); // 460.8
  expect(nodes(snapExtent(0.7, 512), 512)).toBe(256); // 358.4 is below 362
  expect(nodes(snapExtent(0.72, 512), 512)).toBe(512); // 368.6 is above 362
  expect(snapExtent(0.9, 512)).toBe(1);
});

test('snapExtent keeps the nodes inside the grid size and extent ranges', () => {
  for (const size of [64, 100, 333, 512, 1280, 2048]) {
    for (const extent of [gridExtentRange.min, 0.3, 1, 2.7, gridExtentRange.max]) {
      const snapped = snapExtent(extent, size),
        count = nodes(snapped, size);
      expect(Math.log2(count) % 1).toBe(0);
      expect(count).toBeGreaterThanOrEqual(gridSizeRange.min);
      expect(count).toBeLessThanOrEqual(gridSizeRange.max);
      expect(snapped).toBeGreaterThanOrEqual(gridExtentRange.min);
      expect(snapped).toBeLessThanOrEqual(gridExtentRange.max);
    }
  }
});

test('a power-of-two row refuses a load whose node count is not, and takes a snapped one', () => {
  const row = gridSolverRows.wave,
    definition = defaultGridDefinition('wave');
  expect(() =>
    validateGridDefinition({ ...definition, extent: { width: 0.7, height: 1 }, size: 512 }),
  ).not.toThrow();
  Object.assign(gridSolverRows, { wave: { ...row, powerOfTwo: true } });
  try {
    expect(() => validateGridDefinition(definition)).not.toThrow(); // 512 x 512
    expect(() => validateGridDefinition({ ...definition, extent: { width: 0.7, height: 1 } })).toThrow(
      /Wave grid width must span a power of two of nodes, not 358/,
    );
    const width = snapExtent(0.7, definition.size);
    expect(() => validateGridDefinition({ ...definition, extent: { width, height: 1 } })).not.toThrow();
  } finally {
    Object.assign(gridSolverRows, { wave: row });
  }
});
