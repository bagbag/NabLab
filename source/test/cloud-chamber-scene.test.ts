import { expect, test } from 'vite-plus/test';

import { chamberPlates, flyFirst, flyPhoton, flyRays } from '../model/cloud-chamber-rays';
import { chamberSources, cloudChamberSceneCatalogue, researchField } from '../model/cloud-chamber-scene';
import { chamberLevels } from '../model/cloud-chamber-vapour';
import { seededStream } from '../runtime/grid-solvers/quantum-detector';

const at = { x: 7, y: 5.6 },
  settings = (source: number, plate: number) => ({ source, plate, field: 0, sky: 0 });

/** Ion pairs behind the plate, between the heights where trails form, that a source leaves there in ten seconds. */
function behind(source: number, plate: number) {
  const [{ x, thickness }] = chamberPlates(settings(source, plate || 1), at),
    [low, high] = chamberLevels(20, 5).layer;
  let sum = 0;
  flyRays(settings(source, plate), at, 10, seededStream(5), (px, py, pz, pairs) => {
    if (px > x + thickness / 2 && Math.abs(py - at.y) < 3 && pz > low && pz < high) {
      sum += pairs;
    }
  });
  return sum;
}

test('paper, aluminium and lead tell which of A, B and C sends out what', () => {
  const kinds = ['A', 'B', 'C'].map((name) => {
    const source = chamberSources.findIndex((item) => item.name === `Unknown ${name}`),
      [none, paper, aluminium, lead] = [0, 1, 2, 3].map((plate) => behind(source, plate));
    if (paper < 0.05 * none) {
      return 'alpha';
    }
    // Gamma rays knock more electrons out of aluminium than out of air. Lead takes most of them away.
    return aluminium < 0.05 * none ? 'beta' : aluminium > 1.5 * none && lead < 0.4 * aluminium ? 'gamma' : '';
  });
  expect(kinds).toEqual(
    ['A', 'B', 'C'].map((name) => chamberSources.find((item) => item.name === `Unknown ${name}`)!.kind),
  );
  expect(kinds.toSorted()).toEqual(['alpha', 'beta', 'gamma']);
});

test('the first ray of a source goes along the layer of trails', () => {
  let [far, high, low] = [0, 0, 9];
  flyFirst(settings(0, 0), at, seededStream(2), (x, y, z) => {
    far = Math.max(far, Math.hypot(x - at.x, y - at.y));
    high = Math.max(high, z);
    low = Math.min(low, z);
  });
  expect(far).toBeGreaterThan(3.5);
  expect(high - low).toBeLessThan(0.6);
});

test('every hard photon shows an electron and a positron, wherever the source and its lead stand', () => {
  const random = seededStream(9);
  for (const source of [undefined, at, { x: 6, y: 5.6 }, { x: 3, y: 5.6 }, { x: 11.5, y: 5.6 }]) {
    for (let n = 0; n < 3; n++) {
      const pairs = { electron: 0, positron: 0, alpha: 0, muon: 0 };
      flyPhoton({ ...settings(0, 3), field: researchField }, source, random, (_x, _y, _z, count, kind) => {
        pairs[kind] += count;
      });
      // 2 cm of trail each.
      expect(Math.min(pairs.electron, pairs.positron)).toBeGreaterThan(100);
    }
  }
});

test('the card never shows more than four controls', () => {
  const [{ play }] = cloudChamberSceneCatalogue;
  for (const field of [0, 0.1, researchField]) {
    const extras = [...play.switches, ...play.events].filter(({ when }) => when.value === field);
    expect(play.choices.length + extras.length).toBeLessThanOrEqual(4);
  }
});
