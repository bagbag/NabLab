// The microphone in the sound scenes: it starts where one always listened, and hears another place otherwise.
import { expect, test } from 'vite-plus/test';

import type { EmitterProducer } from '../model/complex-field';
import { emitterDopplerField, emitterField } from '../model/emitter';
import type { FieldDocument } from '../model/field-document';
import { createFieldScene } from '../model/field-scenes';
import { microphoneMove, microphoneOf, microphonePlaced } from '../model/microphone-object';
import { aside, lately, passingTone, toneMicrophones } from '../model/tone-sound';

const scenes = [
  ['grid-sound-open-air', toneMicrophones.openAir],
  ['grid-sound-two-speakers', toneMicrophones.twoSpeakers],
  ['wave-doppler', toneMicrophones.passing],
] as const;

test.for(scenes)('%s has its microphone where one listened, and keeps it in the air', ([id, home]) => {
  const { root }: FieldDocument = createFieldScene(id).document,
    microphone = microphoneOf(root)!,
    { x, y } = microphonePlaced(root)!,
    far = microphoneMove(root, microphone.id, { x: 9, y: 9 });
  expect([x, y]).toEqual([home.x, home.y]);
  expect(aside({ x, y }, [{ x: 0, y: 0, strength: 1 }], home)).toBe(0);
  expect(home.x + far.x).toBeLessThan(2);
  expect(home.y + far.y).toBeLessThan(1.3);
});

/** The two speakers' waves as the grid computes them, a quarter metre off each other, without its edges. */
const speaker: EmitterProducer = {
  kind: 'emitter',
  waveform: { kind: 'steady' },
  frequency: 0.5,
  amplitude: [0.25, 0],
  phaseRate: 0,
  start: 0,
  detail: 32,
};
/** What the grid keeps of the pressure of speakers at those places, heard at `at` from 20 s on. */
function kept(speakers: readonly number[], at: (time: number) => readonly [number, number], until = 26) {
  let mean = 0;
  return Array.from({ length: until * 100 }, (_, k) => {
    const time = k / 100,
      [x, y] = at(time),
      pressure = speakers.reduce(
        (sum, from) => sum + emitterField(speaker, Math.hypot(x - from, y - 0.375), 14 + time)[0],
        0,
      );
    mean += (pressure ** 2 - mean) * -Math.expm1(-0.01 / 2);
    return { time, push: mean, at: Math.round(100 * x) };
  }).filter((_, k) => k % 18 === 0);
}
const strength = (readings: Parameters<typeof lately>[0]) => Math.sqrt(lately(readings, 2, 2));

test('between two speakers there are loud and quiet places', () => {
  const both = [0.25, 0.75],
    middle = strength(kept(both, () => [0.5, 0.75])),
    // Half a wave, 0.25, farther from one than from the other.
    dark = strength(kept(both, () => [0.75, 0.75]));
  expect(dark).toBeLessThan(0.35 * middle);
});

test('a microphone that is dragged is never much louder than at both ends', () => {
  const both = [0.25, 0.75],
    loud = strength(kept(both, () => [0.5, 0.75])),
    quiet = strength(kept(both, () => [0.75, 0.75]));
  // Dragged in the last second, from loud to quiet and from quiet to loud.
  for (const [from, to] of [
    [0.5, 0.75],
    [0.75, 0.5],
  ]) {
    for (const until of [25.2, 25.6, 26, 29]) {
      const heard = strength(
        kept(both, (time) => [from + (to - from) * Math.max(0, Math.min(1, time - 25)), 0.75], until),
      );
      expect(heard).toBeGreaterThan(0.8 * quiet);
      expect(heard).toBeLessThan(1.15 * loud);
    }
  }
});

test('a speaker is heard from the side it is on, and centred at the start', () => {
  const home = toneMicrophones.openAir,
    side = (x: number) => aside({ x, y: 0.5 }, [{ x: 0.125, y: 0.5, strength: 0.25 }], home);
  expect(side(home.x)).toBe(0);
  expect(side(0.3)).toBeLessThan(-0.5);
  expect(side(-0.2)).toBeGreaterThan(0.5);
  expect(side(1.6)).toBeLessThan(-0.5);
});

test('farther from a speaker its pulse arrives later and softer', () => {
  const pulse: EmitterProducer = { ...speaker, waveform: { kind: 'pulse', repeat: 6 } },
    heard = (away: number) => {
      const wave = Array.from({ length: 800 }, (_, k) => Math.abs(emitterField(pulse, away, k / 100)[0])),
        most = Math.max(...wave);
      return { most, at: wave.findIndex((value) => value > 0.5 * most) / 100 };
    },
    near = heard(0.5),
    far = heard(1);
  expect(far.most).toBeLessThan(0.8 * near.most);
  // Half a metre more at a quarter unit a second.
  expect(far.at - near.at).toBeCloseTo(2, 0);
});

test('a source is higher where it heads and lower where it comes from, and from its side', () => {
  const samples = Array.from({ length: 600 }, (_, k) => ({ age: k / 60, x: 0.5 - 0.1 * (k / 60), y: 0.5 })),
    at = (x: number) => passingTone(speaker, samples, [x, 0.66], 30),
    ahead = at(1),
    behind = at(0),
    far = passingTone(speaker, samples, [1, 1.2], 30);
  expect(ahead.turns).toBeGreaterThan(speaker.frequency * 1.2);
  expect(behind.turns).toBeLessThan(speaker.frequency * 0.9);
  expect(ahead.side).toBeLessThan(0);
  expect(behind.side).toBeGreaterThan(0);
  expect(far.strength).toBeLessThan(ahead.strength);
  expect(Math.hypot(...emitterDopplerField(speaker, samples, 1, 0.66, 30))).toBe(ahead.strength);
});
