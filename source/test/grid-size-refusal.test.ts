import { describe, expect, test } from 'vite-plus/test';

import { gridSizeRefusal } from '../app/grid-size-refusal';

describe('grid size refusal presentation', () => {
  test('recognizes adapter allocation, dispatch, and out-of-memory refusals for the edited grid', () => {
    const failures = [
      "Grid 'wave' needs 2048×2048 nodes, more than the device holds; lower its size or extent",
      "Grid 'wave' exceeds the device's dispatch size",
      "Grid 'wave' needs 2048×2048 nodes (and any particles), more GPU memory than is free; lower its size or extent",
    ];
    for (const message of failures) {
      expect(gridSizeRefusal(message, 'wave', 2048, 1024)).toEqual({
        gridId: 'wave',
        requestedSize: 2048,
        keptSize: 1024,
        reason: message.includes('more GPU memory than is free') ? 'memory' : 'limit',
      });
    }
  });

  test('keeps unrelated and non-size refusals in the general error path', () => {
    expect(gridSizeRefusal("Grid 'other' exceeds the device's dispatch size", 'wave', 2048, 1024)).toBeNull();
    expect(gridSizeRefusal("Grid 'wave' input is invalid", 'wave', 2048, 1024)).toBeNull();
    expect(gridSizeRefusal("Grid 'wave' exceeds the device's dispatch size", 'wave', 1024, 1024)).toBeNull();
  });
});
