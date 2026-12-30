import { expect, test } from 'vite-plus/test';

import { createPetrolVoice, petrolPipe, petrolTable, type PetrolNoise } from '../model/petrol-sound';

const rate = 48000;
/** One pulse out of the exhaust a cycle, where its valve is open. */
const pulse = new Float32Array(petrolTable).map((_, k) =>
  k > 130 && k < 370 ? 0.08 * Math.sin((Math.PI * (k - 130)) / 240) ** 4 : 0,
);
const running: PetrolNoise = {
  rpm: 3000,
  cranking: false,
  exhaust: pulse,
  intake: new Float32Array(petrolTable),
  pressure: new Float32Array(petrolTable).fill(1e5),
  knock: { angle: 0, swing: 0 },
  exhaustHeat: 900,
  bang: { angle: 0, fuel: 0 },
  pipe: petrolPipe,
  muffling: 0.6,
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
const peak = (sound: Float32Array) => sound.reduce((most, v) => Math.max(most, Math.abs(v)), 0);
/** The pitch of a straight pipe's second tone: about 3 c / 4 L. */
function note(exhaustHeat: number) {
  const sound = heard({ exhaustHeat, muffling: 0, rpm: 600 });
  let best = 0,
    pitch = 0;
  for (let hertz = 150; hertz <= 260; hertz += 5) {
    const share = toneAt(sound, hertz);
    if (share > best) {
      best = share;
      pitch = hertz;
    }
  }
  return pitch;
}

test('it fires every second turn: 25 times a second at 3000 turns a minute', () => {
  const sound = heard();
  expect(toneAt(sound, 100)).toBeGreaterThan(5 * toneAt(sound, 112.5));
  expect(toneAt(sound, 125)).toBeGreaterThan(5 * toneAt(sound, 112.5));
});

test("the pipe's note rises as its gas warms", () => {
  expect(note(900)).toBeGreaterThan(1.2 * note(500));
});

test('a muffler lowers the level', () => {
  expect(level(heard({ muffling: 1 }))).toBeLessThan(0.8 * level(heard({ muffling: 0 })));
});

test('a standing engine is silent', () => {
  expect(level(heard({ rpm: 0 }))).toBe(0);
});

test('fuel that lights in the pipe bangs', () => {
  const overrun = { exhaust: pulse.map((v) => 0.1 * v), rpm: 2000 },
    without = peak(heard(overrun));
  expect(peak(heard({ ...overrun, bang: { angle: 4, fuel: 3e-6 } }))).toBeGreaterThan(1.5 * without);
});

test('no stroke is a copy of the one before, but they stay alike', () => {
  const sound = heard(),
    cycle = (rate * 120) / running.rpm;
  let same = 0,
    all = 0;
  for (let i = cycle; i < sound.length; i++) {
    same += sound[i]! * sound[i - cycle]!;
    all += sound[i]! ** 2;
  }
  expect(same / all).toBeGreaterThan(0.6);
  expect(same / all).toBeLessThan(0.97);
});
