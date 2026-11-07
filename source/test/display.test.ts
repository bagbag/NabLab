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
  expect(displayDefaults).toEqual({ hdr: false, headroom: 2 });
  expect(loadDisplay(undefined)).toEqual(displayDefaults);
  const storage = memory();
  saveDisplay(storage, { hdr: true, headroom: 3 });
  expect(loadDisplay(storage)).toEqual({ hdr: true, headroom: 3 });
});

test('unusable saved settings fall back to the defaults, and out-of-range headroom is clamped', () => {
  expect(loadDisplay(memory('not json'))).toEqual(displayDefaults);
  expect(loadDisplay(memory('7'))).toEqual(displayDefaults);
  expect(loadDisplay(memory('{"hdr":"yes","headroom":"x"}'))).toEqual(displayDefaults);
  expect(clampDisplay({ hdr: true, headroom: 99 }).headroom).toBe(16);
  expect(clampDisplay({ hdr: true, headroom: 0.2 }).headroom).toBe(1);
});
