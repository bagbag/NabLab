import { describe, expect, it } from 'vitest';

import type { GridFieldObject } from '../model/field-document';
import { createStringPlay, lookApart, swingOf, type StringOrders } from '../model/string-play';
import { createStrings, steelString, stringRate, type StringHand } from '../model/strings';
import { stringsSceneParts, stringsSite } from '../model/strings-scene';
import { createStringsAdapter } from '../runtime/strings-grid';
import type { WebGpuContext } from '../runtime/webgpu-context';

const low = 98;
type Strings = ReturnType<typeof createStrings>;
const pull = (at: number, string: 0 | 1 = 0): StringHand => ({ string, at, does: 'pull', to: 0.003 });

/** Goes on for some seconds and gives what a place near the bridge did. */
function go(all: Strings, seconds: number, hands: readonly StringHand[] = [], watched: 0 | 1 = 0) {
  const string = all.strings[watched],
    at = Math.round(0.93 * string.points);
  return Float64Array.from({ length: Math.round(seconds * stringRate) }, () => {
    all.step(hands);
    return string.now[at];
  });
}
/** How much of a tone is in a wave. */
function part(wave: Float64Array, hertz: number) {
  let re = 0,
    im = 0;
  wave.forEach((v, i) => {
    const window = 1 - Math.cos((2 * Math.PI * i) / wave.length),
      turn = (2 * Math.PI * hertz * i) / stringRate;
    re += window * v * Math.cos(turn);
    im += window * v * Math.sin(turn);
  });
  return Math.hypot(re, im) / wave.length;
}
/** The strongest tone near one. */
function pitch(wave: Float64Array, near: number) {
  let best = near;
  for (const step of [0.8, 0.1, 0.02]) {
    const from = best,
      tries = Array.from({ length: 21 }, (_, k) => from + (k - 10) * step);
    best = tries.reduce((a, b) => (part(wave, b) > part(wave, a) ? b : a));
  }
  return best;
}
/** A bow set down at rest: the share of slips that come a turn after the last one, and the share of time it holds. */
function bowed(speed: number, force: number) {
  const all = createStrings([low, 147]),
    [string] = all.strings,
    turn = stringRate / low,
    gaps: number[] = [];
  let was = false,
    last = 0,
    held = 0;
  for (let i = 0; i < 1.5 * stringRate; i++) {
    const starts = Math.min(1, i / (0.1 * stringRate));
    all.step([{ string: 0, at: 1 - 1 / 7.3, does: 'bow', speed: speed * starts, force }]);
    if (i > stringRate) {
      held += string.sticks ? 1 : 0;
      if (was && !string.sticks) {
        gaps.push(i - last);
        last = i;
      }
    }
    was = string.sticks;
  }
  const between = gaps.slice(1);
  return {
    even: between.filter((gap) => Math.abs(gap / turn - 1) < 0.05).length / between.length,
    held: held / (0.5 * stringRate),
  };
}
const plucked = (() => {
  const all = createStrings([low, 147]);
  go(all, 0.1, [pull(0.8)]);
  return go(all, 1);
})();

describe('a string', () => {
  it('has the stretched overtones of a stiff string', () => {
    const { long, heavy, stiff } = steelString,
      stretch = (Math.PI ** 2 * stiff) / (heavy * (2 * long * low) ** 2 * long ** 2);
    for (const n of [1, 3, 8, 12, 16]) {
      const cents = 1200 * Math.log2(pitch(plucked.subarray(0, 24000), n * low) / (n * low));
      expect(Math.abs(cents - 600 * Math.log2(1 + stretch * n ** 2)), `tone ${n}`).toBeLessThan(2);
    }
  });

  it('loses high tones as fast as the measured one', () => {
    for (const n of [12, 16]) {
      const w = 2 * Math.PI * n * low,
        k = (n * Math.PI) / steelString.long,
        tension = steelString.heavy * (2 * steelString.long * low) ** 2,
        // Mansour et al. 2016, table I.
        measured = (0.04 + 20e-5 * w + (0.13 * steelString.stiff * k ** 2 * w) / tension) / 2,
        early = pitch(plucked.subarray(0, 9600), n * low),
        loss =
          Math.log(part(plucked.subarray(0, 9600), early) / part(plucked.subarray(9600, 19200), early)) / 0.2;
      expect(loss / measured, `tone ${n}`).toBeGreaterThan(0.85);
      expect(loss / measured, `tone ${n}`).toBeLessThan(1.15);
    }
  });

  it('sings the third tone when a finger touches it at a third', () => {
    const all = createStrings([low, 147]),
      finger = { string: 0, at: 1 / 3, does: 'touch' } as const;
    go(all, 0.1, [pull(0.9), finger]);
    go(all, 0.15, [finger]);
    const wave = go(all, 0.3),
      third = part(wave, 3 * low);
    for (const n of [1, 2, 4, 5]) {
      expect(part(wave, n * low), `tone ${n}`).toBeLessThan(0.01 * third);
    }
  });

  it('wakes the other one over the bridge if both have the same pitch', () => {
    const woken = (second: number) => {
      const all = createStrings([low, second]);
      go(all, 0.1, [pull(0.8)]);
      const wave = go(all, 1, [], 1);
      return Math.max(...wave.subarray(-2000));
    };
    expect(woken(low)).toBeGreaterThan(8 * woken(103));
  });
});

describe('the bow', () => {
  it('holds the string and lets it slip once a turn, for as long as its place says', () => {
    const { even, held } = bowed(0.2, 1.2 * 0.2 * 7.3);
    expect(even).toBeGreaterThan(0.95);
    expect(Math.abs(held - (1 - 1 / 7.3))).toBeLessThan(0.04);
  });

  it('scratches when it is pressed far beyond what Schelleng allows', () => {
    expect(bowed(0.2, 12).even).toBeLessThan(0.3);
  });
});

const open: StringOrders = { hertz: [low, low], finger: 0, press: 1, slower: 1 };

describe('hands', () => {
  it('bring a bow from rest to a tone that repeats, at any usual speed and place', () => {
    for (const [speed, away] of [
      [0.08, 7.3],
      [0.16, 9.7],
      [0.3, 6.2],
    ]) {
      const play = createStringPlay(open);
      play.order({ ...open, bow: { string: 0, at: 1 - 1 / away, speed } });
      const heard = Float64Array.from({ length: 0.8 * stringRate }, () => play.step(1, () => {})).subarray(
          0.5 * stringRate,
        ),
        turn = Math.round(stringRate / low);
      let alike = 0;
      for (let lag = Math.round(0.95 * turn); lag < 1.05 * turn; lag++) {
        let both = 0,
          one = 0,
          other = 0;
        for (let i = 0; i + lag < heard.length; i++) {
          both += heard[i] * heard[i + lag];
          one += heard[i] ** 2;
          other += heard[i + lag] ** 2;
        }
        alike = Math.max(alike, both / Math.sqrt(one * other));
      }
      expect(alike, `${speed} m/s`).toBeGreaterThan(0.9);
    }
  });

  it('are looked at in true moments, each a little further in the swing', () => {
    const turns = lookApart(low, 1) * low;
    expect(turns).toBeGreaterThan(1);
    expect(turns - Math.floor(turns)).toBeCloseTo(1 / 48, 9);
    // Slow enough to see, every picture is the next moment.
    expect(lookApart(low, 0.01)).toBeCloseTo(0.01 / 60, 9);
  });

  it('go on elsewhere exactly as they were', () => {
    const play = createStringPlay(open),
      other = createStringPlay(open);
    play.order({ ...open, pull: { string: 0, at: 0.8, to: 0.003 } });
    for (let i = 0; i < 4000; i++) {
      play.step(1, () => {});
    }
    play.order(open);
    other.load(play.save());
    for (let i = 0; i < 2000; i++) {
      expect(other.step(1, () => {})).toBe(play.step(1, () => {}));
    }
  });
});

describe('the picture', () => {
  const show = (params: Record<string, number> = {}) => {
    const { grid: plain } = stringsSceneParts('two-strings'),
      grid = { ...plain, grid: { ...plain.grid, params: { ...plain.grid.params, ...params } } },
      gpu = { queue: { writeBuffer: () => {} } },
      adapter = createStringsAdapter(
        { device: { gpu } } as unknown as WebGpuContext,
        grid as GridFieldObject,
      ),
      world = { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      hand = (x: number, y: number, holds: boolean) =>
        adapter.poke(
          [{ x: 0.5 + x / stringsSite.width, y: 0.5 - y / stringsSite.width, amplitude: 1, holds }],
          world,
        ),
      run = (frames: number) => {
        for (let k = 0; k < frames; k++) {
          adapter.advance(1 / 60, {} as GPUBuffer, 0);
        }
      };
    return { adapter, hand, run };
  };

  it('swings after a click on a string, and the other one wakes', () => {
    const { adapter, hand, run } = show();
    run(5);
    expect(adapter.strings!.reading.swings).toEqual([0, 0]);
    hand(0.1, stringsSite.y[0] + 0.01, true);
    run(6);
    hand(0, 0, false);
    run(30);
    const [lower, upper] = adapter.strings!.reading.swings;
    expect(lower).toBeGreaterThan(5e-4);
    expect(upper).toBeGreaterThan(5e-5);
  });

  it('shows still points at the thirds soon after a pull with a finger at a third', () => {
    const { adapter, hand, run } = show({ finger: 1 / 3 });
    hand(0.22, stringsSite.y[0] - 0.03, true);
    run(12);
    hand(0, 0, false);
    run(20);
    const [line] = adapter.strings!.reach,
      at = (share: number) => line[Math.round(share * (line.length - 1))];
    for (const still of [1 / 3, 2 / 3]) {
      expect(at(still)).toBeLessThan(0.35 * Math.min(at(still - 1 / 6), at(still + 1 / 6)));
    }
  });

  it('leaves the strings to the sound while that brings them, and takes them back where it left them', () => {
    const { adapter, run } = show(),
      { loan } = adapter.strings!,
      { turn } = loan,
      brought = loan.state.slice();
    swingOf(brought, 0)[60] = 0.001;
    loan.bring(turn, brought);
    run(1);
    expect(adapter.strings!.swing[0][60]).toBe(0.001);
    loan.takeBack();
    expect(loan.turn).toBeGreaterThan(turn);
    // What was under way is from before.
    loan.bring(turn, new Float64Array(brought.length));
    expect(loan.state[1 + 60]).toBe(0.001);
    run(1);
    expect(adapter.strings!.swing[0].some((aside) => aside !== 0)).toBe(true);
  });
});
