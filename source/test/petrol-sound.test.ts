import { expect, test } from 'vite-plus/test';

import { createPetrolVoice, type PetrolNoise } from '../model/petrol-sound';

const rate = 48000;
const points = 720;
/** One pulse out of the tailpipe a cycle, m³/s. */
const pulse = new Float32Array(points).map((_, k) =>
  k > 130 && k < 370 ? 0.1 * Math.sin((Math.PI * (k - 130)) / 240) ** 4 : 0,
);
const running: PetrolNoise = {
  rpm: 3000,
  cranking: false,
  tail: pulse,
  mouth: new Float32Array(points),
  pressure: new Float32Array(points).fill(1e5),
  knock: { angle: 0, swing: 0 },
};

/** A second of the left side, in blocks as a worklet asks for them. */
function heard(change: Partial<PetrolNoise> = {}) {
  const voice = createPetrolVoice(rate),
    left = new Float32Array(rate),
    right = new Float32Array(rate);
  voice.set({ ...running, ...change });
  for (let at = 0; at < rate; at += 128) {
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
