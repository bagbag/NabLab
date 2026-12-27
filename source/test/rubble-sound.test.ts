import { expect, test } from 'vite-plus/test';

import { cityKinds } from '../model/city-block';
import { cityQuarters, streetSounds, type Rubble } from '../model/rubble-sound';

test(
  'what falls is heard from its side, louder the more it is, and with echoes once those are known',
  { timeout: 30_000 },
  () => {
    const rate = 24000,
      street = streetSounds(rate),
      sound = (rubble: Rubble, soon: boolean) => street(rubble, true, soon),
      none = Array<number>(cityQuarters * cityKinds.length).fill(0),
      concrete = (quarter: number, landed: number): Rubble => ({
        seconds: 0.25,
        broken: none,
        landed: none.with(quarter * cityKinds.length, landed),
        seed: 1,
      }),
      loud = (ear: Float32Array, from: number, to: number) =>
        Math.sqrt(
          ear.subarray(from * rate, to * rate).reduce((sum, v) => sum + v ** 2, 0) / (to - from) / rate,
        );
    const soon = sound(concrete(0, 5000), true);
    expect(soon.whole).toBe(false);
    const {
        whole,
        ears: [left, right],
      } = sound(concrete(0, 5000), false),
      small = sound(concrete(0, 5), true);
    expect(whole).toBe(true);
    expect(loud(left, 0, 0.2)).toBeGreaterThan(1.1 * loud(right, 0, 0.2));
    expect(loud(left, 1, 2)).toBeGreaterThan(2 * loud(soon.ears[0], 1, 1.7));
    expect(small.whole).toBe(true);
    expect(loud(small.ears[0], 0, 0.2)).toBeLessThan(0.3 * loud(left, 0, 0.2));
    const { ears } = sound(concrete(3, 5000), true);
    expect(loud(ears[1], 0, 0.2)).toBeGreaterThan(1.1 * loud(ears[0], 0, 0.2));
  },
);
