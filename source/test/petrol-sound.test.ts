import { expect, test } from 'vite-plus/test';

import { earRate } from '../model/engine-ear';
import { createEars } from '../model/petrol-ears';
import { createPetrolVoice } from '../model/petrol-sound';
import { petrolPlaces } from '../model/petrol-view';

const rate = 48000,
  /** At 3000 turns a minute. */
  lasts = 0.04;
/** One pulse out of the tailpipe a cycle, from the sample `from` on. */
function stretch(from: number, count: number) {
  const angle = new Float32Array(count).map((_, i) => (((from + i) / earRate / lasts) % 1) * 4 * Math.PI);
  return {
    from,
    outlet: { wide: 0.035, way: 1.75 },
    angle,
    tail: angle.map((at) => (at > 2.3 && at < 6.5 ? 0.1 * Math.sin((Math.PI * (at - 2.3)) / 4.2) ** 4 : 0)),
    mouth: new Float32Array(count),
    drawing: new Float32Array(count),
    leaving: new Float32Array(count),
    gate: new Float32Array(count),
    vent: new Float32Array(count),
    venting: new Float32Array(count),
    pressure: new Float32Array(count).fill(1e5),
    rings: new Float32Array(count),
    blows: new Float32Array(count),
  };
}

/** A second of the left side, in blocks as a worklet asks for them; the page brings a stretch every so many blocks. */
function heard({ rpm = 3000, late = () => 0 }: { rpm?: number; late?: (picture: number) => number } = {}) {
  const voice = createPetrolVoice(rate),
    left = new Float32Array(rate),
    right = new Float32Array(rate);
  let come = 0;
  for (let at = 0, k = 0, next = 0; at < rate; at += 128) {
    if (at >= next) {
      const count = Math.max(0, Math.round((at / rate) * earRate) + 800 - come);
      voice.set({
        machine: 'small',
        rpm,
        cranking: false,
        heard: rpm && count ? [stretch(come, count)] : [],
      });
      come += count;
      k++;
      next = (k * rate) / 30 + late(k) * rate;
    }
    voice.render(left.subarray(at, at + 128), right.subarray(at, at + 128));
  }
  return left.subarray(rate / 4);
}
const level = (sound: Float32Array) => Math.sqrt(sound.reduce((sum, v) => sum + v * v, 0) / sound.length);
/** How much of one pitch is in a sound. */
function toneAt(sound: Float32Array, hertz: number) {
  let re = 0,
    im = 0;
  sound.forEach((v, i) => {
    const turn = (2 * Math.PI * hertz * i) / rate,
      soft = 1 - Math.cos((2 * Math.PI * i) / sound.length);
    re += v * soft * Math.cos(turn);
    im += v * soft * Math.sin(turn);
  });
  return Math.hypot(re, im) / sound.length;
}
test('it fires every second turn: 25 times a second at 3000 turns a minute', () => {
  const sound = heard();
  expect(toneAt(sound, 100)).toBeGreaterThan(5 * toneAt(sound, 112.5));
  expect(toneAt(sound, 125)).toBeGreaterThan(5 * toneAt(sound, 112.5));
});

test('a standing engine is silent', () => {
  expect(level(heard({ rpm: 0 }))).toBe(0);
});

test('a page whose pictures come unevenly, or not for a while, does not tear the sound', () => {
  /** The steepest step in it: a tear is a click. */
  const steepest = (sound: Float32Array) =>
      sound.reduce((most, v, i) => (i ? Math.max(most, Math.abs(v - sound[i - 1]!)) : 0), 0),
    even = steepest(heard());
  expect(steepest(heard({ late: (k) => (k % 3) * 0.012 }))).toBeLessThan(1.3 * even);
  expect(steepest(heard({ late: (k) => (k === 15 ? 0.2 : 0) }))).toBeLessThan(1.3 * even);
});

test('knocking rings at the tone that fits across the bore, and lower in the larger engine', () => {
  const tones = { small: 5800, big: 3020 },
    ringing = (machine: 'small' | 'big', hertz: number) => {
      const voice = createPetrolVoice(rate),
        left = new Float32Array(rate / 2),
        one = stretch(0, earRate);
      // A knock of 30 bar a little after each firing, gone within some thousandths of a second.
      const rings = one.angle.map((at) => 30e5 * (at > 0.3 ? Math.exp(-(at - 0.3) / 0.3) : 0));
      voice.set({ machine, rpm: 3000, cranking: false, heard: [{ ...one, rings }] });
      voice.render(left, new Float32Array(rate / 2));
      return toneAt(left.subarray(rate / 8), hertz);
    };
  // Between two of the beat's own overtones it would be weak in either.
  const near = (machine: 'small' | 'big', hertz: number) =>
    Math.max(...[-50, -25, 0, 25, 50].map((off) => ringing(machine, 25 * Math.round(hertz / 25) + off)));
  expect(near('small', tones.small)).toBeGreaterThan(3 * near('small', 4500));
  expect(near('big', tones.big)).toBeGreaterThan(3 * near('big', 7200));
});

test('a turbo whistles at its shaft’s turning, and its sound leaves without a click', () => {
  const half = earRate / 2,
    shaft = (hertz: number) => ({
      kind: 'turbo' as const,
      shaft: new Float32Array(half).fill(2 * Math.PI * hertz),
      flow: new Float32Array(half).fill(0.015),
      rise: new Float32Array(half).fill(5e4),
    }),
    hear = (first?: number, then?: number | 'stops') => {
      const voice = createPetrolVoice(rate),
        left = new Float32Array(rate),
        right = new Float32Array(rate);
      [first, then].forEach((hertz, k) => {
        const one = stretch(k * half, half);
        voice.set({
          machine: 'small',
          rpm: hertz === 'stops' ? 0 : 3000,
          cranking: false,
          heard: hertz === 'stops' ? [] : [hertz ? { ...one, boost: shaft(hertz) } : one],
        });
        voice.render(left.subarray((k * rate) / 2, ((k + 1) * rate) / 2), right.subarray((k * rate) / 2, ((k + 1) * rate) / 2)); // prettier-ignore
      });
      return left;
    },
    first = (sound: Float32Array) => sound.subarray(rate / 8, rate / 2),
    without = first(hear());
  for (const hertz of [2000, 3100]) {
    expect(toneAt(first(hear(hertz, hertz)), hertz)).toBeGreaterThan(5 * toneAt(without, hertz));
  }
  // Boost taken away: the steepest step where it goes is none that the sound does not have with it.
  const steepest = (sound: Float32Array) => {
      let most = 0;
      for (let i = rate / 4; i < sound.length; i++) {
        most = Math.max(most, Math.abs(sound[i]! - sound[i - 1]!));
      }
      return most;
    },
    stays = steepest(hear(2000, 2000));
  expect(steepest(hear(2000))).toBeLessThan(1.2 * stays);
  // Stopped: nothing more comes.
  expect(steepest(hear(2000, 'stops'))).toBeLessThan(1.2 * stays);
});

test('the exhaust, drawn on the right, comes sooner and louder to the right ear, and is as loud as from ahead', () => {
  const click = (places?: ReturnType<typeof petrolPlaces>) => {
      const ears = createEars(rate);
      if (places) {
        ears.place(places);
      }
      return Array.from({ length: 2048 }, (_, i) => [...ears.hear([i ? 0 : 1, 0, 0, 0])]);
    },
    heard = click(petrolPlaces('small', 'petrol', 'none')),
    /** The energy of an octave round `hertz`. */
    octave = (sound: readonly number[], hertz: number) => {
      let sum = 0;
      for (let f = hertz / Math.SQRT2; f < hertz * Math.SQRT2; f += 5) {
        let re = 0,
          im = 0;
        sound.forEach((v, i) => {
          re += v * Math.cos((2 * Math.PI * f * i) / rate);
          im += v * Math.sin((2 * Math.PI * f * i) / rate);
        });
        sum += re * re + im * im;
      }
      return sum;
    },
    decibels = (a: number, b: number) => 10 * Math.log10(a / b),
    [left, right] = [0, 1].map((ear) => heard.map((both) => both[ear]!)),
    /** The first sample that is heard. */
    begins = (sound: readonly number[]) => sound.findIndex((v) => v > 0.02);
  expect(begins(right!)).toBeLessThan(begins(left!) - 5);
  expect(decibels(octave(right!, 3000), octave(left!, 3000))).toBeGreaterThan(5);
  // Deep tones stay in the middle.
  expect(Math.abs(decibels(octave(right!, 90), octave(left!, 90)))).toBeLessThan(1);
  const one = click().map(([a, b]) => a! + b!);
  for (const hertz of [90, 250, 500, 1000, 2000, 4000]) {
    expect(Math.abs(decibels(octave(heard.map(([a, b]) => a! + b!), hertz), octave(one, hertz)))).toBeLessThan(2.5); // prettier-ignore
  }
});
