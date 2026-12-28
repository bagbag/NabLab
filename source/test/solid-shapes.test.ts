import { expect, test } from 'vitest';

import { cornerBytes, createSolids, filled, oblong, round } from '../model/solid-shapes';

test('a plate is filled but for its holes', () => {
  const holes = [round(-1, 0, 0.5, 24), round(1, 0.1, 0.4, 24)],
    area = filled(oblong(-2, 2, -1, 1), holes).reduce(
      (sum, [a, b, c]) => sum + Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2,
      0,
    ),
    hole = (r: number) => 12 * r * r * Math.sin((2 * Math.PI) / 24);
  expect(area).toBeCloseTo(8 - hole(0.5) - hole(0.4), 6);
});

test('a face on the plane of the cut gets the material of sawn metal, and small pieces come last', () => {
  const [metal, sawnMetal, stone] = [1, 9, 2],
    solids = createSolids({ [metal]: sawnMetal });
  solids.lump([5, 0, 0], 0.1, stone);
  solids.within({ cut: 0 }, () => solids.plate(oblong(-1, 1, -1, 1), -2, 0, metal));
  const { corners, indices, bold } = solids.done(),
    at = new DataView(corners.buffer, corners.byteOffset, corners.byteLength),
    drawn = Array.from(indices, (k) => ({
      z: at.getFloat32(k * cornerBytes + 8, true),
      material: at.getUint32(k * cornerBytes + 16, true) & 255,
    })),
    plate = drawn.slice(0, bold);
  // Two faces and four sides, two triangles each.
  expect(plate).toHaveLength(3 * 12);
  expect(plate.filter(({ material }) => material === sawnMetal).map(({ z }) => z)).toEqual(Array(6).fill(0));
  expect(drawn.slice(bold).every(({ material }) => material === stone)).toBe(true);
});
