import { describe, expect, test } from 'vite-plus/test';

import {
  dustUnder,
  fromRiver,
  landRoughness,
  layLand,
  partFloats,
  partJoints,
  pieceKinds,
  roughnessUnder,
  thingKinds,
} from '../model/tornado-land';

describe('the land under the storm', () => {
  const land = layLand(),
    { pieces, things, parts, buildings } = land;

  test('every part belongs to a piece that is put together from parts, and each of those has some', () => {
    const { panel, wall, masonry, steeple, tractor, trailer, car, lorry } = pieceKinds,
      { tank, span, mill, blade, fixed } = pieceKinds,
      built = new Set<number>([
        panel,
        wall,
        masonry,
        steeple,
        tractor,
        trailer,
        car,
        lorry,
        tank,
        span,
        mill,
        blade,
        fixed,
      ]),
      owners = new Set(parts.map((part) => part[8]));
    expect(parts.every((part) => part.length === partFloats)).toBe(true);
    expect([...owners].every((own) => built.has(pieces[own][3]))).toBe(true);
    expect(owners.size).toBe(pieces.filter(([, , , kind]) => built.has(kind)).length);
    for (const own of owners) {
      const blades = parts.filter((part) => part[8] === own && part[9] === partJoints.rotor);
      expect(blades.length).toBe(pieces[own][3] === mill ? 6 : 0);
    }
  });

  test('nothing stands or lies in the river but its own spray and the bridge', () => {
    const trees = things.filter(([, , , kind]) => kind === thingKinds.tree),
      { straw, clod, spray } = pieceKinds,
      small = new Set<number>([straw, clod]);
    expect(trees.every(([x, y]) => fromRiver(x, y) > 0)).toBe(true);
    for (const [x, y, , kind] of pieces) {
      if (!small.has(kind) && kind !== pieceKinds.twig && kind !== pieceKinds.fixed) {
        expect(fromRiver(x, y) < 0).toBe(kind === spray);
      }
    }
  });

  test('a building is whole in its pieces, and none stands in another or on the road', () => {
    for (const { from, to, x, y } of buildings) {
      expect(to).toBeGreaterThan(from);
      expect(pieces.slice(from, to).every(([left, far]) => Math.hypot(left - x, far - y) < 0.02)).toBe(true);
      expect(Math.abs(x - 0.024)).toBeGreaterThan(0.012);
    }
    for (const [k, one] of buildings.entries()) {
      for (const other of buildings.slice(k + 1)) {
        expect(Math.hypot(one.x - other.x, one.y - other.y)).toBeGreaterThan(0.009);
      }
    }
  });

  test('a storm feels the wood as rough and open fields as smooth, and tears up what stands under it', () => {
    const rough = landRoughness(land);
    expect(roughnessUnder(rough, [-0.05, 0])).toBeLessThan(0.05);
    expect(roughnessUnder(rough, [-0.5, -0.26])).toBeGreaterThan(0.5);
    expect(Math.max(...rough)).toBeLessThan(2);
    const [red, green] = dustUnder([-0.5, -0.26]);
    expect(red).toBeLessThan(0.7 * dustUnder([0.4, 0.2])[0]);
    expect(green / red).toBeGreaterThan(0.9);
  });
});
