import { expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../app/main-controller';
import { gravityConstant, sourceFormulas } from '../field';
import { sliceRateOf } from '../model/field-document';
import { advanceSpatialState, createSpatialState } from '../runtime/spatial-state';

/** Runs a scene by its own forces, calling `each` with every charge's place about ten times a second. */
function run(id: string, until: number, each: (places: readonly { x: number; y: number }[]) => void) {
  const { document } = initialMainRecipe(id);
  let state = createSpatialState(document.root);
  const ids = Object.keys(state.poses).filter((key) => key.startsWith('source-'));
  while (state.time < until) {
    state = advanceSpatialState(document.root, state, 0.1, sliceRateOf(document));
    each(ids.map((key) => state.poses[key].frame));
  }
}
const apart = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

test('a point charge draws the potential whose slope is the Coulomb pull', () => {
  const { evaluate } = sourceFormulas.find(({ id }) => id === 'charge')!;
  for (const r of [1, 2, 5]) {
    expect(evaluate(r, 0, 0, 1)).toBeCloseTo(gravityConstant / r, 12);
  }
  expect(evaluate(0, 0, 0, 1)).toBeCloseTo(2.8 * gravityConstant, 12);
});

test('the pair of Moving dipole stays bound by its own pull on an ellipse', () => {
  let near = Infinity,
    far = 0;
  run('moving-dipole', 60, ([plus, minus]) => {
    near = Math.min(near, apart(plus, minus));
    far = Math.max(far, apart(plus, minus));
  });
  // Semi-major axis 0.24, eccentricity 0.35.
  expect(near).toBeGreaterThan(0.15);
  expect(near).toBeLessThan(0.17);
  expect(far).toBeLessThan(0.33);
});

test('the ring of Quadrupole turns under its own forces for as long as one looks at it first', () => {
  let widest = 0,
    turned = 0,
    last: number | undefined;
  run('quadrupole', 15, (places) => {
    for (const { x, y } of places) {
      widest = Math.max(widest, Math.abs(Math.hypot(x - 0.5, y - 0.5) - 0.18 * Math.SQRT2));
    }
    const angle = Math.atan2(places[0].y - 0.5, places[0].x - 0.5);
    turned += last === undefined ? 0 : Math.atan2(Math.sin(angle - last), Math.cos(angle - last));
    last = angle;
  });
  expect(widest).toBeLessThan(0.01);
  expect(Math.abs(turned)).toBeGreaterThan(2 * Math.PI);
});
