import { expect, test } from 'vite-plus/test';

import { clampDisplay, displayDefaults, loadDisplay, saveDisplay, type DisplayStorage } from '../display';

function memory(initial?: string): DisplayStorage & { value: string | null } {
  return {
    value: initial ?? null,
    getItem() {
      return this.value;
    },
    setItem(_key, value) {
      this.value = value;
    },
  };
}

test('display settings default to SDR with 2x headroom, and survive a save and load', () => {
  expect(displayDefaults).toEqual({
    hdr: false,
    headroom: 2,
    analysisCells: 2_000_000,
    supersampling: 1,
    morphSeconds: 0.75,
  });
  expect(loadDisplay(undefined)).toEqual(displayDefaults);
  const storage = memory();
  saveDisplay(storage, { hdr: true, headroom: 3, analysisCells: 500_000, supersampling: 4, morphSeconds: 0 });
  expect(loadDisplay(storage)).toEqual({
    hdr: true,
    headroom: 3,
    analysisCells: 500_000,
    supersampling: 4,
    morphSeconds: 0,
  });
});

test('unusable saved settings fall back to the defaults, and out-of-range headroom is clamped', () => {
  expect(loadDisplay(memory('not json'))).toEqual(displayDefaults);
  expect(loadDisplay(memory('7'))).toEqual(displayDefaults);
  expect(loadDisplay(memory('{"hdr":"yes","headroom":"x"}'))).toEqual(displayDefaults);
  expect(clampDisplay({ ...displayDefaults, hdr: true, headroom: 99 }).headroom).toBe(16);
  expect(clampDisplay({ ...displayDefaults, hdr: true, headroom: 0.2 }).headroom).toBe(1);
  expect(clampDisplay({ ...displayDefaults, morphSeconds: -1 }).morphSeconds).toBe(0);
  expect(clampDisplay({ ...displayDefaults, morphSeconds: NaN }).morphSeconds).toBe(0.75);
});

test('the analysis cell budget clamps to the device cap and a floor, and a bad value falls back', () => {
  const cells = (analysisCells: number, cap?: number) =>
    clampDisplay({ ...displayDefaults, analysisCells }, cap).analysisCells;
  expect(cells(8_000_000, 4_194_304)).toBe(4_194_304);
  expect(cells(2_000_000, 1_000_000)).toBe(1_000_000);
  expect(cells(5, 4_194_304)).toBe(10_000);
  expect(cells(Number.NaN)).toBe(2_000_000);
  expect(cells(Number.NaN, 1_000_000)).toBe(1_000_000);
  expect(loadDisplay(memory('{"hdr":true,"headroom":2}')).analysisCells).toBe(2_000_000);
});

test('supersampling keeps 1, 2 or 4 samples per axis; anything else, or an old save without it, is off', () => {
  const samples = (supersampling: unknown) =>
    clampDisplay({ ...displayDefaults, supersampling } as typeof displayDefaults).supersampling;
  expect([1, 2, 4].map(samples)).toEqual([1, 2, 4]);
  expect([3, 16, '2', Number.NaN, undefined].map(samples)).toEqual([1, 1, 1, 1, 1]);
  expect(loadDisplay(memory('{"hdr":true,"headroom":2}')).supersampling).toBe(1);
});
