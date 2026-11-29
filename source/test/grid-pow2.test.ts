import { expect, test } from 'vite-plus/test';

import {
  defaultGridDefinition,
  gridExtentRange,
  gridSizeRange,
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

test('only the spectral row refuses off-lattice and out-of-range FFT counts', () => {
  const definition = defaultGridDefinition('cahn-hilliard');
  expect(() =>
    validateGridDefinition({ ...defaultGridDefinition('wave'), extent: { width: 0.7, height: 1 } }),
  ).not.toThrow();
  expect(() => validateGridDefinition(definition)).not.toThrow();
  for (const width of [0.7, 0.0625, 8]) {
    expect(() => validateGridDefinition({ ...definition, extent: { width, height: 1 } })).toThrow(
      /power of two/,
    );
  }
  const width = snapExtent(0.7, definition.size);
  expect(() => validateGridDefinition({ ...definition, extent: { width, height: 1 } })).not.toThrow();
});
