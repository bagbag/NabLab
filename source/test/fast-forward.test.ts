import { expect, test } from 'vite-plus/test';

import type { DisplayStorage } from '../display';
import { clampFastForward, fastForwardDefaults, loadFastForward, saveFastForward } from '../fast-forward';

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

test('fast-forward settings survive a save and load', () => {
  expect(loadFastForward(undefined)).toEqual(fastForwardDefaults);
  const storage = memory();
  saveFastForward(storage, { holdSeconds: 0.7, burstSeconds: 8 });
  expect(loadFastForward(storage)).toEqual({ holdSeconds: 0.7, burstSeconds: 8 });
});

test('unusable saved settings fall back to the defaults and out-of-range ones are clamped', () => {
  expect(loadFastForward(memory('not json'))).toEqual(fastForwardDefaults);
  expect(loadFastForward(memory('{"holdSeconds":"x"}'))).toEqual(fastForwardDefaults);
  expect(clampFastForward({ holdSeconds: 99, burstSeconds: 0 })).toEqual({ holdSeconds: 2, burstSeconds: 1 });
});
