// Prince Rupert's drop against what was measured on real ones: a skin pressed by 400 to 700 N/mm² over a tenth of the
// head's width (Aben and others, Appl. Phys. Lett. 109, 2016), and a break that runs up the tail at 1.45 to 1.9 km/s
// (Chandrasekar and Chaudhri, Phil. Mag. B 70, 1994).
import { beforeAll, expect, test } from 'vite-plus/test';

import { createDrop, cutDrop, glassDrop, quenchDrop } from '../model/glass-drop';

const cut = cutDrop(0.7);
let cooled: Readonly<{ rest: Float32Array; off: Float32Array }>;
/** A drop fresh from the water, or one that cooled slowly. */
function fresh(quenched = true) {
  const drop = createDrop(cut);
  if (quenched) {
    drop.rest.set(cooled.rest);
    drop.off.set(cooled.off);
  }
  drop.step(false);
  drop.keep();
  return drop;
}
/** Cuts through the tail. */
function snip(drop: ReturnType<typeof fresh>, x: number) {
  for (let k = 0; k < drop.joints; k++) {
    if ((cut.at[3 * drop.a[k]] - x) * (cut.at[3 * drop.b[k]] - x) <= 0) {
      drop.tear(k);
    }
  }
  return drop.torn;
}
const run = (drop: ReturnType<typeof fresh>, until: number) => {
  while (drop.time < until) {
    drop.step(true);
  }
};
beforeAll(() => {
  const drop = createDrop(cut);
  quenchDrop(drop);
  cooled = drop;
}, 60_000);

test('water leaves the skin of the head pressed and its core pulled', () => {
  const { stress } = fresh(),
    /** The mean of the pull round the axis, by how far out: in the skin, and in the core. */
    round = (from: number, to: number) => {
      let sum = 0,
        all = 0;
      for (let i = 0; i < cut.count; i++) {
        const [x, y, z] = cut.at.subarray(3 * i, 3 * i + 3),
          r = Math.hypot(y, z);
        if (Math.abs(x) < 1.5 && r >= from * glassDrop.head && r < to * glassDrop.head) {
          const [, yy, zz, , , yz] = stress.subarray(6 * i, 6 * i + 6);
          sum += (cut.volume[i] * (z * z * yy + y * y * zz - 2 * y * z * yz)) / (r * r);
          all += cut.volume[i];
        }
      }
      return sum / all;
    };
  expect(round(0.9, 1)).toBeLessThan(-400);
  expect(round(0.9, 1)).toBeGreaterThan(-700);
  expect(round(0, 0.6)).toBeGreaterThan(200);
  // It turns from one to the other about a tenth of the width below the skin.
  expect(round(0.6, 0.72)).toBeGreaterThan(0);
});

test('left alone it stays whole', () => {
  const drop = fresh();
  run(drop, 10);
  expect(drop.torn).toBe(0);
});

test('its cut tail lets all of it go, from there to the head, no faster than measured', () => {
  const drop = fresh();
  snip(drop, 34);
  run(drop, 30);
  expect(drop.torn / drop.joints).toBeGreaterThan(0.99);
  /** When a twentieth of the joints there had torn. */
  const reached = (x: number) => {
    const born = [...drop.born.keys()]
      .filter((k) => Math.abs(drop.middle[3 * k] - x) < 1)
      .map((k) => drop.born[k])
      .toSorted((a, b) => a - b);
    return born[Math.floor(born.length / 20)];
  };
  const speed = 28 / (reached(0) - reached(28));
  expect(speed).toBeGreaterThan(1.45);
  expect(speed).toBeLessThan(1.9);
});

test('a drop that cooled slowly only loses its tail', () => {
  const drop = fresh(false),
    cuts = snip(drop, 34);
  run(drop, 10);
  expect(drop.torn).toBe(cuts);
});
