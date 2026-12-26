import { expect, test } from 'vite-plus/test';

import { sliceRateOf } from '../model/field-document';
import { applyFieldEdits } from '../model/field-edits';
import { createFieldScene } from '../model/field-scenes';
import { biggestLump, moonStart, setMoon, tidalLimit, tidalSystem, tideAtStart } from '../model/tide';
import { advanceSpatialState, createSpatialState } from '../runtime/spatial-state';

const { document } = createFieldScene('gravity-tidal-breakup');

/** How many of the 19 pieces are in the biggest lump after 10 s, for a moon let go at this share of the limit. */
function after(share: number, mass = 1): number {
  const limit = tidalLimit(mass),
    { root } = applyFieldEdits(document, [
      ...setMoon(tidalSystem(document.root)!, { distance: share * limit, mass }),
      { kind: 'patch-scalar-values', targets: ['planet'], patch: { gain: mass } },
    ]).document,
    { planet, moon } = tidalSystem(root)!;
  let state = createSpatialState(root);
  expect(planet.gain).toBe(mass);
  expect(biggestLump(moon, state.poses)).toBe(19);
  while (state.time < 10) {
    state = advanceSpatialState(root, state, 1 / 60, sliceRateOf(document));
  }
  return biggestLump(moon, state.poses);
}

test('a moon of loose pieces is torn apart inside the drawn limit and survives outside it, for a heavier planet too', () => {
  expect(after(0.85)).toBeLessThan(10);
  expect(after(1.15)).toBe(19);
  expect(after(0.85, 2)).toBeLessThan(10);
  expect(after(1.15, 2)).toBe(19);
}, 30_000);

test('the scene opens inside the limit, and a new place keeps the moon whole and its side to the planet', () => {
  const system = tidalSystem(document.root)!;
  expect(tideAtStart(system)).toBeGreaterThan(1.3);
  const { root } = applyFieldEdits(document, setMoon(system, { distance: 0.3, angle: 2 })).document,
    moved = tidalSystem(root)!;
  expect(moonStart(moved).distance).toBeCloseTo(0.3, 6);
  expect(moonStart(moved).angle).toBeCloseTo(2, 6);
  expect(tideAtStart(moved)).toBeLessThan(1);
  expect(biggestLump(moved.moon, createSpatialState(root).poses)).toBe(19);
});
