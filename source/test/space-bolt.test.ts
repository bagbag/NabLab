import { expect, test } from 'vite-plus/test';

import { stormMetres } from '../model/growth-scenes';
import { createStormBox, pieceFloats, type StormPlaces } from '../model/space-bolt';

const places = (right: number): StormPlaces => ({
  cloud: [right, 0],
  mast: [0.62, 0.81, 0, 1],
  church: [0.222, 0.919, 0, 1],
  tree: [1.03, 0.916, 0, 1],
});

test('bolts take the mast under the cloud and the church once it hangs over the village', () => {
  const grow = createStormBox(),
    nodes = [220, 100] as const,
    at = (right: number, seed: number) => grow(places(right), 3, seed, nodes),
    bolt = at(0, 1);
  expect([bolt.struck, at(0, 2).struck]).toEqual(['mast', 'mast']);
  // A Restart replays the bolt.
  expect(at(0, 1).pieces).toEqual(bolt.pieces);
  expect([at(-0.33, 1).struck, at(-0.33, 2).struck]).toEqual(['church', 'church']);
  const { path, pieces, front, rest } = bolt;
  // It ends on the tip of the mast, and on the way it leaves the plane of what stands, to both sides.
  const [x, y, z] = path.at(-1)!;
  expect([x / stormMetres + 0.5, y, z]).toEqual([expect.closeTo(0.62), expect.closeTo(120), 0]);
  const depths = Array.from({ length: pieces.length / pieceFloats }, (_, k) => pieces[k * pieceFloats + 2]);
  expect(Math.min(...depths)).toBeLessThan(-40);
  expect(Math.max(...depths)).toBeGreaterThan(40);
  // The struck path is one line without gaps from the cloud down.
  path
    .slice(1)
    .forEach((to, k) => expect(Math.hypot(...to.map((v, axis) => v - path[k][axis]))).toBeLessThan(35));
  expect(front.length).toBe(3 * rest.length);
});
