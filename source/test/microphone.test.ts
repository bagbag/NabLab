import { expect, test } from 'vite-plus/test';

import { dryRoom, fronts, lost, microphoneHome, microphonePlace, throughFront } from '../model/microphone';
import { cityListener } from '../model/rubble-sound';
import { fft } from '../model/sound-tools';

const rate = 24000;
/** The mean energy that an answer lets through in the octave round `f`. */
function through(answer: Float32Array, f: number) {
  const size = 16384,
    re = new Float64Array(size),
    im = new Float64Array(size);
  re.set(answer);
  fft(re, im, 1);
  let sum = 0,
    count = 0;
  for (let i = Math.ceil((f * size) / rate / Math.SQRT2); i < (f * size * Math.SQRT2) / rate; i++) {
    sum += re[i] ** 2 + im[i] ** 2;
    count++;
  }
  return sum / count;
}

test('glass, panels and walls take half the decibels of the tables', () => {
  for (const of of fronts) {
    const answer = throughFront(of, rate);
    lost[of].slice(1, 8).forEach((decibels, k) => {
      expect(Math.abs(-10 * Math.log10(through(answer, 62.5 * 2 ** k)) - decibels / 2)).toBeLessThan(1);
    });
  }
});

test('a small room gives back as much as comes in and is soon silent', () => {
  for (const ear of dryRoom(rate)) {
    for (const f of [125, 500, 2000, 8000]) {
      expect(Math.abs(10 * Math.log10(through(ear, f)))).toBeLessThan(2);
    }
    const energy = (from: number) => ear.subarray(from).reduce((sum, v) => sum + v ** 2, 0);
    expect(energy(0.3 * rate)).toBeLessThan(0.01 * energy(0));
  }
});

test('the echoes of a room are alike at both ears where tones are deep, and not where they are high', () => {
  const [left, right] = dryRoom(rate),
    sum = left.map((v, i) => v + right[i]),
    /** 1 for the same, 0 for strangers. */
    alike = (f: number) => through(sum, f) / (through(left, f) + through(right, f)) - 1;
  expect(alike(90)).toBeGreaterThan(0.9);
  expect(Math.abs(alike(2000))).toBeLessThan(0.2);
});

test('the microphone starts where the street always was heard from, and stands farther off the lower it is', () => {
  // Falling city's street: 1.7 m of ground to spread the places in front over.
  const strip = 1.7,
    home = microphoneHome(strip),
    away = (up: number) => microphonePlace(10, up, strip)!.away;
  expect(microphonePlace(0, -home, strip)).toBeUndefined();
  expect(Math.abs(away(-home) - cityListener)).toBeLessThan(0.5);
  expect(away(-0.5)).toBeLessThan(away(-1));
  expect(away(-1.6)).toBeGreaterThan(cityListener);
  expect(microphonePlace(10, 12, strip)).toMatchObject({ x: 10, y: 12 });
});
