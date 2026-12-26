import { expect, test } from 'vite-plus/test';

import {
  createChainReaction,
  createFreshSheetEstimate,
  neutronsPerSplit,
  type ChainSettings,
} from '../runtime/chain-reaction';

const sheet: ChainSettings = { width: 1.9, height: 1.06, density: 410, sheet: 0.85, absorbers: 0.15 };

function freshK(settings: Partial<ChainSettings>, endless = false, generations = 24) {
  const estimate = createFreshSheetEstimate({ ...sheet, ...settings }, 2000, endless);
  for (let n = 0; n < generations; n++) {
    estimate.generation();
  }
  return estimate.k!;
}

/** A hit splits with 0.5 or bounces, an absorber swallows: only what each of them ends counts. */
const endlessK = (absorbers: number) => {
  const splits = 0.5 * (1 - absorbers);
  return (neutronsPerSplit * splits) / (splits + absorbers);
};

test.each([0.05, 0.2, 0.45])('without edges k is what the odds give, %f absorbers', (absorbers) => {
  const got = freshK({ density: 800, sheet: 1, absorbers }, true);
  expect(got / endlessK(absorbers)).toBeCloseTo(1, 1);
});

test('each slider takes a sheet from dying out to running away', () => {
  for (const [key, dying, running] of [
    ['density', 100, 1050],
    ['sheet', 0.2, 1],
    ['absorbers', 0.5, 0],
  ] as const) {
    expect(freshK({ [key]: dying })).toBeLessThan(0.95);
    expect(freshK({ [key]: running })).toBeGreaterThan(1.5);
  }
});

test('a reaction grows by k each generation', () => {
  const settings = { ...sheet, width: 9, height: 9, density: 300, sheet: 1, absorbers: 0.2 },
    reaction = createChainReaction(settings, { size: 4, nx: 36, ny: 36 });
  for (let n = 0; n < 225; n++) {
    reaction.fire(1 + (n % 15) / 2, 1 + Math.floor(n / 15) / 2);
  }
  reaction.advance(3);
  const { generations } = reaction.readout(),
    k = endlessK(0.2);
  // A little less than k to the power n: sisters find their neighbours split already. Later the whole sheet runs out.
  for (const n of [1, 2]) {
    expect(generations[n] / generations[0]).toBeGreaterThan(0.9 * k ** n);
    expect(generations[n] / generations[0]).toBeLessThan(1.04 * k ** n);
  }
});

test('a click on a burnt-out sheet starts a new reaction', () => {
  const reaction = createChainReaction({ ...sheet, density: 1050, absorbers: 0 }, { size: 8, nx: 15, ny: 8 });
  reaction.fire(0.95, 0.5);
  do {
    reaction.advance(1 / 60);
  } while (reaction.readout().live);
  expect(reaction.readout().split).toBeGreaterThan(1000);
  reaction.fire(0.95, 0.5);
  reaction.advance(0.2);
  const { split, live } = reaction.readout();
  expect(split).toBeGreaterThan(0);
  expect(split).toBeLessThan(20);
  expect(live).toBeGreaterThan(0);
});

test('no neutron starts by itself, and once one was started a changed sheet gets one too', () => {
  const reaction = createChainReaction(sheet, { size: 8, nx: 15, ny: 8 }),
    started = (next = sheet) => {
      reaction.change(next);
      reaction.advance(3);
      return reaction.readout().generations.length > 0;
    };
  expect(started({ ...sheet, density: 600 })).toBe(false);
  reaction.start();
  expect(started()).toBe(true);
  expect(started({ ...sheet, density: 500 })).toBe(true);
  reaction.restart();
  expect(started()).toBe(false);
});
